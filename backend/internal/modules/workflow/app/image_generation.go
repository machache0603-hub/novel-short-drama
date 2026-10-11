package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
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
		for _, m := range g.Members {
			if m.Blocked {
				continue
			}
			for _, p := range s.imageModels.managed {
				if p.ID == m.Provider && p.Enabled && p.Key != "" && slices.Contains(p.Models, g.Model) {
					ready = true
				}
			}
		}
		out.List = append(out.List, ImageModelDTO{Ref: "route-image:" + g.Model, Name: g.Name, Icon: g.Icon, Ready: g.Enabled && ready})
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
// nodes it just persisted without opening concurrent manual generation.
func (s *service) generateImage(ctx context.Context, id, nodeID, planningRun string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return err
	}
	i := slices.IndexFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == nodeID && n.Role == roleImage && !n.ImageDisplayOnly })
	if i < 0 {
		return ErrNodeNotFound
	}
	n := f.Workflow.Nodes[i]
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
	model, routed := routeModel(s.routedRef(n.Model, "image"), "image")
	if !routed {
		return ErrImageModelUnavailable
	}
	_, targets := s.routeCandidates("image", model)
	if len(targets) == 0 {
		return ErrImageModelUnavailable
	}
	key := imageJobKey{userID: u.ID, workflowID: id, nodeID: nodeID}
	if s.imageJobRunning(u.ID, id, nodeID) {
		return ErrAlreadyRun
	}
	s.mu.Lock()
	running := false
	for _, run := range s.runs {
		if run.wfID == id && run.ownerID == u.ID && run.snapshot().Status == "running" && (planningRun == "" || run.id != planningRun) {
			running = true
		}
	}
	s.mu.Unlock()
	if running {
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
	seen := map[string]bool{}
	snapRefs := []AttachmentDTO{}
	total := 0
	for _, a := range refs {
		if seen[a.AssetID] {
			continue
		}
		seen[a.AssetID] = true
		if len(seen) > 14 {
			return invalidImageConfiguration(fmt.Errorf("参考图最多 14 张"))
		}
		file, e := s.assets.ReadAsset(ctx, a.AssetID)
		if e != nil {
			return invalidImageConfiguration(fmt.Errorf("无法读取参考图"))
		}
		total += len(file.Data)
		if !strings.HasPrefix(file.Mime, "image/") || len(file.Data) >= 50<<20 || total >= 80<<20 {
			return invalidImageConfiguration(fmt.Errorf("参考图格式无效或超过大小限制（单张小于 50MB，合计小于 80MB）"))
		}
		request.References = append(request.References, imagegen.ReferenceDTO{Name: a.Name, Mime: file.Mime, Data: file.Data})
		snapRefs = append(snapRefs, a)
	}
	request.Prompt, err = resolveImagePrompt(prompt, snapRefs, f.Workflow, nodeID)
	if err != nil {
		return err
	}
	generator := routedImage{s, model}
	job := &ImageGenerationDTO{ID: "img_" + randHex(12), Status: "running"}
	if s.billing != nil {
		if err = s.billing.Begin(ctx, u.ID, job.ID, n.Title); err != nil {
			return err
		}
	}
	f.Workflow.Nodes[i].ImageGeneration = job
	if err = s.storeDefinition(ctx, f); err != nil {
		return err
	}
	s.imageJobs.Store(key, job.ID)
	// Detached from the submitting HTTP request. State and history are persisted in the workflow.
	jobCtx := ctxutil.WithCurrentUser(context.Background(), u)
	go func() {
		defer s.imageJobs.Delete(key)
		ctx, cancel := context.WithTimeout(jobCtx, 31*time.Minute)
		defer cancel()
		var usage *meter.Usage
		ctx = meter.WithObserver(ctx, func(info meter.Usage) error {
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
					return s.storeDefinition(chargeCtx, latest)
				}
			}
			return nil
		})
		releaseSlot, e := s.slots.acquire(ctx, u.ID, "")
		var media imagegen.MediaDTO
		if e == nil {
			defer releaseSlot()
			media, e = generator.Generate(ctx, request)
		}
		var assetID string
		if e == nil {
			name := contract.GeneratedAssetName(n.Title, media.Mime, media.Name)
			assetID, media.Name, e = s.assetSink.SaveAsset(ctx, "工作流产物", name, media.Data)
		}
		finishCtx, finishCancel := context.WithTimeout(jobCtx, 30*time.Second)
		defer finishCancel()
		release := s.lockWorkflow(finishCtx, id)
		defer release()
		latest, loadErr := s.loadDefinition(finishCtx, id)
		if loadErr != nil {
			return
		}
		index := slices.IndexFunc(latest.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == nodeID })
		if index < 0 {
			return
		}
		target := &latest.Workflow.Nodes[index]
		if s.billing != nil && (usage == nil || !usage.Settled) {
			if usage == nil {
				usage = &meter.Usage{}
			}
			usage.Status = "待核对"
			if err := s.billing.Finish(finishCtx, u.ID, job.ID); err != nil {
				s.logger.Error("记录图片待核对消费失败")
			}
		}
		state := &ImageGenerationDTO{ID: job.ID, Status: "succeeded", Usage: usage}
		if e != nil {
			state.Status = "failed"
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
			s.logger.Error("保存图片生成状态失败")
		}
	}()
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
				if !s.imageJobRunning(u.ID, id, nodeID) {
					n.ImageGeneration = &ImageGenerationDTO{ID: n.ImageGeneration.ID, Status: "failed", Error: "服务重启后等待已中断，请核对服务商任务记录，避免重复扣费"}
					f.Workflow.Nodes[i] = n
					if err := s.storeDefinition(ctx, f); err != nil {
						return NodeDTO{}, err
					}
				}
			}
			return n, nil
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
		}
	}
}
