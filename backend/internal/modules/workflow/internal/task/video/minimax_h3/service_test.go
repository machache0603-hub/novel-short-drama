package minimaxh3

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
)

type fakeRepository struct {
	workflow                        string
	states                          []taskResult
	submitErr, pollErr, downloadErr error
	submits, polls, downloads       int
	body                            submitRequest
	ctx                             context.Context
	cancel                          context.CancelFunc
}

func (r *fakeRepository) Submit(ctx context.Context, workflow string, req submitRequest) (taskResult, error) {
	r.workflow = workflow
	r.submits++
	r.body, r.ctx = req, ctx
	if r.cancel != nil {
		r.cancel()
	}
	return r.states[0], r.submitErr
}
func (r *fakeRepository) Poll(ctx context.Context, _ string) (taskResult, error) {
	r.polls++
	r.ctx = ctx
	return r.states[min(r.polls, len(r.states)-1)], r.pollErr
}
func (r *fakeRepository) Download(ctx context.Context, _ taskResult) (contract.VideoMediaDTO, error) {
	r.downloads++
	r.ctx = ctx
	return contract.VideoMediaDTO{Mime: "video/mp4", Data: []byte("video")}, r.downloadErr
}
func testService(repo repository) *service {
	return &service{repo: repo, workflow: TextWorkflow, pollInterval: time.Microsecond, timeout: time.Second}
}

func TestPrepareRequest(t *testing.T) {
	for _, tt := range []struct {
		name   string
		params contract.VideoParamsDTO
		want   submitRequest
	}{
		{"默认不覆盖厂商参数", contract.VideoParamsDTO{}, submitRequest{Prompt: "镜头"}},
		{"竖屏", contract.VideoParamsDTO{DurationSec: 1, Resolution: "480p", AspectRatio: "9:16"}, submitRequest{Prompt: "镜头", Duration: 1, Resolution: "480p竖"}},
		{"横屏", contract.VideoParamsDTO{DurationSec: 15, Resolution: "768p", AspectRatio: "16:9"}, submitRequest{Prompt: "镜头", Duration: 15, Resolution: "768p横"}},
		{"方形", contract.VideoParamsDTO{Resolution: "480p", AspectRatio: "1:1"}, submitRequest{Prompt: "镜头", Resolution: "480p(1:1)"}},
		{"仅方向", contract.VideoParamsDTO{AspectRatio: "16:9"}, submitRequest{Prompt: "镜头", Resolution: "768p横"}},
		{"仅分辨率", contract.VideoParamsDTO{Resolution: "480p"}, submitRequest{Prompt: "镜头", Resolution: "480p竖"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, err := prepareRequest(contract.VideoRequestDTO{Prompt: " 镜头 ", Params: tt.params})
			if err != nil || !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("%+v %v", got, err)
			}
		})
	}
	for _, req := range []contract.VideoRequestDTO{
		{}, {Prompt: strings.Repeat("字", 200001)},
		{Prompt: "镜头", Params: contract.VideoParamsDTO{DurationSec: -1}},
		{Prompt: "镜头", Params: contract.VideoParamsDTO{DurationSec: 16}},
		{Prompt: "镜头", Params: contract.VideoParamsDTO{Resolution: "720p"}},
		{Prompt: "镜头", Params: contract.VideoParamsDTO{AspectRatio: "4:3"}},
		{Prompt: "镜头", Images: []contract.MediaInputDTO{{Name: "图"}}},
		{Prompt: "镜头", Audios: []contract.MediaInputDTO{{Name: "音"}}},
	} {
		if _, err := prepareRequest(req); err == nil {
			t.Fatal("不支持的参数应在提交前拒绝")
		}
	}
}

func TestAsyncGeneration(t *testing.T) {
	for _, success := range []string{"SUCCESS", "completed"} {
		repo := &fakeRepository{states: []taskResult{{TaskID: "task-1", Status: "QUEUED"}, {TaskID: "task-1", Status: "RUNNING"}, {TaskID: "task-1", Status: success}}}
		media, tokens, err := testService(repo).GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "镜头"})
		if err != nil || media.Mime != "video/mp4" || tokens != 0 || repo.submits != 1 || repo.polls != 2 || repo.downloads != 1 {
			t.Fatalf("异步流程错误: %+v %v", repo, err)
		}
		if _, ok := repo.ctx.Deadline(); !ok {
			t.Fatal("缺少总时限")
		}
	}
}

