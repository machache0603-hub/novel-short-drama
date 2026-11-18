package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrUsageNotFound = errors.New("usage record not found")

// UsageStore 文件模式只缓存摘要，分页查询不会读取全部请求的日志正文。
type UsageStore struct {
	mu    sync.RWMutex
	root  string
	pool  *pgxpool.Pool
	index map[string]domain.UsageRecord
}

func NewUsageStore(ctx context.Context, root string, pool *pgxpool.Pool, resumableIDs ...string) (*UsageStore, error) {
	s := &UsageStore{root: root, pool: pool, index: map[string]domain.UsageRecord{}}
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasPrefix(e.Name(), "ur_") || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, e.Name()))
		if err != nil {
			return nil, err
		}
		var record domain.UsageRecord
		if err = json.Unmarshal(data, &record); err != nil {
			return nil, fmt.Errorf("read usage record %s: %w", e.Name(), err)
		}
		if pool != nil {
			if err = s.savePG(ctx, record, true); err != nil {
				return nil, err
			}
		} else {
			record.Events = nil
			s.index[record.ID] = record
		}
	}
	// 中断只描述本地执行状态，不猜测上游成功与否，也不伪造退款。
	active, err := s.active(ctx)
	if err != nil {
		return nil, err
	}
	for _, record := range active {
		resumable := false
		for _, id := range resumableIDs {
			if record.ID == id {
				resumable = true
				break
			}
		}
		if resumable {
			continue
		}
		record.Status, record.Error = "interrupted", "服务重启导致本地执行中断；请核对上游任务与钱包流水，不会自动重复提交"
		record.FinishedAt = time.Now().UTC().Format(time.RFC3339Nano)
		record.Events = append(record.Events, domain.UsageEvent{Time: record.FinishedAt, Level: "error", Message: record.Error})
		if err := s.Save(ctx, record); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func usageSearch(r domain.UsageRecord) string {
	taskID := ""
	if r.Usage != nil {
		taskID = r.Usage.TaskID
	}
	agent := ""
	if r.Agent != nil {
		// 管理员可按对话或助手消息编号检索；钱包扣费编号为 "text_" + 使用记录编号。
		agent = r.Agent.ThreadID + " " + r.Agent.MessageID + " text_" + r.ID
	}
	return strings.ToLower(strings.Join([]string{r.ID, r.RequestID, fmt.Sprint(r.UserID), r.UserName, r.Title, r.Model, r.Provider, r.Error, r.WorkflowID, r.RunID, taskID, agent}, " "))
}

func (s *UsageStore) Save(ctx context.Context, r domain.UsageRecord) error {
	if !safeUsageID(r.ID) {
		return fmt.Errorf("invalid usage record id")
	}
	if s.pool != nil {
		return s.savePG(ctx, r, false)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(s.root, ".usage-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), filepath.Join(s.root, r.ID+".json"))
	}
	if err != nil {
		return err
	}
	r.Events = nil
	s.index[r.ID] = r
	return nil
}

func (s *UsageStore) savePG(ctx context.Context, r domain.UsageRecord, onlyNew bool) error {
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	r.Events = nil
	summary, err := json.Marshal(r)
	if err != nil {
		return err
	}
	conflict := "DO UPDATE SET user_id=EXCLUDED.user_id,kind=EXCLUDED.kind,status=EXCLUDED.status,created_at=EXCLUDED.created_at,search_text=EXCLUDED.search_text,summary=EXCLUDED.summary,data=EXCLUDED.data"
	if onlyNew {
		conflict = "DO NOTHING"
	}
	_, err = s.pool.Exec(ctx, `INSERT INTO workflow_usage_records(id,user_id,kind,status,created_at,search_text,summary,data) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) `+conflict, r.ID, r.UserID, r.Kind, r.Status, r.CreatedAt, usageSearch(r), summary, data)
	return err
}

func safeUsageID(id string) bool {
	if !strings.HasPrefix(id, "ur_") || len(id) > 90 {
		return false
	}
	return strings.IndexFunc(id, func(r rune) bool { return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '_') }) < 0
}

func (s *UsageStore) Get(ctx context.Context, id string) (domain.UsageRecord, error) {
	var r domain.UsageRecord
	if !safeUsageID(id) {
		return r, ErrUsageNotFound
	}
	var data []byte
	var err error
	if s.pool != nil {
		err = s.pool.QueryRow(ctx, `SELECT data FROM workflow_usage_records WHERE id=$1`, id).Scan(&data)
	} else {
		s.mu.RLock()
		defer s.mu.RUnlock()
		data, err = os.ReadFile(filepath.Join(s.root, id+".json"))
	}
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, pgx.ErrNoRows) {
		return r, ErrUsageNotFound
	}
	if err != nil {
		return r, err
	}
	err = json.Unmarshal(data, &r)
	return r, err
}

