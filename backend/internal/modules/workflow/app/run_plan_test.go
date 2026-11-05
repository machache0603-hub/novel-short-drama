package app

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	workflowhttp "backend/internal/modules/workflow/http"
)

func TestRetainedRunStatesOnlyRequireConsumedUpstream(t *testing.T) {
	graph := WorkflowDTO{Nodes: []NodeDTO{
		{ID: "in", IO: true}, {ID: "video", Role: roleVideo}, {ID: "other", IO: true},
	}, Edges: []EdgeDTO{{From: "in", To: "video"}}}
	for _, tt := range []struct {
		name, from, mode string
		history          *RunDTO
		override         bool
		want             error
		retainedIDs      []string
	}{
		{name: "首次单跑根输入", from: "in", mode: "single", retainedIDs: []string{"video", "other"}},
		{name: "首次从根续跑", from: "in", mode: "downstream", retainedIDs: []string{"other"}},
		{name: "首次从根续跑旧模式", from: "in", retainedIDs: []string{"other"}},
		{name: "整体运行已移除", want: ErrInvalidRunScope},
		{name: "未知节点", from: "missing", mode: "single", want: ErrNodeNotFound},
		{name: "自动输入缺少上游", from: "video", mode: "single", want: ErrNoReusableRun},
		{name: "续跑缺少上游", from: "video", mode: "downstream", want: ErrNoReusableRun},
		{name: "旧覆盖输入仍需上游历史", from: "video", mode: "single", override: true, want: ErrNoReusableRun},
		{name: "上游完成即可无关任务无需完成", from: "video", mode: "single", history: &RunDTO{States: map[string]NodeRunDTO{"in": {Status: "done", Output: "输入"}}}, retainedIDs: []string{"in", "other"}},
		{name: "合法空输出也可复用", from: "video", mode: "single", history: &RunDTO{States: map[string]NodeRunDTO{"in": {Status: "done"}}}, retainedIDs: []string{"in", "other"}},
		{name: "上游失败不能吞掉输入", from: "video", mode: "single", history: &RunDTO{States: map[string]NodeRunDTO{"in": {Status: "failed", Output: "残缺结果"}}}, want: ErrNoReusableRun},
		{name: "上游摘要不能冒充全文", from: "video", mode: "single", history: &RunDTO{States: map[string]NodeRunDTO{"in": {Status: "done", Output: "摘要", OutputTruncated: true}}}, want: ErrNoReusableRun},
	} {
		t.Run(tt.name, func(t *testing.T) {
			wf := graph
			wf.Nodes = append([]NodeDTO{}, graph.Nodes...)
			if tt.override {
				wf.Nodes[1].InputMode = "override"
			}
			retained, err := retainedRunStates(workflowFile{Workflow: wf, LastRun: tt.history}, tt.from, tt.mode)
			if !errors.Is(err, tt.want) {
				t.Fatalf("边界校验错误: got %v, want %v", err, tt.want)
			}
			if err != nil {
				return
			}
			if len(retained) != len(tt.retainedIDs) {
				t.Fatalf("本次执行边界错误: %+v", retained)
			}
			for _, id := range tt.retainedIDs {
				if _, ok := retained[id]; !ok {
					t.Fatalf("不应执行 %s", id)
				}
			}
		})
	}
}

func TestRetainedRunStatesPreserveResultsWithoutRequiringSuccess(t *testing.T) {
	for _, status := range []string{"", "idle", "queued", "running", "failed", "done"} {
		t.Run(status, func(t *testing.T) {
			old := NodeRunDTO{Status: status, Output: "原输出", OutputAssetID: "as_old", OutputMime: "video/mp4", Error: "原错误", Tokens: 99}
			f := workflowFile{Workflow: WorkflowDTO{Nodes: []NodeDTO{{ID: "in"}, {ID: "video"}}, Edges: []EdgeDTO{{From: "in", To: "video"}}}, LastRun: &RunDTO{States: map[string]NodeRunDTO{"video": old}}}
			retained, err := retainedRunStates(f, "in", "single")
			if err != nil {
				t.Fatalf("下游状态 %s 不应阻挡输入任务: %v", status, err)
			}
			want := NodeRunDTO{Status: "idle"}
			if status == "done" || status == "failed" {
				want = old
			}
			if !reflect.DeepEqual(retained["video"], want) || !reflect.DeepEqual(f.LastRun.States["video"], old) {
				t.Fatal("结果丢失、状态伪造或历史被污染")
			}
		})
	}
}

