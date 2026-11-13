package app

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
)

type poolTestBilling struct {
	mu            sync.Mutex
	quotes        map[string]meter.Usage
	owners        map[string]int64
	charged       map[string]meter.Usage
	refunded      map[string]bool
	reject        bool
	refundFailure bool
}

func (b *poolTestBilling) Begin(context.Context, int64, string, string) error {
	return fmt.Errorf("不能使用未报价扣费")
}
func (b *poolTestBilling) EnsureQuoted(_ context.Context, owner int64, id, _ string, q meter.Usage) (meter.Usage, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.reject {
		return meter.Usage{}, errs.Conflict(140002, "余额不足")
	}
	if old, ok := b.quotes[id]; ok {
		if b.owners[id] != owner || q.UnitPrice != old.UnitPrice {
			return meter.Usage{}, fmt.Errorf("报价变化")
		}
		return old, nil
	}
	b.quotes[id], b.owners[id] = q, owner
	return q, nil
}
func (b *poolTestBilling) Observe(_ context.Context, owner int64, id string, u meter.Usage) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.owners[id] != owner || b.refunded[id] {
		return fmt.Errorf("错误扣款")
	}
	b.charged[id] = u
	return nil
}
func (b *poolTestBilling) Finish(context.Context, int64, string) error { return nil }
func (b *poolTestBilling) Refund(_ context.Context, owner int64, id string) (meter.Usage, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.refundFailure {
		b.refundFailure = false
		return meter.Usage{}, fmt.Errorf("模拟账务保存失败")
	}
	if _, ok := b.quotes[id]; !ok {
		return meter.Usage{}, errs.NotFound(140010, "计费记录不存在")
	}
	if b.owners[id] != owner {
		return meter.Usage{}, fmt.Errorf("退款用户错误")
	}
	b.refunded[id] = true
	u := b.quotes[id]
	u.Settled, u.ActualCost, u.Status = true, "0", "not_billed"
	return u, nil
}

func poolFixture(t *testing.T, count, daily int) (*service, context.Context, []map[string]string, *poolTestBilling) {
	t.Helper()
	s := newTestService(t)
	s.browserVideos = repository.NewBrowserVideoStore(t.TempDir(), nil)
	b := &poolTestBilling{quotes: map[string]meter.Usage{}, owners: map[string]int64{}, charged: map[string]meter.Usage{}, refunded: map[string]bool{}}
	s.billing = b
	admin := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99, Role: "admin"})
	dto, err := s.SaveBrowserPool(admin, domain.BrowserPoolSettings{Enabled: true, Concurrency: 1, Prices: map[string]string{"seedance-2.0": "2", "seedance-2.0-fast": "0.5"}})
	if err != nil {
		t.Fatal(err)
	}
	tokens := []map[string]string{}
	for n := 0; n < count; n++ {
		id := randHex(12)
		token := "bv.pool." + id + "." + randHex(32)
		state, e := s.browserVideos.Load(admin, 0)
		if e != nil {
			t.Fatal(e)
		}
		state.Devices = append(state.Devices, domain.BrowserVideoDevice{ID: id, Name: fmt.Sprintf("账号%d", n), Hosted: true, HostProvisioned: true, TokenHash: browserHash(token), LastSeen: time.Now(), HostSession: domain.HostedSession{Status: "valid", CheckedAt: time.Now().UnixMilli()}, Pool: &domain.BrowserPoolAccount{DailyLimit: daily, Models: []string{"seedance-2.0-fast"}}})
		if e = s.saveBrowserState(admin, 0, state); e != nil {
			t.Fatal(e)
		}
		pair := map[string]string{"deviceId": id, "token": token, "scope": "pool"}
		dto, e = s.BrowserPool(admin)
		if e != nil {
			t.Fatal(e)
		}
		dto, e = s.SaveBrowserPoolAccount(admin, pair["deviceId"], domain.BrowserPoolAccountUpdate{Revision: dto.Revision, Name: fmt.Sprintf("账号%d", n), Enabled: true, DailyLimit: daily, Priority: n, Models: []string{"seedance-2.0-fast"}})
		if e != nil {
			t.Fatal(e)
		}
		tokens = append(tokens, pair)
	}
	return s, admin, tokens, b
}
func poolClaim(t *testing.T, s *service, token string) (*domain.BrowserVideoJob, context.Context) {
	t.Helper()
	job, err := s.ClaimBrowserVideo(context.Background(), token)
	if err != nil || job == nil {
		t.Fatalf("领取失败: %v %v", job, err)
	}
	return job, domain.WithBrowserAttempt(context.Background(), job.Attempt)
}
func poolEvent(t *testing.T, s *service, ctx context.Context, token, id, phase, code string) {
	t.Helper()
	event := domain.BrowserVideoEvent{Phase: phase, ErrorCode: code}
	if phase == "submitting" || phase == "accepted" {
		event.SessionURL = "https://www.doubao.com/chat/123"
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, event); err != nil {
		t.Fatal(err)
	}
}

