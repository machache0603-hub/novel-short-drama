package user

import (
	"context"
	"errors"
	"testing"
)

func TestActiveAPIUserChecksSuspensionOnEveryCall(t *testing.T) {
	s := newTestService(t)
	r := register(t, s, "api-owner@example.com", "test-password-123")
	m := &Module{svc: s}
	ctx := context.Background()
	u, err := m.ActiveAPIUser(ctx, r.User.ID)
	if err != nil || u.ID != r.User.ID {
		t.Fatal(u, err)
	}
	if err := s.repo.UpdateRoleStatus(ctx, u.ID, "user", "disabled"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.ActiveAPIUser(ctx, u.ID); !errors.Is(err, ErrUnauthorized) {
		t.Fatal(err)
	}
	for _, id := range []int64{0, -1, 999999} {
		if _, err := m.ActiveAPIUser(ctx, id); !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("id %d: %v", id, err)
		}
	}
}
