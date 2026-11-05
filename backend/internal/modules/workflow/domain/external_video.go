package domain

import (
	"context"
	"encoding/json"
)

// ExternalVideoRequest is independent of provider wire formats and workflow nodes.
// TaskID is assigned by the public API before admission and is the billing identity.
type ExternalVideoRequest struct {
	TaskID, Model, Prompt, Resolution, AspectRatio, Mode, CameraMovement string
	Duration                                                             int
	GenerateAudio                                                        *bool
	Media                                                                []ExternalVideoMedia
}

type ExternalVideoMedia struct {
	Type, URL, FileID string
}

type ExternalVideoRoute struct {
	Ref, Name, Model string
	Capabilities     json.RawMessage
}

// Prepared holds a non-serializable accepted route snapshot. Release must be called
// when a persisted task cannot be started; Run releases its own admission.
type ExternalVideoPrepared struct {
	Run     func(context.Context, func(string)) (ExternalVideoResult, error)
	Release func()
}

type ExternalVideoResult struct {
	AssetID, Mime, Name string
}

// ExternalVideoError contains deliberately public-safe text. Unclassified
// storage/driver errors remain private and are logged by workflow usage records.
type ExternalVideoError struct {
	Code, Message string
	Status        int
}

func (e *ExternalVideoError) Error() string { return e.Message }
