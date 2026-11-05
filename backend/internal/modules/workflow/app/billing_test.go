package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/meter"
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

type billingCompletion struct {
	id     string
	failed bool
}

type recordingBilling struct {
	mu             sync.Mutex
	begun          string
	userID         int64
	observed       int
	refundAttempts int
	refundErrors   int
	beginError     error
	refundUsage    meter.Usage
	completed      chan billingCompletion
}

func (b *recordingBilling) Begin(_ context.Context, userID int64, id, _ string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.begun, b.userID = id, userID
	return b.beginError
}
func (b *recordingBilling) BeginQuoted(ctx context.Context, userID int64, id, label string, _ meter.Usage) error {
	return b.Begin(ctx, userID, id, label)
}
func (b *recordingBilling) Reserve(context.Context, int64, string, meter.Usage) error { return nil }
func (b *recordingBilling) ReserveUnknown(context.Context, int64, string, meter.Usage) error {
	return nil
}
func (b *recordingBilling) Observe(_ context.Context, _ int64, _ string, _ meter.Usage) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.observed++
	return nil
}
func (b *recordingBilling) Finish(ctx context.Context, userID int64, id string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if id != b.begun || userID != b.userID {
		return errors.New("结算用户或任务错误")
	}
	b.completed <- billingCompletion{id, false}
	return nil
}
func (b *recordingBilling) Refund(ctx context.Context, userID int64, id string) (meter.Usage, error) {
	if err := ctx.Err(); err != nil {
		return meter.Usage{}, err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.refundAttempts++
	if b.refundAttempts <= b.refundErrors {
		return meter.Usage{}, errors.New("临时写入失败")
	}
	if id != b.begun || userID != b.userID {
		return meter.Usage{}, errors.New("退款用户或任务错误")
	}
	b.completed <- billingCompletion{id, true}
	return b.refundUsage, nil
}

type billedTestGenerator struct {
	receipt *meter.Usage
	err     error
	cancel  context.CancelFunc
}

func (g billedTestGenerator) report(ctx context.Context) error {
	if g.receipt != nil {
		if err := meter.Observe(ctx, *g.receipt); err != nil {
			return err
		}
	}
	if g.cancel != nil {
		g.cancel()
		return ctx.Err()
	}
	return g.err
}
func (g billedTestGenerator) Name() string { return "计费测试" }
func (g billedTestGenerator) GenerateVideo(ctx context.Context, _ videoRequest) (mediaOutput, int, error) {
	return mediaOutput{Name: "test.mp4", Mime: "video/mp4", Data: []byte("video")}, 0, g.report(ctx)
}
func (g billedTestGenerator) Generate(ctx context.Context, _ imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	return imagegen.MediaDTO{Name: "test.png", Mime: "image/png", Data: []byte("image")}, g.report(ctx)
}

type failedBillingAssetSink struct{}

func (failedBillingAssetSink) SaveAsset(context.Context, string, string, []byte) (string, string, error) {
	return "", "", errors.New("资产保存失败")
}

func TestGenerationBillingFinalOutcome(t *testing.T) {
	for _, kind := range []string{"image", "video"} {
		for _, scenario := range []string{"success", "rejected", "download_failed", "asset_failed", "timeout"} {
			t.Run(kind+"/"+scenario, func(t *testing.T) {
				s := newTestService(t)
				ctx := testWorkflowContext()
				failed := scenario != "success"
				b := &recordingBilling{completed: make(chan billingCompletion, 8), refundUsage: meter.Usage{Status: "refunded", ActualCost: "0.000000", RefundedCost: "1.200000", Settled: true}}
				s.billing = b
				g := billedTestGenerator{receipt: &meter.Usage{TaskID: "upstream", Status: "succeeded", ActualCost: "1.2", Settled: true}}
				if scenario == "rejected" {
					g.receipt = nil
					g.err = errors.New("提交被拒绝")
					b.refundUsage.Status, b.refundUsage.RefundedCost = "not_billed", ""
				}
				if scenario == "download_failed" {
					g.err = errors.New("下载失败")
				}
				if scenario == "timeout" {
					g.err = context.DeadlineExceeded
				}
				s.assetSink = &versionAssetSink{}
				if scenario == "asset_failed" {
					s.assetSink = failedBillingAssetSink{}
				}
				var usage *meter.Usage
				if kind == "video" {
					s.resolveVideo = func(string) videoGenerator { return g }
					n := NodeDTO{ID: "vid", Role: roleVideo, Model: "mock", Input: "视频"}
					r := &liveRun{id: "run", ownerID: 1, states: map[string]*NodeRunDTO{n.ID: {}}, stateVersions: map[string]uint64{}}
					s.runNode(ctx, n, nil, map[string]NodeDTO{n.ID: n}, r, make(chan string, 1))
					state := r.snapshot().States[n.ID]
					if (state.Status == "failed") != failed {
						t.Fatal(state)
					}
					usage = state.Usage
				} else {
					s.routes = &routeRegistry{Groups: []modelRoute{{Name: "图片", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
					s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "test", Enabled: true, Models: []string{"gpt-image-2"}}}}
					s.imageFactory = func(string, string) (imagegen.Generator, error) { return g, nil }
					s.assets = &imageTestAssets{}
					detail, err := s.Create(ctx, "测试")
					if err != nil {
						t.Fatal(err)
					}
					n := NodeDTO{ID: "img", Role: roleImage, IO: true, Model: "managed-image:p:gpt-image-2", Input: "图片"}
					if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "测试", Nodes: []NodeDTO{n}}); err != nil {
						t.Fatal(err)
					}
					if err := s.GenerateImage(ctx, detail.Workflow.ID, n.ID); err != nil {
						t.Fatal(err)
					}
					for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
						result, err := s.ImageGeneration(ctx, detail.Workflow.ID, n.ID)
						if err != nil {
							t.Fatal(err)
						}
						if result.ImageGeneration != nil && result.ImageGeneration.Status != "running" {
							if (result.ImageGeneration.Status == "failed") != failed {
								t.Fatal(result.ImageGeneration)
							}
							usage = result.ImageGeneration.Usage
							break
						}
						time.Sleep(time.Millisecond)
					}
				}
				select {
				case done := <-b.completed:
					if done.failed != failed {
						t.Fatalf("错误的结算分支: %+v", done)
					}
				default:
					t.Fatal("没有完成扣费或退款")
				}
				if usage == nil {
					t.Fatal("没有费用状态")
				}
				if failed && (usage.Status != b.refundUsage.Status || usage.ActualCost != "0.000000" || usage.RefundedCost != b.refundUsage.RefundedCost) {
					t.Fatal(usage)
				}
				if !failed && usage.ActualCost != "1.2" {
					t.Fatal("成功费用被改写", usage)
				}
			})
		}
	}
}

