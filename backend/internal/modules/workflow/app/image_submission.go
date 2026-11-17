package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/publicerr"
	"backend/internal/pkg/rating"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

func (s *service) newImageSubmission(ctx context.Context, source contract.ImageTaskSubmission, delivery domain.ImageDelivery, targets []routeTarget) (domain.ImageSubmission, error) {
	base := func(v string) string {
		return strings.TrimSuffix(strings.TrimRight(strings.TrimSpace(v), "/"), "/api/v1")
	}
	for _, p := range targets {
		if imagegen.Protocol(p.Protocol) != imagegen.ProtocolTasks || base(p.Base) != base(source.Base) || strings.TrimSpace(p.Key) != source.Credential {
			continue
		}
		source.Body = slices.Clone(source.Body)
		r := domain.ImageSubmission{Delivery: delivery, Submission: source, ProviderID: p.ID, ProviderName: p.Name}
		if p.Price != nil {
			price := imagePriceSnapshot(*p.Price)
			r.Price = &price
		}
		if err := s.imageSubmissions.Save(ctx, r); err != nil {
			return r, err
		}
		s.markImagePausable(ctx, r)
		return r, nil
	}
	return domain.ImageSubmission{}, fmt.Errorf("无法保存原图片服务商任务，请检查配置")
}

func (s *service) launchImageSubmission(parent context.Context, r domain.ImageSubmission, trace *usageTrace) {
	ctx, done, started := s.beginImageWorker(s.deliveryContext(parent), r.Delivery.ID)
	if !started {
		return
	}
	if !s.startImageBackground(func() {
		defer done()
		s.runImageSubmission(ctx, r, trace)
	}) {
		done()
	}
}

func (s *service) resumeImageSubmissions(deliveryPriority ...map[string]bool) {
	if s.imageSubmissions == nil {
		return
	}
	items, err := s.imageSubmissions.List(context.Background())
	if err != nil {
		s.logger.Error("恢复图片任务记录失败", "error", err)
		return
	}
	for _, r := range items {
		if len(deliveryPriority) > 0 && deliveryPriority[0][r.Delivery.ID] {
			// A stale submission scan must not revive a delivery that already
			// finished and released its transient in-memory worker identity.
			_ = s.imageSubmissions.Delete(context.Background(), r.Delivery.ID)
			continue
		}
		key := imageJobKey{userID: r.Delivery.OwnerID, workflowID: r.Delivery.WorkflowID, nodeID: r.Delivery.NodeID}
		if _, loaded := s.imageJobs.LoadOrStore(key, r.Delivery.ID); loaded {
			continue
		}
		ctx := ctxutil.WithCurrentUser(s.imageDeliveryCtx, ctxutil.User{ID: r.Delivery.OwnerID})
		ctx = ctxutil.WithRequestID(ctx, r.Delivery.RequestID)
		if r.TerminalError != "" {
			// Definitive failures need only durable cleanup, never another request.
			trace := s.imageControlEvent(ctx, r, "恢复已确认失败的图片任务清理记录")
			s.startImageBackground(func() { s.completeImageSubmissionFailure(ctx, &r, trace) })
			continue
		}
		paused, pauseErr := s.restoreImagePause(ctx, r)
		if pauseErr != nil {
			s.logger.Error("image submission recovery held: cannot verify canvas generation", "generation", r.Delivery.ID, "error", pauseErr)
			if errors.Is(pauseErr, errImageSubmissionCanvasChanged) {
				s.imageJobs.CompareAndDelete(key, r.Delivery.ID)
			}
			continue
		}
		if err := s.restoreImageQuote(ctx, &r); err != nil {
			s.logger.Error("image submission recovery held: cannot restore original quote", "generation", r.Delivery.ID, "error", err)
			continue
		}
		if paused {
			continue
		}
		s.markImagePausable(ctx, r)
		var trace *usageTrace
		if s.usage != nil && r.Delivery.UsageID != "" {
			if record, e := s.usage.Get(ctx, r.Delivery.UsageID); e == nil {
				record.Status, record.Error, record.FinishedAt = "running", "", ""
				trace = &usageTrace{s: s, r: record, secrets: []string{r.Submission.Credential}}
				trace.loadSecrets()
				trace.event("info", "服务恢复，继续确认原图片任务；不更换服务商或重复创建任务")
				if r.Delivery.Usage == nil {
					r.Delivery.Usage = record.Usage
				}
			}
		}
		s.launchImageSubmission(ctx, r, trace)
	}
}