func TestBrowserPoolIsolationAndPricingVisibility(t *testing.T) {
	s, admin, devices, _ := poolFixture(t, 1, 2)
	user := testWorkflowContext()
	if _, err := s.BrowserPool(user); err == nil {
		t.Fatal("普通用户读取管理员账号池")
	}
	if _, err := s.BrowserPoolPairing(user); err == nil {
		t.Fatal("普通用户配对网站账号")
	}
	if _, err := s.BrowserPool(ctxutil.WithReadOnly(admin, true)); err == nil {
		t.Fatal("只读代看管理账号池")
	}
	if own, err := s.BrowserDevices(user); err != nil || len(own) != 0 {
		t.Fatal(own, err)
	}
	models, err := s.browserModels(user)
	if err != nil || len(models) != 2 || models[1].Ref != "browser:pool:seedance-2.0-fast" || models[1].Price.Min != "0.5" || strings.Contains(models[1].Name, devices[0]["deviceId"]) {
		t.Fatal(models, err)
	}
	wf, id := browserWorkflow(t, s, user, "pool")
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if _, err = s.browserRun(other, wf, id); err == nil {
		t.Fatal("跨用户读池任务")
	}
	if err = s.stopBrowserVideo(other, wf, id); err == nil {
		t.Fatal("跨用户停止池任务")
	}
	job, worker := poolClaim(t, s, devices[0]["token"])
	if job.OwnerID != 0 || job.Billing != nil || job.UsageRecord != nil || !job.Pool {
		t.Fatal("工作端泄露账务或用户数据", job)
	}
	if err = s.UpdateBrowserVideo(context.Background(), devices[0]["token"], id, domain.BrowserVideoEvent{Phase: "submitting"}); err == nil {
		t.Fatal("缺少派发版本仍允许提交")
	}
	if _, _, _, err = s.BrowserReference(worker, devices[0]["token"], id, "其他资产"); err == nil {
		t.Fatal("读取未引用素材")
	}
	p, e := s.BrowserPairing(user)
	if e != nil {
		t.Fatal(e)
	}
	personal, e := s.BrowserPair(user, p.Code, "我的账号")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.UpdateBrowserCanvas(worker, personal["token"], domain.BrowserVideoCanvasUpdate{JobID: id, URL: "https://www.doubao.com/chat/456"}); e == nil {
		t.Fatal("个人连接修改网站池画布")
	}
}

