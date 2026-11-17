package ai

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type catalogRoundTrip func(*http.Request) (*http.Response, error)

func (f catalogRoundTrip) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }
func catalogReply(body string, status int) *http.Response {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}}
}

func TestCatalogProtocolsOnlyReadModels(t *testing.T) {
	for _, test := range []struct {
		name string
		ep   Endpoint
		auth string
		xkey string
	}{
		{"responses", Endpoint{Base: "https://relay.example/v1", Key: "fixture-key", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolResponses}}, "Bearer fixture-key", ""},
		{"chat", Endpoint{Base: "https://relay.example/custom/v1", Key: "fixture-key", Settings: Settings{Protocol: ProtocolChatCompletions}}, "Bearer fixture-key", ""},
		{"messages", Endpoint{Base: "https://api.anthropic.com", Key: "fixture-key", Settings: Settings{Protocol: ProtocolMessages}}, "", "fixture-key"},
		{"sub2api", Endpoint{Base: "https://relay.example/v1", Key: "fixture-key", Settings: Settings{Protocol: ProtocolMessages, Gateway: GatewaySub2API}}, "Bearer fixture-key", ""},
		{"newapi", Endpoint{Base: "https://relay.example/v1", Key: "fixture-key", Settings: Settings{Protocol: ProtocolMessages, Gateway: GatewayNewAPI}}, "", "fixture-key"},
		{"deepseek", Endpoint{Base: "https://api.deepseek.com/v1", Key: "fixture-key", Settings: Settings{Family: FamilyDeepSeek, Protocol: ProtocolChatCompletions}}, "Bearer fixture-key", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			calls := 0
			client := &http.Client{Transport: catalogRoundTrip(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.Method != "GET" || !strings.HasSuffix(req.URL.Path, "/v1/models") || req.Body != nil || req.Header.Get("Authorization") != test.auth || req.Header.Get("x-api-key") != test.xkey {
					t.Fatalf("unexpected catalog request: %s %s", req.Method, req.URL.Path)
				}
				if test.ep.Settings.Protocol == ProtocolMessages && (req.URL.Query().Get("limit") != "100" || req.Header.Get("anthropic-version") == "") {
					t.Fatal("Messages pagination/authentication headers missing")
				}
				return catalogReply(`{"data":[{"id":"alias-unlisted-in-code","display_name":"My alias"},{"id":"gpt-6.1-sol"},{"id":"gpt-6.1-sol"},{"id":""}]}`, 200), nil
			})}
			out, err := NewModelCatalog(client).List(context.Background(), test.ep)
			if err != nil || calls != 1 || out.Truncated || len(out.Models) != 2 || out.Models[0].ID != "alias-unlisted-in-code" {
				t.Fatal(out, err, calls)
			}
		})
	}
}

func TestCatalogPaginationAndRepeatedCursor(t *testing.T) {
	for _, protocol := range []Protocol{ProtocolMessages, ProtocolResponses} {
		t.Run(string(protocol), func(t *testing.T) {
			calls := 0
			client := &http.Client{Transport: catalogRoundTrip(func(req *http.Request) (*http.Response, error) {
				calls++
				if calls == 1 {
					return catalogReply(`{"data":[{"id":"z"},{"id":"b"}],"last_id":"b","has_more":true}`, 200), nil
				}
				key := "after"
				if protocol == ProtocolMessages {
					key = "after_id"
				}
				if req.URL.Query().Get(key) != "b" {
					t.Fatal("missing cursor", req.URL.RawQuery)
				}
				return catalogReply(`{"data":[{"id":"b"},{"id":"a"}],"has_more":false}`, 200), nil
			})}
			result, err := NewModelCatalog(client).List(context.Background(), Endpoint{Base: "https://relay.example/v1", Key: "key", Settings: Settings{Protocol: protocol}})
			if err != nil || calls != 2 || result.Truncated || len(result.Models) != 3 || result.Models[0].ID != "a" || result.Models[2].ID != "z" {
				t.Fatal(result, err, calls)
			}
		})
	}
	calls := 0
	client := &http.Client{Transport: catalogRoundTrip(func(req *http.Request) (*http.Response, error) {
		calls++
		return catalogReply(`{"data":[{"id":"same"}],"last_id":"same","has_more":true}`, 200), nil
	})}
	result, err := NewModelCatalog(client).List(context.Background(), Endpoint{Base: "https://relay.example/v1", Key: "key"})
	if err != nil || calls != 2 || !result.Truncated || result.Notice == "" || len(result.Models) != 1 {
		t.Fatal("repeated page silently treated as complete", result, err, calls)
	}
}

func TestCatalogErrorsNeverExposeKeyOrUpstreamBody(t *testing.T) {
	for _, test := range []struct {
		name string
		body string
		code int
	}{
		{"key rejected", "private-key-and-response", 401},
		{"unsupported", "private-key-and-response", 404},
		{"invalid JSON", "private-key-and-response", 200},
		{"not a model list", `{}`, 200},
		{"oversize", strings.Repeat("x", (2<<20)+1), 200},
	} {
		t.Run(test.name, func(t *testing.T) {
			client := &http.Client{Transport: catalogRoundTrip(func(*http.Request) (*http.Response, error) { return catalogReply(test.body, test.code), nil })}
			_, err := NewModelCatalog(client).List(context.Background(), Endpoint{Base: "https://relay.example/v1", Key: "private-key-and-response"})
			if err == nil || strings.Contains(err.Error(), "private-key-and-response") {
				t.Fatal("catalog error or privacy failure", err)
			}
		})
	}
}

func TestCatalogValidationAndCancellation(t *testing.T) {
	calls := 0
	client := &http.Client{Transport: catalogRoundTrip(func(req *http.Request) (*http.Response, error) {
		calls++
		return nil, req.Context().Err()
	})}
	catalog := NewModelCatalog(client)
	for _, base := range []string{"http://relay.example/v1", "https://key@relay.example/v1", "https://relay.example/v1?key=secret", "https://relay.example/v1#fragment"} {
		if _, err := catalog.List(context.Background(), Endpoint{Base: base, Key: "key"}); err == nil {
			t.Fatal("unsafe URL accepted", base)
		}
	}
	if calls != 0 {
		t.Fatal("invalid endpoint made an external request")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := catalog.List(ctx, Endpoint{Base: "https://relay.example/v1", Key: "key"}); !errors.Is(err, context.Canceled) {
		t.Fatal("cancellation not preserved", err)
	}
	if _, err := NewModelCatalog(nil).List(context.Background(), Endpoint{Base: "https://127.0.0.1/v1", Key: "key"}); err == nil {
		t.Fatal("default client allowed private network")
	}
}
