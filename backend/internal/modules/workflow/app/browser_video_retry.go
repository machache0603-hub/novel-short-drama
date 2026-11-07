package app

import (
	"context"
	"regexp"
	"slices"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

type browserRetryKey struct{}

var browserNodeIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
var browserGenerationVersionPattern = regexp.MustCompile(`^[0-9]{1,20}$`)
var browserGenerationKeyPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

func validBrowserTarget(target *domain.BrowserVideoTarget) bool {
	return target != nil && browserCanvasURL.MatchString(target.CanvasURL) && browserNodeIDPattern.MatchString(target.NodeID) &&
		(target.GenerationVersion == "" || browserGenerationVersionPattern.MatchString(target.GenerationVersion)) &&
		(target.GenerationKey == "" || browserGenerationKeyPattern.MatchString(target.GenerationKey))
}

func browserReviewRetryable(j domain.BrowserVideoJob) bool {
	return j.Phase == "failed" && j.ErrorCode == "content_review" && j.SubmissionStarted &&
		validBrowserTarget(j.Target) && j.Target.CanvasURL == j.SessionURL && j.Target.GenerationKey != ""
}

// An explicit user action creates a new site attempt/history/billing record,
// but pins the original account, canvas and video node. Never revive the old run.
func (s *service) RetryBrowserVideo(ctx context.Context, workflowID, runID string) (string, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	if ctxutil.IsReadOnly(ctx) || s.browserVideos == nil {
		return "", ErrUnauthorized
	}
	unlock := s.lockWorkflow(ctx, workflowID)
	defer unlock()
	s.browserMu.Lock()
	owner, state, err := s.browserUserJobState(ctx, u.ID, runID)
	s.browserMu.Unlock()
	if err != nil {
		return "", err
	}
	i := browserJobIndex(state, runID, "")
	if i < 0 || state.Jobs[i].WorkflowID != workflowID || browserJobOwner(owner, state.Jobs[i]) != u.ID {
		return "", ErrRunNotFound
	}
	source := state.Jobs[i]
	if !source.Published || !browserReviewRetryable(source) {
		return "", browserError("原任务尚未确认审核不通过，或缺少可重试记录，请检查任务状态")
	}
	if source.RetriedBy != "" {
		// A duplicated click or lost HTTP reply returns the same attempt, even
		// after completion; another generation needs that attempt's own retry.
		return source.RetriedBy, nil
	}
	f, err := s.loadLatest(ctx, workflowID)
	if err != nil {
		return "", err
	}
	i = slices.IndexFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == source.NodeID })
	if i < 0 || f.Workflow.Nodes[i].Role != roleVideo {
		return "", ErrRunNotFound
	}
	device, _, ok := browserModel(f.Workflow.Nodes[i].Model)
	if !ok || source.Pool && device != browserPoolDevice || !source.Pool && device != source.DeviceID {
		return "", browserError("重试需要使用原账号连接，请恢复原模型连接后再试")
	}
	return s.startRunLocked(context.WithValue(ctx, browserRetryKey{}, source), workflowID, source.NodeID, runModeSingle)
}

func applyBrowserTarget(j *domain.BrowserVideoJob, event domain.BrowserVideoEvent) error {
	if event.Target == nil {
		return nil // old extensions remain compatible, without remote-node retry
	}
	t := *event.Target
	if !validBrowserTarget(&t) || j.SessionURL != "" && t.CanvasURL != j.SessionURL || event.SessionURL != "" && t.CanvasURL != event.SessionURL {
		return browserError("视频节点记录无效，请重新检查原任务页面")
	}
	if j.Target != nil && (t.CanvasURL != j.Target.CanvasURL || t.NodeID != j.Target.NodeID) {
		return browserError("视频节点与原任务不一致")
	}
	if j.Target != nil && t.GenerationVersion == "" {
		t.GenerationVersion = j.Target.GenerationVersion
	}
	if j.Target != nil && t.GenerationKey == "" {
		t.GenerationKey = j.Target.GenerationKey
	}
	// Preparation cannot silently move an explicit retry to another generation.
	if j.RetryOf != "" && !j.SubmissionStarted && j.Target != nil && t.GenerationKey != j.Target.GenerationKey {
		return browserError("原视频状态已变化，请检查后再试")
	}
	j.Target = &t
	return nil
}