func (s *service) deleteImageSubmission(ctx context.Context, id string) bool {
	if s.imageSubmissions == nil {
		return true
	}
	for attempt := 1; ; attempt++ {
		if s.imageSubmissions.Delete(ctx, id) == nil {
			return true
		}
		if !s.waitImageDelivery(ctx, attempt) {
			return false
		}
	}
}

func (s *service) runImageSubmission(ctx context.Context, r domain.ImageSubmission, trace *usageTrace) {
	if r.Delivery.Usage != nil {
		ctx = withBillingQuote(ctx, *r.Delivery.Usage)
	}
	if previous, ok := ctx.Value(billingQuoteKey{}).(*rating.Settlement); ok && previous != nil && previous.AttemptID != "" {
		ctx = context.WithValue(ctx, billingAttemptKey{}, previous.AttemptID)
	} else {
		ctx = context.WithValue(ctx, billingAttemptKey{}, r.Delivery.ID+":original:"+r.ProviderID)
	}
	key := imageJobKey{userID: r.Delivery.OwnerID, workflowID: r.Delivery.WorkflowID, nodeID: r.Delivery.NodeID}
	handedOff := false
	defer func() {
		if !handedOff && !s.imagePaused(r.Delivery.ID) {
			s.imageJobs.CompareAndDelete(key, r.Delivery.ID)
		}
	}()
	for attempt := 1; ctx.Err() == nil; attempt++ {
		// A terminal outcome is persisted before cleanup. A shutdown during
		// cleanup must not cause a definitively rejected POST to be retried.
		if r.TerminalError != "" {
			s.completeImageSubmissionFailure(s.deliveryContext(ctx), &r, trace)
			return
		}
		var delivery *domain.ImageDelivery
		attemptCtx := withImageRequestTrace(withUsage(ctx, trace), trace)
		attemptCtx = s.withImageQueue(attemptCtx, r.Delivery.ID)
		attemptCtx = contract.WithImageTaskRecorder(attemptCtx, func(source contract.ImageTaskSubmission) error {
			if source.Base != r.Submission.Base || source.Credential != r.Submission.Credential || source.IdempotencyKey != r.Submission.IdempotencyKey || string(source.Body) != string(r.Submission.Body) || r.Submission.TaskID != "" && source.TaskID != r.Submission.TaskID {
				return fmt.Errorf("恢复图片任务身份不一致")
			}
			r.Submission = source
			return s.imageSubmissions.Save(s.deliveryContext(ctx), r)
		})
		attemptCtx = contract.WithImageDeliveryRecorder(attemptCtx, func(source contract.ImageDeliverySource) error {
			d := r.Delivery
			d.Source = source
			if err := s.checkpointImageDelivery(ctx, &d, trace); err != nil {
				return err
			}
			delivery = &d
			return nil
		})
		attemptCtx = meter.WithObserver(attemptCtx, func(info meter.Usage) error {
			info = billingUsage(ctx, info)
			if r.Price != nil {
				if info.Resolution == "" {
					info.Resolution = imageSubmissionResolution(r)
				}
				info = modelPriceFromImageSnapshot(*r.Price).Receipt(info)
			}
			return s.observeImageSubmission(s.deliveryContext(ctx), &r, trace, info)
		})
		release, err := s.slots.acquire(attemptCtx, r.Delivery.OwnerID, providerOrigin(r.Submission.Base))
		if err != nil {
			return
		}
		resume := s.imageResumeTask
		if resume == nil {
			resume = imagegen.ResumeTask
		}
		_, err = resume(attemptCtx, r.Submission)
		release()
		if delivery != nil {
			delivery.Usage = r.Delivery.Usage
			handedOff = true
			s.launchImageDelivery(ctx, *delivery, trace)
			return
		}
		var terminal *contract.ImageTaskTerminalError
		if errors.As(err, &terminal) {
			r.TerminalError = cleanUsageText(err.Error(), []string{r.Submission.Credential})
			// An explicit terminal receipt wins a simultaneous local pause. Keep it
			// durable so a restart/resume cannot POST an already rejected request.
			s.completeImageSubmissionFailure(s.deliveryContext(ctx), &r, trace)
			return
		}
		if ctx.Err() != nil {
			return
		}
		message := "上游图片任务结果待确认，将继续同一任务"
		if err != nil {
			message += "：" + cleanUsageText(err.Error(), []string{r.Submission.Credential})
		}
		trace.event("warn", message)
		s.updateImageNotice(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID, publicerr.ImagePendingCode(message, "submitting", r.Submission.TaskID != ""))
		if !s.waitImageDelivery(ctx, attempt, err) {
			return
		}
	}
}