func TestBrowserPoolRotationQuotaRestartAndNoDuplicateSubmission(t *testing.T) {
	s, admin, devices, b := poolFixture(t, 2, 1)
	user := testWorkflowContext()
	wf, id := browserWorkflow(t, s, user, "pool")
	wf2, id2 := browserWorkflow(t, s, user, "pool")
	run, err := s.RunStatus(user, wf2, id2)
	if err != nil || run.States["video"].Queue.Position != 2 {
		t.Fatal(run, err)
	}
	if j, e := s.ClaimBrowserVideo(context.Background(), devices[1]["token"]); e != nil || j != nil {
		t.Fatal("未按优先级分配", j, e)
	}
	_, ctx := poolClaim(t, s, devices[0]["token"])
	if j, e := s.ClaimBrowserVideo(context.Background(), devices[1]["token"]); e != nil || j != nil {
		t.Fatal("突破全池并发限制", j, e)
	}
	poolEvent(t, s, ctx, devices[0]["token"], id, "submitting", "")
	poolEvent(t, s, ctx, devices[0]["token"], id, "submitting", "")
	poolEvent(t, s, ctx, devices[0]["token"], id, "attention", "quota_exhausted")
	dto, _ := s.BrowserPool(admin)
	if dto.Accounts[0].Submitted != 1 {
		t.Fatal(dto)
	}
	st, _ := s.browserVideos.Load(user, 0)
	if st.Jobs[0].DeviceID != devices[0]["deviceId"] || st.Jobs[0].Phase != "attention" {
		t.Fatal("已提交任务自动换号")
	}
	if err = s.StopRun(user, wf, id); err != nil {
		t.Fatal(err)
	}
	if !b.refunded[id] {
		t.Fatal("停止未释放余额")
	}
	restarted := newTestService(t)
	restarted.browserVideos, restarted.repo, restarted.billing = s.browserVideos, s.repo, b
	j, ctx2 := poolClaim(t, restarted, devices[1]["token"])
	if j.ID != id2 {
		t.Fatal(j)
	}
	poolEvent(t, restarted, ctx2, devices[1]["token"], id2, "submitting", "")
	if err = restarted.StopRun(user, wf2, id2); err != nil {
		t.Fatal(err)
	}
	_, id3 := browserWorkflow(t, restarted, user, "pool")
	if j, e := restarted.ClaimBrowserVideo(context.Background(), devices[0]["token"]); e != nil || j != nil {
		t.Fatal("已用完仍领取", j, e)
	}
	state, _ := restarted.browserVideos.Load(user, 0)
	for i := range state.Devices {
		state.Devices[i].Pool.Day = "2000-01-01"
		state.Devices[i].Pool.BlockedUntil = time.Now().Add(-time.Hour).Format(time.RFC3339)
	}
	if err = restarted.browserVideos.Save(user, 0, state); err != nil {
		t.Fatal(err)
	}
	next, _ := poolClaim(t, restarted, devices[0]["token"])
	if next.ID != id3 {
		t.Fatal("隔日未恢复", next)
	}
}

func TestBrowserPoolPreSubmitFailureReassignsAndRejectsOldAttempt(t *testing.T) {
	s, admin, devices, b := poolFixture(t, 2, 2)
	wf, id := browserWorkflow(t, s, testWorkflowContext(), "pool")
	_, oldCtx := poolClaim(t, s, devices[0]["token"])
	poolEvent(t, s, oldCtx, devices[0]["token"], id, "attention", "quota_exhausted")
	j, newCtx := poolClaim(t, s, devices[1]["token"])
	if j.ID != id || j.SubmissionStarted || len(b.quotes) != 1 {
		t.Fatal(j, b.quotes)
	}
	if err := s.UpdateBrowserVideo(oldCtx, devices[0]["token"], id, domain.BrowserVideoEvent{Phase: "submitting"}); err == nil {
		t.Fatal("旧账号恢复已转移任务")
	}
	poolEvent(t, s, newCtx, devices[1]["token"], id, "attention", "login")
	if _, err := s.BrowserPoolAccountAction(admin, devices[0]["deviceId"], "resume"); err != nil {
		t.Fatal(err)
	}
	_, latestCtx := poolClaim(t, s, devices[0]["token"])
	if err := s.UpdateBrowserVideo(oldCtx, devices[0]["token"], id, domain.BrowserVideoEvent{Phase: "submitting"}); err == nil {
		t.Fatal("相同账号的旧派发版本被接受")
	}
	poolEvent(t, s, latestCtx, devices[0]["token"], id, "submitting", "")
	if err := s.StopRun(testWorkflowContext(), wf, id); err != nil {
		t.Fatal(err)
	}
}