func TestDownstreamRunRequiresOnlyExternalJoinInput(t *testing.T) {
	f := workflowFile{Workflow: WorkflowDTO{Nodes: []NodeDTO{{ID: "in"}, {ID: "join"}, {ID: "external"}, {ID: "unrelated"}}, Edges: []EdgeDTO{
		{From: "in", To: "join"}, {From: "external", To: "join"}, {From: "external", To: "join"},
	}}}
	if _, err := retainedRunStates(f, "in", "downstream"); !errors.Is(err, ErrNoReusableRun) {
		t.Fatalf("汇合任务不可忽略边界外的必要输入: %v", err)
	}
	f.LastRun = &RunDTO{States: map[string]NodeRunDTO{"external": {Status: "done", Output: "完整上游"}}}
	retained, err := retainedRunStates(f, "in", "downstream")
	if err != nil || len(retained) != 2 || retained["external"].Output != "完整上游" || retained["unrelated"].Status != "idle" {
		t.Fatalf("完整边界输入应可续跑，与独立节点是否完成无关: %+v %v", retained, err)
	}
}

func TestSingleInputRunsWithoutVideoHistoryOrConfiguration(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	var videoCalls atomic.Int32
	svc.resolveVideo = func(string) videoGenerator {
		videoCalls.Add(1)
		return unavailableVideoGenerator{err: ErrVideoModelNotFound}
	}
	detail, err := svc.Create(ctx, "独立运行输入")
	if err != nil {
		t.Fatal(err)
	}
	wfID := detail.Workflow.ID
	nodes := []NodeDTO{
		{ID: "in", Title: "输入", IO: true, Input: "生成泰迪跳舞视频", InputMode: "override"},
		{ID: "video", Title: "视频", Role: roleVideo},
		{ID: "other", Title: "无关任务", IO: true},
	}
	edges := []EdgeDTO{{From: "in", To: "video"}}
	for _, input := range []string{"生成泰迪跳舞视频", "修改后的输入"} {
		nodes[0].Input = input
		if err := svc.Save(ctx, wfID, SaveReq{Name: "独立运行输入", Nodes: nodes, Edges: edges}); err != nil {
			t.Fatal(err)
		}
		rid, err := svc.StartRun(ctx, wfID, "in", "single")
		if err != nil {
			t.Fatalf("首次和后续单跑输入都不应要求视频输出: %v", err)
		}
		run := waitRunEnd(t, svc, wfID, rid)
		if run.Status != "done" || run.States["in"].Output != input || run.States["video"].Status != "idle" || run.States["other"].Status != "idle" {
			t.Fatalf("应仅运行输入，其他节点仍未运行: %+v", run.States)
		}
		for _, log := range run.Logs {
			if strings.Contains(log.Message, "全部任务完成") || strings.Contains(log.Message, "「视频」复用上次输出") {
				t.Fatalf("未执行视频不能显示为生成成功: %s", log.Message)
			}
		}
		loaded, err := svc.loadLatest(ctx, wfID)
		if err != nil || loaded.LastRun == nil || loaded.LastRun.States["in"].Output != input || loaded.LastRun.States["video"].Status != "idle" {
			t.Fatalf("单节点结果未正确持久化: %v", err)
		}
	}
	if videoCalls.Load() != 0 {
		t.Fatal("单跑输入不可预检或启动下游视频模型")
	}
	if _, err := svc.StartRun(ctx, wfID, "in", "downstream"); !errors.Is(err, ErrVideoModelRequired) {
		t.Fatalf("主动运行下游仍应校验未配置的视频模型: %v", err)
	}
}

