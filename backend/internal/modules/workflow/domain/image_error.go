package domain

import "errors"

type ImageStateError struct {
	Reason                       string
	NodeID, Stage                string
	HistoryCount                 int
	HasCurrent, CurrentInHistory bool
}

func (e *ImageStateError) Error() string { return ErrInvalidImage.Error() }
func (e *ImageStateError) Unwrap() error { return ErrInvalidImage }
func InvalidImage(reason string) error   { return &ImageStateError{Reason: reason} }
func ImageInternalReason(err error) string {
	var state *ImageStateError
	if errors.As(err, &state) {
		return state.Reason
	}
	return ""
}

// 诊断仅供管理员使用；Error/Unwrap 始终保留原 60023 和用户文案。
func ImageStateDiagnostic(err error) *ImageStateError {
	var state *ImageStateError
	if !errors.As(err, &state) {
		return nil
	}
	copy := *state
	return &copy
}

func ImageStateStage(err error, stage string) error {
	if state := ImageStateDiagnostic(err); state != nil {
		state.Stage = stage
		return state
	}
	return err
}
