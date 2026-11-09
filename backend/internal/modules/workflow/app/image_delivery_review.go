package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/filedownload"
	"context"
	"errors"
	"fmt"
	"sync"
)

func (s *service) lockImageRecovery(id string) func() {
	m, _ := s.imageRecoveryLocks.LoadOrStore(id, &sync.Mutex{})
	m.(*sync.Mutex).Lock()
	return m.(*sync.Mutex).Unlock
}

func trackImageValidation(r *domain.ImageDelivery, err error) bool {
	var invalid *filedownload.ImageValidationError
	if !errors.As(err, &invalid) || invalid.SHA256 == "" {
		return false
	}
	if invalid.SHA256 != r.InvalidSHA256 {
		r.InvalidCount = 0
	}
	r.InvalidSHA256 = invalid.SHA256
	r.InvalidCount++
	r.InvalidReason = invalid.Reason
	r.LastError = invalid.Diagnostic()
	r.ReviewRequired = r.InvalidCount >= 3
	return r.ReviewRequired
}

func (s *service) markImageDeliveryReview(ctx context.Context, r domain.ImageDelivery, trace *usageTrace) {
	if trace != nil {
		trace.mu.Lock()
		trace.r.Status, trace.r.Error = "review_required", r.LastError
		trace.r.InternalReason = "image_" + r.InvalidReason
		trace.mu.Unlock()
		trace.event("warn", "相同内容连续三次完整下载校验失败，已停止自动取回，需管理员核对；未退款、未重新生成。"+r.LastError)
	}
	s.updateImageNotice(ctx, r.WorkflowID, r.NodeID, r.ID, "result_invalid")
}

func deliveryReview(r domain.ImageDelivery) *domain.ImageDeliveryReview {
	state := "retrieving"
	if r.NeedsReview() {
		state = "review_required"
	}
	if r.ValidationPolicy == 0 {
		state = "legacy_hold"
	}
	if r.Resolution != "" {
		state = r.Resolution
	}
	return &domain.ImageDeliveryReview{State: state, Reason: r.InvalidReason, SHA256: r.InvalidSHA256, Failures: r.InvalidCount,
		CanRetry: r.NeedsReview() && r.Resolution == "", CanRefund: r.NeedsReview() && r.Resolution != "refunded"}
}

// Attach only a safe projection. Never expose the private source/credential.
func (s *service) attachDeliveryReviews(ctx context.Context, records []domain.UsageRecord) error {
	if s.imageDeliveries == nil {
		return nil
	}
	items, err := s.imageDeliveries.List(ctx)
	if err != nil {
		return err
	}
	byUsage := map[string]domain.ImageDelivery{}
	for _, r := range items {
		byUsage[r.UsageID] = r
	}
	for i := range records {
		if r, ok := byUsage[records[i].ID]; ok && r.OwnerID == records[i].UserID {
			records[i].ImageDelivery = deliveryReview(r)
			if r.NeedsReview() && r.Resolution != "refunded" {
				records[i].Status = "review_required"
			}
		}
	}
	return nil
}

