package app

import (
	"context"
	"regexp"
	"strings"
	"unicode/utf8"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

var defaultPresetIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
var defaultRatioPattern = regexp.MustCompile(`^\d{1,4}:\d{1,4}$`)
var defaultResolutionPattern = regexp.MustCompile(`^[0-9a-zA-Z.]{1,16}$`)

func validateTaskDefaults(d domain.TaskDefaultsDTO) error {
	if d.Revision < 0 || d.Revision >= 9007199254740991 || d.Items == nil || len(d.Items) > 6 {
		return domain.ErrInvalidTaskDefaults
	}
	total := 0
	for kind, item := range d.Items {
		if err := validateTaskDefault(kind, item); err != nil {
			return err
		}
		total += utf8.RuneCountInString(item.Prompt)
		if len(item.ImagePresets) > 20 || kind != "image" && len(item.ImagePresets) > 0 {
			return domain.ErrInvalidTaskDefaults
		}
		ids, names := map[string]bool{}, map[string]bool{}
		for _, preset := range item.ImagePresets {
			name := strings.TrimSpace(preset.Name)
			if !defaultPresetIDPattern.MatchString(preset.ID) || ids[preset.ID] || name == "" || utf8.RuneCountInString(preset.Name) > 50 || strings.ContainsAny(preset.Name, "\r\n\x00") || names[name] {
				return domain.ErrInvalidTaskDefaults
			}
			ids[preset.ID], names[name] = true, true
			if err := validateTaskDefault("image", domain.TaskDefaultDTO{Enabled: true, Title: preset.Title, Prompt: preset.Prompt, Model: preset.Model, Image: preset.Image}); err != nil {
				return err
			}
			total += utf8.RuneCountInString(preset.Prompt)
		}
	}
	if total > 500000 {
		return domain.ErrInvalidTaskDefaults
	}
	return nil
}

func validateTaskDefault(kind string, item domain.TaskDefaultDTO) error {
	switch kind {
	case "work", "universal", "image", "video", "input", "output":
	default:
		return domain.ErrInvalidTaskDefaults
	}
	if utf8.RuneCountInString(item.Title) > 100 || utf8.RuneCountInString(item.Prompt) > 50000 || len(item.Model) > 512 {
		return domain.ErrInvalidTaskDefaults
	}
	if strings.ContainsAny(item.Model, "\r\n\x00") || strings.ContainsRune(item.Prompt, 0) {
		return domain.ErrInvalidTaskDefaults
	}
	if (kind == "input" || kind == "output") && item.Model != "" {
		return domain.ErrInvalidTaskDefaults
	}
	if item.Image != nil {
		p := item.Image
		if kind != "image" || item.Model == "" || p.AspectRatio != "" && !defaultRatioPattern.MatchString(p.AspectRatio) {
			return domain.ErrInvalidTaskDefaults
		}
		switch p.Resolution {
		case "", "512", "0.5K", "1K", "2K", "4K", "8K":
		default:
			return domain.ErrInvalidTaskDefaults
		}
		switch p.Quality {
		case "", "auto", "low", "medium", "high", "xhigh", "max", "standard", "hd":
		default:
			return domain.ErrInvalidTaskDefaults
		}
	}
	if item.Video != nil {
		p := item.Video
		if kind != "video" || item.Model == "" || p.DurationSec < 0 || p.DurationSec > 86400 || p.Seed != nil && (*p.Seed < 1 || *p.Seed > 999999999999999) {
			return domain.ErrInvalidTaskDefaults
		}
		if p.AspectRatio != "" && p.AspectRatio != "adaptive" && !defaultRatioPattern.MatchString(p.AspectRatio) || p.Resolution != "" && !defaultResolutionPattern.MatchString(p.Resolution) {
			return domain.ErrInvalidTaskDefaults
		}
		switch p.Mode {
		case "", "text", "omni", "frames", "first":
		default:
			return domain.ErrInvalidTaskDefaults
		}
		switch p.CameraMovement {
		case "", "auto", "fixed":
		default:
			return domain.ErrInvalidTaskDefaults
		}
	}
	return nil
}

func (s *service) TaskDefaults(ctx context.Context) (domain.TaskDefaultsDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	return s.taskDefaults.Get(ctx, u.ID)
}

func (s *service) SaveTaskDefaults(ctx context.Context, next domain.TaskDefaultsDTO) (domain.TaskDefaultsDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return domain.TaskDefaultsDTO{}, errs.Forbidden(60031, "只读代看不能修改模板设置")
	}
	if err = validateTaskDefaults(next); err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	return s.taskDefaults.Save(ctx, u.ID, next)
}
