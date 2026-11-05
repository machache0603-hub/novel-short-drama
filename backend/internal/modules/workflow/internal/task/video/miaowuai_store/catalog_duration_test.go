package miaowu

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
)

func doubaoCatalog(t *testing.T) contract.CatalogVideoModel {
	t.Helper()
	data, err := os.ReadFile("testdata/doubao-seedance-2.0-2026-11-02.json")
	if err != nil {
		t.Fatal(err)
	}
	var item catalogItem
	if err = json.Unmarshal(data, &item); err != nil {
		t.Fatal(err)
	}
	s := setup(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodGet || r.URL.Path != "/v1/dream/model_list" {
			t.Fatal(r.Method, r.URL)
		}
		return response(200, catalogResponse(item)), nil
	})
	entries, err := s.discover(context.Background())
	if err != nil || len(entries) != 1 || entries[0].Error != "" {
		t.Fatal(entries, err)
	}
	return entries[0]
}

func TestDoubaoSeedance20DiscreteDurationsAndRequest(t *testing.T) {
	entry := doubaoCatalog(t)
	if entry.Model != "doubao-seedance-2.0" || entry.PricingMode != "per_request" || entry.UnitPrice != "2.2" || !validCatalogModes(entry) {
		t.Fatal(entry)
	}
	if len(entry.Modes) != 2 || entry.Modes[1].ImageMax != 9 || entry.Modes[1].VideoMax != 0 || entry.Modes[1].AudioMax != 0 {
		t.Fatal(entry.Modes)
	}
	for _, mode := range entry.Modes {
		if !slices.Equal(mode.DurationOptions, []int{5, 10, 15}) || mode.DurationMin != 5 || mode.DurationMax != 15 || mode.DurationDefault != 5 || !slices.Equal(mode.Resolutions, []string{"720p"}) || !slices.Equal(mode.AspectRatios, []string{"16:9", "9:16"}) {
			t.Fatal(mode)
		}
	}
	g := NewWithCatalog("https://api.miaowuai.store", "test-secret-key", entry.Model, &entry)
	calls := 0
	g.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		var body submitRequest
		if r.Method != "POST" || r.URL.Path != "/v1/videos" || json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Fatal(r.Method, r.URL)
		}
		if body.Model != entry.Model || !slices.Contains([]int{5, 10, 15}, body.Seconds) || body.Resolution != "720p" || body.Ratio != "9:16" || len(body.Images) != 9 || len(body.Videos)+len(body.Audios) != 0 {
			t.Fatal(body)
		}
		return response(400, `{"error":"fixture ends after single submission"}`), nil
	})
	request := contract.VideoRequestDTO{Prompt: "test", Params: contract.VideoParamsDTO{Mode: "omni", Resolution: "720p", AspectRatio: "9:16"}}
	for range 9 {
		request.Images = append(request.Images, contract.MediaInputDTO{URL: "https://media.example.com/reference.png"})
	}
	for _, duration := range []int{0, 5, 10, 15} {
		request.Params.DurationSec = duration
		before := calls
		_, _, err := g.GenerateVideo(context.Background(), request)
		if err == nil || calls != before+1 {
			t.Fatal(duration, calls, err)
		}
	}
	for _, duration := range []int{-1, 1, 4, 6, 9, 11, 14, 16} {
		request.Params.DurationSec = duration
		before := calls
		_, _, err := g.GenerateVideo(context.Background(), request)
		if err == nil || calls != before || !strings.Contains(err.Error(), "5 10 15") {
			t.Fatal(duration, calls, err)
		}
	}
	request.Params.DurationSec = 5
	request.Images = append(request.Images, request.Images[0])
	before := calls
	if _, _, err := g.GenerateVideo(context.Background(), request); err == nil || calls != before {
		t.Fatal("accepted tenth image", err)
	}
	for _, params := range []contract.VideoParamsDTO{{DurationSec: 5, Resolution: "1080p"}, {DurationSec: 5, AspectRatio: "1:1"}} {
		if g.ValidateParams(context.Background(), params) == nil {
			t.Fatal("accepted unsupported parameters", params)
		}
	}
	entry.Modes[0].DurationOptions[0] = 6
	modes, _ := g.Modes()
	modes[0].DurationOptions[0] = 7
	if g.ValidateParams(context.Background(), contract.VideoParamsDTO{DurationSec: 5}) != nil || g.ValidateParams(context.Background(), contract.VideoParamsDTO{DurationSec: 6}) == nil {
		t.Fatal("catalog snapshot leaked")
	}
}

func TestCatalogDurationEnumsRejectAmbiguousValues(t *testing.T) {
	for _, raw := range []string{
		`null`, `{}`, `{"type":"string","enum":null}`, `{"type":"string","enum":[]}`,
		`{"type":"number","enum":[5,10]}`, `{"type":"string","enum":[5,10]}`,
		`{"type":"string","enum":["5","5"]}`, `{"type":"string","enum":["05"]}`,
		`{"type":"string","enum":["+5"]}`, `{"type":"string","enum":["5.0"]}`,
		`{"type":"string","enum":[" 5"]}`, `{"type":"string","enum":["0"]}`,
		`{"type":"string","enum":["601"]}`, `{"type":"string","enum":["-5"]}`,
		`{"type":"string","enum":["5"],"pattern":".*"}`,
		`{"type":"string","enum":["5"],"x-dream-integer-string-max":10}`,
	} {
		t.Run(raw, func(t *testing.T) {
			if _, _, _, err := catalogDurations([]byte(raw)); err == nil {
				t.Fatal("accepted", raw)
			}
		})
	}
	lo, hi, options, err := catalogDurations([]byte(`{"type":"string","enum":["15","5","10"]}`))
	if err != nil || lo != 5 || hi != 15 || !slices.Equal(options, []int{5, 10, 15}) {
		t.Fatal(lo, hi, options, err)
	}
	// A model with no 5-second option must select an actual advertised default.
	data, _ := os.ReadFile("testdata/doubao-seedance-2.0-2026-11-02.json")
	var item catalogItem
	if err := json.Unmarshal(data, &item); err != nil {
		t.Fatal(err)
	}
	var root map[string]any
	if err := json.Unmarshal(item.Schema, &root); err != nil {
		t.Fatal(err)
	}
	props := root["properties"].(map[string]any)["params"].(map[string]any)["properties"].(map[string]any)
	props["seconds"] = map[string]any{"type": "string", "enum": []string{"10", "3"}}
	raw, _ := json.Marshal(root)
	entry := contract.CatalogVideoModel{Model: item.ID}
	if err := parseCatalogSchema(&entry, raw); err != nil || entry.Modes[0].DurationDefault != 3 {
		t.Fatal(entry, err)
	}
	entry.Modes[0].DurationDefault = 5
	if validCatalogModes(entry) {
		t.Fatal("accepted default outside enum")
	}
	entry.Modes[0].DurationDefault = 3
	entry.Modes[0].DurationOptions = []int{3, 3, 10}
	if validCatalogModes(entry) {
		t.Fatal("accepted duplicate duration")
	}
	entry.Modes[0].DurationOptions = []int{3, 11}
	if validCatalogModes(entry) {
		t.Fatal("accepted enum outside range")
	}
}
