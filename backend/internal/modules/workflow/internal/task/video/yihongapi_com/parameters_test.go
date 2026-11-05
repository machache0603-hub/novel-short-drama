package yihong

import (
	"encoding/json"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
)

func TestDocumentedModelsAndRequestFields(t *testing.T) {
	cases := []struct {
		model, field, resolution               string
		duration, imageMax, audioMax, videoMax int
	}{
		{"seedance2.5 super", "seconds", "720p", 5, 30, 10, 10},
		{"seedance-2.5-Muse", "seconds", "720p", 30, 9, 0, 0},
		{"seedance-2.0-mini-Muse", "seconds", "720p", 15, 9, 0, 0},
		{"seedance2.5 cheap", "seconds", "720p", 15, 30, 0, 0},
		{"seedance2.0 pro", "seconds", "720p", 15, 9, 3, 0},
		{"seedance2.0-OvO", "seconds", "720p", 15, 9, 0, 0},
		{"seedance-2.0-mini-deal", "seconds", "480p", 10, 9, 3, 0},
		{"seedance2.0 fast max", "seconds", "720p", 15, 10, 0, 0},
		{"seedance2.5 max", "seconds", "480p", 15, 10, 0, 0},
		{"seedance-2.5-max", "duration", "720p", 30, 30, 0, 0},
		{"seedance-2.0-mini-super", "", "720p", 15, 3, 1, 0},
	}
	if len(Models) != len(cases) {
		t.Fatal("model catalog incomplete")
	}
	for _, c := range cases {
		t.Run(c.model, func(t *testing.T) {
			body, _, err := prepare(c.model, contract.VideoRequestDTO{Prompt: "日落"})
			if err != nil {
				t.Fatal(err)
			}
			raw, _ := json.Marshal(body)
			var wire map[string]any
			_ = json.Unmarshal(raw, &wire)
			if wire["model"] != c.model || wire["ratio"] != "16:9" || wire["prompt"] != "日落" {
				t.Fatalf("wrong wire request %s", raw)
			}
			if c.field == "" {
				if len(wire) != 3 {
					t.Fatalf("fixed-output model received undocumented fields: %s", raw)
				}
			} else if len(wire) != 5 || wire[c.field] != float64(c.duration) || wire["resolution"] != c.resolution {
				t.Fatalf("wrong duration/resolution fields: %s", raw)
			}
			modes := Modes(c.model)
			if modes[1].ImageMax != c.imageMax || modes[1].AudioMax != c.audioMax || modes[1].VideoMax != c.videoMax || modes[0].DurationDefault != c.duration {
				t.Fatalf("wrong capabilities %+v", modes)
			}
			refs := make([]contract.MediaInputDTO, c.imageMax+1)
			for i := range refs {
				refs[i].URL = "https://yihongapi.com/v1/uploads/ref.png"
			}
			_, _, err = prepare(c.model, contract.VideoRequestDTO{Prompt: "图1", Params: contract.VideoParamsDTO{Mode: "omni"}, Images: refs})
			if err == nil {
				t.Fatal("extra reference accepted")
			}
		})
	}
}

func TestStrictParameters(t *testing.T) {
	seed := int64(1)
	off := false
	for _, c := range []struct {
		model string
		p     contract.VideoParamsDTO
	}{
		{"seedance-2.5-Muse", contract.VideoParamsDTO{DurationSec: 20}},
		{"seedance-2.5-Muse", contract.VideoParamsDTO{AspectRatio: "1:1"}},
		{"seedance-2.0-mini-deal", contract.VideoParamsDTO{Resolution: "720p"}},
		{"seedance2.5 max", contract.VideoParamsDTO{DurationSec: 30}},
		{"seedance-2.5-max", contract.VideoParamsDTO{DurationSec: 15}},
		{"seedance2.5 cheap", contract.VideoParamsDTO{Seed: &seed}},
		{"seedance-2.5-Muse", contract.VideoParamsDTO{GenerateAudio: &off}},
		{"seedance2.0 pro", contract.VideoParamsDTO{Mode: "frames", FirstFrameAssetID: "a", LastFrameAssetID: "b"}},
		{"seedance2.5 super", contract.VideoParamsDTO{CameraMovement: "fixed"}},
		{"seedance-2.5-max", contract.VideoParamsDTO{CameraMovement: "pan"}},
		{"seedance2.5 cheap", contract.VideoParamsDTO{DurationSec: -1}},
		{"seedance-2.0-mini-super", contract.VideoParamsDTO{DurationSec: 10}},
		{"seedance-2.0-mini-super", contract.VideoParamsDTO{DurationSec: 30}},
		{"seedance-2.0-mini-super", contract.VideoParamsDTO{Resolution: "480p"}},
		{"seedance-2.0-mini-super", contract.VideoParamsDTO{AspectRatio: "1:1"}},
		{"seedance-2.0-mini-super", contract.VideoParamsDTO{Mode: "frames", FirstFrameAssetID: "a", LastFrameAssetID: "b"}},
		{"seedance-2.0-mini-super", contract.VideoParamsDTO{GenerateAudio: &off}},
	} {
		if _, _, err := prepare(c.model, contract.VideoRequestDTO{Prompt: "p", Params: c.p}); err == nil {
			t.Fatalf("accepted invalid %s %+v", c.model, c.p)
		}
	}
	for _, duration := range []int{5, 10, 15, 30} {
		if _, _, err := prepare("seedance-2.5-Muse", contract.VideoRequestDTO{Prompt: "p", Params: contract.VideoParamsDTO{DurationSec: duration}}); err != nil {
			t.Fatal(err)
		}
	}
	for _, model := range []string{"seedance2.0 fast max", "seedance2.5 max"} {
		body, _, err := prepare(model, contract.VideoRequestDTO{Prompt: "p", Params: contract.VideoParamsDTO{GenerateAudio: &off}})
		if err != nil || body.GenerateAudio == nil || *body.GenerateAudio {
			t.Fatal(body, err)
		}
	}
	if _, _, err := prepare("seedance-2.5-max", contract.VideoRequestDTO{Prompt: strings.Repeat("图", 6001)}); err == nil {
		t.Fatal("long prompt accepted")
	}
	body, _, err := prepare("seedance2.0-OvO", contract.VideoRequestDTO{Prompt: "【图片1】和【图片2】，保留 @Image3"})
	if err != nil || body.Prompt != "@Image1和@Image2，保留 @Image3" {
		t.Fatal(body, err)
	}
}

func TestUnsupportedMediaRejectedBeforeUpload(t *testing.T) {
	for _, req := range []contract.VideoRequestDTO{
		{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Audios: []contract.MediaInputDTO{{URL: "https://example.com/a.mp3"}}},
		{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Videos: []contract.MediaInputDTO{{URL: "https://example.com/a.mp4"}}},
		{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Images: []contract.MediaInputDTO{{URL: "http://127.0.0.1/a.png"}}},
		{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Images: []contract.MediaInputDTO{{URL: "data:image/png;base64,YQ=="}}},
		{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Images: []contract.MediaInputDTO{{Mime: "image/gif", Data: []byte("GIF")}}},
	} {
		if _, _, err := prepare("seedance-2.5-Muse", req); err == nil {
			t.Fatal("unsupported media accepted")
		}
	}
}