func TestCanceledGenerationRefundRetriesWithLiveContext(t *testing.T) {
	s := newTestService(t)
	b := &recordingBilling{completed: make(chan billingCompletion, 1), refundErrors: 1, refundUsage: meter.Usage{Status: "refunded", Settled: true, ActualCost: "0", RefundedCost: "1"}}
	s.billing, s.assetSink = b, &versionAssetSink{}
	ctx, cancel := context.WithCancel(testWorkflowContext())
	defer cancel()
	s.resolveVideo = func(string) videoGenerator {
		return billedTestGenerator{cancel: cancel, receipt: &meter.Usage{Status: "succeeded", Settled: true, ActualCost: "1"}}
	}
	n := NodeDTO{ID: "vid", Role: roleVideo, Model: "mock", Input: "视频"}
	r := &liveRun{id: "run", ownerID: 1, states: map[string]*NodeRunDTO{n.ID: {}}, stateVersions: map[string]uint64{}}
	s.runNode(ctx, n, nil, map[string]NodeDTO{n.ID: n}, r, make(chan string, 1))
	if b.refundAttempts != 2 || r.states[n.ID].Usage.Status != "refunded" {
		t.Fatal("取消中断退款或未重试", b.refundAttempts, r.states[n.ID])
	}
}

func TestRefundWriteFailureDoesNotClaimRefunded(t *testing.T) {
	s := newTestService(t)
	b := &recordingBilling{begun: "job", userID: 1, refundErrors: 3}
	s.billing = b
	original := &meter.Usage{Status: "succeeded", ActualCost: "1.2", Settled: true}
	usage := s.finishGenerationBilling(context.Background(), 1, "job", original, true)
	if usage.Status != "退款待处理" || usage.RefundedCost != "" || usage.ActualCost != "1.2" || b.refundAttempts != 3 {
		t.Fatal("退款失败时错误地声明已退还", usage, b.refundAttempts)
	}
	if original.Status != "succeeded" {
		t.Fatal("修改了已发布的费用快照", original)
	}
}

