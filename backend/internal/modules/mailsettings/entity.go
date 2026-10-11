package mailsettings

import "backend/internal/pkg/mailer"

type settings struct {
	Enabled bool          `json:"enabled"`
	Config  mailer.Config `json:"config"`
}