type poolAssets struct {
	savedFor int64
	count    int
	image    []byte
}

func (a *poolAssets) SaveAsset(ctx context.Context, _, name string, _ []byte) (string, string, error) {
	u, _ := ctxutil.CurrentUser(ctx)
	a.savedFor = u.ID
	a.count++
	return "pool-result", name, nil
}
func (a *poolAssets) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	u, _ := ctxutil.CurrentUser(ctx)
	if u.ID != 1 || id != "owned" {
		return AssetFile{}, ErrUnauthorized
	}
	return AssetFile{Name: "参考.png", Mime: "image/png", Data: a.image}, nil
}

func TestBrowserPoolResultOwnerOriginalPriceAndIdempotentCharge(t *testing.T) {
	s, admin, devices, b := poolFixture(t, 1, 3)
	user := testWorkflowContext()
	sink := &poolAssets{image: videoReferenceImageFixture(t, "png")}
	s.assetSink, s.assets = sink, sink
	wf, id := browserWorkflow(t, s, user, "pool")
	st, _ := s.browserVideos.Load(user, 0)
	st.Jobs[0].References = []domain.BrowserVideoReference{{AssetID: "owned"}}
	if err := s.browserVideos.Save(user, 0, st); err != nil {
		t.Fatal(err)
	}
	_, ctx := poolClaim(t, s, devices[0]["token"])
	if _, _, _, err := s.BrowserReference(ctx, devices[0]["token"], id, "owned"); err != nil {
		t.Fatal("素材未使用任务所属用户", err)
	}
	dto, _ := s.BrowserPool(admin)
	dto.Prices["seedance-2.0-fast"] = "8"
	if _, err := s.SaveBrowserPool(admin, dto.BrowserPoolSettings); err != nil {
		t.Fatal(err)
	}
	for _, phase := range []string{"submitting", "accepted", "downloading"} {
		poolEvent(t, s, ctx, devices[0]["token"], id, phase, "")
	}
	mp4 := append([]byte{0, 0, 0, 24}, []byte("ftypisom00000000")...)
	for range 2 {
		if err := s.CompleteBrowserVideo(ctx, devices[0]["token"], id, mp4); err != nil {
			t.Fatal(err)
		}
	}
	if sink.savedFor != 1 || sink.count != 1 || len(b.charged) != 1 || b.charged[id].ActualCost != "0.5" {
		t.Fatal(sink, b.charged)
	}
	detail, err := s.Get(user, wf)
	if err != nil || len(detail.Workflow.Nodes[0].ResultHistory) != 1 || detail.LastRun.Status != "done" {
		t.Fatal(detail, err)
	}
	state, _ := s.browserVideos.Load(user, 0)
	j := state.Jobs[0]
	if j.UsageRecord.UserID != 1 || j.UsageRecord.ExecutionMode != "pool_browser" || !j.UsageRecord.WalletTracked || j.UsageRecord.Usage.ActualCost != "0.5" {
		t.Fatal(j.UsageRecord)
	}
}

func TestBrowserPoolPriceRequiredAndBalanceFailureCannotReachWorker(t *testing.T) {
	s, admin, devices, b := poolFixture(t, 1, 2)
	if _, err := s.SaveBrowserPool(admin, domain.BrowserPoolSettings{Enabled: true, Concurrency: 1}); err == nil {
		t.Fatal("缺少价格仍开放")
	}
	b.reject = true
	ctx := testWorkflowContext()
	detail, _ := s.Create(ctx, "余额测试")
	node := NodeDTO{ID: "v", Role: roleVideo, Model: "browser:pool:seedance-2.0-fast", Input: "营地风景"}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "余额测试", Nodes: []NodeDTO{node}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartRun(ctx, detail.Workflow.ID, "v", "single"); err == nil {
		t.Fatal("余额不足仍允许提交")
	}
	if j, err := s.ClaimBrowserVideo(context.Background(), devices[0]["token"]); err != nil || j != nil {
		t.Fatal("余额不足派给浏览器", j, err)
	}
	if active, err := s.browserActive(ctx, detail.Workflow.ID); err != nil || active {
		t.Fatal("失败未解除发送限制", active, err)
	}
}

