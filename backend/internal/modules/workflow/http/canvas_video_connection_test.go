package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
)

type canvasConnectionRouteStub struct {
	canvasRouteStub
	actions []string
}

func (s *canvasConnectionRouteStub) control(token, action string) (domain.CanvasConnectionStatus, error) {
	if token != "cv.fixture" {
		return domain.CanvasConnectionStatus{}, errs.Forbidden(60047, "denied")
	}
	s.actions = append(s.actions, action)
	return domain.CanvasConnectionStatus{DeviceID: "own-device", State: "paused", PendingJobs: []domain.CanvasConnectionJob{}}, nil
}
func (s *canvasConnectionRouteStub) CanvasVideoConnection(_ context.Context, token string) (domain.CanvasConnectionStatus, error) {
	return s.control(token, "status")
}
func (s *canvasConnectionRouteStub) StopCanvasVideoConnection(_ context.Context, token string) (domain.CanvasConnectionStatus, error) {
	return s.control(token, "stop")
}
func (s *canvasConnectionRouteStub) StartCanvasVideoConnection(_ context.Context, token string) (domain.CanvasConnectionStatus, error) {
	return s.control(token, "start")
}
func (s *canvasConnectionRouteStub) DisconnectCanvasVideoConnection(_ context.Context, token string) (domain.CanvasConnectionStatus, error) {
	return s.control(token, "disconnect-self")
}
func (s *canvasConnectionRouteStub) DisconnectCanvasVideo(_ context.Context, device string, stop bool) (domain.CanvasConnectionStatus, error) {
	if device != "own-device" || !stop {
		return domain.CanvasConnectionStatus{}, errs.Forbidden(60047, "denied")
	}
	s.actions = append(s.actions, "disconnect-owner")
	return domain.CanvasConnectionStatus{DeviceID: device, State: "revoked", PendingJobs: []domain.CanvasConnectionJob{}}, nil
}

func TestCanvasConnectionControlRoutesAreClosedAndDeviceScoped(t *testing.T) {
	s := &canvasConnectionRouteStub{}
	mux := http.NewServeMux()
	h := NewHandler(s)
	h.RegisterCanvasVideoRoutes(mux)
	h.RegisterCanvasVideoWorkerRoutes(mux)
	request := func(method, path, body, token string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	if got := request("GET", "/api/canvas-video/connection", "", "wrong"); got.Code != 403 {
		t.Fatal(got.Code, got.Body.String())
	}
	if got := request("GET", "/api/canvas-video/connection", "", "cv.fixture"); got.Code != 200 || !strings.Contains(got.Body.String(), `"deviceId":"own-device"`) {
		t.Fatal(got.Code, got.Body.String())
	}
	for _, action := range []string{"stop", "start", "disconnect"} {
		before := len(s.actions)
		if got := request("POST", "/api/canvas-video/connection/"+action, `{"deviceId":"other"}`, "cv.fixture"); got.Code != 400 || len(s.actions) != before {
			t.Fatal("worker accepted foreign device selector", got.Code)
		}
		if got := request("POST", "/api/canvas-video/connection/"+action, `{}`, "cv.fixture"); got.Code != 200 {
			t.Fatal(action, got.Code, got.Body.String())
		}
	}
	if got := request("POST", "/api/workflows/canvas-video/devices/own-device/disconnect", `{"stopTasks":true,"cookie":"forbidden"}`, ""); got.Code != 400 {
		t.Fatal(got.Code)
	}
	if got := request("POST", "/api/workflows/canvas-video/devices/own-device/disconnect", `{"stopTasks":true}`, ""); got.Code != 200 || !strings.Contains(got.Body.String(), `"state":"revoked"`) {
		t.Fatal(got.Code, got.Body.String())
	}
	wanted := []string{"status", "stop", "start", "disconnect-self", "disconnect-owner"}
	if len(s.actions) != len(wanted) {
		t.Fatal(s.actions)
	}
	for i, want := range wanted {
		if s.actions[i] != want {
			t.Fatal(s.actions)
		}
	}
	if s.events != 0 || s.uploads != 0 || s.referenceReads != 0 {
		t.Fatal("controls invoked a generation/material path")
	}
}
