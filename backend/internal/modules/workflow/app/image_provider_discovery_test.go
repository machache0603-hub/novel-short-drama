package app

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type discoveryTransport func(*http.Request) (*http.Response, error)

func (f discoveryTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestDiscoverImageModels(t *testing.T) {
	client := &http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "https://example.com/v1/models" || r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatal("wrong request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"data":[{"id":"gpt-image-2"},{"id":"new-image-2.5"},{"id":"text-model"},{"id":"gpt-image-2"}]}`))}, nil
	})}
	models, e := discoverImageModels(context.Background(), client, "https://example.com", "secret", "xuetianai")
	if e != nil || len(models) != 3 || !models[0].Supported || models[1].Supported || models[2].Supported {
		t.Fatalf("%+v %v", models, e)
	}
}
func TestDiscoveryCredentialsStayOnSavedOrigin(t *testing.T) {
	r := &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://example.com/v1", Key: "secret"}}}
	base, key, e := r.discoveryCredentials("p", "https://example.com", "")
	if e != nil || base != "https://example.com" || key != "secret" {
		t.Fatal(e)
	}
	if _, _, e = r.discoveryCredentials("p", "https://other.example.com", ""); e == nil {
		t.Fatal("saved key sent to another origin")
	}
	if _, _, e = r.discoveryCredentials("", "https://127.0.0.1", "secret"); e == nil {
		t.Fatal("private base accepted")
	}
	if _, _, e = r.discoveryCredentials("", "https://example.com", ""); e == nil {
		t.Fatal("missing key accepted")
	}
}
