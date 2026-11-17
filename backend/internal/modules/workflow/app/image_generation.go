package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"crypto/sha256"
	"encoding/hex"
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
		out.List = append(out.List, ImageModelDTO{Ref: "route-image:" + g.Model, Name: g.Name, Icon: g.Icon, Ready: g.Enabled && ready, Price: price, RequestPrice: requestPriceOnly(price), Capabilities: capabilities, PriceDescription: s.retailDescription(ctx, "route-image:"+g.Model, "image", prices)})
	}
	if len(out.List) > 0 {
		out.Message = ""
	}
	return out, nil
}
func (s *service) GenerateImage(ctx context.Context, id, nodeID string) error {
	return s.generateImage(ctx, id, nodeID, "")
}

// imageReferenceFingerprint 固定受理时检查过的参考图字节；排队后重新鉴权读取，内容变化即拒绝。
type imageReferenceFingerprint struct {
	AssetID string
	Size    int64
	SHA256  string
}

// preparedImage 只保留请求元数据、素材身份与指纹，不在排队期间持有原图。
type preparedImage struct {
	model        string
	admission    *routeAdmission
	request      imagegen.RequestDTO
	snapRefs     []AttachmentDTO
	fingerprints []imageReferenceFingerprint
	limits       contract.EffectiveImageReferenceLimits
	params       *ImageConfigDTO
	prompt       string
	quote        meter.Usage
}

func (p *preparedImage) release() {
	if p != nil && p.admission != nil {
		p.admission.release()
	}
}

// prepareImageRequest 校验模型、参数与实际参考图，并对每个候选渠道复核请求体积；
// 不创建任务、不占用余额。新旧入口共用，新入口在工作流长锁之外调用。
func (s *service) prepareImageRequest(ctx context.Context, n NodeDTO, refs []AttachmentDTO, promptGraph WorkflowDTO) (*preparedImage, error) {
	if s.imageModels == nil {
		return nil, ErrImageModelUnavailable
	}
	model, routed := routeModel(s.routedRef(n.Model, "image"), "image")
	if !routed {
		return nil, ErrImageModelUnavailable
	}
	if _, targets := s.routeCandidates("image", model); len(targets) == 0 {
		return nil, ErrImageModelUnavailable
	}
	if s.assetSink == nil || s.assets == nil {
		return nil, invalidImageConfiguration(fmt.Errorf("图片资产服务不可用"))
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
		return nil, invalidImageConfiguration(fmt.Errorf("请填写图片提示词"))
	}
	if _, err := imagegen.ImageSize(params.AspectRatio, params.Resolution); err != nil {
		return nil, invalidImageConfiguration(err)
	}
	request := imagegen.RequestDTO{Prompt: prompt, Model: model, AspectRatio: params.AspectRatio, Resolution: params.Resolution, Quality: params.Quality}
	admission, err := s.acceptRetailRoute(ctx, "image", model)
	if err != nil {
		return nil, err
	}
	prepared := &preparedImage{model: model, admission: admission, params: params, prompt: prompt}
	ok := false
	defer func() {
		if !ok {
			prepared.release()
		}
	}()
	limits := imageRouteReferenceLimits(admission.targets, model)
	budgets := make([]imageReferenceBudget, len(admission.targets))
	for i, target := range admission.targets {
		budgets[i].target = target
	}
	seen := map[string]bool{}
	total := int64(0)
	for _, a := range refs {
		if seen[a.AssetID] {
			continue
		}
		seen[a.AssetID] = true
		if e := limits.ImageReferenceBounds.Validate(len(seen), 0, 0); e != nil {
			return nil, invalidImageConfiguration(e)
		}
		file, e := s.assets.ReadAsset(ctx, a.AssetID)
		if e != nil {
			return nil, invalidImageConfiguration(fmt.Errorf("无法读取参考图"))
		}
		total += int64(len(file.Data))
		if !strings.HasPrefix(file.Mime, "image/") {
			return nil, invalidImageConfiguration(fmt.Errorf("参考图格式无效"))
		}
		if e := limits.ImageReferenceBounds.Validate(len(seen), int64(len(file.Data)), total); e != nil {
			return nil, invalidImageConfiguration(e)
		}
		a.Name = imageReferenceSnapshotName(a.Name, file)
		for i := range budgets {
			budgets[i].probe(ctx, model, imagegen.ReferenceDTO{Name: a.Name, Mime: file.Mime, Data: file.Data})
		}
		sum := sha256.Sum256(file.Data)
		prepared.fingerprints = append(prepared.fingerprints, imageReferenceFingerprint{AssetID: a.AssetID, Size: int64(len(file.Data)), SHA256: hex.EncodeToString(sum[:])})
		// Validate now, but do not retain full reference files in waiting jobs.
		// Read and authorize them again only after receiving execution capacity.
		request.References = append(request.References, imagegen.ReferenceDTO{Name: a.Name, Mime: file.Mime})
		prepared.snapRefs = append(prepared.snapRefs, a)
	}
	request.Prompt, err = resolveImagePrompt(prompt, prepared.snapRefs, promptGraph, n.ID)
	if err != nil {
		return nil, err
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
			return nil, invalidImageConfiguration(err)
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
		return nil, invalidImageConfiguration(referenceErr)
	}
	admission.targets = eligible
	params.Quality = request.Quality
	prepared.request, prepared.limits = request, limits
	prepared.quote, err = imageTargetQuote(admission.targets[0], request)
	if err != nil {
		return nil, invalidImageConfiguration(err)
	}
	if err = s.authorizeLegacyQuote(ctx, &prepared.quote, admission, -1, -1, 0); err != nil {
		return nil, invalidImageConfiguration(err)
	}
	ok = true
	return prepared, nil
}

