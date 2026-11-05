package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"path/filepath"
	"testing"
)

func TestImageDeliveryCheckpointRoundTripAndUsageRestart(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	s, err := NewImageDeliveryStore(ctx, filepath.Join(root, "deliveries"), nil)
	if err != nil {
		t.Fatal(err)
	}
	r := domain.ImageDelivery{ID: "img_pending", OwnerID: 2, Source: domain.ImageDeliverySource{URL: "https://cdn.example.com/file?signature=original", Credential: "private"}}
	if err = s.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	loaded, err := NewImageDeliveryStore(ctx, filepath.Join(root, "deliveries"), nil)
	if err != nil {
		t.Fatal(err)
	}
	items, err := loaded.List(ctx)
	if err != nil || len(items) != 1 || items[0].Source != r.Source {
		t.Fatal("lost source on restart", err)
	}
	if err = s.Save(ctx, domain.ImageDelivery{ID: "../../secret", OwnerID: 1}); err == nil {
		t.Fatal("unsafe ID accepted")
	}
	usageRoot := filepath.Join(root, "usage")
	u, err := NewUsageStore(ctx, usageRoot, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"ur_delivery", "ur_generation"} {
		if err = u.Save(ctx, domain.UsageRecord{ID: id, UserID: 2, Status: "running"}); err != nil {
			t.Fatal(err)
		}
	}
	u, err = NewUsageStore(ctx, usageRoot, nil, "ur_delivery")
	if err != nil {
		t.Fatal(err)
	}
	retained, _ := u.Get(ctx, "ur_delivery")
	interrupted, _ := u.Get(ctx, "ur_generation")
	if retained.Status != "running" || retained.FinishedAt != "" || interrupted.Status != "interrupted" {
		t.Fatal("incorrect restart handling", retained.Status, interrupted.Status)
	}
	if err = loaded.Delete(ctx, r.ID); err != nil {
		t.Fatal(err)
	}
	items, err = loaded.List(ctx)
	if err != nil || len(items) != 0 {
		t.Fatal("checkpoint not cleared", err)
	}
}
