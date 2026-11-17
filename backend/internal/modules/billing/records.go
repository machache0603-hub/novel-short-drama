package billing

import (
	"context"
	"strconv"
	"strings"
)

func (s *service) RecordsByID(ctx context.Context, uid int64, ids []string) (map[string]RecordDTO, error) {
	if uid <= 0 || len(ids) > 200 {
		return nil, ErrInvalid
	}
	keys := []string{}
	seen := map[string]bool{}
	for _, id := range ids {
		if id == "" || len(id) > 240 {
			return nil, ErrInvalid
		}
		if !seen[id] {
			keys = append(keys, recordKey(uid, id))
			seen[id] = true
		}
	}
	docs, e := s.repo.loadMany(ctx, keys)
	if e != nil {
		return nil, e
	}
	out := map[string]RecordDTO{}
	for _, d := range docs {
		var r record
		if e = decode(d.Data, &r); e != nil {
			return nil, e
		}
		if r.UserID != uid || !seen[r.ID] {
			return nil, ErrForbidden
		}
		out[r.ID] = publicRecord(r)
	}
	return out, nil
}

func (s *service) RecordsPage(ctx context.Context, uid int64, q RecordQuery) (RecordListDTO, error) {
	if q.Page < 1 {
		q.Page = 1
	}
	if q.PageSize < 1 {
		q.PageSize = 20
	}
	if q.PageSize > 100 {
		q.PageSize = 100
	}
	if len(q.Search) > 200 {
		return RecordListDTO{}, ErrInvalid
	}
	all, e := s.Records(ctx, uid)
	if e != nil {
		return RecordListDTO{}, e
	}
	rows := []RecordDTO{}
	search := strings.ToLower(strings.TrimSpace(q.Search))
	for _, row := range all {
		if q.Status != "" && q.Status != row.Settlement.Status {
			continue
		}
		if search != "" && !strings.Contains(strings.ToLower(row.ID+" "+strconv.FormatInt(row.UserID, 10)+" "+row.Label+" "+row.Settlement.OperationID), search) {
			continue
		}
		rows = append(rows, row)
	}
	out := RecordListDTO{List: []RecordDTO{}, Total: len(rows), Page: q.Page, PageSize: q.PageSize}
	// 先除法检查，避免极大 page 乘法溢出导致取到其他窗口。
	if q.Page-1 > len(rows)/q.PageSize {
		return out, nil
	}
	start := (q.Page - 1) * q.PageSize
	if start > len(rows) {
		return out, nil
	}
	end := start + q.PageSize
	if end > len(rows) {
		end = len(rows)
	}
	out.List = rows[start:end]
	return out, nil
}
