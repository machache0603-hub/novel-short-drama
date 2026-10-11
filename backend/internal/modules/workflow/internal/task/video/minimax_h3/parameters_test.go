package minimaxh3

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
)

func testImages(count int) []contract.MediaInputDTO {
	images := []contract.MediaInputDTO{}
	for i := 0; i < count; i++ {
		images = append(images, contract.MediaInputDTO{AssetID: fmt.Sprint(i), Name: "参考图", Mime: "image/png", Data: append([]byte("\x89PNG\r\n\x1a\n"), byte(i))})
	}
	return images
}

func TestOmniAllNineImagesAndCompleteParams(t *testing.T) {
	seed := int64(999999999999999)
	req := contract.VideoRequestDTO{Prompt: "让图片1的人物走入图片9的场景", Images: testImages(9), Params: contract.VideoParamsDTO{Mode: "omni", DurationSec: 10, Resolution: "1080p", AspectRatio: "1:1", Seed: &seed}}
	body, err := prepareRequest(req)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(body)
	var fields map[string]any
	if json.Unmarshal(data, &fields) != nil {
		t.Fatal("JSON 错误")
	}
	if len(fields) != 13 || fields["resolution"] != "1080p(1:1)" || fields["duration"] != float64(10) || fields["seed"] != float64(seed) {
		t.Fatalf("参数不完整: %v", fields)
	}
	for i := range 9 {
		value, ok := fields[fmt.Sprintf("ref_image_%d", i)].(string)
		if !ok || !strings.HasPrefix(value, "data:image/png;base64,") {
			t.Fatal("图片未按官方 Base64 格式发送")
		}
		got, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(value, "data:image/png;base64,"))
		if err != nil || !reflect.DeepEqual(got, req.Images[i].Data) {
			t.Fatalf("第 %d 张图片顺序/内容错误", i)
		}
	}
	req.Params.Seed = nil
	first, err := prepareRequest(req)
	if err != nil {
		t.Fatal(err)
	}
	second, err := prepareRequest(req)
	if err != nil {
		t.Fatal(err)
	}
	if first.Seed == nil || second.Seed == nil || *first.Seed == *second.Seed {
		t.Fatal("随机模式不应使用厂商固定默认种子")
	}
}

func TestFramesUseExplicitSlotsAndConfiguredDefault(t *testing.T) {
	req := contract.VideoRequestDTO{Prompt: "镜头从首帧过渡到尾帧", Images: testImages(3), Params: contract.VideoParamsDTO{FirstFrameAssetID: "2", LastFrameAssetID: "0", DurationSec: 15}}
	body, err := prepareRequest(req, FramesWorkflow)
	if err != nil {
		t.Fatal(err)
	}
	if body.FirstFrame != "data:image/png;base64,"+base64.StdEncoding.EncodeToString(req.Images[2].Data) || body.LastFrame != "data:image/png;base64,"+base64.StdEncoding.EncodeToString(req.Images[0].Data) || body.Seed != nil || body.RefImage0 != "" {
		t.Fatal("首尾帧槽位或参数混入错误")
	}
	for _, mode := range modes() {
		repo := &fakeRepository{states: []taskResult{{TaskID: "task-1", Status: "SUCCESS"}}}
		svc := testService(repo)
		req.Params.Mode = mode.ID
		req.Params.DurationSec = 5
		if mode.ID == "text" {
			req.Images = nil
		} else {
			req.Images = testImages(3)
		}
		if _, _, err := svc.GenerateVideo(context.Background(), req); err != nil {
			t.Fatal(err)
		}
		if repo.workflow != mode.Workflow || repo.submits != 1 {
			t.Fatal("系统文生模型切换模式未使用正确工作流或重复提交")
		}
	}
}

