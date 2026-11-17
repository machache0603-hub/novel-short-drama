package app

import (
	"time"

	"backend/internal/modules/workflow/providers/ai"
	"net/http"
)

type AIProvider = ai.Provider
type imageInput = ai.ImageInput
type visionCapable = ai.VisionCapable
type mockProvider = ai.MockProvider
type openAIProvider = ai.OpenAIProvider
type anthropicProvider = ai.AnthropicProvider
type textSettings = ai.Settings
type textEndpoint = ai.Endpoint

func newTextEndpointProvider(ep textEndpoint) AIProvider {
	return ai.NewDefaultRegistry().ProviderOrUnavailable(ep)
}

func newHTTPProvider(apiBase, apiKey, model string) AIProvider {
	return ai.NewHTTPProvider(apiBase, apiKey, model)
}
func newUserHTTPProvider(apiBase, apiKey, model string) AIProvider {
	return ai.NewUserHTTPProvider(apiBase, apiKey, model)
}
func newOpenAIProvider(apiBase, apiKey, model string) AIProvider {
	return ai.NewOpenAIProvider(apiBase, apiKey, model)
}
func newAnthropicProvider(apiBase, apiKey, model string) *anthropicProvider {
	return ai.NewAnthropicProvider(apiBase, apiKey, model)
}

func publicOnlyHTTPClient(timeout time.Duration) *http.Client {
	return ai.PublicOnlyHTTPClient(timeout)
}
