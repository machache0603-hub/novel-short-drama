package workflow

import "backend/internal/modules/workflow/app"

// Public workflow errors remain available from the facade package for callers that
// classify API failures without importing the application implementation.
var (
	ErrImageModelUnavailable = app.ErrImageModelUnavailable
	ErrInvalidImage          = app.ErrInvalidImage
	ErrInvalidGroups         = app.ErrInvalidGroups
	ErrNotFound              = app.ErrNotFound
	ErrInvalidGraph          = app.ErrInvalidGraph
	ErrRunNotFound           = app.ErrRunNotFound
	ErrAlreadyRun            = app.ErrAlreadyRun
	ErrEmptyName             = app.ErrEmptyName
	ErrInvalidAssist         = app.ErrInvalidAssist
	ErrEmptyFlow             = app.ErrEmptyFlow
	ErrInvalidModel          = app.ErrInvalidModel
	ErrModelNotFound         = app.ErrModelNotFound
	ErrInvalidTemplate       = app.ErrInvalidTemplate
	ErrTemplateNotFound      = app.ErrTemplateNotFound
	ErrNodeNotFound          = app.ErrNodeNotFound
	ErrNoReusableRun         = app.ErrNoReusableRun
	ErrEmptyMemoryKey        = app.ErrEmptyMemoryKey
	ErrUnauthorized          = app.ErrUnauthorized
	ErrInvalidVideoModel     = app.ErrInvalidVideoModel
	ErrVideoModelNotFound    = app.ErrVideoModelNotFound
	ErrInvalidPorts          = app.ErrInvalidPorts
	ErrVideoModelRequired    = app.ErrVideoModelRequired
)