// Local pause must not strand a known upstream failure in cleanup. The exact
// terminal checkpoint survives shutdown; no future cleanup calls the provider.
func (s *service) completeImageSubmissionFailure(ctx context.Context, r *domain.ImageSubmission, trace *usageTrace) {
	for attempt := 1; ; attempt++ {
		if s.finishImageSubmissionFailure(ctx, r, trace) {
			s.imageJobs.CompareAndDelete(imageJobKey{userID: r.Delivery.OwnerID, workflowID: r.Delivery.WorkflowID, nodeID: r.Delivery.NodeID}, r.Delivery.ID)
			return
		}
		if !s.waitImageDelivery(ctx, attempt) {
			return
		}
	}
}

func mergeImageSubmissionUsage(previous *meter.Usage, info meter.Usage) *meter.Usage {
	u := meter.Usage{}
	if previous != nil {
		u = *previous
	}
	if info.TaskID != "" {
		u.TaskID = info.TaskID
	}
	u.Status = info.Status
	u.CopyPricing(info)
	if info.EstimatedCost != "" {
		u.EstimatedCost = info.EstimatedCost
	}
	if info.Tokens != nil {
		u.Tokens = info.Tokens
	}
	if info.Settled {
		u.ActualCost, u.Settled = info.ActualCost, true
	}
	if info.Billing != nil {
		u.ActualCost, u.Settled = info.ActualCost, info.Settled
	}
	return &u
}

func (s *service) observeImageSubmission(ctx context.Context, r *domain.ImageSubmission, trace *usageTrace, info meter.Usage) error {
	trace.receipt(info)
	writeCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	r.Delivery.Usage = mergeImageSubmissionUsage(r.Delivery.Usage, info)
	if err := s.imageSubmissions.Save(writeCtx, *r); err != nil {
		return err
	}
	if s.billing != nil {
		observeErr := s.billing.Observe(writeCtx, r.Delivery.OwnerID, r.Delivery.ID, info)
		r.Delivery.Usage = s.committedBillingUsage(writeCtx, r.Delivery.OwnerID, r.Delivery.ID, r.Delivery.Usage)
		if err := s.imageSubmissions.Save(writeCtx, *r); err != nil {
			return err
		}
		if observeErr != nil {
			return observeErr
		}
	}
	usage := *r.Delivery.Usage
	_, err := s.updateImageJob(writeCtx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID, func(n *NodeDTO) bool {
		copyUsage := usage
		n.ImageGeneration.Usage = &copyUsage
		if info.Status == "running" || info.Status == "in_progress" {
			advanceImagePhase(n.ImageGeneration, "generating")
		}
		return true
	})
	return err
}

func (s *service) finishImageSubmissionFailure(ctx context.Context, r *domain.ImageSubmission, trace *usageTrace) bool {
	if err := s.imageSubmissions.Save(ctx, *r); err != nil {
		return false
	}
	r.Delivery.Usage = s.finishGenerationBilling(ctx, r.Delivery.OwnerID, r.Delivery.ID, r.Delivery.Usage, true)
	if r.Delivery.Usage != nil && r.Delivery.Usage.Status == "退款待处理" {
		return false
	}
	writeCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if _, err := s.updateImageJob(writeCtx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID, func(n *NodeDTO) bool {
		n.ImageGeneration.Status, n.ImageGeneration.Phase = "failed", "failed"
		n.ImageGeneration.Paused, n.ImageGeneration.CanPause = false, false
		n.ImageGeneration.Error = r.TerminalError
		n.ImageGeneration.Usage = r.Delivery.Usage
		return true
	}); err != nil {
		return false
	}
	trace.finish("failed", errors.New(r.TerminalError), r.Delivery.Usage, s.billing != nil)
	return s.imageSubmissions.Delete(writeCtx, r.Delivery.ID) == nil
}