// imageJob 是已受理图片任务的执行上下文；原 img_ 编号、提示词、参数与参考快照固定不变。
type imageJob struct {
	user            ctxutil.User
	requestID       string
	workflowID      string
	nodeID          string
	title           string
	nodeModel       string
	job             *ImageGenerationDTO
	prepared        *preparedImage
	trace           *usageTrace
	expectedCurrent *string
}

// startImageJob 在任务已持久化后启动后台执行；进度、费用回执和结果只按原 img_ 写回本节点。
func (s *service) startImageJob(spec imageJob) {
	u, id, nodeID, job, trace := spec.user, spec.workflowID, spec.nodeID, spec.job, spec.trace
	prepared := spec.prepared
	admission, request, snapRefs, limits := prepared.admission, prepared.request, prepared.snapRefs, prepared.limits
	prompt, params, initialQuote := prepared.prompt, prepared.params, prepared.quote
	key := imageJobKey{userID: u.ID, workflowID: id, nodeID: nodeID}
	generator := routedImage{s: s, model: prepared.model, userID: u.ID, billingID: job.ID}
	// Detached from the submitting HTTP request. State and history are persisted per node.
	jobCtx := ctxutil.WithCurrentUser(s.imageDeliveryCtx, u)
	jobCtx = ctxutil.WithRequestID(jobCtx, spec.requestID)
	jobCtx = withUsage(jobCtx, trace)
	jobCtx = withAdmission(jobCtx, admission)
	bindQuoteIdentity(jobCtx, job.ID, &initialQuote)
	jobCtx = withBillingQuote(jobCtx, initialQuote)
	trace.receipt(initialQuote)
	trace.event("info", "已进入图片生成队列，等待可用并发名额")
	workerCtx, workerDone, workerStarted := s.beginImageWorker(jobCtx, job.ID)
	if !workerStarted {
		admission.release()
		return
	}
	version := func(attachment AttachmentDTO) ImageVersionDTO {
		return ImageVersionDTO{ID: job.ID, Source: "generated", CreatedAt: nowStr(), Prompt: prompt, Model: spec.nodeModel, Params: params, References: snapRefs, Attachment: attachment}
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
		newDelivery := func() domain.ImageDelivery {
			r := domain.ImageDelivery{ID: job.ID, OwnerID: u.ID, WorkflowID: id, NodeID: nodeID, RequestID: ctxutil.RequestID(jobCtx), Title: spec.title, CreatedAt: nowStr(), Usage: usage,
				Version: version(AttachmentDTO{}), ExpectedCurrentID: spec.expectedCurrent}
			if trace != nil {
				r.UsageID = trace.r.ID
			}
			return r
		}
		if s.imageSubmissions != nil {
			ctx = contract.WithImageTaskRecorder(ctx, func(source contract.ImageTaskSubmission) error {
				r := newDelivery()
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
				r := newDelivery()
				r.Source = source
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
			copyUsage := *usage
			_, err := s.updateImageJob(chargeCtx, id, nodeID, job.ID, func(n *NodeDTO) bool {
				receipt := copyUsage
				n.ImageGeneration.Usage = &receipt
				if info.Status == "running" || info.Status == "in_progress" {
					advanceImagePhase(n.ImageGeneration, "generating")
				}
				return true
			})
			return err
		})
		releaseSlot, e := s.slots.acquire(ctx, u.ID, "")
		var media imagegen.MediaDTO
		if e == nil {
			defer releaseSlot()
			request.References, e = s.fixedImageReferences(ctx, snapRefs, prepared.fingerprints, limits)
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
			name := contract.GeneratedAssetName(spec.title, media.Mime, media.Name)
			assetID, media.Name, e = s.assetSink.SaveAsset(ctx, "工作流产物", name, media.Data)
		}
		finalErr = e
		finishCtx, finishCancel := context.WithTimeout(jobCtx, 30*time.Second)
		defer finishCancel()
		if e != nil {
			usage = s.finishGenerationBilling(finishCtx, u.ID, job.ID, usage, true)
		}
		if outcome := s.finishSyncImageJob(finishCtx, u.ID, spec, usage, assetID, media, e, version); outcome != nil {
			finalErr, usage = outcome.err, outcome.usage
		}
	}) {
		workerDone()
		admission.release()
	}
}

