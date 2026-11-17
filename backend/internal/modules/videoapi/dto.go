// Package videoapi exposes a stable, authenticated video API over published model routes.
package videoapi

import (
	"context"
	"encoding/json"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/rating"
)

type Media struct {
	Type   string `json:"type"`
	URL    string `json:"url,omitempty"`
	FileID string `json:"file_id,omitempty"`
}

// Request contains the public contract only. TaskID is assigned by this module.
type Request struct {
	Model          string  `json:"model"`
	Prompt         string  `json:"prompt"`
	Duration       int     `json:"duration,omitempty"`
	Resolution     string  `json:"resolution,omitempty"`
	AspectRatio    string  `json:"aspect_ratio,omitempty"`
	Mode           string  `json:"mode,omitempty"`
	GenerateAudio  *bool   `json:"generate_audio,omitempty"`
	CameraMovement string  `json:"camera_movement,omitempty"`
	Media          []Media `json:"media,omitempty"`
	TaskID         string  `json:"-"`
}

type Route struct {
	PriceDescription *rating.Description `json:"priceDescription,omitempty"`
	Ref              string              `json:"ref"`
	Name             string              `json:"name"`
	Model            string              `json:"model"`
	Capabilities     json.RawMessage     `json:"capabilities,omitempty"`
}

type Result struct{ AssetID, Mime, Name string }
type Prepared struct {
	Billing         *rating.Settlement
	FrozenExecution json.RawMessage
	Run             func(context.Context, func(string)) (Result, error)
	Release         func()
}
type Engine interface {
	Routes(context.Context) ([]Route, error)
	Prepare(context.Context, string, Request) (Prepared, error)
}
type UserChecker interface {
	CheckUser(context.Context, int64) (ctxutil.User, error)
}
type Asset struct{ ID, Name, Mime string }
type Assets interface {
	Upload(context.Context, string, string, []byte) (Asset, error)
	File(context.Context, string) (Asset, []byte, error)
}

// Error is explicitly safe for public clients. Other errors are never exposed.
type Error struct {
	Code, Message string
	Status        int
}

func (e *Error) Error() string { return e.Message }

type Alias struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	RouteRef  string `json:"routeRef"`
	Enabled   bool   `json:"enabled"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}
type Key struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	UserID    int64  `json:"userId"`
	Prefix    string `json:"prefix"`
	CreatedAt string `json:"createdAt"`
	RevokedAt string `json:"revokedAt,omitempty"`
}
type keyRecord struct {
	Key
	Hash string `json:"hash"`
}
type TaskError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}
type Task struct {
	ID          string     `json:"id"`
	Object      string     `json:"object"`
	Model       string     `json:"model"`
	Status      string     `json:"status"`
	CreatedAt   int64      `json:"created_at"`
	CompletedAt int64      `json:"completed_at,omitempty"`
	ContentURL  string     `json:"content_url,omitempty"`
	Error       *TaskError `json:"error,omitempty"`
}
type taskRecord struct {
	Billing         *rating.Settlement `json:"billing,omitempty"`
	FrozenExecution json.RawMessage    `json:"frozenExecution,omitempty"`
	Task
	OwnerID       int64   `json:"ownerId"`
	KeyID         string  `json:"keyId"`
	Idempotency   string  `json:"idempotency"`
	RequestHash   string  `json:"requestHash"`
	RouteRef      string  `json:"routeRef"`
	Request       Request `json:"request"`
	Started       bool    `json:"started"`
	OutputAssetID string  `json:"outputAssetId,omitempty"`
	OutputMime    string  `json:"outputMime,omitempty"`
	OutputName    string  `json:"outputName,omitempty"`
}