func TestReferenceFailuresBeforeAnySubmission(t *testing.T) {
	badSeed, zeroSeed := int64(1000000000000000), int64(0)
	for _, req := range []contract.VideoRequestDTO{
		{Prompt: "镜头", Params: contract.VideoParamsDTO{Mode: "unknown"}},
		{Prompt: "镜头", Params: contract.VideoParamsDTO{Mode: "omni"}},
		{Prompt: "镜头", Images: testImages(10), Params: contract.VideoParamsDTO{Mode: "omni"}},
		{Prompt: "镜头", Images: testImages(1), Params: contract.VideoParamsDTO{Mode: "omni", DurationSec: 11}},
		{Prompt: "镜头", Images: testImages(1), Params: contract.VideoParamsDTO{Mode: "omni", Seed: &badSeed}},
		{Prompt: "镜头", Images: testImages(1), Params: contract.VideoParamsDTO{Mode: "omni", Seed: &zeroSeed}},
		{Prompt: "镜头", Images: testImages(1), Params: contract.VideoParamsDTO{Mode: "frames"}},
		{Prompt: "镜头", Images: testImages(2), Params: contract.VideoParamsDTO{Mode: "frames", FirstFrameAssetID: "0", LastFrameAssetID: "absent"}},
		{Prompt: "镜头", Images: testImages(2), Params: contract.VideoParamsDTO{Mode: "frames", FirstFrameAssetID: "0", LastFrameAssetID: "1", Resolution: "1080p"}},
		{Prompt: "镜头", Images: []contract.MediaInputDTO{{Mime: "image/png", Data: []byte("<html>error</html>")}}, Params: contract.VideoParamsDTO{Mode: "omni"}},
		{Prompt: "镜头", Images: []contract.MediaInputDTO{{Mime: "image/png", Data: make([]byte, maxReferenceBytes+1)}}, Params: contract.VideoParamsDTO{Mode: "omni"}},
	} {
		repo := &fakeRepository{}
		if _, _, err := testService(repo).GenerateVideo(context.Background(), req); err == nil || repo.submits != 0 {
			t.Fatal("参数无效仍提交付费请求")
		}
	}
}

func TestReferenceHTTPPipeline(t *testing.T) {
	for _, mode := range []string{"omni", "frames"} {
		t.Run(mode, func(t *testing.T) {
			posts, polls, downloads := 0, 0, 0
			c := localClient(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodPost {
					posts++
					wantWorkflow := OmniWorkflow
					if mode == "frames" {
						wantWorkflow = FramesWorkflow
					}
					if r.URL.Path != apiPath+wantWorkflow || r.Header.Get("Authorization") != "test-token" {
						t.Error("工作流或系统 Token 传递错误")
					}
					var body map[string]any
					if json.NewDecoder(r.Body).Decode(&body) != nil {
						t.Fatal("JSON 错误")
					}
					field := "ref_image_0"
					if mode == "frames" {
						field = "first_frame"
					}
					if !strings.HasPrefix(fmt.Sprint(body[field]), "data:image/png;base64,") {
						t.Error("参考图未进入真实 HTTP 请求")
					}
					fmt.Fprint(w, `{"code":"Success","data":{"task_id":"ref-task","status":"QUEUED"}}`)
				} else if strings.HasPrefix(r.URL.Path, apiPath) {
					polls++
					fmt.Fprint(w, `{"code":"Success","data":{"task_id":"ref-task","status":"SUCCESS","results":["https://cdn.example.com/output"]}}`)
				} else {
					downloads++
					if r.Header.Get("Authorization") != "" {
						t.Error("密钥泄露给媒体服务")
					}
					w.Write(mp4Bytes())
				}
			})
			_, _, err := testService(c).GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "镜头", Images: testImages(2), Params: contract.VideoParamsDTO{Mode: mode, FirstFrameAssetID: "0", LastFrameAssetID: "1"}})
			if err != nil || posts != 1 || polls != 1 || downloads != 1 {
				t.Fatalf("参考图生成链路失败: %v, %d/%d/%d", err, posts, polls, downloads)
			}
		})
	}
}
