package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

type imageGeneratorFactory func(string, string) (imagegen.Generator, error)

func (s *service) ImageModels(ctx context.Context) (ImageModelsDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return ImageModelsDTO{}, err
	}
	out := ImageModelsDTO{List: []ImageModelDTO{}, Message: "尚未配置生图模型"}
	if s.imageModels == nil {
		return out, nil
	}
	s.imageModels.mu.Lock()
	defer s.imageModels.mu.Unlock()
	for _, g := range s.routes.List() {
		if g.Kind != "image" || !g.Enabled {
			continue
		}
		ready := false
		var capabilities *contract.ImageCapabilitiesDTO
		prices := []*modelPrice{}
		for _, m := range g.Members {
			if m.Blocked {
				continue
			}
			for _, p := range s.imageModels.managed {
				if p.ID == m.Provider && p.Enabled && p.Key != "" && slices.Contains(p.Models, g.Model) {
					current := providerImageCapabilities(p, g.Model)
					if current == nil {
						continue
					}
					capabilities = intersectImageCapabilities(capabilities, current)
					ready = true
					prices = append(prices, imageDisplayPrice(p, g.Model))
				}
			}
		}
		price := modelDisplayPrice(prices)
		out.List = append(out.List, ImageModelDTO{Ref: "route-image:" + g.Model, Name: g.Name, Icon: g.Icon, Ready: g.Enabled && ready, Price: price, RequestPrice: requestPriceOnly(price), Capabilities: capabilities})
	}
	if len(out.List) > 0 {
		out.Message = ""
	}
	return out, nil
}
func (s *service) GenerateImage(ctx context.Context, id, nodeID string) error {
	return s.generateImage(ctx, id, nodeID, "")
}

