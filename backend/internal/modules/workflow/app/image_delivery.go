package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/filedownload"
	"backend/internal/pkg/publicerr"
	"context"
	"errors"
	"fmt"
	"slices"
	"time"
)

func (s *service) deliveryContext(parent context.Context) context.Context {
	u, _ := ctxutil.CurrentUser(parent)
	ctx := ctxutil.WithCurrentUser(s.imageDeliveryCtx, u)
	return ctxutil.WithRequestID(ctx, ctxutil.RequestID(parent))
}

func (s *service) waitImageDelivery(ctx context.Context, attempt int, failures ...error) bool {
	delay := s.imageDeliveryDelay
	if delay <= 0 {
		delay = time.Duration(min(attempt, 12)) * 5 * time.Second
		for _, failure := range failures {
			var retry interface{ RetryDelay() time.Duration }
			if errors.As(failure, &retry) {
				delay = max(delay, retry.RetryDelay())
			}
		}
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func (s *service) checkpointImageDelivery(parent context.Context, r *domain.ImageDelivery, trace *usageTrace) error {
	ctx := s.deliveryContext(parent)
	r.ValidationPolicy = 1
	// Persist the upstream result before ending generation. A failed local write
	// is retried while the URL is held in memory, without another generation POST.
	for attempt := 1; ; attempt++ {
		if err := s.imageDeliveries.Save(ctx, *r); err == nil {
			break
		}
		if !s.waitImageDelivery(ctx, attempt) {
			return ctx.Err()
		}
	}
	// Generation is over. Do not refund it as an interrupted generation on restart
	// while the separate, durable delivery is still in progress.
	if s.billing != nil {
		for attempt := 1; ; attempt++ {
			if err := s.billing.Finish(ctx, r.OwnerID, r.ID); err == nil {
				break
			}
			if !s.waitImageDelivery(ctx, attempt) {
				return ctx.Err()
			}
		}
		r.Usage = s.committedBillingUsage(ctx, r.OwnerID, r.ID, r.Usage)
		if err := s.imageDeliveries.Save(ctx, *r); err != nil {
			return err
		}
	}
	s.updateImagePhase(ctx, r.WorkflowID, r.NodeID, r.ID, "downloading")
	trace.event("info", "上游图片已生成，已保存原图下载记录；开始下载保存")
	return nil
}

func (s *service) launchImageDelivery(parent context.Context, r domain.ImageDelivery, trace *usageTrace) bool {
	return s.startImageBackground(func() { s.runImageDelivery(s.deliveryContext(parent), r, trace) })
}

// Serialize worker registration with shutdown. A handoff arriving after close
// keeps its durable record for startup instead of adding to an already waited WG.
func (s *service) startImageBackground(run func()) bool {
	s.imageDeliveryLifecycle.Lock()
	defer s.imageDeliveryLifecycle.Unlock()
	if s.imageDeliveryClosing || s.imageDeliveryCtx.Err() != nil {
		return false
	}
	s.imageDeliveryWG.Add(1)
	go func() { defer s.imageDeliveryWG.Done(); run() }()
	return true
}

func (s *service) resumeImageDeliveries() map[string]bool {
	priority := map[string]bool{}
	if s.imageDeliveries == nil {
		return priority
	}
	items, err := s.imageDeliveries.List(context.Background())
	if err != nil {
		s.logger.Error("恢复图片下载记录失败", "error", err)
		return priority
	}
	// Capture all completed-upstream identities before starting any workers.
	// A fast worker may finish and release imageJobs before submission scanning.
	for _, r := range items {
		priority[r.ID] = true
	}
	for _, r := range items {
		if r.Resolution == "refunded" {
			continue
		}
		key := imageJobKey{userID: r.OwnerID, workflowID: r.WorkflowID, nodeID: r.NodeID}
		if _, loaded := s.imageJobs.LoadOrStore(key, r.ID); loaded {
			continue
		}
		if r.NeedsReview() {
			continue
		}
		ctx := ctxutil.WithCurrentUser(s.imageDeliveryCtx, ctxutil.User{ID: r.OwnerID})
		ctx = ctxutil.WithRequestID(ctx, r.RequestID)
		// Retire pre-result execution state before the startup submission scan.
		// If cleanup fails, the worker retains the node lock until it succeeds.
		if s.imageSubmissions != nil {
			_ = s.imageSubmissions.Delete(ctx, r.ID)
		}
		var trace *usageTrace
		if s.usage != nil && r.UsageID != "" {
			if record, e := s.usage.Get(ctx, r.UsageID); e == nil {
				record.Status = "running"
				record.Error = ""
				record.FinishedAt = ""
				trace = &usageTrace{s: s, r: record}
				trace.loadSecrets()
				trace.event("info", "服务恢复，继续下载已生成的原图，不重复提交生成")
				if r.Usage == nil {
					r.Usage = record.Usage
				}
			}
		}
		s.launchImageDelivery(ctx, r, trace)
	}
	return priority
}

func (s *service) runImageDelivery(ctx context.Context, r domain.ImageDelivery, trace *usageTrace) {
	unlock := s.lockImageRecovery(r.ID)
	defer unlock()
	key := imageJobKey{userID: r.OwnerID, workflowID: r.WorkflowID, nodeID: r.NodeID}
	defer func() {
		if !r.ReviewRequired {
			s.imageJobs.CompareAndDelete(key, r.ID)
		}
	}()
	var cache *filedownload.Cache
	if s.imageDownloadCacheRoot != "" && r.Source.Inline == "" {
		var err error
		cache, err = filedownload.NewCache(s.imageDownloadCacheRoot, r.ID)
		if err != nil {
			trace.event("warn", "断点缓存暂不可用，使用普通原图下载")
		} else {
			ctx = filedownload.WithCache(ctx, cache)
			defer func() { _ = cache.Close(); cache.RemoveEmptyDirectory() }()
		}
	}
	// The delivery record is durable and takes precedence over a crash left
	// between saving it and deleting the submission checkpoint.
	if !s.deleteImageSubmission(ctx, r.ID) {
		return
	}
	var media imagegen.MediaDTO
	phase := "downloading"
	if r.Attachment != nil {
		phase = "publishing"
	}
	s.updateImagePhase(ctx, r.WorkflowID, r.NodeID, r.ID, phase)
	for ctx.Err() == nil {
		r.Attempts++
		if err := s.imageDeliveries.Save(ctx, r); err != nil {
			if !s.waitImageDelivery(ctx, r.Attempts) {
				return
			}
			continue
		}
		select {
		case s.imageDownloadSlots <- struct{}{}:
		case <-ctx.Done():
			return
		}
		err := func() error {
			defer func() { <-s.imageDownloadSlots }()
			if r.Attachment == nil {
				if len(media.Data) == 0 {
					fetch := s.imageDownload
					if fetch == nil {
						fetch = imagegen.Download
					}
					var err error
					media, err = fetch(ctx, r.Source)
					if err != nil {
						return err
					}
					r.InvalidSHA256, r.InvalidCount, r.InvalidReason = "", 0, ""
				}
				s.updateImagePhase(ctx, r.WorkflowID, r.NodeID, r.ID, "saving")
				if s.assetSink == nil {
					return fmt.Errorf("图片资产服务暂不可用")
				}
				saveCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
				defer cancel()
				name := contract.GeneratedAssetName(r.Title, media.Mime, media.Name)
				id, savedName, err := s.assetSink.SaveAsset(saveCtx, "工作流产物", name, media.Data)
				if err != nil {
					return err
				}
				r.Attachment = &AttachmentDTO{AssetID: id, Name: savedName, Kind: "img", Mime: media.Mime, Size: int64(len(media.Data))}
				if err = s.imageDeliveries.Save(ctx, r); err != nil {
					return err
				}
				media = imagegen.MediaDTO{}
			}
			s.updateImagePhase(ctx, r.WorkflowID, r.NodeID, r.ID, "publishing")
			return s.publishImageDelivery(ctx, r)
		}()
		if err == nil {
			if cache != nil {
				if err = cache.Clear(); err != nil {
					if !s.waitImageDelivery(ctx, r.Attempts) {
						return
					}
					continue
				}
			}
			r.Usage = s.finishGenerationBilling(ctx, r.OwnerID, r.ID, r.Usage, false)
			trace.event("info", "原图已下载并保存到资产库")
			trace.finish("succeeded", nil, r.Usage, s.billing != nil)
			if err = s.imageDeliveries.Delete(ctx, r.ID); err == nil {
				return
			}
		}
		if ctx.Err() != nil {
			return
		}
		r.LastError = cleanUsageText(err.Error(), []string{r.Source.Credential})
		if trackImageValidation(&r, err) {
			// The decision must be durable before the worker stops. Never refund
			// or submit another generation as a consequence of file validation.
			for s.imageDeliveries.Save(ctx, r) != nil {
				if !s.waitImageDelivery(ctx, r.Attempts) {
					return
				}
			}
			s.markImageDeliveryReview(ctx, r, trace)
			return
		}
		if e := s.imageDeliveries.Save(ctx, r); e != nil {
			trace.event("warn", "保存图片取回诊断失败，等待重试")
		}
		noticePhase := "downloading"
		if len(media.Data) > 0 || r.Attachment != nil {
			noticePhase = "saving"
		}
		s.updateImageNotice(ctx, r.WorkflowID, r.NodeID, r.ID, publicerr.ImagePendingCode(err.Error(), noticePhase, true))
		trace.event("warn", "图片已生成，下载或保存暂未完成，将自动重试："+r.LastError)
		// Keep the last completed milestone while retrying. The diagnostic belongs
		// in the admin trace; local delivery is still part of generation for users.
		if !s.waitImageDelivery(ctx, r.Attempts, err) {
			return
		}
	}
}

func (s *service) publishImageDelivery(ctx context.Context, r domain.ImageDelivery) error {
	if r.Attachment == nil {
		return domain.InvalidImage("attachment_invalid")
	}
	updateCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err := s.updateImageNode(updateCtx, r.WorkflowID, r.NodeID, func(n *NodeDTO) (bool, error) {
		if n.Role != roleImage {
			return false, nil // A repurposed node must not receive the old image result.
		}
		currentJob := n.ImageGeneration != nil && n.ImageGeneration.ID == r.ID
		if !currentJob {
			// Deleted/restored or cleared nodes no longer own the old runtime.
			// Keep that result in the asset library; only an existing valid image
			// selection can receive it as an additional, non-current history item.
			if n.ImageCurrentID == "" || normalizeImageNodes([]NodeDTO{*n}) != nil {
				return false, nil
			}
		}
		known := slices.ContainsFunc(n.ImageHistory, func(v ImageVersionDTO) bool { return v.ID == r.ID })
		if !known {
			version := r.Version
			version.Attachment = *r.Attachment
			n.ImageHistory = append(n.ImageHistory, version)
		}
		if currentJob {
			n.ImageGeneration = &ImageGenerationDTO{ID: r.ID, Model: n.ImageGeneration.Model, Status: "succeeded", Usage: r.Usage, Phase: "completed", Progress: 100, ProgressKind: "stage", ResultAssetID: r.Attachment.AssetID}
			// 用户在生成期间改选其他版本时只追加历史，不覆盖新的选择。
			if r.ExpectedCurrentID == nil || *r.ExpectedCurrentID == n.ImageCurrentID || n.ImageCurrentID == r.ID {
				n.ImageCurrentID = r.ID
				n.Attachments = []AttachmentDTO{*r.Attachment}
			}
		} else if known {
			return false, nil
		}
		validated := []NodeDTO{*n}
		if err := normalizeImageNodes(validated); err != nil {
			return false, err
		}
		*n = validated[0]
		return true, nil
	})
	if errors.Is(err, ErrNodeNotFound) {
		// A removed node does not discard the downloaded asset from the library.
		return nil
	}
	return err
}