func TestGenerationFailures(t *testing.T) {
	failure := errors.New("测试故障")
	for _, tt := range []struct {
		name      string
		repo      fakeRepository
		wantErr   error
		downloads int
	}{
		{"提交错误不重试", fakeRepository{states: []taskResult{{}}, submitErr: failure}, failure, 0},
		{"缺少任务ID", fakeRepository{states: []taskResult{{Status: "QUEUED"}}}, nil, 0},
		{"恶意任务ID", fakeRepository{states: []taskResult{{TaskID: "../token", Status: "QUEUED"}}}, nil, 0},
		{"任务失败", fakeRepository{states: []taskResult{{TaskID: "t-1", Status: "FAILED"}}}, nil, 0},
		{"任务取消", fakeRepository{states: []taskResult{{TaskID: "t-1", Status: "CANCELLED"}}}, nil, 0},
		{"未知状态", fakeRepository{states: []taskResult{{TaskID: "t-1", Status: "unexpected"}}}, nil, 0},
		{"轮询失败不重新提交", fakeRepository{states: []taskResult{{TaskID: "t-1", Status: "QUEUED"}}, pollErr: failure}, failure, 0},
		{"任务ID不匹配", fakeRepository{states: []taskResult{{TaskID: "t-1", Status: "QUEUED"}, {TaskID: "t-2", Status: "SUCCESS"}}}, nil, 0},
		{"下载失败", fakeRepository{states: []taskResult{{TaskID: "t-1", Status: "SUCCESS"}}, downloadErr: failure}, failure, 1},
	} {
		t.Run(tt.name, func(t *testing.T) {
			_, _, err := testService(&tt.repo).GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "镜头"})
			if err == nil || tt.wantErr != nil && !errors.Is(err, tt.wantErr) || tt.repo.submits != 1 || tt.repo.downloads != tt.downloads {
				t.Fatalf("错误链/调用次数错误: %v %+v", err, tt.repo)
			}
		})
	}
}

func TestCancellationAndTimeout(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	repo := &fakeRepository{states: []taskResult{{TaskID: "t-1", Status: "QUEUED"}}}
	if _, _, err := testService(repo).GenerateVideo(ctx, contract.VideoRequestDTO{Prompt: "镜头"}); !errors.Is(err, context.Canceled) || repo.submits != 0 {
		t.Fatalf("取消前仍提交: %v", err)
	}
	ctx, cancel = context.WithCancel(context.Background())
	defer cancel()
	repo.cancel = cancel
	if _, _, err := testService(repo).GenerateVideo(ctx, contract.VideoRequestDTO{Prompt: "镜头"}); !errors.Is(err, context.Canceled) || repo.polls != 0 {
		t.Fatalf("提交后取消无效: %v", err)
	}
	repo.cancel = nil
	svc := testService(repo)
	svc.timeout = time.Millisecond
	svc.pollInterval = time.Hour
	if _, _, err := svc.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "镜头"}); !errors.Is(err, context.DeadlineExceeded) || repo.downloads != 0 {
		t.Fatalf("未遵守总时限: %v", err)
	}
}

func TestConfigValidation(t *testing.T) {
	for _, tt := range []struct{ base, key, workflow string }{
		{"http://autodl.art", "key", TextWorkflow},
		{"https://127.0.0.1", "key", TextWorkflow},
		{"https://autodl.art/api/v1/comfyui", "key", TextWorkflow},
		{"https://autodl.art?token=secret", "key", TextWorkflow},
		{"https://autodl.art", "", TextWorkflow},
		{"https://autodl.art", "key\nsecret", TextWorkflow},
		{"https://autodl.art", "key", "minimax_h3_b99_002"},
	} {
		g := New(tt.base, tt.key, tt.workflow).(*service)
		if g.configErr == nil || g.repo != nil {
			t.Fatal("无效配置被接受")
		}
		if _, _, err := g.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "镜头"}); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatalf("配置错误或脱敏失败: %v", err)
		}
	}
	for _, base := range []string{"https://autodl.art", "https://autodl.art/api/v1/"} {
		g := New(base, "token", TextWorkflow).(*service)
		if g.configErr != nil || g.repo.(*client).base != "https://autodl.art" {
			t.Fatalf("地址规范化失败: %v", g.configErr)
		}
	}
}