func (s *service) reviewImageDelivery(ctx context.Context, usageID, action string) error {
	admin, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if admin.Role != "admin" {
		return errs.Forbidden(10003, "仅管理员可处理图片取回")
	}
	if action != "retry" && action != "refund" {
		return errs.InvalidParam(10001, "无效操作")
	}
	if s.imageDeliveries == nil || s.usage == nil {
		return errs.ErrNotReady
	}
	record, err := s.usage.Get(ctx, usageID)
	if err != nil {
		return err
	}
	items, err := s.imageDeliveries.List(ctx)
	if err != nil {
		return err
	}
	id := ""
	for _, r := range items {
		if r.UsageID == usageID && r.OwnerID == record.UserID {
			if !r.NeedsReview() && r.Resolution != "refunded" {
				return errs.InvalidParam(10001, "任务正在取回，请等待处理完成")
			}
			id = r.ID
			break
		}
	}
	if id == "" {
		return errs.NotFound(10004, "原图片取回记录不存在")
	}
	unlock := s.lockImageRecovery(id)
	defer unlock()
	// Reload under the same lock used for the entire delivery worker lifetime.
	items, err = s.imageDeliveries.List(ctx)
	if err != nil {
		return err
	}
	var r domain.ImageDelivery
	for _, item := range items {
		if item.ID == id {
			r = item
			break
		}
	}
	if r.ID == "" {
		return errs.NotFound(10004, "原图片取回已完成")
	}
	if r.Resolution == "refunded" && action == "refund" {
		return nil
	}
	if !r.NeedsReview() || r.Resolution == "refunded" || (action == "retry" && r.Resolution != "") {
		return errs.InvalidParam(10001, "任务已在处理或已结束，请刷新记录")
	}
	ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: r.OwnerID})
	record, err = s.usage.Get(ctx, usageID)
	if err != nil {
		return err
	}
	trace := &usageTrace{s: s, r: record}
	trace.loadSecrets()
	key := imageJobKey{userID: r.OwnerID, workflowID: r.WorkflowID, nodeID: r.NodeID}
	if action == "retry" {
		r.ValidationPolicy, r.ReviewRequired = 1, false
		r.InvalidSHA256, r.InvalidCount, r.InvalidReason = "", 0, ""
		if err = s.imageDeliveries.Save(ctx, r); err != nil {
			return err
		}
		trace.r.Status, trace.r.Error, trace.r.FinishedAt = "running", "", ""
		trace.r.InternalReason = ""
		trace.event("info", fmt.Sprintf("管理员 #%d 重新取回原结果；保留原任务、原账单，不提交生成。", admin.ID))
		s.imageJobs.Store(key, r.ID)
		if !s.launchImageDelivery(ctx, r, trace) {
			r.ReviewRequired = true
			if err = s.imageDeliveries.Save(ctx, r); err != nil {
				return err
			}
			return errs.ErrNotReady
		}
		return nil
	}
	if s.billing == nil {
		return errs.ErrNotReady
	}
	// Persist explicit administrator intent first. A retry after any failure is
	// idempotent and can only finish this refund, never fetch/publish the image.
	r.Resolution = "refund_pending"
	if err = s.imageDeliveries.Save(ctx, r); err != nil {
		return err
	}
	trace.event("warn", fmt.Sprintf("管理员 #%d 确认图片取回失败退款，停止原结果发布。", admin.ID))
	receipt, err := s.billing.Refund(ctx, r.OwnerID, r.ID)
	if err != nil {
		return err
	}
	r.Usage = &receipt
	if err = s.failReviewedImage(ctx, r); err != nil {
		return err
	}
	trace.r.FinishedAt = ""
	trace.finish("failed", fmt.Errorf("管理员核对后结束图片取回，已按原账单退款"), r.Usage, true)
	// Ensure the final trace exists before removing the durable pending intent.
	trace.mu.Lock()
	err = trace.persistLocked()
	trace.mu.Unlock()
	if err != nil {
		return err
	}
	r.Resolution, r.ReviewRequired = "refunded", false
	if err = s.imageDeliveries.Save(ctx, r); err != nil {
		return err
	}
	s.imageJobs.CompareAndDelete(key, r.ID)
	return nil
}

func (s *service) failReviewedImage(ctx context.Context, r domain.ImageDelivery) error {
	unlock := s.lockWorkflow(ctx, r.WorkflowID)
	defer unlock()
	f, err := s.loadDefinition(ctx, r.WorkflowID)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	for i := range f.Workflow.Nodes {
		n := &f.Workflow.Nodes[i]
		if n.ID == r.NodeID && n.ImageGeneration != nil && n.ImageGeneration.ID == r.ID {
			n.ImageGeneration = &ImageGenerationDTO{ID: r.ID, Model: n.ImageGeneration.Model, Status: "failed", Usage: r.Usage, Error: "生成图片获取失败，请联系客服核对原任务", ErrorCode: "download_failed"}
			return s.storeDefinition(ctx, f)
		}
	}
	return nil
}
