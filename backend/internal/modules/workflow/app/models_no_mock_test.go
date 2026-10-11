package app

import (
	"context"
	"errors"
	"testing"
)

func TestTextModelsRejectSimulation(t *testing.T) {
	reg := &modelRegistry{Platforms: []PlatformAI{{Name: "Ready", Models: []string{"real"}, Key: "configured", Base: "https://example.com"}, {Name: "Empty", Models: []string{"real"}}}}
	for _, model := range reg.List() {
		if model.Ref == "mock" || model.Source == "builtin" {
			t.Fatal("simulation must not be selectable")
		}
	}
	for _, ref := range []string{"mock", "unknown", "platform:Ready:missing", "platform:Empty:real", "user:missing"} {
		output, tokens, err := reg.Resolve(ref).Generate(context.Background(), "", "test")
		if !errors.Is(err, ErrInvalidModel) || output != "" || tokens != 0 {
			t.Fatalf("%s must fail without output: %q %d %v", ref, output, tokens, err)
		}
	}
	empty := &modelRegistry{}
	if len(empty.List()) != 0 {
		t.Fatal("empty configuration must have no builtin model")
	}
	if _, _, err := empty.Resolve("").Generate(context.Background(), "", "test"); !errors.Is(err, ErrInvalidModel) {
		t.Fatal(err)
	}
}