func TestRunNodesSequentiallyWithoutWholeWorkflowHistory(t *testing.T) {
	for _, mode := range []string{"single", "downstream"} {
		t.Run(mode, func(t *testing.T) {
			ctx := testWorkflowContext()
			svc := newTestService(t)
			detail, _ := svc.Create(ctx, "按需运行")
			nodes := []NodeDTO{
				{ID: "in", Title: "输入", IO: true, Input: "上游正文"},
				{ID: "current", Title: "当前", IO: true},
				{ID: "out", Title: "输出", IO: true},
				{ID: "unrelated", IO: true},
			}
			edges := []EdgeDTO{{From: "in", To: "current"}, {From: "current", To: "out"}}
			if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "按需运行", Nodes: nodes, Edges: edges}); err != nil {
				t.Fatal(err)
			}
			for _, from := range []string{"in", "current"} {
				runMode := "single"
				if from == "current" {
					runMode = mode
				}
				rid, err := svc.StartRun(ctx, detail.Workflow.ID, from, runMode)
				if err != nil {
					t.Fatalf("无需全图历史也应能逐步执行: %v", err)
				}
				run := waitRunEnd(t, svc, detail.Workflow.ID, rid)
				if run.Status != "done" || !strings.Contains(run.States[from].Output, "上游正文") || run.States["unrelated"].Status != "idle" {
					t.Fatalf("本次任务未消费完整上游或意外执行独立分支: %+v", run.States)
				}
				wantOut := "idle"
				if from == "current" && mode == "downstream" {
					wantOut = "done"
				}
				if run.States["out"].Status != wantOut {
					t.Fatalf("下游执行边界错误: %+v", run.States["out"])
				}
			}
		})
	}
}

func TestSingleOverrideCannotBypassFailedUpstream(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "覆盖输入独立运行")
	nodes := []NodeDTO{{ID: "up", IO: true}, {ID: "current", IO: true, InputMode: "override", Input: "自己的输入"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "覆盖输入独立运行", Nodes: nodes, Edges: []EdgeDTO{{From: "up", To: "current"}}}); err != nil {
		t.Fatal(err)
	}
	f, err := svc.repo.Load(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.LastRun = &RunDTO{ID: "rn_failed_upstream", Status: "failed", States: map[string]NodeRunDTO{"up": {Status: "failed", Error: "历史失败", Output: "不可用的残缺输入"}}}
	if err := svc.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	_, err = svc.StartRun(ctx, detail.Workflow.ID, "current", "single")
	if !errors.Is(err, ErrNoReusableRun) {
		t.Fatalf("旧覆盖字段不能绕过上游输出校验: %v", err)
	}
}

