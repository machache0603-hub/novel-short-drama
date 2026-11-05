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
	active map[string]int
}

type AdminRoute struct {
	Route
	ActiveRequests      int    `json:"activeRequests"`
	CanChangeModel      bool   `json:"canChangeModel"`
	ChangeBlockedReason string `json:"changeBlockedReason"`
}

func (r *Registry) adminRouteLocked(g Route) AdminRoute {
	v := AdminRoute{Route: CloneRoutes([]Route{g})[0], ActiveRequests: r.active[g.ID]}
	switch {
	case g.Enabled:
		v.ChangeBlockedReason = "请先停用分组，再修改指定型号"
	case v.ActiveRequests > 0:
		v.ChangeBlockedReason = fmt.Sprintf("还有 %d 个已受理请求正在排队或运行，请等待完成", v.ActiveRequests)
	default:
		v.CanChangeModel = true
	}
	return v
}
func (r *Registry) AdminList() []AdminRoute {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]AdminRoute, 0, len(r.Groups))
	for _, g := range r.Groups {
		out = append(out, r.adminRouteLocked(g))
	}
	return out
}
func (r *Registry) AdminView(g Route) AdminRoute {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, current := range r.Groups {
		if current.ID == g.ID {
			return r.adminRouteLocked(current)
		}
	}
	return r.adminRouteLocked(g)
}

// Admit serializes acceptance with disable/model-change/delete. The caller owns
// the original route snapshot until its idempotent release completes.
func (r *Registry) Admit(kind, model string) (Route, func(), error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, g := range r.Groups {
		if g.Kind != kind || g.Model != model {
			continue
		}
		if !g.Enabled {
			return Route{}, nil, fmt.Errorf("模型分组已停用，暂不接收新任务，请重新选择模型")
		}
		if r.active == nil {
			r.active = map[string]int{}
		}
		r.active[g.ID]++
		var once sync.Once
		release := func() {
			once.Do(func() {
				r.mu.Lock()
				defer r.mu.Unlock()
				r.active[g.ID]--
				if r.active[g.ID] == 0 {
					delete(r.active, g.ID)
				}
			})
		}
		return CloneRoutes([]Route{g})[0], release, nil
	}
	return Route{}, nil, fmt.Errorf("模型分组不存在或型号已变更，请重新选择模型")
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
		if old.Kind != g.Kind {
			return g, fmt.Errorf("已有分组不能变更任务类型")
		}
		if old.Model != g.Model {
			if old.Enabled || g.Enabled {
				return g, fmt.Errorf("请先停用分组，修改型号后保持停用并单独启用")
			}
			if r.active[g.ID] > 0 {
				return g, fmt.Errorf("分组仍有 %d 个已受理请求正在排队或运行，暂不能修改型号", r.active[g.ID])
			}
		}
		for i, m := range g.Members {
			g.Members[i] = Member{Provider: m.Provider, Priority: m.Priority}
			for _, prev := range old.Members {
				if old.Model != g.Model {
					break
				}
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

// Delete removes only the selected configuration. Workflows and completed runs
// retain their model references and results; late health reports cannot recreate it.
func (r *Registry) Delete(ctx context.Context, id string, revision int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i, g := range r.Groups {
		if g.ID != id {
			continue
		}
		if revision < 1 || g.Revision != revision {
			return fmt.Errorf("配置已变更，请刷新后重试")
		}
		if r.active[g.ID] > 0 {
			return fmt.Errorf("分组仍有 %d 个已受理请求正在排队或运行，暂不能删除", r.active[g.ID])
		}
		next := CloneRoutes(r.Groups)
		next = append(next[:i], next[i+1:]...)
		if err := r.persist(ctx, next); err != nil {
			return err
		}
		r.Groups = next
		return nil
	}
	return fmt.Errorf("路由组不存在，请刷新后重试")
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