// planningRun is internal-only: a running text planner may submit the image
// nodes it just persisted; manual generation still reserves its own node.
func (s *service) generateImage(ctx context.Context, id, nodeID, planningRun string) (resultErr error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, loadErr := s.loadDefinition(ctx, id)
	if loadErr == nil && f.Workflow.PreviewKind != "" {
		return ErrWorkflowPreview
	}
	trace, err := s.beginUsage(ctx, "image", "图片生成", "", id, nodeID, planningRun)
	if err != nil {
		return err
	}
	accepted := false
	defer func() {
		if !accepted {
			status := "succeeded"
			if resultErr != nil {
				status = "rejected"
			}
			trace.finish(status, resultErr, nil, false)
		}
	}()
	ctx = withUsage(ctx, trace)
	if loadErr != nil {
		return loadErr
	}
	if repairOrphanedImageSelections(f.Workflow.Nodes) {
		if err := s.storeDefinition(ctx, f); err != nil {
			return err
		}
	}
	// The selected history version is authoritative. Older persisted definitions
	// may still have a stale attachment projection; match the workflow runner
	// before collecting references or resolving any image tokens.
	if err := normalizeImageNodes(f.Workflow.Nodes); err != nil {
		return err
	}
	i := slices.IndexFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == nodeID && n.Role == roleImage && !n.ImageDisplayOnly })
	if i < 0 {
		return ErrNodeNotFound
	}
	n := f.Workflow.Nodes[i]
	trace.metadata(n)
	if planningRun != "" {
		if n.CanvasActionFor == "" || !strings.HasPrefix(n.ID, "plan_"+planningRun+"_") {
			return ErrNodeNotFound
		}
		// Never resubmit an accepted, failed, or completed planned image automatically.
		if n.ImageGeneration != nil {
			return nil
		}
	}
	if s.imageModels == nil {
		return ErrImageModelUnavailable
	}
	if active, err := s.videoConnectorActive(ctx, id, nodeID); err != nil {
		return err
	} else if active {
		return ErrAlreadyRun
	}
	model, routed := routeModel(s.routedRef(n.Model, "image"), "image")
	if !routed {
		return ErrImageModelUnavailable
	}
	_, targets := s.routeCandidates("image", model)
	if len(targets) == 0 {
		return ErrImageModelUnavailable
	}
	key := imageJobKey{userID: u.ID, workflowID: id, nodeID: nodeID}
	if s.imageJobRunning(u.ID, id, nodeID) || n.ImageGeneration != nil && n.ImageGeneration.Status == "running" && n.ImageGeneration.Paused {
		return ErrAlreadyRun
	}
	if s.workflowNodeRunActive(u.ID, id, nodeID, planningRun) {
		return ErrAlreadyRun
	}
	if s.assetSink == nil || s.assets == nil {
		return invalidImageConfiguration(fmt.Errorf("图片资产服务不可用"))
	}
	params := n.Image
	if params == nil {
		params = &ImageConfigDTO{}
	} else {
		copyParams := *params
		copyParams.References = append([]AttachmentDTO{}, params.References...)
		params = &copyParams
	}
	prompt := n.Input
	if params.Prompt != nil {
		prompt = *params.Prompt
	}
	if strings.TrimSpace(prompt) == "" {
		return invalidImageConfiguration(fmt.Errorf("请填写图片提示词"))
	}
	if _, err = imagegen.ImageSize(params.AspectRatio, params.Resolution); err != nil {
		return invalidImageConfiguration(err)
	}
	refs := append([]AttachmentDTO{}, params.References...)
	for _, edge := range f.Workflow.Edges {
		if edge.To == nodeID && edge.Kind != "version" {
			for _, source := range f.Workflow.Nodes {
				if source.ID == edge.From {
					for _, a := range source.Attachments {
						if a.Kind == "img" {
							refs = append(refs, a)
						}
					}
				}
			}
		}
	}
	request := imagegen.RequestDTO{Prompt: prompt, Model: model, AspectRatio: params.AspectRatio, Resolution: params.Resolution, Quality: params.Quality}
	admission, err := s.admitRoute("image", model)
	if err != nil {
		return err
	}
	defer func() {
		if !accepted {
			admission.release()
		}
	}()
	limits := imageRouteReferenceLimits(admission.targets, model)
	budgets := make([]imageReferenceBudget, len(admission.targets))
	for i, target := range admission.targets {
		budgets[i].target = target
	}
	seen := map[string]bool{}
	snapRefs := []AttachmentDTO{}
	total := int64(0)
	for _, a := range refs {
		if seen[a.AssetID] {
			continue
		}
		seen[a.AssetID] = true
		if e := limits.ImageReferenceBounds.Validate(len(seen), 0, 0); e != nil {
			return invalidImageConfiguration(e)
		}
		file, e := s.assets.ReadAsset(ctx, a.AssetID)
		if e != nil {
			return invalidImageConfiguration(fmt.Errorf("无法读取参考图"))
		}
		total += int64(len(file.Data))
		if !strings.HasPrefix(file.Mime, "image/") {
			return invalidImageConfiguration(fmt.Errorf("参考图格式无效"))
		}
		if e := limits.ImageReferenceBounds.Validate(len(seen), int64(len(file.Data)), total); e != nil {
			return invalidImageConfiguration(e)
		}
		for i := range budgets {
			budgets[i].probe(ctx, model, imagegen.ReferenceDTO{Name: a.Name, Mime: file.Mime, Data: file.Data})
		}
		// Validate now, but do not retain full reference files in waiting jobs.
		// Read and authorize them again only after receiving execution capacity.
		request.References = append(request.References, imagegen.ReferenceDTO{Name: a.Name, Mime: file.Mime})
		snapRefs = append(snapRefs, a)
	}
	request.Prompt, err = resolveImagePrompt(prompt, snapRefs, f.Workflow, nodeID)
	if err != nil {
		return err
	}
	// Validate every admitted fallback before creating a job or a wallet hold.
	// Stale drafts (notably Lite at 2K/4K) must never be silently downgraded.
	eligible := make([]routeTarget, 0, len(admission.targets))
	var referenceErr error
	for _, budget := range budgets {
		target := budget.target
		candidate := request
		candidateLimits := imageTargetReferenceLimits(target, model)
		candidate.ReferenceLimits = &candidateLimits
		if candidate, err = imagegen.NormalizeParams(target.Protocol, candidate); err != nil {
			return invalidImageConfiguration(err)
		}
		if budget.err != nil {
			referenceErr = budget.err
			continue
		}
		if e := imagegen.ValidateRequestBudget(target.Protocol, candidate, budget.sizes); e != nil {
			referenceErr = e
			continue
		}
		request.Quality = candidate.Quality
		eligible = append(eligible, target)
	}
	if len(eligible) == 0 {
		return invalidImageConfiguration(referenceErr)
	}
	admission.targets = eligible
	params.Quality = request.Quality
	job := &ImageGenerationDTO{ID: "img_" + randHex(12), Model: n.Model, Status: "running", Phase: "queued", ProgressKind: "stage"}
	initialQuote := imageTargetQuote(admission.targets[0], request)
	if err = s.beginImageBilling(ctx, u.ID, job.ID, n.Title, initialQuote); err != nil {
		return err
	}
	job.Usage = &initialQuote
	generator := routedImage{s: s, model: model, userID: u.ID, billingID: job.ID}
	f.Workflow.Nodes[i].ImageGeneration = job
	if err = s.storeDefinition(ctx, f); err != nil {
		s.finishGenerationBilling(ctx, u.ID, job.ID, nil, true)
		return err
	}
	s.imageJobs.Store(key, job.ID)
	// Detached from the submitting HTTP request. State and history are persisted in the workflow.
	jobCtx := ctxutil.WithCurrentUser(s.imageDeliveryCtx, u)
	jobCtx = ctxutil.WithRequestID(jobCtx, ctxutil.RequestID(ctx))
	jobCtx = withUsage(jobCtx, trace)
	jobCtx = withAdmission(jobCtx, admission)
	accepted = true
	trace.receipt(initialQuote)
	trace.event("info", "已进入图片生成队列，等待可用并发名额")
	workerCtx, workerDone, workerStarted := s.beginImageWorker(jobCtx, job.ID)
	if !workerStarted {
		admission.release()
		return nil
	}
	if !s.startImageBackground(func() {
		defer workerDone()
		defer admission.release()
		handedOff := false
		defer func() {
			if !handedOff {
				s.imageJobs.CompareAndDelete(key, job.ID)
			}
		}()
		// Local queue waiting does not consume the generation timeout.
		ctx, cancel := context.WithCancel(workerCtx)
		defer cancel()
		ctx = s.withImageQueue(ctx, job.ID)
		ctx = withImageRequestTrace(ctx, trace)
		ctx = withImageProgress(ctx, func(phase string) {
			s.updateImagePhase(jobCtx, id, nodeID, job.ID, phase)
		})
		initialUsage := initialQuote
		usage := &initialUsage
		generator.replaceQuote = func(quote meter.Usage) {
			// Only called before an unaccepted route attempt. A known -> unknown
			// switch must not leave the old small estimate in its next checkpoint.
			usage = &quote
			if trace != nil {
				trace.mu.Lock()
				copyQuote := quote
				trace.r.Usage = &copyQuote
				trace.mu.Unlock()
			}
		}
		var finalErr error
		defer func() {
			if !handedOff {
				trace.finish(usageOutcome(finalErr), finalErr, usage, s.billing != nil)
			}
		}()
		var delivery *domain.ImageDelivery
		var submission *domain.ImageSubmission
		if s.imageSubmissions != nil {
			ctx = contract.WithImageTaskRecorder(ctx, func(source contract.ImageTaskSubmission) error {
				r := domain.ImageDelivery{ID: job.ID, OwnerID: u.ID, WorkflowID: id, NodeID: nodeID, RequestID: ctxutil.RequestID(jobCtx), Title: n.Title, CreatedAt: nowStr(), Usage: usage,
					Version: ImageVersionDTO{ID: job.ID, Source: "generated", CreatedAt: nowStr(), Prompt: prompt, Model: n.Model, Params: params, References: snapRefs}}
				if trace != nil {
					r.UsageID = trace.r.ID
				}
				if submission != nil {
					r = submission.Delivery
					r.Usage = usage
				}
				saved, err := s.newImageSubmission(jobCtx, source, r, admission.targets)
				if err != nil {
					return err
				}
				submission = &saved
				return nil
			})
		}
		if s.imageDeliveries != nil {
			ctx = contract.WithImageDeliveryRecorder(ctx, func(source contract.ImageDeliverySource) error {
				r := domain.ImageDelivery{ID: job.ID, OwnerID: u.ID, WorkflowID: id, NodeID: nodeID, RequestID: ctxutil.RequestID(jobCtx), Title: n.Title, CreatedAt: nowStr(), Source: source, Usage: usage,
					Version: ImageVersionDTO{ID: job.ID, Source: "generated", CreatedAt: nowStr(), Prompt: prompt, Model: n.Model, Params: params, References: snapRefs}}
				if trace != nil {
					r.UsageID = trace.r.ID
				}
				delivery = &r
				if err := s.checkpointImageDelivery(jobCtx, &r, trace); err != nil {
					return err
				}
				return nil
			})
		}
		ctx = meter.WithObserver(ctx, func(info meter.Usage) error {
			trace.receipt(info)
			chargeCtx, chargeCancel := context.WithTimeout(jobCtx, 10*time.Second)
			defer chargeCancel()
			if s.billing != nil {
				if e := s.billing.Observe(chargeCtx, u.ID, job.ID, info); e != nil {
					return e
				}
			}
			if usage == nil {
				usage = &meter.Usage{}
			}
			if info.CostSource != "" {
				usage.CostSource = info.CostSource
			}
			if info.TaskID != "" {
				usage.TaskID = info.TaskID
			}
			usage.Status = info.Status
			if info.EstimatedCost != "" {
				usage.EstimatedCost = info.EstimatedCost
			}
			usage.CopyPricing(info)
			if info.Tokens != nil {
				usage.Tokens = info.Tokens
			}
			if info.Settled {
				usage.ActualCost = info.ActualCost
				usage.Settled = true
			}
			if submission != nil {
				submission.Delivery.Usage = usage
				if err := s.imageSubmissions.Save(chargeCtx, *submission); err != nil {
					return err
				}
			}
			unlock := s.lockWorkflow(chargeCtx, id)
			defer unlock()
			latest, e := s.loadDefinition(chargeCtx, id)
			if e != nil {
				return e
			}
			for k := range latest.Workflow.Nodes {
				target := &latest.Workflow.Nodes[k]
				if target.ID == nodeID && target.ImageGeneration != nil && target.ImageGeneration.ID == job.ID {
					copyUsage := *usage
					target.ImageGeneration.Usage = &copyUsage
					if info.Status == "running" || info.Status == "in_progress" {
						advanceImagePhase(target.ImageGeneration, "generating")
					}
					return s.storeDefinition(chargeCtx, latest)
				}
			}
			return nil
		})
		releaseSlot, e := s.slots.acquire(ctx, u.ID, "")
		var media imagegen.MediaDTO
		if e == nil {
			defer releaseSlot()
			request.References, e = s.queuedImageReferences(ctx, snapRefs, limits)
			if e == nil {
				trace.running()
				media, e = generator.Generate(ctx, request)
			}
		}
		if delivery != nil {
			delivery.Usage = usage
			handedOff = true
			if e != nil {
				trace.event("warn", "上游已生成，费用记录待核对；继续获取原图")
			}
			s.launchImageDelivery(jobCtx, *delivery, trace)
			return
		}
		var assetID string
		if submission != nil {
			submission.Delivery.Usage = usage
			var terminal *contract.ImageTaskTerminalError
			if errors.As(e, &terminal) {
				submission.TerminalError = cleanUsageText(e.Error(), []string{submission.Submission.Credential})
				for attempt := 1; ; attempt++ {
					if s.finishImageSubmissionFailure(jobCtx, submission, trace) {
						handedOff = true
						s.imageJobs.CompareAndDelete(key, job.ID)
						return
					}
					if !s.waitImageDelivery(jobCtx, attempt) {
						handedOff = true
						return
					}
				}
			}
			handedOff = true
			trace.event("warn", "图片任务尚未确认完成，已保存恢复记录；继续原任务，不重复创建")
			s.launchImageSubmission(jobCtx, *submission, trace)
			return
		}
		if e == nil {
			name := contract.GeneratedAssetName(n.Title, media.Mime, media.Name)
			assetID, media.Name, e = s.assetSink.SaveAsset(ctx, "工作流产物", name, media.Data)
		}
		finalErr = e
		finishCtx, finishCancel := context.WithTimeout(jobCtx, 30*time.Second)
		defer finishCancel()
		if e != nil {
			usage = s.finishGenerationBilling(finishCtx, u.ID, job.ID, usage, true)
		}
		release := s.lockWorkflow(finishCtx, id)
		defer release()
		latest, loadErr := s.loadDefinition(finishCtx, id)
		if loadErr != nil {
			finalErr = loadErr
			if e == nil {
				usage = s.finishGenerationBilling(finishCtx, u.ID, job.ID, usage, true)
			}
			return
		}
		index := slices.IndexFunc(latest.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == nodeID })
		if index < 0 {
			// 任务块已删除：图片已存入资产库「工作流产物」，与持久化取回路径一致按正常生成结算；
			// 保存失败（e != nil）时上面已按失败退款。
			if e == nil {
				usage = s.finishGenerationBilling(finishCtx, u.ID, job.ID, usage, false)
				trace.event("info", "任务块已删除，图片已保存到资产库「工作流产物」")
			}
			return
		}
		target := &latest.Workflow.Nodes[index]
		if target.ImageGeneration == nil || target.ImageGeneration.ID != job.ID {
			finalErr = fmt.Errorf("生成任务记录已变更，未覆盖新的任务")
			if e == nil {
				usage = s.finishGenerationBilling(finishCtx, u.ID, job.ID, usage, true)
			}
			return
		}
		previous := *target
		if e == nil {
			usage = s.finishGenerationBilling(finishCtx, u.ID, job.ID, usage, false)
		}
		state := &ImageGenerationDTO{ID: job.ID, Model: job.Model, Status: "succeeded", Usage: usage, Phase: "completed", Progress: 100, ProgressKind: "stage", ResultAssetID: assetID}
		if e != nil {
			state.Status = "failed"
			state.Phase = "failed"
			state.Progress = target.ImageGeneration.Progress
			state.ResultAssetID = ""
			state.Error = e.Error()
		} else {
			version := ImageVersionDTO{ID: job.ID, Source: "generated", CreatedAt: nowStr(), Prompt: prompt, Model: n.Model, Params: params, References: snapRefs, Attachment: AttachmentDTO{AssetID: assetID, Name: media.Name, Kind: "img", Mime: media.Mime, Size: int64(len(media.Data))}}
			target.ImageHistory = append(target.ImageHistory, version)
			target.ImageCurrentID = version.ID
			target.Attachments = []AttachmentDTO{version.Attachment}
		}
		target.ImageGeneration = state
		latest.Workflow.UpdatedAt = nowStr()
		if err := s.storeDefinition(finishCtx, latest); err != nil {
			finalErr = fmt.Errorf("保存图片生成结果失败: %w", err)
			s.logger.Error("保存图片生成状态失败")
			state.Usage = s.finishGenerationBilling(finishCtx, u.ID, job.ID, usage, true)
			usage = state.Usage
			state.Status = "failed"
			state.Phase = "failed"
			state.Progress = previous.ImageGeneration.Progress
			state.ResultAssetID = ""
			state.Error = "保存图片生成结果失败"
			*target = previous
			target.ImageGeneration = state
			if err := s.storeDefinition(finishCtx, latest); err != nil {
				s.logger.Error("保存图片生成失败状态失败")
			}
		}
	}) {
		workerDone()
		admission.release()
	}
	return nil
}
func (s *service) ImageGeneration(ctx context.Context, id, nodeID string) (NodeDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return NodeDTO{}, err
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return NodeDTO{}, err
	}
	for i, n := range f.Workflow.Nodes {
		if n.ID == nodeID && n.Role == roleImage {
			if n.ImageGeneration != nil && n.ImageGeneration.Status == "running" {
				if !n.ImageGeneration.Paused && !s.imageJobRunning(u.ID, id, nodeID) && !imageDeliveryPhase(n.ImageGeneration.Phase) {
					usage := s.finishGenerationBilling(ctx, u.ID, n.ImageGeneration.ID, n.ImageGeneration.Usage, true)
					n.ImageGeneration = &ImageGenerationDTO{ID: n.ImageGeneration.ID, Model: n.ImageGeneration.Model, Status: "failed", Usage: usage, Error: "服务重启后生成已中断，请核对服务商任务记录后重试"}
					f.Workflow.Nodes[i] = n
					if err := s.storeDefinition(ctx, f); err != nil {
						return NodeDTO{}, err
					}
				}
			}
			return s.projectImageQueue(n), nil
		}
	}
	return NodeDTO{}, ErrNodeNotFound
}