func TestSingleInputKeepsExistingVideoAsset(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "保留旧视频")
	nodes := []NodeDTO{{ID: "in", IO: true, Input: "新输入"}, {ID: "video", Role: roleVideo}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "保留旧视频", Nodes: nodes, Edges: []EdgeDTO{{From: "in", To: "video"}}}); err != nil {
		t.Fatal(err)
	}
	f, err := svc.repo.Load(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	previous := NodeRunDTO{Status: "done", Output: "已有视频", OutputAssetID: "as_existing", OutputMime: "video/mp4", Tokens: 200, DurationMs: 9000}
	f.LastRun = &RunDTO{ID: "rn_existing_video", Status: "done", States: map[string]NodeRunDTO{"video": previous}}
	if err := svc.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{"done", "failed"} {
		previous.Status = status
		if status == "failed" {
			previous.Error = "视频生成失败"
		}
		f.LastRun.States["video"] = previous
		if err := svc.repo.Store(ctx, f); err != nil {
			t.Fatal(err)
		}
		// 覆盖画布按钮实际发送的接口请求，不只测试内部编排函数。
		request := httptest.NewRequest(http.MethodPost, "/api/workflows/"+detail.Workflow.ID+"/run", strings.NewReader(`{"from":"in","mode":"single"}`)).WithContext(ctx)
		request.SetPathValue("id", detail.Workflow.ID)
		response := httptest.NewRecorder()
		(workflowhttp.NewHandler(svc)).Run(response, request)
		var body struct {
			Code int `json:"code"`
			Data struct {
				RunID string `json:"runId"`
			} `json:"data"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || response.Code != http.StatusOK || body.Code != 0 || body.Data.RunID == "" {
			t.Fatalf("历史视频为 %s 时单跑输入接口应成功: %d %s", status, response.Code, response.Body)
		}
		run := waitRunEnd(t, svc, detail.Workflow.ID, body.Data.RunID)
		if run.Status != "done" || run.States["in"].Output != "新输入" || !reflect.DeepEqual(run.States["video"], previous) {
			t.Fatalf("单跑输入应完整保留视频状态及资产引用，不受视频未配置/失败影响: %+v", run.States)
		}
	}
}

func TestSingleRunDoesNotExpandThroughLegacyAutoOutput(t *testing.T) {
	f := workflowFile{Workflow: WorkflowDTO{Nodes: []NodeDTO{{ID: "text"}, {ID: "sink", AutoOutputFor: "text", Role: "input", IO: true}}, Edges: []EdgeDTO{{From: "text", To: "sink"}}}}
	retained, err := retainedRunStates(f, "text", "single")
	if err != nil || len(retained) != 1 || retained["sink"].Status != "idle" {
		t.Fatalf("single must stay single: %+v %v", retained, err)
	}
	retained, err = retainedRunStates(f, "text", "downstream")
	if err != nil || len(retained) != 0 {
		t.Fatalf("explicit edge must run downstream: %+v %v", retained, err)
	}
}

func TestMalformedNodeRunCannotFallBackToWholeWorkflow(t *testing.T) {
	svc := newTestService(t)
	mux := http.NewServeMux()
	workflowhttp.NewHandler(svc).RegisterRoutes(mux)
	for _, body := range []string{"", `{}`, `null`, `{"from":""}`, `{"from":"   "}`, `{"from":"","mode":"downstream"}`, `{"from":7,"mode":"single"}`, `{"from":"text","mode":"singel"}`, `{"mode":"single"}`, `{"from":"text"} {}`, `{"from":"text",`} {
		request := httptest.NewRequest(http.MethodPost, "/api/workflows/unknown/run", strings.NewReader(body)).WithContext(testWorkflowContext())
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, request)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("body %s: status %d, %s", body, response.Code, response.Body.String())
		}
	}
}

func TestStartRunRequiresExplicitScope(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, err := svc.Create(ctx, "明确范围")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "明确范围", Nodes: []NodeDTO{{ID: "in", IO: true, Input: "正文"}, {ID: "other", IO: true, Input: "无关正文"}}}); err != nil {
		t.Fatal(err)
	}
	for _, scope := range [][2]string{{"", ""}, {"", "downstream"}, {" ", "single"}, {"in", "all"}} {
		if id, err := svc.StartRun(ctx, detail.Workflow.ID, scope[0], scope[1]); id != "" || !errors.Is(err, ErrInvalidRunScope) {
			t.Fatalf("非法范围被接受: %q %v", id, err)
		}
	}
	if len(svc.runs) != 0 {
		t.Fatal("非法范围创建了运行任务")
	}
	run := runScopeToEnd(t, svc, detail.Workflow.ID, "in", "single")
	if run.States["in"].Status != "done" || run.States["other"].Status != "idle" {
		t.Fatalf("单跑范围异常: %+v", run.States)
	}
}
