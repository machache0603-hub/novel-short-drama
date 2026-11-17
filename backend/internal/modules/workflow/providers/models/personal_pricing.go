package models

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/rating"
	"fmt"
	"slices"
)

// PG 继续使用现有 settings JSONB；价格和执行约束是并列字段，不进入协议参数。
type userModelStoredSettings struct {
	ai.Settings
	ReferencePrice    *rating.Version      `json:"referencePrice,omitempty"`
	ExecutionSettings ai.ExecutionSettings `json:"executionSettings,omitempty"`
}

func applyPersonalPricing(u *UserModel, req domain.UserModelReq) error {
	if req.ClearReferencePrice {
		u.ReferencePrice = nil
	}
	if req.ExecutionSettings != nil {
		execution := ai.ExecutionSettings{MaxOutputTokens: req.ExecutionSettings.MaxOutputTokens, OutputTokenParameter: req.ExecutionSettings.OutputTokenParameter, SupportsTools: req.ExecutionSettings.SupportsTools}
		if err := execution.Validate(); err != nil {
			return fmt.Errorf("%w: %v", domain.ErrInvalidModel, err)
		}
		u.ExecutionSettings = execution
	}
	settings := u.Settings
	if req.Settings != nil {
		value, err := SettingsFromDTO(req.Settings)
		if err != nil {
			return err
		}
		settings = value
	}
	base, model := u.Base, u.Model
	if req.Base != "" {
		base = req.Base
	}
	if req.Model != "" {
		model = req.Model
	}
	protocol := ai.ResolveProtocol(ai.Endpoint{Base: base, Model: model, Settings: settings})
	if parameter := u.ExecutionSettings.OutputTokenParameter; parameter != "" && !slices.Contains(ai.OutputTokenParametersFor(protocol), parameter) {
		return fmt.Errorf("%w: 该协议不支持输出上限参数 %s", domain.ErrInvalidModel, parameter)
	}
	if req.ReferencePrice != nil {
		v := *req.ReferencePrice
		v.Subject, v.Scope, v.Kind = fmt.Sprintf("personal:%d:%s", u.OwnerID, u.ID), "personal_reference", "text"
		v.Legacy = false
		v.ID = "personal:" + rating.Fingerprint(v)
		o := rating.Offering{Subject: v.Subject, Scope: v.Scope, Kind: v.Kind, Metrics: []string{rating.InvocationCount, rating.InputTokens, rating.OutputTokens}}
		if err := rating.ValidateOffering(v, o); err != nil {
			return fmt.Errorf("%w: %v", domain.ErrInvalidModel, err)
		}
		u.ReferencePrice = &v
	}
	return nil
}