func TestBrowserPoolCalendarIndependentOfSystemTimezone(t *testing.T) {
	before := time.Date(2026, 11, 7, 15, 59, 59, 0, time.UTC)
	after := before.Add(time.Second)
	day, next := poolCalendar(before)
	nextDay, _ := poolCalendar(after)
	if day != "2026-11-07" || nextDay != "2026-11-08" || !next.Equal(after) {
		t.Fatal(day, next, nextDay)
	}
}

func TestBrowserPoolConcurrentClaimsReserveOnlyOneJobPerAccount(t *testing.T) {
	s, admin, devices, _ := poolFixture(t, 3, 2)
	dto, _ := s.BrowserPool(admin)
	dto.Concurrency = 2
	if _, err := s.SaveBrowserPool(admin, dto.BrowserPoolSettings); err != nil {
		t.Fatal(err)
	}
	for range 4 {
		browserWorkflow(t, s, testWorkflowContext(), "pool")
	}
	var wg sync.WaitGroup
	for range 6 {
		for _, device := range devices {
			wg.Add(1)
			go func(token string) {
				defer wg.Done()
				if _, err := s.ClaimBrowserVideo(context.Background(), token); err != nil {
					t.Error(err)
				}
			}(device["token"])
		}
	}
	wg.Wait()
	state, err := s.browserVideos.Load(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	assigned := map[string]bool{}
	for _, job := range state.Jobs {
		if job.Phase == "queued" {
			continue
		}
		if assigned[job.DeviceID] || job.Attempt != 1 {
			t.Fatal("重复派发", job)
		}
		assigned[job.DeviceID] = true
	}
	if len(assigned) != 2 {
		t.Fatal("全池并发名额错误", assigned)
	}
}

func TestBrowserPoolRecoversLostBillingCheckpointAndRefundWithoutResubmission(t *testing.T) {
	s, _, devices, billing := poolFixture(t, 1, 2)
	user := testWorkflowContext()
	wf, id := browserWorkflow(t, s, user, "pool")
	state, _ := s.browserVideos.Load(user, 0)
	state.Jobs[0].Billing.Ready, state.Jobs[0].Billing.Usage = false, nil
	if err := s.browserVideos.Save(user, 0, state); err != nil {
		t.Fatal(err)
	}
	restarted := newTestService(t)
	restarted.browserVideos, restarted.repo, restarted.billing = s.browserVideos, s.repo, billing
	if err := restarted.repairBrowserPool(user); err != nil {
		t.Fatal(err)
	}
	if len(billing.quotes) != 1 {
		t.Fatal("恢复重复预扣")
	}
	job, _ := poolClaim(t, restarted, devices[0]["token"])
	if job.ID != id || job.Attempt != 1 {
		t.Fatal(job)
	}
	billing.refundFailure = true
	if err := restarted.StopRun(user, wf, id); err == nil {
		t.Fatal("账务失败仍发布终态")
	}
	if err := restarted.repairBrowserPool(user); err != nil {
		t.Fatal(err)
	}
	if err := restarted.repairBrowserPool(user); err != nil {
		t.Fatal(err)
	}
	state, _ = restarted.browserVideos.Load(user, 0)
	if !state.Jobs[0].Published || !state.Jobs[0].Billing.Finalized || !billing.refunded[id] || len(billing.charged) != 0 {
		t.Fatal(state.Jobs[0].Billing)
	}
	if job, err := restarted.ClaimBrowserVideo(context.Background(), devices[0]["token"]); err != nil || job != nil {
		t.Fatal("恢复重新派发了已停止任务", job, err)
	}
}
