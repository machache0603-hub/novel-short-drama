package routes

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

type Member struct {
	Provider  string `json:"provider"`
	Priority  int    `json:"priority"`
	Failures  int    `json:"failures"`
	Blocked   bool   `json:"blocked"`
	LastError string `json:"lastError,omitempty"`
	UpdatedAt string `json:"updatedAt,omitempty"`
}
type Route struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Icon      string   `json:"icon,omitempty"`
	Kind      string   `json:"kind"`
	Model     string   `json:"model"`
	Threshold int      `json:"threshold"`
	Enabled   bool     `json:"enabled"`
	Revision  int64    `json:"revision"`
	Members   []Member `json:"members"`
}
type Registry struct {
	mu     sync.Mutex
	Groups []Route
	Path   string
	Pool   *pgxpool.Pool
}

func CloneRoutes(in []Route) []Route {
	out := append([]Route{}, in...)
	for i := range out {
		out[i].Members = append([]Member{}, out[i].Members...)
	}
	return out
}
func (r *Registry) Load(ctx context.Context) error {
	if r.Pool != nil {
		rows, e := r.Pool.Query(ctx, "SELECT config FROM model_routes ORDER BY id")
		if e != nil {
			return e
		}
		defer rows.Close()
		for rows.Next() {
			var b []byte
			var g Route
			if e = rows.Scan(&b); e != nil {
				return e
			}
			if e = json.Unmarshal(b, &g); e != nil {
				return e
			}
			r.Groups = append(r.Groups, g)
		}
		return rows.Err()
	}
	b, e := os.ReadFile(r.Path)
	if os.IsNotExist(e) {
		return nil
	}
	if e != nil {
		return e
	}
	return json.Unmarshal(b, &r.Groups)
}
func (r *Registry) persist(ctx context.Context, groups []Route) error {
	if r.Pool != nil {
		tx, e := r.Pool.Begin(ctx)
		if e != nil {
			return e
		}
		defer tx.Rollback(ctx)
		if _, e = tx.Exec(ctx, "DELETE FROM model_routes"); e != nil {
			return e
		}
		for _, g := range groups {
			b, e := json.Marshal(g)
			if e != nil {
				return e
			}
			if _, e = tx.Exec(ctx, "INSERT INTO model_routes(id,config) VALUES($1,$2)", g.ID, b); e != nil {
				return e
			}
		}
		return tx.Commit(ctx)
	}
	b, e := json.Marshal(groups)
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(r.Path), ".routes-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if _, e = f.Write(b); e != nil {
		f.Close()
		return e
	}
	if e = f.Sync(); e != nil {
		f.Close()
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	return os.Rename(f.Name(), r.Path)
}
func (r *Registry) List() []Route {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return CloneRoutes(r.Groups)
}
func (r *Registry) Find(kind, model string) (Route, bool) {
	for _, g := range r.List() {
		if g.Kind == kind && g.Model == model {
			return g, true
		}
	}
	return Route{}, false
}
func (r *Registry) Save(ctx context.Context, g Route) (Route, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	next := CloneRoutes(r.Groups)
	idx := -1
	for i, old := range next {
		if old.ID == g.ID {
			idx = i
		}
		if old.Kind == g.Kind && old.Model == g.Model && old.ID != g.ID {
			return g, fmt.Errorf("此型号已绑定其他路由组")
		}
	}
	if g.ID != "" && idx < 0 {
		return g, fmt.Errorf("路由组不存在")
	}
	if idx >= 0 {
		old := next[idx]
		if g.Revision != old.Revision {
			return g, fmt.Errorf("配置已变更，请刷新后重试")
		}
		if old.Kind != g.Kind || old.Model != g.Model {
			return g, fmt.Errorf("已有分组不能变更型号，请新建分组")
		}
		for i, m := range g.Members {
			g.Members[i] = Member{Provider: m.Provider, Priority: m.Priority}
			for _, prev := range old.Members {
				if prev.Provider == m.Provider {
					g.Members[i] = prev
					g.Members[i].Priority = m.Priority
				}
			}
		}
		g.Revision = old.Revision + 1
	} else {
		g.ID = "route_" + randHex(8)
		g.Revision = 1
		for i := range g.Members {
			g.Members[i] = Member{Provider: g.Members[i].Provider, Priority: g.Members[i].Priority}
		}
	}
	if idx < 0 {
		next = append(next, g)
	} else {
		next[idx] = g
	}
	if e := r.persist(ctx, next); e != nil {
		return g, e
	}
	r.Groups = next
	return g, nil
}
func (r *Registry) Recover(ctx context.Context, id, provider string, priority int, revision int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	next := CloneRoutes(r.Groups)
	for i := range next {
		g := &next[i]
		if g.ID != id {
			continue
		}
		if g.Revision != revision {
			return fmt.Errorf("配置已变更，请刷新后重试")
		}
		for j := range g.Members {
			if g.Members[j].Provider == provider {
				g.Members[j] = Member{Provider: provider, Priority: priority, UpdatedAt: time.Now().UTC().Format(time.RFC3339)}
				g.Revision++
				if e := r.persist(ctx, next); e != nil {
					return e
				}
				r.Groups = next
				return nil
			}
		}
	}
	return fmt.Errorf("路由通道不存在")
}
func (r *Registry) Record(ctx context.Context, g Route, provider string, fault, success bool, message string) error {
	if !fault && !success {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	next := CloneRoutes(r.Groups)
	for i := range next {
		p := &next[i]
		if p.ID != g.ID || p.Revision != g.Revision {
			continue
		}
		for j := range p.Members {
			m := &p.Members[j]
			if m.Provider != provider || m.Blocked {
				continue
			}
			if success {
				m.Failures = 0
				m.LastError = ""
			} else {
				m.Failures++
				m.LastError = message
				if m.Failures >= p.Threshold {
					m.Blocked = true
				}
			}
			m.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
			if e := r.persist(ctx, next); e != nil {
				return e
			}
			r.Groups = next
			return nil
		}
	}
	return nil
}
func SortedMembers(g Route) []Member {
	out := append([]Member{}, g.Members...)
	sort.SliceStable(out, func(i, j int) bool { return out[i].Priority < out[j].Priority })
	return out
}
