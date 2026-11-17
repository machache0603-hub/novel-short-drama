package wallet

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"sync"
)

type repository interface {
	read(context.Context, int64) (account, error)
	change(context.Context, int64, entry) error
	transact(context.Context, []int64, func(map[int64]account) error) error
}
type store struct {
	mu   sync.Mutex
	path string
	pool *pgxpool.Pool
	data map[int64]account
	// changed 在事务提交成功后调用，用于推送余额变动；失败或回滚不调用。
	changed func([]int64)
}

func newStore(ctx context.Context, path string, pool *pgxpool.Pool) (*store, error) {
	s := &store{path: path, pool: pool, data: map[int64]account{}}
	if pool != nil {
		// 表结构由迁移 0026 管理，运行时不隐式建表。
		return s, nil
	}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &s.data)
	}
	if s.data == nil {
		s.data = map[int64]account{}
	}
	return s, err
}
func (s *store) read(ctx context.Context, id int64) (account, error) {
	if err := ctx.Err(); err != nil {
		return account{}, err
	}
	if s.pool != nil {
		var b []byte
		err := s.pool.QueryRow(ctx, `SELECT data FROM wallet_accounts WHERE user_id=$1`, id).Scan(&b)
		if errors.Is(err, pgx.ErrNoRows) {
			return account{}, nil
		}
		if err != nil {
			return account{}, err
		}
		var a account
		err = json.Unmarshal(b, &a)
		return a, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.data[id]
	a.Entries = append([]entry(nil), a.Entries...)
	return a, nil
}
func appendEntry(a account, e entry) (account, bool, error) {
	for _, prior := range a.Entries {
		if prior.ID == e.ID {
			if prior.Delta != e.Delta || prior.Reason != e.Reason || prior.Actor != e.Actor || prior.Kind != e.Kind {
				return a, false, errConflict
			}
			return a, false, nil
		}
	}
	if e.Delta < 0 && available(a)+e.Delta < 0 {
		return a, false, errInsufficient
	}
	if a.Balance+e.Delta > 9000000000000000 {
		return a, false, errAmount
	}
	e.After = a.Balance + e.Delta
	a.Balance = e.After
	a.Entries = append(append([]entry(nil), a.Entries...), e)
	return a, true, nil
}
func (s *store) change(ctx context.Context, id int64, e entry) error {
	return s.transact(ctx, []int64{id}, func(data map[int64]account) error {
		a, _, err := appendEntry(data[id], e)
		if err == nil {
			data[id] = a
		}
		return err
	})
}

// transact 提交成功后才发出余额变动信号；信号只是提示，不参与事务。
func (s *store) transact(ctx context.Context, ids []int64, fn func(map[int64]account) error) error {
	if err := s.commit(ctx, ids, fn); err != nil {
		return err
	}
	if s.changed != nil {
		s.changed(ids)
	}
	return nil
}

// A transaction includes the code registry (account zero) and recipient balance.
// PostgreSQL takes a cross-process advisory lock; file mode publishes one atomic snapshot.
func (s *store) commit(ctx context.Context, ids []int64, fn func(map[int64]account) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	data := map[int64]account{}
	if s.pool != nil {
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(ctx)
		if _, err = tx.Exec(ctx, `SELECT pg_advisory_xact_lock(1400012026)`); err != nil {
			return err
		}
		for _, id := range ids {
			var b []byte
			err = tx.QueryRow(ctx, `SELECT data FROM wallet_accounts WHERE user_id=$1`, id).Scan(&b)
			if errors.Is(err, pgx.ErrNoRows) {
				data[id] = account{}
				continue
			}
			if err != nil {
				return err
			}
			var a account
			if err = json.Unmarshal(b, &a); err != nil {
				return err
			}
			data[id] = a
		}
		if err = fn(data); err != nil {
			return err
		}
		for _, id := range ids {
			b, err := json.Marshal(data[id])
			if err != nil {
				return err
			}
			if _, err = tx.Exec(ctx, `INSERT INTO wallet_accounts(user_id,data) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET data=EXCLUDED.data`, id, b); err != nil {
				return err
			}
		}
		return tx.Commit(ctx)
	}
	b, err := json.Marshal(s.data)
	if err != nil {
		return err
	}
	if err = json.Unmarshal(b, &data); err != nil {
		return err
	}
	if err = fn(data); err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	b, err = json.Marshal(data)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(s.path), ".wallet-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(b); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	if err = os.Rename(f.Name(), s.path); err != nil {
		return err
	}
	s.data = data
	return nil
}
