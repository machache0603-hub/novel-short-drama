package domain

import "backend/internal/pkg/errs"

type ConcurrencySettingsDTO struct {
	PerUser     int   `json:"perUser"`
	PerProvider int   `json:"perProvider"`
	Revision    int64 `json:"revision"`
}

var (
	ErrInvalidConcurrency  = errs.InvalidParam(60025, "并发上限必须为 1–64 的整数")
	ErrConcurrencyConflict = errs.Conflict(60026, "并发设置已被其他管理员修改，请重新加载后再保存")
)

func (s ConcurrencySettingsDTO) Validate() error {
	if s.PerUser < 1 || s.PerUser > 64 || s.PerProvider < 1 || s.PerProvider > 64 || s.Revision < 0 {
		return ErrInvalidConcurrency
	}
	return nil
}
