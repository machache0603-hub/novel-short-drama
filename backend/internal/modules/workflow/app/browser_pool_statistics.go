package app

import (
	"context"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
)

func (s *service) browserPoolStatistics(ctx context.Context, state domain.BrowserVideoState, now time.Time, out *domain.BrowserPoolDTO) {
	_, reset := poolCalendar(now)
	today := reset.AddDate(0, 0, -1)
	from := today.AddDate(0, 0, -29) // Today plus the preceding 29 Beijing calendar days.
	out.StatisticsSince, out.StatisticsUntil = from.Format(time.RFC3339), now.Format(time.RFC3339)
	facts := map[string]repository.BrowserPoolSuccess{}
	if s.usage != nil {
		rows, err := s.usage.BrowserPoolSuccesses(ctx, from, now)
		if err != nil {
			out.StatisticsError = "生成统计暂时无法读取，请刷新重试"
			return
		}
		for _, row := range rows {
			facts[row.ID] = row
		}
	}
	// Queue checkpoints override the audit projection during a failed/delayed sync.
	// This also attributes older records lacking stable IDs without matching names.
	for _, j := range state.Jobs {
		if !j.Pool {
			continue
		}
		id := browserUsageID(j.OwnerID, j.ID)
		delete(facts, id)
		if j.Phase == "done" && j.Published && j.ResultAssetID != "" {
			facts[id] = repository.BrowserPoolSuccess{ID: id, RunID: j.ID, ConnectionID: j.DeviceID, FinishedAt: j.Run.FinishedAt}
		}
	}
	stats := map[string]*domain.BrowserPoolAccountStatistics{}
	for i := range out.Accounts {
		out.Accounts[i].Statistics = &domain.BrowserPoolAccountStatistics{}
		stats[out.Accounts[i].ID] = out.Accounts[i].Statistics
	}
	for _, fact := range facts {
		end, err := time.Parse(time.RFC3339Nano, fact.FinishedAt)
		if err != nil || end.Before(from) || end.After(now) {
			continue
		}
		if fact.ConnectionID == "" {
			out.UnattributedSuccesses++
			continue
		}
		account := stats[fact.ConnectionID]
		if account == nil {
			continue
		} // Deleted accounts retain history, never reassigned.
		account.Succeeded30Days++
		if !end.Before(today) {
			account.SucceededToday++
		}
		last, _ := time.Parse(time.RFC3339Nano, account.LastSucceededAt)
		if end.After(last) {
			account.LastSucceededAt = end.Format(time.RFC3339Nano)
		}
	}
}