func usageMatches(r domain.UsageRecord, f domain.UsageFilter) bool {
	if f.UserID > 0 && r.UserID != f.UserID || f.Kind != "" && r.Kind != f.Kind || f.Status != "" && r.Status != f.Status {
		return false
	}
	if f.Category != "" && r.Category() != f.Category || f.Model != "" && r.Model != f.Model || f.Channel != "" && r.VideoChannel() != f.Channel {
		return false
	}
	t, _ := time.Parse(time.RFC3339Nano, r.CreatedAt)
	if f.From != "" {
		from, _ := time.Parse(time.RFC3339Nano, f.From)
		if t.Before(from) {
			return false
		}
	}
	if f.To != "" {
		to, _ := time.Parse(time.RFC3339Nano, f.To)
		if !t.Before(to) {
			return false
		}
	}
	if f.AfterCreatedAt != "" {
		after, _ := time.Parse(time.RFC3339Nano, f.AfterCreatedAt)
		if t.After(after) || t.Equal(after) && r.ID >= f.AfterID {
			return false
		}
	}
	return f.Query == "" || strings.Contains(usageSearch(r), strings.ToLower(f.Query))
}

func (s *UsageStore) List(ctx context.Context, f domain.UsageFilter) (domain.UsagePage, error) {
	if f.Page < 1 {
		f.Page = 1
	}
	if f.PageSize < 1 || f.PageSize > 100 {
		f.PageSize = 20
	}
	out := domain.UsagePage{List: []domain.UsageRecord{}, Page: f.Page, PageSize: f.PageSize}
	if s.pool != nil {
		return s.listPG(ctx, f, out)
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, r := range s.index {
		if usageMatches(r, f) {
			out.List = append(out.List, r)
		}
	}
	sort.Slice(out.List, func(i, j int) bool {
		a, b := out.List[i], out.List[j]
		at, _ := time.Parse(time.RFC3339Nano, a.CreatedAt)
		bt, _ := time.Parse(time.RFC3339Nano, b.CreatedAt)
		// 全序：时间相同（含同一时刻的不同写法）时按编号倒序，与数据库的 ORDER BY created_at DESC, id DESC 一致。
		if !at.Equal(bt) {
			return at.After(bt)
		}
		return a.ID > b.ID
	})
	out.Total = len(out.List)
	start := min((f.Page-1)*f.PageSize, out.Total)
	out.List = out.List[start:min(start+f.PageSize, out.Total)]
	return out, nil
}

func usageWhere(f domain.UsageFilter) (string, []any) {
	where := []string{"TRUE"}
	args := []any{}
	add := func(expr string, v any) { args = append(args, v); where = append(where, fmt.Sprintf(expr, len(args))) }
	if f.UserID > 0 {
		add("user_id=$%d", f.UserID)
	}
	if f.Kind != "" {
		add("kind=$%d", f.Kind)
	}
	if f.Category == "text" || f.Category == "system" {
		args = append(args, domain.AgentToolUsageTitle)
		tool := fmt.Sprintf("(coalesce(summary->>'title','')=$%d AND summary->>'agent' IS NULL AND summary->>'usage' IS NULL)", len(args))
		if f.Category == "text" {
			where = append(where, "(kind IN ('text','assist') OR (kind='agent' AND NOT "+tool+"))")
		} else {
			where = append(where, "(kind='workflow' OR (kind='agent' AND "+tool+"))")
		}
	} else if f.Category != "" {
		add("kind=$%d", f.Category)
	}
	if f.Model != "" {
		add("summary->>'model'=$%d", f.Model)
	}
	if f.Channel != "" {
		where = append(where, "kind='video'")
		add(usageChannelSQL+"=$%d", f.Channel)
	}
	if f.Status != "" {
		add("status=$%d", f.Status)
	}
	if f.From != "" {
		add("created_at >= $%d", f.From)
	}
	if f.To != "" {
		add("created_at < $%d", f.To)
	}
	if f.Query != "" {
		add("strpos(search_text,$%d)>0", strings.ToLower(f.Query))
	}
	if f.AfterCreatedAt != "" {
		args = append(args, f.AfterCreatedAt, f.AfterID)
		where = append(where, fmt.Sprintf("(created_at, id) < ($%d::timestamptz, $%d)", len(args)-1, len(args)))
	}
	return strings.Join(where, " AND "), args
}

// 与 UsageRecord.VideoChannel 相同，过滤使用已有 kind 和时间索引。
const usageChannelSQL = `(CASE
	WHEN summary->>'executionMode'='pool_browser' OR starts_with(summary->>'model','browser:pool:') THEN 'db1'
	WHEN summary->>'executionMode'='personal_browser' OR starts_with(summary->>'model','browser:') THEN 'db2'
	WHEN summary->>'executionMode'='canvas_protocol_personal' OR starts_with(summary->>'model','canvas-protocol:') THEN
		CASE summary#>>'{canvas,runtime}' WHEN 'electron' THEN 'db3' WHEN 'chrome' THEN 'db4' ELSE 'unknown' END
	WHEN summary->>'model' ~ '^(route-video:|platform:|managed:|user:)'
		OR summary#>>'{usage,billing,quote,subject}' ~ '^(route-video:|platform:|managed:|user:)'
		OR summary->>'provider' ~ '(^| )vp_'
		OR (starts_with(summary->>'title','开放 API · ') AND summary->>'runId'<>'' AND summary->>'runId'=summary->>'nodeId') THEN 'api'
	ELSE 'unknown' END)`

func (s *UsageStore) listPG(ctx context.Context, f domain.UsageFilter, out domain.UsagePage) (domain.UsagePage, error) {
	clause, args := usageWhere(f)
	if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM workflow_usage_records WHERE "+clause, args...).Scan(&out.Total); err != nil {
		return out, err
	}
	args = append(args, f.PageSize, (f.Page-1)*f.PageSize)
	query := fmt.Sprintf("SELECT summary FROM workflow_usage_records WHERE %s ORDER BY created_at DESC,id DESC LIMIT $%d OFFSET $%d", clause, len(args)-1, len(args))
	err := s.visitPGSummaries(ctx, query, args, func(r domain.UsageRecord) error {
		out.List = append(out.List, r)
		return nil
	})
	return out, err
}

