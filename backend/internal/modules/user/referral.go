package user

import (
	"context"
	"crypto/sha256"
	"fmt"
	"strconv"
	"strings"
)

// 邀请码仅用于归属识别，不是登录凭据。既有账号也有稳定的个人码。
func referralCode(id int64) string {
	value := strings.ToUpper(strconv.FormatInt(id, 36))
	sum := sha256.Sum256([]byte("dreamfactory-referral:" + value))
	return fmt.Sprintf("MJ-%s-%X", value, sum[:3])
}
func (s *service) resolveInviter(ctx context.Context, code string) (int64, error) {
	code = strings.ToUpper(strings.TrimSpace(code))
	if code == "" {
		return 0, nil
	}
	parts := strings.Split(code, "-")
	if len(parts) != 3 || len(code) > 40 {
		return 0, ErrInviteInvalid
	}
	id, err := strconv.ParseInt(parts[1], 36, 64)
	if err != nil || id <= 0 || referralCode(id) != code {
		return 0, ErrInviteInvalid
	}
	u, err := s.repo.UserByID(ctx, id)
	if err != nil || u.Status != "active" {
		return 0, ErrInviteInvalid
	}
	return id, nil
}
