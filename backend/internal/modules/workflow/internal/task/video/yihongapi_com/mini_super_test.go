package yihong

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
)

func TestMiniSuperRejectsUnsupportedReferencesBeforeNetwork(t *testing.T) {
	image := contract.MediaInputDTO{URL: "https://example.com/ref.png"}
	audio := contract.MediaInputDTO{URL: "https://example.com/ref.mp3"}
	for name, req := range map[string]contract.VideoRequestDTO{
		"audio without image": {Audios: []contract.MediaInputDTO{audio}},
		"too many audio":      {Images: []contract.MediaInputDTO{image}, Audios: []contract.MediaInputDTO{audio, audio}},
		"too many images":     {Images: []contract.MediaInputDTO{image, image, image, image}},
		"video unsupported":   {Images: []contract.MediaInputDTO{image}, Videos: []contract.MediaInputDTO{{URL: "https://example.com/ref.mp4"}}},
	} {
		t.Run(name, func(t *testing.T) {
			req.Prompt, req.Params.Mode = "test", "omni"
			s := setup(func(*http.Request) (*http.Response, error) {
				t.Fatal("invalid references reached upstream")
				return nil, nil
			})
			s.model = "seedance-2.0-mini-super"
			if _, _, err := s.GenerateVideo(context.Background(), req); err == nil {
				t.Fatal("invalid references accepted")
			}
		})
	}
}

func TestMiniSuperUploadsAllReferencesAndRecordsFixedDuration(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		model := "seedance-2.0-mini-super"
		counts := map[string]int{}
		s := setup(func(r *http.Request) (*http.Response, error) {
			counts[r.URL.Path]++
			if r.Header.Get("Authorization") != "Bearer sk-test-secret" {
				t.Fatal("missing server credential")
			}
			switch r.URL.Path {
			case "/v1/uploads":
				reader, err := r.MultipartReader()
				if err != nil {
					t.Fatal(err)
				}
				part, err := reader.NextPart()
				if err != nil {
					t.Fatal(err)
				}
				data, _ := io.ReadAll(part)
				if part.FormName() != "file" || string(data) != part.FileName() {
					t.Fatal("wrong reference upload")
				}
				return response(200, `{"url":"https://yihongapi.com/v1/uploads/`+part.FileName()+`"}`), nil
			case "/v1/videos":
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Fatal(err)
				}
				if len(body) != 5 || body["model"] != model || body["prompt"] != "test" || body["ratio"] != "9:16" {
					t.Fatal(body)
				}
				images, _ := body["image_urls"].([]any)
				audios, _ := body["audio_urls"].([]any)
				if len(images) != 3 || len(audios) != 1 || !strings.HasSuffix(audios[0].(string), "/ref.mp3") {
					t.Fatal(body)
				}
				for i, name := range []string{"a.png", "b.png", "c.png"} {
					if images[i] != "https://yihongapi.com/v1/uploads/"+name {
						t.Fatal("reference order changed", images)
					}
				}
				return response(202, `{"id":"task_mini","status":"queued"}`), nil
			case "/v1/videos/task_mini":
				return response(200, `{"id":"task_mini","status":"completed"}`), nil
			case "/v1/videos/task_mini/content":
				return response(200, "\x00\x00\x00\x18ftypisom"), nil
			}
			t.Fatal("unexpected endpoint", r.URL.Path)
			return nil, nil
		})
		s.model = model
		req := contract.VideoRequestDTO{Prompt: "test", Params: contract.VideoParamsDTO{Mode: "omni", AspectRatio: "9:16", Resolution: "720p"}}
		for _, name := range []string{"a.png", "b.png", "c.png"} {
			req.Images = append(req.Images, contract.MediaInputDTO{AssetID: name, Name: name, Mime: "image/png", Data: []byte(name)})
		}
		req.Audios = []contract.MediaInputDTO{{AssetID: "audio", Name: "ref.mp3", Mime: "audio/mpeg", Data: []byte("ref.mp3")}}
		var usage meter.Usage
		ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { usage = u; return nil })
		media, tokens, err := s.GenerateVideo(ctx, req)
		if err != nil || media.Mime != "video/mp4" || tokens != 0 {
			t.Fatal(media, tokens, err)
		}
		if counts["/v1/uploads"] != 4 || counts["/v1/videos"] != 1 || counts["/v1/videos/task_mini"] != 1 || counts["/v1/videos/task_mini/content"] != 1 {
			t.Fatal(counts)
		}
		if usage.DurationSec != 15 || usage.TaskID != "task_mini" || usage.Status != "succeeded" || usage.ActualCost != "" {
			t.Fatal(usage)
		}
	})
}
