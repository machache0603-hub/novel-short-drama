package routes

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func admissionFixture(t *testing.T) (*Registry, Route) {
	t.Helper()
	r := &Registry{Path: filepath.Join(t.TempDir(), "routes.json")}
	g, err := r.Save(context.Background(), Route{Name: "Model group", Kind: "video", Model: "old-model", Enabled: true, Threshold: 5, Members: []Member{{Provider: "p", Priority: 1}}})
	if err != nil {
		t.Fatal(err)
	}
	return r, g
}
func TestAdmissionDisableDrainChangeAndPersistence(t *testing.T) {
	r, g := admissionFixture(t)
	ctx := context.Background()
	if err := r.Record(ctx, g, "p", true, false, "old failure"); err != nil {
		t.Fatal(err)
	}
	_, release, err := r.Admit(g.Kind, g.Model)
	if err != nil {
		t.Fatal(err)
	}
	g.Enabled = false
	g, err = r.Save(ctx, g)
	if err != nil {
		t.Fatal(err)
	}
	v := r.AdminView(g)
	if v.ActiveRequests != 1 || v.CanChangeModel || v.ChangeBlockedReason == "" {
		t.Fatal(v)
	}
	if _, _, err := r.Admit(g.Kind, g.Model); err == nil {
		t.Fatal("disabled route accepted work")
	}
	changed := g
	changed.Model = "new-model"
	if _, err := r.Save(ctx, changed); err == nil {
		t.Fatal("model changed while occupied")
	}
	if err := r.Delete(ctx, g.ID, g.Revision); err == nil {
		t.Fatal("occupied route deleted")
	}
	release()
	release()
	if v := r.AdminView(g); v.ActiveRequests != 0 || !v.CanChangeModel {
		t.Fatal(v)
	}
	changed.Enabled = true
	if _, err := r.Save(ctx, changed); err == nil {
		t.Fatal("model change enabled in same operation")
	}
	changed.Enabled = false
	changed, err = r.Save(ctx, changed)
	if err != nil {
		t.Fatal(err)
	}
	if changed.Enabled || changed.Model != "new-model" || changed.Members[0].Failures != 0 || changed.Members[0].LastError != "" {
		t.Fatal(changed)
	}
	if _, err := r.Save(ctx, g); err == nil {
		t.Fatal("stale page overwrote new model")
	}
	if err := r.Record(ctx, g, "p", true, false, "late old failure"); err != nil {
		t.Fatal(err)
	}
	if r.List()[0].Members[0].Failures != 0 {
		t.Fatal("old health reached replacement model")
	}
	b, err := os.ReadFile(r.Path)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"activeRequests", "canChangeModel", "changeBlockedReason"} {
		if strings.Contains(string(b), field) {
			t.Fatal("ephemeral status persisted", string(b))
		}
	}
	loaded := &Registry{Path: r.Path}
	if err := loaded.Load(ctx); err != nil {
		t.Fatal(err)
	}
	if got := loaded.AdminList(); len(got) != 1 || got[0].Enabled || !got[0].CanChangeModel || got[0].Model != "new-model" {
		t.Fatal(got)
	}
}
func TestAdmissionAtomicallyRacesDisableAndModelChange(t *testing.T) {
	for i := 0; i < 20; i++ {
		r, g := admissionFixture(t)
		start := make(chan struct{})
		var wg sync.WaitGroup
		var release func()
		var admissionErr, errorSave error
		wg.Add(2)
		go func() { defer wg.Done(); <-start; _, release, admissionErr = r.Admit(g.Kind, g.Model) }()
		go func() { defer wg.Done(); <-start; g.Enabled = false; _, errorSave = r.Save(context.Background(), g) }()
		close(start)
		wg.Wait()
		if errorSave != nil {
			t.Fatal(errorSave)
		}
		v := r.AdminList()[0]
		if admissionErr == nil {
			if v.ActiveRequests != 1 || v.CanChangeModel {
				t.Fatal(v)
			}
			release()
		} else if v.ActiveRequests != 0 || !v.CanChangeModel {
			t.Fatal(v)
		}
		if _, _, err := r.Admit(v.Kind, v.Model); err == nil {
			t.Fatal("request accepted after disable")
		}
		changed := v.Route
		changed.Model = "new-model"
		if _, err := r.Save(context.Background(), changed); err != nil {
			t.Fatal(err)
		}
		if _, _, err := r.Admit(g.Kind, g.Model); err == nil {
			t.Fatal("old reference accepted after change")
		}
	}
}
func TestAdmissionEnabledModelChangeAndTypeChangeRejected(t *testing.T) {
	r, g := admissionFixture(t)
	for _, enabled := range []bool{true, false} {
		changed := g
		changed.Enabled = enabled
		changed.Model = "new-model"
		if _, err := r.Save(context.Background(), changed); err == nil {
			t.Fatal("changed enabled group")
		}
	}
	g.Enabled = false
	g, err := r.Save(context.Background(), g)
	if err != nil {
		t.Fatal(err)
	}
	g.Kind = "text"
	if _, err := r.Save(context.Background(), g); err == nil {
		t.Fatal("changed task type")
	}
}