// VisitSummaries 遍历筛选范围的摘要。文件模式使用内存索引，数据库模式流式读取，
// 都不读取日志正文。回调只用于累加，不调用存储或触发写入。
func (s *UsageStore) VisitSummaries(ctx context.Context, f domain.UsageFilter, visit func(domain.UsageRecord) error) error {
	if s.pool != nil {
		clause, args := usageWhere(f)
		return s.visitPGSummaries(ctx, "SELECT summary FROM workflow_usage_records WHERE "+clause, args, visit)
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, r := range s.index {
		if err := ctx.Err(); err != nil {
			return err
		}
		if usageMatches(r, f) {
			if err := visit(r); err != nil {
				return err
			}
		}
	}
	return ctx.Err()
}

func (s *UsageStore) visitPGSummaries(ctx context.Context, query string, args []any, visit func(domain.UsageRecord) error) error {
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var data []byte
		var r domain.UsageRecord
		if err = rows.Scan(&data); err != nil {
			return err
		}
		if err = json.Unmarshal(data, &r); err != nil {
			return err
		}
		if err = visit(r); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (s *UsageStore) active(ctx context.Context) ([]domain.UsageRecord, error) {
	out := []domain.UsageRecord{}
	for _, status := range []string{"queued", "running"} {
		for page := 1; ; page++ {
			batch, err := s.List(ctx, domain.UsageFilter{Status: status, Page: page, PageSize: 100})
			if err != nil {
				return nil, err
			}
			for _, r := range batch.List {
				full, err := s.Get(ctx, r.ID)
				if err != nil {
					return nil, err
				}
				out = append(out, full)
			}
			if page*100 >= batch.Total {
				break
			}
		}
	}
	return out, nil
}
