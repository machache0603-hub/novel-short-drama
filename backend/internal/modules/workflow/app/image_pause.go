package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"context"
	"errors"
	"fmt"
	"sync"
)

// A control covers both the initial call and its recovery handoff. The durable
// pause bit lives in the workflow, not in a checkpoint copied by an old worker.
// Network cancellation does not imply that the upstream cancelled or refunded.
type imageJobControl struct {
	operations sync.Mutex
	mu         sync.Mutex
	paused     bool
	workers    map[*imageWorker]struct{}
	idle       chan struct{}
}

type imageWorker struct{ cancel context.CancelFunc }

var errImageSubmissionCanvasChanged = errors.New("image submission no longer matches a running canvas generation")

func (s *service) imageControl(id string) *imageJobControl {
	c := &imageJobControl{workers: map[*imageWorker]struct{}{}, idle: make(chan struct{})}
	close(c.idle)
	actual, _ := s.imageControls.LoadOrStore(id, c)
	return actual.(*imageJobControl)
}

func (s *service) imagePaused(id string) bool {
	c := s.imageControl(id)
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.paused
}

func (s *service) beginImageWorker(parent context.Context, id string) (context.Context, func(), bool) {
	c := s.imageControl(id)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.paused || parent.Err() != nil {
		return nil, nil, false
	}
	ctx, cancel := context.WithCancel(parent)
	w := &imageWorker{cancel: cancel}
	if len(c.workers) == 0 {
		c.idle = make(chan struct{})
	}
	c.workers[w] = struct{}{}
	var once sync.Once
	return ctx, func() {
		once.Do(func() {
			cancel()
			c.mu.Lock()
			defer c.mu.Unlock()
			delete(c.workers, w)
			if len(c.workers) == 0 {
				close(c.idle)
			}
		})
	}, true
}

func (c *imageJobControl) pause() <-chan struct{} {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.paused = true
	for worker := range c.workers {
		worker.cancel()
	}
	return c.idle
}

func (c *imageJobControl) resume() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.workers) != 0 {
		return false
	}
	c.paused = false
	return true
}

// Called only after an exact request checkpoint is durable. Before this point
// a queued/synchronous request cannot safely be resumed after process restart.
func (s *service) markImagePausable(ctx context.Context, r domain.ImageSubmission) {
	_, _ = s.updateImageJob(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID, func(n *NodeDTO) bool {
		g := n.ImageGeneration
		if g.Status != "running" || imageDeliveryPhase(g.Phase) || g.CanPause {
			return false
		}
		g.CanPause = true
		return true
	})
}

func imagePauseError(message string) error {
	return invalidImageConfiguration(fmt.Errorf("%s", message))
}

func (s *service) PauseImageGeneration(ctx context.Context, id, nodeID, generationID string) (NodeDTO, error) {
	return s.controlImageGeneration(ctx, id, nodeID, generationID, true)
}

func (s *service) ResumeImageGeneration(ctx context.Context, id, nodeID, generationID string) (NodeDTO, error) {
	return s.controlImageGeneration(ctx, id, nodeID, generationID, false)
}

