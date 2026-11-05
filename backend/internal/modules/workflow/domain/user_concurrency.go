package domain

// Limit 为 0 时跟随全局默认；保留 Revision 防止恢复默认后旧页面覆盖。
type UserConcurrencyOverride struct {
	Limit    int   `json:"limit"`
	Revision int64 `json:"revision"`
}

func (s UserConcurrencyOverride) Validate() error {
	if s.Limit < 0 || s.Limit > 64 || s.Revision < 0 {
		return ErrInvalidConcurrency
	}
	return nil
}

type UserConcurrencyDTO struct {
	UserID int64 `json:"userId"`
	UserConcurrencyOverride
	DefaultLimit   int `json:"defaultLimit"`
	EffectiveLimit int `json:"effectiveLimit"`
}