type syncImageOutcome struct {
	err   error
	usage *meter.Usage
}

// finishSyncImageJob 只写回原节点：删除后的块保留资产并按正常生成结算；
// 任务已被替换时不覆盖新任务；保存结果失败按原规则退款并写入失败状态。
func (s *service) finishSyncImageJob(ctx context.Context, owner int64, spec imageJob, usage *meter.Usage, assetID string, media imagegen.MediaDTO, generationErr error, version func(AttachmentDTO) ImageVersionDTO) *syncImageOutcome {
	id, nodeID, job := spec.workflowID, spec.nodeID, spec.job
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	current, err := s.loadImageNode(ctx, id, nodeID)
	if errors.Is(err, ErrNodeNotFound) {
		// 任务块已删除：图片已存入资产库「工作流产物」，与持久化取回路径一致按正常生成结算；
		// 保存失败（generationErr != nil）时调用方已按失败退款。
		if generationErr == nil {
			usage = s.finishGenerationBilling(ctx, owner, job.ID, usage, false)
			spec.trace.event("info", "任务块已删除，图片已保存到资产库「工作流产物」")
		}
		return &syncImageOutcome{err: generationErr, usage: usage}
	}
	if err != nil {
		if generationErr == nil {
			usage = s.finishGenerationBilling(ctx, owner, job.ID, usage, true)
		}
		return &syncImageOutcome{err: err, usage: usage}
	}
	if current.ImageGeneration == nil || current.ImageGeneration.ID != job.ID {
		if generationErr == nil {
			usage = s.finishGenerationBilling(ctx, owner, job.ID, usage, true)
		}
		return &syncImageOutcome{err: fmt.Errorf("生成任务记录已变更，未覆盖新的任务"), usage: usage}
	}
	if generationErr == nil {
		usage = s.finishGenerationBilling(ctx, owner, job.ID, usage, false)
	}
	write := func(success bool, message string, settled *meter.Usage) error {
		_, err := s.updateImageNodeLocked(ctx, id, nodeID, func(n *NodeDTO) (bool, error) {
			if n.ImageGeneration == nil || n.ImageGeneration.ID != job.ID {
				return false, nil
			}
			state := &ImageGenerationDTO{ID: job.ID, Model: job.Model, Status: "succeeded", Usage: settled, Phase: "completed", Progress: 100, ProgressKind: "stage", ResultAssetID: assetID}
			if !success {
				state = &ImageGenerationDTO{ID: job.ID, Model: job.Model, Status: "failed", Usage: settled, Phase: "failed", Progress: n.ImageGeneration.Progress, ProgressKind: "stage", Error: message}
			} else {
				v := version(AttachmentDTO{AssetID: assetID, Name: media.Name, Kind: "img", Mime: media.Mime, Size: int64(len(media.Data))})
				if !slices.ContainsFunc(n.ImageHistory, func(old ImageVersionDTO) bool { return old.ID == v.ID }) {
					n.ImageHistory = append(n.ImageHistory, v)
				}
				// 生成期间用户改选其他版本时只追加历史，不覆盖新的选择。
				if spec.expectedCurrent == nil || *spec.expectedCurrent == n.ImageCurrentID {
					n.ImageCurrentID = v.ID
					n.Attachments = []AttachmentDTO{v.Attachment}
				}
			}
			n.ImageGeneration = state
			return true, nil
		})
		return err
	}
	if generationErr != nil {
		_ = write(false, generationErr.Error(), usage)
		return &syncImageOutcome{err: generationErr, usage: usage}
	}
	if err := write(true, "", usage); err != nil {
		s.logger.Error("保存图片生成状态失败")
		refunded := s.finishGenerationBilling(ctx, owner, job.ID, usage, true)
		if e := write(false, "保存图片生成结果失败", refunded); e != nil {
			s.logger.Error("保存图片生成失败状态失败")
		}
		return &syncImageOutcome{err: fmt.Errorf("保存图片生成结果失败: %w", err), usage: refunded}
	}
	return &syncImageOutcome{usage: usage}
}