func (s *service) controlImageGeneration(ctx context.Context, id, nodeID, generationID string, pause bool) (NodeDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return NodeDTO{}, err
	}
	// Authenticate the node before allocating a controller for an untrusted ID.
	unlock := s.lockWorkflow(ctx, id)
	n, err := s.loadImageNode(ctx, id, nodeID)
	unlock()
	if errors.Is(err, ErrNodeNotFound) || err == nil && (n.Role != roleImage || n.ImageGeneration == nil || generationID == "" || n.ImageGeneration.ID != generationID) {
		return NodeDTO{}, imagePauseError("图片任务已变更，请刷新后操作")
	}
	if err != nil {
		return NodeDTO{}, err
	}
	c := s.imageControl(generationID)
	c.operations.Lock()
	defer c.operations.Unlock()

	// Do not hold the workflow lock while waiting for a cancelled worker: a late
	// task ID or success receipt must still be allowed to finish its durable write.
	unlock = s.lockWorkflow(ctx, id)
	n, err = s.loadImageNode(ctx, id, nodeID)
	if errors.Is(err, ErrNodeNotFound) || err == nil && (n.Role != roleImage || n.ImageGeneration == nil || n.ImageGeneration.ID != generationID) {
		unlock()
		return NodeDTO{}, imagePauseError("图片任务已变更，请刷新后操作")
	}
	if err != nil {
		unlock()
		return NodeDTO{}, err
	}
	g := n.ImageGeneration
	if g.Status != "running" || imageDeliveryPhase(g.Phase) {
		unlock()
		return n, nil // Success wins a concurrent pause.
	}
	if s.imageSubmissions == nil {
		unlock()
		return NodeDTO{}, imagePauseError("此图片任务暂不支持暂停")
	}
	r, err := s.imageSubmissions.Get(ctx, generationID)
	if err != nil || r.Delivery.OwnerID != u.ID || r.Delivery.WorkflowID != id || r.Delivery.NodeID != nodeID || r.TerminalError != "" {
		unlock()
		return NodeDTO{}, imagePauseError("此图片任务尚未保存可恢复的请求，暂不能暂停或继续")
	}
	if pause && r.Delivery.Usage != nil && r.Delivery.Usage.Settled {
		unlock()
		return n, nil // Keep downloading a charged result.
	}
	if !pause && !g.Paused {
		unlock()
		return n, nil // Repeated resume never adds a worker.
	}
	if pause {
		updated, err := s.updateImageNodeLocked(ctx, id, nodeID, func(n *NodeDTO) (bool, error) {
			g := n.ImageGeneration
			if n.Role != roleImage || g == nil || g.ID != generationID || g.Status != "running" || imageDeliveryPhase(g.Phase) {
				return false, nil
			}
			g.Paused, g.CanPause = true, true
			return true, nil
		})
		if err != nil {
			unlock()
			return NodeDTO{}, err
		}
		if updated.ImageGeneration == nil || updated.ImageGeneration.ID != generationID || !updated.ImageGeneration.Paused {
			unlock()
			return updated, nil
		}
		idle := c.pause()
		unlock()
		select {
		case <-idle:
		case <-ctx.Done():
			return NodeDTO{}, ctx.Err()
		}
		// A response racing cancellation may already be handing over a success to
		// delivery. Never overwrite it with a paused/failed state after this wait.
		result, err := s.ImageGeneration(ctx, id, nodeID)
		if err == nil && result.ImageGeneration != nil && result.ImageGeneration.Paused && result.ImageGeneration.Status == "running" {
			// Only the drained, still-paused path owns the usage record now. A
			// successful delivery has its own live trace and must not be overwritten.
			if latest, e := s.imageSubmissions.Get(ctx, generationID); e == nil && latest.TerminalError == "" && (latest.Delivery.Usage == nil || !latest.Delivery.Usage.Settled && latest.Delivery.Usage.Status != "succeeded" && latest.Delivery.Usage.Status != "succeeded_storage_failed") {
				s.imageControlEvent(ctx, latest, "已暂停本地图片任务重试；保留原请求和费用状态，暂停不代表上游取消")
			}
		}
		return result, err
	}
	// A previous pause call may have lost its HTTP client while draining.
	c.mu.Lock()
	idle := c.idle
	c.mu.Unlock()
	unlock()
	select {
	case <-idle:
	case <-ctx.Done():
		return NodeDTO{}, ctx.Err()
	}
	unlock = s.lockWorkflow(ctx, id)
	n, err = s.loadImageNode(ctx, id, nodeID)
	if errors.Is(err, ErrNodeNotFound) || err == nil && (n.ImageGeneration == nil || n.ImageGeneration.ID != generationID) {
		unlock()
		return NodeDTO{}, imagePauseError("图片任务已变更，请刷新后操作")
	}
	if err != nil {
		unlock()
		return NodeDTO{}, err
	}
	g = n.ImageGeneration
	if g.Status != "running" || imageDeliveryPhase(g.Phase) || !g.Paused {
		unlock()
		return n, nil
	}
	// Fetch after draining so a late upstream task ID/receipt is never discarded.
	// Resuming keeps the original request and only conflicts with this node.
	browserBusy, err := s.videoConnectorActive(ctx, id, nodeID)
	if err != nil {
		unlock()
		return NodeDTO{}, err
	}
	if browserBusy || s.workflowNodeRunActive(u.ID, id, nodeID, "") {
		unlock()
		return NodeDTO{}, imagePauseError("此图片任务正在工作流中排队或运行，请在运行结束后继续")
	}
	r, err = s.imageSubmissions.Get(ctx, generationID)
	if err != nil {
		unlock()
		return NodeDTO{}, err
	}
	updated, err := s.updateImageNodeLocked(ctx, id, nodeID, func(n *NodeDTO) (bool, error) {
		g := n.ImageGeneration
		if n.Role != roleImage || g == nil || g.ID != generationID || g.Status != "running" || !g.Paused {
			return false, nil
		}
		g.Paused, g.CanPause = false, true
		return true, nil
	})
	if err != nil {
		unlock()
		return NodeDTO{}, err
	}
	if updated.ImageGeneration == nil || updated.ImageGeneration.ID != generationID || updated.ImageGeneration.Paused {
		unlock()
		return updated, nil
	}
	if !c.resume() {
		unlock()
		return NodeDTO{}, imagePauseError("图片任务正在暂停，请稍后继续")
	}
	s.imageJobs.Store(imageJobKey{userID: u.ID, workflowID: id, nodeID: nodeID}, generationID)
	unlock()
	trace := s.imageControlEvent(ctx, r, "继续原图片任务，沿用原请求和幂等键，不新建任务")
	s.launchImageSubmission(ctx, r, trace)
	return updated, nil
}

func (s *service) imageControlEvent(ctx context.Context, r domain.ImageSubmission, message string) *usageTrace {
	if s.usage == nil || r.Delivery.UsageID == "" {
		return nil
	}
	record, err := s.usage.Get(ctx, r.Delivery.UsageID)
	if err != nil {
		return nil
	}
	trace := &usageTrace{s: s, r: record, secrets: []string{r.Submission.Credential}}
	trace.loadSecrets()
	trace.event("info", message)
	return trace
}

func (s *service) restoreImagePause(ctx context.Context, r domain.ImageSubmission) (bool, error) {
	ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: r.Delivery.OwnerID})
	unlock := s.lockWorkflow(ctx, r.Delivery.WorkflowID)
	defer unlock()
	n, err := s.loadImageNode(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID)
	if errors.Is(err, ErrNodeNotFound) {
		return false, errImageSubmissionCanvasChanged
	}
	if err != nil {
		return false, err
	}
	if n.ImageGeneration != nil && n.ImageGeneration.ID == r.Delivery.ID && n.ImageGeneration.Status == "running" {
		if n.ImageGeneration.Paused {
			s.imageControl(r.Delivery.ID).pause()
			return true, nil
		}
		return false, nil
	}
	return false, errImageSubmissionCanvasChanged
}
