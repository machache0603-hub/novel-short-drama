package app

import "backend/internal/modules/workflow/domain"

var (
	ErrInvalidRunScope       = domain.ErrInvalidRunScope
	ErrImageModelUnavailable = domain.ErrImageModelUnavailable
	ErrInvalidImage          = domain.ErrInvalidImage
	ErrInvalidGroups         = domain.ErrInvalidGroups
	ErrNotFound              = domain.ErrNotFound
	ErrInvalidGraph          = domain.ErrInvalidGraph
	ErrRunNotFound           = domain.ErrRunNotFound
	ErrAlreadyRun            = domain.ErrAlreadyRun
	ErrEmptyName             = domain.ErrEmptyName
	ErrInvalidAssist         = domain.ErrInvalidAssist
	ErrEmptyFlow             = domain.ErrEmptyFlow
	ErrInvalidModel          = domain.ErrInvalidModel
	ErrModelNotFound         = domain.ErrModelNotFound
	ErrInvalidTemplate       = domain.ErrInvalidTemplate
	ErrTemplateNotFound      = domain.ErrTemplateNotFound
	ErrNodeNotFound          = domain.ErrNodeNotFound
	ErrNoReusableRun         = domain.ErrNoReusableRun
	ErrUnauthorized          = domain.ErrUnauthorized
	ErrInvalidVideoModel     = domain.ErrInvalidVideoModel
	ErrVideoModelNotFound    = domain.ErrVideoModelNotFound
	ErrInvalidPorts          = domain.ErrInvalidPorts
	ErrVideoModelRequired    = domain.ErrVideoModelRequired
)

func invalidVideoConfiguration(err error) error { return domain.InvalidVideoConfiguration(err) }
func invalidImageConfiguration(err error) error { return domain.InvalidImageConfiguration(err) }
func invalidModelPricing(err error) error       { return domain.InvalidModelPricing(err) }