// planningRun is internal-only: a running text planner may submit the image
// nodes it just persisted; manual generation still reserves its own node.
// 旧接口保留原整图受理契约；后台执行与新独立入口共用，进度和结果只写回原节点。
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
	key := imageJobKey{userID: u.ID, workflowID: id, nodeID: nodeID}
	// 新独立入口正在受理同一节点时，旧接口不能并行受理第二份任务。
	if _, admitting := s.nodeSubmissionActive.Load(nodeSubmissionKey(u.ID, id, nodeID)); admitting {
		return ErrAlreadyRun
	}
	if s.imageJobOrphaned(ctx, u.ID, id, nodeID, n.ImageGeneration) {
		// 显式重新提交时，依据持久证据结束重启前遗留的任务，并按原规则释放其费用。
		old := *n.ImageGeneration
		usage := s.finishGenerationBilling(ctx, u.ID, old.ID, old.Usage, true)
		n.ImageGeneration = &ImageGenerationDTO{ID: old.ID, Model: old.Model, Status: "failed", Phase: "failed", Usage: usage, Progress: old.Progress, ProgressKind: old.ProgressKind, Error: imageInterruptedMessage}
		f.Workflow.Nodes[i] = n
	}
	if s.imageJobRunning(u.ID, id, nodeID) || n.ImageGeneration != nil && n.ImageGeneration.Status == "running" {
		return ErrAlreadyRun
	}
	if s.workflowNodeRunActive(u.ID, id, nodeID, planningRun) {
		return ErrAlreadyRun
	}
	refs := []AttachmentDTO{}
	if n.Image != nil {
		refs = append(refs, n.Image.References...)
	}
	for _, edge := range f.Workflow.Edges {
		if edge.To == nodeID && edge.Kind != "version" {
			for _, source := range f.Workflow.Nodes {
				if source.ID == edge.From {
					current, err := namedImageReferenceSource(source)
					if err != nil {
						return err
					}
					source = current
					for _, a := range source.Attachments {
						if a.Kind == "img" {
							refs = append(refs, a)
						}
					}
				}
			}
		}
	}
	prepared, err := s.prepareImageRequest(ctx, n, refs, f.Workflow)
	if err != nil {
		return err
	}
	defer func() {
		if !accepted {
			prepared.release()
		}
	}()
	job := &ImageGenerationDTO{ID: "img_" + randHex(12), Model: n.Model, Status: "running", Phase: "queued", ProgressKind: "stage"}
	if err = s.beginImageBilling(ctx, u.ID, job.ID, n.Title, prepared.quote); err != nil {
		return err
	}
	quote := prepared.quote
	job.Usage = &quote
	// 先登记本进程任务，再持久化运行状态；纯读取投影不会把受理窗口误判为中断。
	s.imageJobs.Store(key, job.ID)
	f.Workflow.Nodes[i].ImageGeneration = job
	if err = s.storeDefinition(ctx, f); err != nil {
		s.imageJobs.CompareAndDelete(key, job.ID)
		s.finishGenerationBilling(ctx, u.ID, job.ID, nil, true)
		return err
	}
	accepted = true
	expected := n.ImageCurrentID
	s.startImageJob(imageJob{user: u, requestID: ctxutil.RequestID(ctx), workflowID: id, nodeID: nodeID, title: n.Title, nodeModel: n.Model, job: job, prepared: prepared, trace: trace, expectedCurrent: &expected})
	return nil
}

// ImageGeneration 是旧版单节点状态读取：只读投影，不因进程内没有 worker 而失败、退款或写回。
func (s *service) ImageGeneration(ctx context.Context, id, nodeID string) (NodeDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return NodeDTO{}, err
	}
	n, err := s.loadImageNode(ctx, id, nodeID)
	if err != nil {
		return NodeDTO{}, err
	}
	if n.Role != roleImage {
		return NodeDTO{}, ErrNodeNotFound
	}
	return s.projectImageNode(ctx, u.ID, id, n), nil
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