// Preserve server-owned status and newly generated versions against stale autosaves.
func preserveImageGeneration(incoming []NodeDTO, stored []NodeDTO) {
	for i := range incoming {
		n := &incoming[i]
		n.ImageGeneration = nil
		for _, old := range stored {
			if old.ID != n.ID || n.Role != roleImage {
				continue
			}
			n.ImageGeneration = old.ImageGeneration
			for _, v := range old.ImageHistory {
				if v.Source != "generated" {
					continue
				}
				if !slices.ContainsFunc(n.ImageHistory, func(x ImageVersionDTO) bool { return x.ID == v.ID }) {
					n.ImageHistory = append(n.ImageHistory, v)
					if v.ID == old.ImageCurrentID {
						n.ImageCurrentID = v.ID
						n.Attachments = []AttachmentDTO{v.Attachment}
					}
				}
			}
			// Undoing to an empty draft must not leave preserved generated
			// history without a current version. Retain the previous selection,
			// including an uploaded version if that is what the user selected.
			if n.ImageCurrentID == "" && len(n.ImageHistory) > 0 {
				for _, v := range old.ImageHistory {
					if v.ID != old.ImageCurrentID {
						continue
					}
					if !slices.ContainsFunc(n.ImageHistory, func(x ImageVersionDTO) bool { return x.ID == v.ID }) {
						n.ImageHistory = append(n.ImageHistory, v)
					}
					n.ImageCurrentID, n.Attachments = v.ID, []AttachmentDTO{v.Attachment}
					break
				}
			}
		}
	}
}
