package user

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"backend/internal/database"
)

func (r *pgRepository) RegistrationSettings(ctx context.Context) (registrationSettingsEntity, error) {
	var settings registrationSettingsEntity
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx,
		`SELECT invite_enabled, invite_hash FROM registration_settings WHERE settings_key = 'default'`).
		Scan(&settings.InviteEnabled, &settings.InviteHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return registrationSettingsEntity{}, nil
	}
	if err != nil {
		return registrationSettingsEntity{}, fmt.Errorf("query registration settings: %w", err)
	}
	return settings, nil
}

func (r *pgRepository) SaveRegistrationSettings(ctx context.Context, enabled bool, inviteHash string) (registrationSettingsEntity, error) {
	var settings registrationSettingsEntity
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `
		INSERT INTO registration_settings (settings_key, invite_enabled, invite_hash)
		VALUES ('default', $1, $2)
		ON CONFLICT (settings_key) DO UPDATE SET
		invite_enabled = EXCLUDED.invite_enabled,
		invite_hash = CASE WHEN EXCLUDED.invite_hash = '' THEN registration_settings.invite_hash ELSE EXCLUDED.invite_hash END,
		updated_at = now()
		RETURNING invite_enabled, invite_hash`, enabled, inviteHash).
		Scan(&settings.InviteEnabled, &settings.InviteHash)
	if err != nil {
		return registrationSettingsEntity{}, fmt.Errorf("update registration settings: %w", err)
	}
	return settings, nil
}
