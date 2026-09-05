package user

import (
	"context"
	"fmt"
	"strings"

	"backend/internal/pkg/ctxutil"
)

func validInviteCode(code string) bool {
	if len(code) < 8 || len(code) > 64 {
		return false
	}
	for _, c := range code {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func (s *service) RegistrationOptions(ctx context.Context) (RegistrationOptionsDTO, error) {
	settings, err := s.repo.RegistrationSettings(ctx)
	if err != nil {
		return RegistrationOptionsDTO{}, fmt.Errorf("get registration options: %w", err)
	}
	return RegistrationOptionsDTO{InviteEnabled: settings.InviteEnabled}, nil
}

func registrationSettingsDTO(settings registrationSettingsEntity) RegistrationSettingsDTO {
	return RegistrationSettingsDTO{InviteEnabled: settings.InviteEnabled, HasInviteCode: settings.InviteHash != ""}
}

func (s *service) AdminRegistrationSettings(ctx context.Context) (RegistrationSettingsDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return RegistrationSettingsDTO{}, ErrForbidden
	}
	settings, err := s.repo.RegistrationSettings(ctx)
	if err != nil {
		return RegistrationSettingsDTO{}, fmt.Errorf("get admin registration settings: %w", err)
	}
	return registrationSettingsDTO(settings), nil
}

func (s *service) AdminUpdateRegistrationSettings(ctx context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return RegistrationSettingsDTO{}, ErrForbidden
	}
	code := strings.TrimSpace(req.InviteCode)
	if code != "" && !validInviteCode(code) {
		return RegistrationSettingsDTO{}, ErrInviteSettings
	}
	current, err := s.repo.RegistrationSettings(ctx)
	if err != nil {
		return RegistrationSettingsDTO{}, fmt.Errorf("read registration settings: %w", err)
	}
	if req.InviteEnabled && code == "" && current.InviteHash == "" {
		return RegistrationSettingsDTO{}, ErrInviteSettings
	}
	var hash string
	if code != "" {
		hash, err = hashPassword(code)
		if err != nil {
			return RegistrationSettingsDTO{}, fmt.Errorf("hash registration invite: %w", err)
		}
	}
	saved, err := s.repo.SaveRegistrationSettings(ctx, req.InviteEnabled, hash)
	if err != nil {
		return RegistrationSettingsDTO{}, fmt.Errorf("save registration settings: %w", err)
	}
	return registrationSettingsDTO(saved), nil
}

func (s *service) RegisterWithInvite(ctx context.Context, req InviteRegisterReq) (AuthResp, error) {
	settings, err := s.repo.RegistrationSettings(ctx)
	if err != nil {
		return AuthResp{}, fmt.Errorf("read invite registration settings: %w", err)
	}
	if !settings.InviteEnabled {
		return AuthResp{}, ErrInviteDisabled
	}
	phone := strings.TrimSpace(req.Phone)
	if !rePhone.MatchString(phone) {
		return AuthResp{}, ErrInvitePhone
	}
	if !validPassword(req.Password) {
		return AuthResp{}, ErrWeakPassword
	}
	code := strings.TrimSpace(req.InviteCode)
	if !validInviteCode(code) || !verifyPassword(settings.InviteHash, code) {
		return AuthResp{}, ErrInviteInvalid
	}
	hash, err := hashPassword(req.Password)
	if err != nil {
		return AuthResp{}, fmt.Errorf("hash invited user password: %w", err)
	}
	u, err := s.createUser(ctx, "phone", phone, hash, "user")
	if err != nil {
		return AuthResp{}, fmt.Errorf("register invited user: %w", err)
	}
	return s.issueSession(ctx, u, true)
}
