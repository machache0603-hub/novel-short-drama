package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/publicerr"
)

// 本站受理编号（submissionId）与原 img_ 任务是两层身份：前者只用于浏览器到本站的去重与核对，
// 后者固定后用于执行、上游 image-tasks 幂等键与成品恢复。二者均不复用视频受理记录。
func imageAdmissionMarker(submissionID string) string { return "image:" + submissionID }

// SubmitNodeImage 先持久化本站编号和固定 img_ 编号，再保存当前草稿与实际输入快照；
// 素材读取和请求准备在工作流长锁之外进行，最终短锁复核后才占用余额并受理。
func (s *service) SubmitNodeImage(ctx context.Context, workflowID, nodeID string, req domain.NodeImageSubmissionRequest) (domain.NodeImageSubmissionDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return domain.NodeImageSubmissionDTO{}, ErrUnauthorized
	}
	if !nodeSubmissionID.MatchString(req.SubmissionID) || req.Node.ID != nodeID || req.Node.Role != roleImage || req.Node.ImageDisplayOnly || req.Node.MediaDisplayOnly || len(req.Inputs) > 255 || len(req.Edges) > 2048 {
		return domain.NodeImageSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	repo, ok := s.repo.(nodeImageRepository)
	if !ok {
		return domain.NodeImageSubmissionDTO{}, errors.New("独立任务存储不可用")
	}
	// 摘要区分省略与显式空入边，并带任务类型；同编号不同内容一律拒绝。
	encoded, err := json.Marshal(struct {
		Kind    string
		Request domain.NodeImageSubmissionRequest
	}{domain.NodeSubmissionKindImage, req})
	if err != nil {
		return domain.NodeImageSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	digest := sha256.Sum256(encoded)
	hash := hex.EncodeToString(digest[:])
	key, marker := nodeSubmissionKey(u.ID, workflowID, nodeID), imageAdmissionMarker(req.SubmissionID)

	unlock := s.lockWorkflow(ctx, workflowID)
	locked := true
	release := func() {
		if locked {
			locked = false
			unlock()
		}
	}
	defer release()
	if old, e := repo.LoadNodeImageSubmission(ctx, workflowID, req.SubmissionID); e == nil {
		release()
		if old.NodeID != nodeID || old.PayloadHash != hash {
			return domain.NodeImageSubmissionDTO{}, domain.ErrNodeSubmissionReuse
		}
		return s.nodeImageSubmissionProjection(ctx, repo, workflowID, old), nil
	} else if !errors.Is(e, domain.ErrNodeSubmissionNotFound) {
		return domain.NodeImageSubmissionDTO{}, e
	}
	// 与视频共享同一节点受理键：同一块同一时刻只能有一份新旧入口的受理在进行。
	if _, busy := s.nodeSubmissionActive.LoadOrStore(key, marker); busy {
		return domain.NodeImageSubmissionDTO{}, domain.ErrNodeSubmissionBusy
	}
	defer s.nodeSubmissionActive.CompareAndDelete(key, marker)
	if pending, e := repo.PendingNodeImageSubmission(ctx, workflowID, nodeID); e == nil && pending.SubmissionID != req.SubmissionID {
		projection := s.nodeImageSubmissionProjection(ctx, repo, workflowID, pending)
		if projection.Status != "failed" && projection.Status != "accepted" {
			return domain.NodeImageSubmissionDTO{}, domain.ErrNodeSubmissionBusy
		}
		pending.Phase, pending.ErrorMessage, pending.UpdatedAt = projection.Status, projection.Message, nowStr()
		if e = repo.StoreNodeImageSubmission(ctx, workflowID, pending); e != nil {
			return domain.NodeImageSubmissionDTO{}, e
		}
	} else if e != nil && !errors.Is(e, domain.ErrNodeSubmissionNotFound) {
		return domain.NodeImageSubmissionDTO{}, e
	}
	if err = s.imageNodeAdmissionConflict(ctx, u.ID, workflowID, nodeID); err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	patches, err := s.nodeImageSubmissionDrafts(ctx, repo, workflowID, nodeID, req)
	if err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	record := domain.NodeSubmissionRecord{Kind: domain.NodeSubmissionKindImage, SubmissionID: req.SubmissionID, NodeID: nodeID, PayloadHash: hash, RunID: "img_" + randHex(12), Channel: "image", Phase: "pending", CreatedAt: nowStr(), UpdatedAt: nowStr()}
	if err = repo.StoreNodeImageSubmission(ctx, workflowID, record); err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	input, err := repo.CommitNodeImageDrafts(ctx, workflowID, patches, patches[0].Incoming, nodeID)
	if err == nil && input.PreviewKind != "" {
		err = ErrWorkflowPreview
	}
	if err != nil {
		return s.rejectNodeImageSubmission(ctx, repo, workflowID, record, err)
	}
	record.Snapshot = &input
	record.UpdatedAt = nowStr()
	if err = repo.StoreNodeImageSubmission(ctx, workflowID, record); err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	release()

	trace, err := s.beginUsage(ctx, "image", "图片生成", "", workflowID, nodeID, "")
	if err != nil {
		return s.rejectNodeImageSubmission(ctx, repo, workflowID, record, err)
	}
	trace.metadata(input.Node)
	rejected := func(reason error) (domain.NodeImageSubmissionDTO, error) {
		trace.finish("rejected", reason, nil, false)
		return s.rejectNodeImageSubmission(ctx, repo, workflowID, record, reason)
	}
	prepared, err := s.prepareNodeImage(withUsage(ctx, trace), input)
	if err != nil {
		return rejected(err)
	}

	unlock = s.lockWorkflow(ctx, workflowID)
	locked = true
	latest, err := repo.LoadNodeImageContext(ctx, workflowID, nodeID)
	if active, exists := s.nodeSubmissionActive.Load(key); !exists || active != marker {
		// 删除节点会撤销在途准备；撤销恢复同一 ID 也不能让旧准备继续派发。
		err = ErrNodeNotFound
	}
	if err == nil && latest.ContentVersion != input.ContentVersion {
		err = domain.ErrNodeConflict
	}
	if err == nil && (latest.Node.Role != roleImage || latest.Node.ImageDisplayOnly || latest.PreviewKind != "") {
		err = ErrNodeNotFound
	}
	if err == nil {
		err = s.imageNodeAdmissionConflict(ctx, u.ID, workflowID, nodeID)
	}
	if err != nil {
		release()
		prepared.release()
		return rejected(err)
	}
	record.DispatchIntent, record.UpdatedAt = true, nowStr()
	bindQuoteIdentity(ctx, record.RunID, &prepared.quote)
	record.Billing = prepared.quote.Billing
	record.FrozenExecution, err = json.Marshal(prepared.admission.targets)
	if err != nil {
		prepared.release()
		return rejected(err)
	}
	if err = repo.StoreNodeImageSubmission(ctx, workflowID, record); err != nil {
		release()
		prepared.release()
		trace.finish("rejected", err, nil, false)
		return domain.NodeImageSubmissionDTO{}, err
	}
	job := &ImageGenerationDTO{ID: record.RunID, Model: latest.Node.Model, Status: "running", Phase: "queued", ProgressKind: "stage"}
	if err = s.beginImageBilling(ctx, u.ID, job.ID, latest.Node.Title, prepared.quote); err != nil {
		release()
		prepared.release()
		return rejected(err)
	}
	quote := prepared.quote
	job.Usage = &quote
	jobKey := imageJobKey{userID: u.ID, workflowID: workflowID, nodeID: nodeID}
	// 先登记本进程任务，再持久化运行状态：只读投影不会把受理窗口误判为中断，
	// worker 只在原任务可靠落盘后启动，上游请求只在 worker 内发出。
	s.imageJobs.Store(jobKey, job.ID)
	if _, err = s.updateImageNodeLocked(ctx, workflowID, nodeID, func(n *NodeDTO) (bool, error) {
		if n.Role != roleImage || n.ImageDisplayOnly {
			return false, ErrNodeNotFound
		}
		if n.ImageGeneration != nil && n.ImageGeneration.Status == "running" {
			return false, ErrAlreadyRun
		}
		state := *job
		n.ImageGeneration = &state
		return true, nil
	}); err != nil {
		s.imageJobs.CompareAndDelete(jobKey, job.ID)
		s.finishGenerationBilling(ctx, u.ID, job.ID, nil, true)
		release()
		prepared.release()
		return rejected(err)
	}
	record.Phase, record.UpdatedAt = "accepted", nowStr()
	if e := repo.StoreNodeImageSubmission(context.WithoutCancel(ctx), workflowID, record); e != nil {
		// 原任务已持久化；回执写入失败不改判未受理，核对按原 img_ 证据投影为 accepted。
		s.logger.Error("保存图片受理回执失败", "generation", job.ID, "error", e)
	}
	expected := latest.Node.ImageCurrentID
	s.startImageJob(imageJob{user: u, requestID: ctxutil.RequestID(ctx), workflowID: workflowID, nodeID: nodeID, title: latest.Node.Title, nodeModel: latest.Node.Model, job: job, prepared: prepared, trace: trace, expectedCurrent: &expected})
	release()
	return nodeImageSubmissionDTO(record), nil
}

// prepareNodeImage 只依据受理快照中的当前块和直接来源准备请求；最多两项并行，避免并发读图和解码。
func (s *service) prepareNodeImage(ctx context.Context, input domain.NodeTaskContext) (*preparedImage, error) {
	select {
	case s.nodeImagePrepareSlots <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-s.nodeImagePrepareSlots }()
	target := []NodeDTO{input.Node}
	if err := normalizeImageNodes(target); err != nil {
		return nil, err
	}
	node := target[0]
	refs := []AttachmentDTO{}
	if node.Image != nil {
		refs = append(refs, node.Image.References...)
	}
	graph := WorkflowDTO{Edges: input.Edges}
	added := map[string]bool{}
	for _, edge := range input.Edges {
		source, exists := input.Nodes[edge.From]
		if !exists || edge.Kind == "version" {
			continue
		}
		if source.MediaDisplayOnly {
			// 保留独立图片入口既有的媒体规范化，不扩展到其他通道的命名流程。
			one := []NodeDTO{source}
			if err := normalizeImageNodes(one); err != nil {
				return nil, err
			}
			source = one[0]
		}
		current, err := namedImageReferenceSource(source)
		if err != nil {
			return nil, err
		}
		source = current
		if !added[source.ID] {
			added[source.ID] = true
			graph.Nodes = append(graph.Nodes, source)
		}
		for _, a := range source.Attachments {
			if a.Kind == "img" {
				refs = append(refs, a)
			}
		}
	}
	return s.prepareImageRequest(ctx, node, refs, graph)
}

// imageNodeAdmissionConflict 只检查本节点：新旧图片入口的运行、视频连接器、整图运行及独立视频运行。
// 有持久证据的重启前遗留任务在此显式写操作中落盘为失败，不在读取路径写入。
func (s *service) imageNodeAdmissionConflict(ctx context.Context, owner int64, workflowID, nodeID string) error {
	if err := s.finalizeOrphanImageLocked(ctx, owner, workflowID, nodeID); err != nil {
		return err
	}
	if s.imageJobRunning(owner, workflowID, nodeID) {
		return ErrAlreadyRun
	}
	node, err := s.loadImageNode(ctx, workflowID, nodeID)
	if err != nil && !errors.Is(err, ErrNodeNotFound) {
		return err
	}
	if err == nil && node.ImageGeneration != nil && node.ImageGeneration.Status == "running" {
		return ErrAlreadyRun
	}
	if active, err := s.videoConnectorActive(ctx, workflowID, nodeID); err != nil {
		return err
	} else if active {
		return ErrAlreadyRun
	}
	// 整图运行与本节点的独立视频运行都只按本节点判断；无关任务的运行不阻止当前图片。
	if s.workflowNodeRunActive(owner, workflowID, nodeID, "") {
		return ErrAlreadyRun
	}
	return nil
}

// imageWritableDraft 在视频白名单基础上接受客户端新增的上传/资产库版本（只保留最小元数据）；
// 生成版本、生成状态与快照始终来自服务器。
func imageWritableDraft(incoming, stored NodeDTO) (NodeDTO, error) {
	client := incoming.ImageHistory
	draft := nodeWritableDraft(incoming, stored)
	if draft.Role != roleImage {
		return draft, nil
	}
	known := make(map[string]bool, len(draft.ImageHistory))
	for _, version := range draft.ImageHistory {
		known[version.ID] = true
	}
	added := 0
	for _, version := range client {
		if known[version.ID] || version.Source != "upload" && version.Source != "asset" {
			continue
		}
		if version.ID == "" || len(version.ID) > 128 || strings.ContainsAny(version.ID, "/\\\x00") || version.Attachment.Kind != "img" || version.Attachment.AssetID == "" {
			return draft, domain.ErrInvalidNodeSubmission
		}
		if added++; added > 64 {
			return draft, domain.ErrInvalidNodeSubmission
		}
		draft.ImageHistory = append(draft.ImageHistory, ImageVersionDTO{ID: version.ID, Source: version.Source, CreatedAt: version.CreatedAt, Attachment: version.Attachment})
		known[version.ID] = true
	}
	return draft, nil
}

// nodeImageSubmissionDrafts 先按服务器旧草稿核对版本，再白名单合并本次新输入；
// 只允许修改当前图片块和其直接参考来源，不借提交修改无关节点或其入边。
func (s *service) nodeImageSubmissionDrafts(ctx context.Context, repo nodeImageRepository, workflowID, nodeID string, req domain.NodeImageSubmissionRequest) ([]domain.NodeDraftPatch, error) {
	values := append([]domain.NodeVideoInputDraft{{Node: req.Node, BaseRevision: req.BaseRevision}}, req.Inputs...)
	if req.Edges != nil {
		edges := req.Edges
		values[0].Incoming = &edges
	}
	seen := map[string]bool{}
	patches := make([]domain.NodeDraftPatch, 0, len(values))
	sources := map[string]bool{}
	for i, value := range values {
		id := value.Node.ID
		if id == "" || len(id) > 128 || strings.ContainsAny(id, "/\\\x00") || seen[id] {
			return nil, domain.ErrInvalidNodeSubmission
		}
		seen[id] = true
		if i > 0 && value.Incoming != nil {
			// 来源节点的入边与本次生图无关，不允许借提交改写。
			return nil, domain.ErrInvalidNodeSubmission
		}
		original, err := repo.LoadNodeDraft(ctx, workflowID, id)
		if err != nil && !errors.Is(err, domain.ErrNodeNotFound) {
			return nil, err
		}
		if errors.Is(err, domain.ErrNodeNotFound) && value.BaseRevision != "" {
			return nil, domain.ErrNodeConflict
		}
		if original.PreviewKind != "" {
			return nil, ErrWorkflowPreview
		}
		if err == nil && (value.BaseRevision == "" || value.BaseRevision != original.Node.TaskRevision) {
			return nil, domain.ErrNodeConflict
		}
		if i == 0 && value.Incoming == nil {
			// 省略入边表示沿用已保存输入，显式空数组才表示断开。
			stored := append([]EdgeDTO{}, original.Edges...)
			value.Incoming = &stored
		}
		draft, err := imageWritableDraft(value.Node, original.Node)
		if err != nil {
			return nil, err
		}
		if !validPorts(draft.Inputs) || !validPorts(draft.Outputs) {
			return nil, ErrInvalidPorts
		}
		patch := domain.NodeDraftPatch{Node: draft, BaseRevision: value.BaseRevision}
		if i == 0 {
			if len(*value.Incoming) > 2048 {
				return nil, domain.ErrInvalidNodeSubmission
			}
			for _, edge := range *value.Incoming {
				if edge.To != id || edge.From == "" || edge.From == id || edge.Kind == "version" {
					return nil, domain.ErrInvalidNodeSubmission
				}
				sources[edge.From] = true
			}
			patch.ReplaceIncoming, patch.Incoming = true, *value.Incoming
		} else if !sources[id] {
			return nil, domain.ErrInvalidNodeSubmission
		}
		// 新上传图片只登记单份上传元数据；旧图严格按所选历史投影附件。
		if draft.Role == roleImage && len(draft.ImageHistory) == 0 && draft.ImageCurrentID != "" && len(draft.Attachments) == 1 && draft.Attachments[0].Kind == "img" && draft.Attachments[0].AssetID != "" {
			draft.ImageHistory = []ImageVersionDTO{{ID: draft.ImageCurrentID, Attachment: draft.Attachments[0], Source: "upload", CreatedAt: nowStr()}}
		}
		if draft.Role == roleImage || draft.MediaDisplayOnly {
			one := []NodeDTO{draft}
			if err := normalizeImageNodes(one); err != nil {
				return nil, err
			}
			draft = one[0]
		}
		patch.Node = draft
		patches = append(patches, patch)
	}
	return patches, nil
}

func (s *service) rejectNodeImageSubmission(ctx context.Context, repo nodeImageRepository, workflowID string, record domain.NodeSubmissionRecord, reason error) (domain.NodeImageSubmissionDTO, error) {
	record.Phase, record.UpdatedAt = "failed", nowStr()
	code := publicerr.ImageCode(reason.Error(), 0)
	var business *errs.Error
	if errors.As(reason, &business) {
		record.ErrorCode = fmt.Sprintf("%d", business.Code)
		code = publicerr.ImageCode(reason.Error(), business.Code)
	}
	record.ErrorMessage = publicerr.ImagePublicMessage(reason.Error(), code)
	if record.ErrorMessage == "" {
		record.ErrorMessage = "此任务尚未受理，请检查当前任务配置后重试。"
	}
	if err := repo.StoreNodeImageSubmission(context.WithoutCancel(ctx), workflowID, record); err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	return nodeImageSubmissionDTO(record), nil
}

func nodeImageSubmissionDTO(record domain.NodeSubmissionRecord) domain.NodeImageSubmissionDTO {
	value := domain.NodeImageSubmissionDTO{SubmissionID: record.SubmissionID, Status: record.Phase}
	if record.Phase == "accepted" {
		value.GenerationID = record.RunID
	}
	if record.Snapshot != nil {
		value.NodeRevision = record.Snapshot.Node.TaskRevision
		value.Revisions = make(map[string]string, len(record.Snapshot.Nodes))
		for id, node := range record.Snapshot.Nodes {
			value.Revisions[id] = node.TaskRevision
		}
	}
	switch record.Phase {
	case "failed":
		value.Message = record.ErrorMessage
	case "unknown":
		value.Message = "提交结果暂无法确认，请核对原任务；不会自动重复提交。"
	}
	return value
}

// nodeImageSubmissionProjection 只读：依据原 img_ 编号的本进程登记、上游检查点、成品记录与节点状态
// 判断受理；超时、断线或内存无 worker 都不能单独证明未提交。
func (s *service) nodeImageSubmissionProjection(ctx context.Context, repo nodeImageRepository, workflowID string, record domain.NodeSubmissionRecord) domain.NodeImageSubmissionDTO {
	if record.Phase != "pending" && record.Phase != "unknown" {
		return nodeImageSubmissionDTO(record)
	}
	u, _ := workflowUser(ctx)
	accepted := func() domain.NodeImageSubmissionDTO {
		record.Phase = "accepted"
		return nodeImageSubmissionDTO(record)
	}
	if value, ok := s.imageJobs.Load(imageJobKey{userID: u.ID, workflowID: workflowID, nodeID: record.NodeID}); ok && value == record.RunID {
		return accepted()
	}
	if s.imageSubmissions != nil {
		if r, err := s.imageSubmissions.Get(ctx, record.RunID); err == nil && r.Delivery.OwnerID == u.ID && r.Delivery.WorkflowID == workflowID && r.Delivery.NodeID == record.NodeID {
			return accepted()
		}
	}
	if s.imageDeliveries != nil {
		if r, err := s.imageDeliveries.Get(ctx, record.RunID); err == nil && r.OwnerID == u.ID && r.WorkflowID == workflowID && r.NodeID == record.NodeID {
			return accepted()
		}
	}
	node, nodeErr := s.loadImageNode(ctx, workflowID, record.NodeID)
	if nodeErr == nil {
		if node.ImageGeneration != nil && node.ImageGeneration.ID == record.RunID {
			return accepted()
		}
		for _, version := range node.ImageHistory {
			if version.ID == record.RunID {
				return accepted()
			}
		}
	}
	if id, active := s.nodeSubmissionActive.Load(nodeSubmissionKey(u.ID, workflowID, record.NodeID)); active && id == imageAdmissionMarker(record.SubmissionID) {
		return nodeImageSubmissionDTO(record)
	}
	if !record.DispatchIntent {
		record.Phase, record.ErrorMessage = "failed", "本次提交已中断，尚未建立生成任务；可以检查当前草稿后重新发送。"
		return nodeImageSubmissionDTO(record)
	}
	if nodeErr == nil {
		// worker 只在原任务落盘后启动：节点仍在却没有该任务的任何痕迹，说明从未派发上游。
		record.Phase, record.ErrorMessage = "failed", "本次提交未建立生成任务；可以检查当前草稿后重新发送。"
		return nodeImageSubmissionDTO(record)
	}
	record.Phase = "unknown"
	return nodeImageSubmissionDTO(record)
}

// NodeImageSubmission 只按原编号读取，不补写记录、不恢复或重新派发。
func (s *service) NodeImageSubmission(ctx context.Context, workflowID, nodeID, submissionID string) (domain.NodeImageSubmissionDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	if !nodeSubmissionID.MatchString(submissionID) {
		return domain.NodeImageSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	repo, ok := s.repo.(nodeImageRepository)
	if !ok {
		return domain.NodeImageSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	record, err := repo.LoadNodeImageSubmission(ctx, workflowID, submissionID)
	if err != nil {
		return domain.NodeImageSubmissionDTO{}, err
	}
	if record.NodeID != nodeID {
		return domain.NodeImageSubmissionDTO{}, domain.ErrNodeSubmissionNotFound
	}
	return s.nodeImageSubmissionProjection(ctx, repo, workflowID, record), nil
}

// NodeImageStates 只读取请求的图片块运行投影，空集合不读取，任何情况都不回退整图。
func (s *service) NodeImageStates(ctx context.Context, workflowID string, nodeIDs []string) ([]domain.NodeImageStateDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(nodeIDs))
	seen := map[string]bool{}
	for _, id := range nodeIDs {
		if id == "" || len(id) > 128 || strings.ContainsAny(id, "/\\\x00") {
			return nil, domain.ErrInvalidNodeSubmission
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return []domain.NodeImageStateDTO{}, nil
	}
	if len(ids) > 256 {
		return nil, domain.ErrInvalidNodeSubmission
	}
	repo, ok := s.repo.(nodeImageRepository)
	if !ok {
		return nil, domain.ErrInvalidNodeSubmission
	}
	states, err := repo.LoadNodeImageStates(ctx, workflowID, ids)
	if err != nil {
		return nil, err
	}
	for i := range states {
		states[i].ImageGeneration = s.projectImageGeneration(ctx, u.ID, workflowID, states[i].NodeID, states[i].ImageGeneration)
	}
	return states, nil
}

// NodeImageResult 返回指定原任务写入的那一条历史版本及当前选择，供前端增量合并；只读。
func (s *service) NodeImageResult(ctx context.Context, workflowID, nodeID, generationID string) (domain.NodeImageResultDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.NodeImageResultDTO{}, err
	}
	if generationID == "" || len(generationID) > 128 || strings.ContainsAny(generationID, "/\\\x00") {
		return domain.NodeImageResultDTO{}, ErrRunNotFound
	}
	repo, ok := s.repo.(nodeImageRepository)
	if !ok {
		return domain.NodeImageResultDTO{}, ErrNodeNotFound
	}
	result, err := repo.LoadNodeImageResult(ctx, workflowID, nodeID, generationID)
	if err != nil {
		return domain.NodeImageResultDTO{}, err
	}
	result.ImageGeneration = s.projectImageGeneration(ctx, u.ID, workflowID, nodeID, result.ImageGeneration)
	return result, nil
}
