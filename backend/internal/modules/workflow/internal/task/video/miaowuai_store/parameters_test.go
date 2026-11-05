package miaowu

import (
	"context"
	"encoding/json"
	"slices"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
)

func TestAllModelContracts(t *testing.T) {
	for _, tc := range []struct {
		model                            string
		min, max, images, videos, audios int
		resolutions, ratios              []string
	}{
		{"dola-seedance-2.0-fast", 4, 15, 9, 0, 3, []string{"720p"}, []string{"1:1", "16:9", "9:16", "4:3", "3:4", "21:9"}},
		{"dola-seedance-2.5", 4, 30, 30, 0, 10, []string{"720p"}, []string{"1:1", "16:9", "9:16", "4:3", "3:4", "21:9"}},
		{"jimeng-seedance-2.5", 4, 30, 30, 0, 10, []string{"720p", "480p"}, []string{"16:9", "9:16", "4:3", "3:4", "21:9", "1:1"}},
		{"seedance-2.0", 4, 15, 9, 3, 3, []string{"720p", "1080p"}, []string{"1:1", "16:9", "9:16", "4:3", "3:4", "21:9"}},
		{"seedance-2.0-fast", 4, 15, 9, 0, 3, []string{"480p", "720p"}, []string{"1:1", "16:9", "9:16", "4:3", "3:4"}},
		{"seedance-2.0-mini", 4, 15, 9, 0, 3, []string{"480p", "720p"}, []string{"1:1", "16:9", "9:16", "4:3", "3:4"}},
		{"seedance-2.5", 4, 30, 30, 0, 10, []string{"480p", "720p"}, []string{"1:1", "16:9", "9:16", "4:3", "3:4"}},
		{"seedance-2.5-deal", 4, 29, 30, 0, 10, []string{"720p"}, []string{"16:9", "9:16", "4:3", "3:4", "1:1"}},
		{"seedance-2.5-pro", 5, 30, 30, 10, 10, []string{"720p"}, []string{"16:9", "9:16"}},
	} {
		t.Run(tc.model, func(t *testing.T) {
			modes := Modes(tc.model)
			if len(modes) != 2 || modes[0].ImageMax != 0 || modes[1].ImageMax != tc.images || modes[1].VideoMax != tc.videos || modes[1].AudioMax != tc.audios {
				t.Fatal(modes)
			}
			if !slices.Equal(modes[0].Resolutions, tc.resolutions) || !slices.Equal(modes[0].AspectRatios, tc.ratios) {
				t.Fatal(modes)
			}
			for _, seconds := range []int{tc.min, tc.max} {
				body, err := prepare(tc.model, contract.VideoRequestDTO{Prompt: "p", Params: contract.VideoParamsDTO{DurationSec: seconds}})
				if err != nil {
					t.Fatal(err)
				}
				raw, _ := json.Marshal(body)
				var fields map[string]any
				_ = json.Unmarshal(raw, &fields)
				if len(fields) != 5 || fields["seconds"] != float64(seconds) {
					t.Fatal(string(raw))
				}
			}
			for _, seconds := range []int{tc.min - 1, tc.max + 1} {
				if _, err := prepare(tc.model, contract.VideoRequestDTO{Prompt: "p", Params: contract.VideoParamsDTO{DurationSec: seconds}}); err == nil {
					t.Fatal("越界时长", seconds)
				}
			}
		})
	}
	if len(Models()) != 9 {
		t.Fatal(Models())
	}
}

func TestReferenceAndUnsupportedParameters(t *testing.T) {
	model := "seedance-2.0-mini"
	seed, off := int64(1), false
	for _, params := range []contract.VideoParamsDTO{{Mode: "frames"}, {Seed: &seed}, {GenerateAudio: &off}, {CameraMovement: "fixed"}, {FirstFrameAssetID: "asset"}, {Resolution: "1080p"}, {AspectRatio: "21:9"}} {
		if _, err := prepare(model, contract.VideoRequestDTO{Prompt: "p", Params: params}); err == nil {
			t.Fatal("接受了未支持参数", params)
		}
	}
	for _, item := range []contract.MediaInputDTO{{URL: "http://example.com/a.png"}, {URL: "https://127.0.0.1/a.png"}, {Data: []byte("image")}} {
		if _, err := prepare(model, contract.VideoRequestDTO{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Images: []contract.MediaInputDTO{item}}); err == nil {
			t.Fatal("接受了非法素材")
		}
	}
	refs := make([]contract.MediaInputDTO, 10)
	for i := range refs {
		refs[i].URL = "https://example.com/ref.png"
	}
	if _, err := prepare(model, contract.VideoRequestDTO{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Images: refs}); err == nil {
		t.Fatal("超过参考图上限")
	}
	if _, err := prepare(model, contract.VideoRequestDTO{Prompt: "p", Params: contract.VideoParamsDTO{Mode: "omni"}, Videos: refs[:1]}); err == nil {
		t.Fatal("mini 不支持视频")
	}
	for _, base := range []string{"http://api.miaowuai.store", "https://example.com", "https://api.miaowuai.store/v1/other"} {
		if New(base, "key", model).ValidateConfig(context.Background()) == nil {
			t.Fatal("地址错误未拦截")
		}
	}
}
