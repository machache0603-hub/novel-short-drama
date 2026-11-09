package domain

import "errors"

type ImageStateError struct{ Reason string }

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