func TestBillingRejectionDoesNotRefundOrSubmitGeneration(t *testing.T) {
	s := newTestService(t)
	b := &recordingBilling{beginError: errors.New("余额不足")}
	s.billing = b
	s.resolveVideo = func(string) videoGenerator {
		return billedTestGenerator{receipt: &meter.Usage{Status: "succeeded", Settled: true, ActualCost: "1"}}
	}
	n := NodeDTO{ID: "vid", Role: roleVideo, Model: "mock", Input: "视频"}
	r := &liveRun{id: "run", ownerID: 1, states: map[string]*NodeRunDTO{n.ID: {}}, stateVersions: map[string]uint64{}}
	s.runNode(testWorkflowContext(), n, nil, map[string]NodeDTO{n.ID: n}, r, make(chan string, 1))
	if b.observed != 0 || b.refundAttempts != 0 || r.states[n.ID].Usage != nil || r.states[n.ID].Status != "failed" {
		t.Fatal("余额不足仍发起生成或退款", r.states[n.ID])
	}
}

type failingBillingWorkflowStore struct {
	Repository
	all bool
}

func (r failingBillingWorkflowStore) Store(ctx context.Context, f workflowFile) error {
	for _, n := range f.Workflow.Nodes {
		if n.ImageGeneration != nil && (r.all || n.ImageGeneration.Status == "succeeded") {
			return errors.New("保存生成状态失败")
		}
	}
	return r.Repository.Store(ctx, f)
}

func TestImagePersistenceFailuresReleaseBilling(t *testing.T) {
	for _, beforeSubmission := range []bool{true, false} {
		t.Run(map[bool]string{true: "提交前保存失败", false: "结果保存失败"}[beforeSubmission], func(t *testing.T) {
			s, g := routeFixture(t)
			ctx := testWorkflowContext()
			s.assets, s.assetSink = &imageTestAssets{}, &versionAssetSink{}
			s.imageFactory = func(string, string) (imagegen.Generator, error) { return pricedImageGenerator{}, nil }
			b := &recordingBilling{completed: make(chan billingCompletion, 8), refundUsage: meter.Usage{Status: "not_billed", ActualCost: "0", Settled: true}}
			s.billing = b
			detail, err := s.Create(ctx, "测试")
			if err != nil {
				t.Fatal(err)
			}
			n := NodeDTO{ID: "img", Role: roleImage, IO: true, Model: "route-image:" + g.Model, Input: "图片"}
			if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "测试", Nodes: []NodeDTO{n}}); err != nil {
				t.Fatal(err)
			}
			s.repo = failingBillingWorkflowStore{Repository: s.repo, all: beforeSubmission}
			err = s.GenerateImage(ctx, detail.Workflow.ID, n.ID)
			if (err != nil) != beforeSubmission {
				t.Fatal(err)
			}
			for {
				select {
				case done := <-b.completed:
					if !done.failed {
						continue
					}
				case <-time.After(3 * time.Second):
					t.Fatal("持久化失败后余额未释放")
				}
				break
			}
			// 等待异步任务退出，避免测试清理与最后一次失败状态写入竞争。
			for deadline := time.Now().Add(time.Second); s.workflowImageJobRunning(1, detail.Workflow.ID) && time.Now().Before(deadline); {
				time.Sleep(time.Millisecond)
			}
		})
	}
}
