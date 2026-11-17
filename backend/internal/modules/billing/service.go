package billing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"backend/internal/pkg/rating"
)

// Repository 是本模块定义的持久化能力；一次CAS同时保存版本/事实和待执行资金动作。
type Repository interface {
	load(context.Context, string) (document, error)
	cas(context.Context, document, int64) error
	list(context.Context, string) ([]document, error)
	loadMany(context.Context, []string) ([]document, error)
}
type Money interface {
	ReserveFunds(context.Context, int64, string, string, string, string, int64, int64) error
	AdjustFunds(context.Context, int64, string, string, string, string, int64, int64) error
	DebitFunds(context.Context, int64, string, string, string, string, int64, int64) error
	ReleaseFunds(context.Context, int64, string, string, string, string, int64, int64) error
	RefundFunds(context.Context, int64, string, string, string, string, int64, int64) error
	FundsState(context.Context, int64, string) (int64, int64, int64, string, error)
	AvailableBalance(context.Context, int64) (string, error)
}
type Inventory interface {
	BillingOfferings(context.Context) ([]rating.Offering, error)
}
type PersonalInventory interface {
	BillingPersonalOfferings(context.Context) ([]rating.Offering, error)
}
type Service interface {
	Prices(context.Context) (PriceListDTO, error)
	Price(context.Context, string) (PriceDTO, error)
	SaveDraft(context.Context, string, DraftReq) (PriceDTO, error)
	Publish(context.Context, string, PublishReq) (PriceDTO, error)
	ResolveRetail(context.Context, string, rating.Version, rating.Specification) (rating.Version, error)
	Preview(context.Context, rating.Evaluation) (rating.Result, error)
	PersonalReference(context.Context, string) (PersonalPriceDTO, error)
	SavePersonalReference(context.Context, string, PersonalPriceReq) (PersonalPriceDTO, error)
	DeletePersonalReference(context.Context, string, string) error
	ResolvePersonalReference(context.Context, string) (*rating.Version, error)
	Begin(context.Context, int64, string, string, rating.Settlement) (RecordDTO, error)
	Requote(context.Context, int64, string, rating.Quote) (RecordDTO, error)
	Observe(context.Context, int64, string, rating.Settlement) (RecordDTO, error)
	Finish(context.Context, int64, string, bool) (RecordDTO, error)
	Record(context.Context, int64, string) (RecordDTO, error)
	Records(context.Context, int64) ([]RecordDTO, error)
	RecordsByID(context.Context, int64, []string) (map[string]RecordDTO, error)
	RecordsPage(context.Context, int64, RecordQuery) (RecordListDTO, error)
	Authorize(context.Context, int64, string, AuthorizeReq) (RecordDTO, error)
	RecordAttempt(context.Context, int64, rating.Attempt) error
	Recover(context.Context) error
	Replay(context.Context) error
	Review(context.Context, int64, string, ReviewReq) (RecordDTO, error)
	Migrate(context.Context) (int, error)
}
type service struct {
	repo      Repository
	money     Money
	inventory Inventory
	logger    *slog.Logger
	locks     [128]sync.Mutex
}

func revision(n int64) string { return strconv.FormatInt(n, 10) }
func (r *service) edit(ctx context.Context, key string, fn func(*document) error) error {
	for n := 0; n < 64; n++ {
		d, e := r.repo.load(ctx, key)
		if e != nil {
			return e
		}
		old := d.Revision
		before := append([]byte(nil), d.Data...)
		if e = fn(&d); e != nil {
			return e
		}
		if old > 0 && bytes.Equal(before, d.Data) {
			return nil
		}
		if e = r.repo.cas(ctx, d, old); errors.Is(e, ErrConflict) {
			delay := time.Duration(min(n+1, 8)) * time.Millisecond
			timer := time.NewTimer(delay)
			select {
			case <-ctx.Done():
				timer.Stop()
				return ctx.Err()
			case <-timer.C:
			}
			continue
		} else {
			return e
		}
	}
	return ErrConflict
}
func encode(value any) json.RawMessage { b, _ := json.Marshal(value); return b }
func decode(raw json.RawMessage, value any) error {
	if len(raw) == 0 {
		return nil
	}
	if e := json.Unmarshal(raw, value); e != nil {
		return fmt.Errorf("解码计费文档: %w", e)
	}
	return nil
}
