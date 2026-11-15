package app

import (
	"context"
	"errors"
	"reflect"
	"regexp"
	"slices"
	"strings"

	"backend/internal/modules/workflow/domain"
)

var imageMergeToken = regexp.MustCompile(`\{\{(图片|任务)[:：]\s*([^{}]+?)\s*\}\}`)

// 调用方持有工作流锁。合并只复制可信历史为资产版本，绝不转移原任务或派发上游。
func (s *service) prepareCanvasImageMerges(ctx context.Context, workflowID string, req *SaveReq, stored *workflowFile) error {
	stored.ExpectedImageMergeStates = nil
	if len(req.ImageMerges) == 0 {
		return nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	old, next, deleted := map[string]NodeDTO{}, map[string]int{}, map[string]bool{}
	for _, node := range stored.Workflow.Nodes {
		old[node.ID] = node
	}
	for i, node := range req.Nodes {
		next[node.ID] = i
	}
	for _, id := range req.DeletedNodeIDs {
		deleted[id] = true
	}
	seeds, sources, targets := map[string]bool{}, map[string]bool{}, map[string]bool{}
	allVersions, copies := map[string]bool{}, map[string]bool{}
	replayOnly := true
	for _, node := range stored.Workflow.Nodes {
		for _, version := range node.ImageHistory {
			allVersions[version.ID] = true
		}
	}
	for _, merge := range req.ImageMerges {
		if merge.SourceNodeID == merge.TargetNodeID || sources[merge.SourceNodeID] || merge.SourceNodeID == "" || merge.TargetNodeID == "" {
			return domain.ErrImageMergeInvalid
		}
		sources[merge.SourceNodeID], targets[merge.TargetNodeID] = true, true
	}
	for source := range sources {
		if targets[source] {
			return domain.ErrImageMergeInvalid // 同一保存不能串接或循环移动版本。
		}
	}
	for _, merge := range req.ImageMerges {
		source, exists := old[merge.SourceNodeID]
		liveSource := exists
		if !liveSource {
			// 丢失保存响应后的同一意图只能确认已存在的相同副本，不能从归档新建副本。
			for _, archived := range stored.DeletedNodeHistory {
				if archived.ID == merge.SourceNodeID {
					source, exists = archived, true
					source.Title, source.ImageCurrentID = merge.SourceTitle, merge.SourceCurrentID
					break
				}
			}
		} else {
			replayOnly = false
		}
		target, targetExists := old[merge.TargetNodeID]
		position, targetPresent := next[merge.TargetNodeID]
		_, sourcePresent := next[merge.SourceNodeID]
		if !exists || !targetExists || !targetPresent || sourcePresent || !deleted[source.ID] || source.Role != roleImage || target.Role != roleImage || req.Nodes[position].Role != roleImage || len(source.ImageHistory) == 0 || len(merge.Versions) != len(source.ImageHistory) {
			return domain.ErrImageMergeInvalid
		}
		if merge.SourceCurrentID != source.ImageCurrentID || merge.SourceTitle != source.Title || merge.TargetTitle != target.Title || liveSource && merge.TargetCurrentID != target.ImageCurrentID || !liveSource && req.Nodes[position].ImageCurrentID != target.ImageCurrentID {
			return domain.ErrNodeConflict
		}
		if !slices.ContainsFunc(source.ImageHistory, func(v ImageVersionDTO) bool { return v.ID == source.ImageCurrentID }) {
			return domain.ErrImageMergeInvalid
		}
		seeds[source.ID], seeds[target.ID] = true, true
		// 目标已有历史不能借合并被删改；摘要正文稍后由原服务器记录补齐。
		incoming := &req.Nodes[position]
		incoming.ImageHistory = slices.Clone(incoming.ImageHistory)
		for _, version := range target.ImageHistory {
			index := slices.IndexFunc(incoming.ImageHistory, func(v ImageVersionDTO) bool {
				return v.ID == version.ID && v.Source == version.Source && v.Attachment == version.Attachment
			})
			if index < 0 {
				return domain.ErrNodeConflict
			}
			incoming.ImageHistory[index] = version
		}
		seen := map[string]bool{}
		for _, pair := range merge.Versions {
			index := slices.IndexFunc(source.ImageHistory, func(v ImageVersionDTO) bool { return v.ID == pair.SourceVersionID })
			copyIndex := slices.IndexFunc(incoming.ImageHistory, func(v ImageVersionDTO) bool { return v.ID == pair.TargetVersionID })
			if index < 0 || copyIndex < 0 || seen[pair.SourceVersionID] || copies[pair.TargetVersionID] || liveSource && allVersions[pair.TargetVersionID] || pair.TargetVersionID == pair.SourceVersionID || pair.TargetVersionID == "" || len(pair.TargetVersionID) > 128 || strings.ContainsAny(pair.TargetVersionID, "/\\\x00") {
				return domain.ErrImageMergeInvalid
			}
			version := source.ImageHistory[index]
			candidate := incoming.ImageHistory[copyIndex]
			if version.SnapshotTruncated || candidate.Source != "asset" || candidate.Attachment != version.Attachment {
				return domain.ErrImageMergeInvalid
			}
			// 不接受客户端伪造的 prompt/model/params/references；只复制服务器原快照。
			version.ID, version.Source, version.SnapshotTruncated = pair.TargetVersionID, "asset", false
			if !liveSource && !slices.ContainsFunc(target.ImageHistory, func(v ImageVersionDTO) bool { return reflect.DeepEqual(v, version) }) {
				return domain.ErrNodeConflict
			}
			incoming.ImageHistory[copyIndex] = version
			seen[pair.SourceVersionID], copies[pair.TargetVersionID] = true, true
		}
	}
	retained := retainDeletedNodeHistory(stored.DeletedNodeHistory, stored.Workflow.Nodes, req.Nodes)
	for sourceID := range sources {
		source, live := old[sourceID]
		if live && !slices.ContainsFunc(retained, func(node NodeDTO) bool {
			return node.ID == sourceID && reflect.DeepEqual(node.ImageHistory, source.ImageHistory)
		}) {
			return domain.ErrImageMergeInvalid // 原归档有界；不能完成后才发现无法原样撤销。
		}
	}
	affected := imageMergeAffected(stored.Workflow, WorkflowDTO{Nodes: req.Nodes, Edges: req.Edges}, seeds)
	stored.ExpectedImageMergeStates = map[string]string{}
	for id := range affected {
		node, exists := old[id]
		if !exists {
			continue
		}
		var incoming []EdgeDTO
		for _, edge := range stored.Workflow.Edges {
			if edge.To == id {
				incoming = append(incoming, edge)
			}
		}
		if req.NodeVersions[id] != domain.NodeTaskRevision(node, incoming...) {
			position, present := next[id]
			var submittedEdges []EdgeDTO
			for _, edge := range req.Edges {
				if edge.To == id {
					submittedEdges = append(submittedEdges, edge)
				}
			}
			if !replayOnly || !present || domain.NodeTaskRevision(req.Nodes[position], submittedEdges...) != domain.NodeTaskRevision(node, incoming...) {
				return domain.ErrNodeConflict
			}
		}
		state, err := domain.ImageMergeState(node, incoming...)
		if err != nil {
			return domain.ErrImageMergeInvalid
		}
		stored.ExpectedImageMergeStates[id] = state
	}
	return s.checkImageMergeBusy(ctx, u.ID, workflowID, *stored, affected)
}

// 只检查会随节点变化的依赖：旧/新连线、稳定节点引用及自动来源；固定资产和名字不作身份。
func imageMergeAffected(before, after WorkflowDTO, seeds map[string]bool) map[string]bool {
	affected := map[string]bool{}
	nodeReferences := map[string][]string{}
	for id := range seeds {
		affected[id] = true
	}
	for _, wf := range []WorkflowDTO{before, after} {
		for _, node := range wf.Nodes {
			if node.AutoOutputFor != "" {
				nodeReferences[node.ID] = append(nodeReferences[node.ID], node.AutoOutputFor)
			}
			if node.CanvasActionFor != "" {
				nodeReferences[node.ID] = append(nodeReferences[node.ID], node.CanvasActionFor)
			}
			texts := []string{node.Input, node.Instr, node.Instructions}
			if node.VideoInputOverride != nil {
				texts = append(texts, *node.VideoInputOverride)
			}
			if node.Image != nil {
				if node.Image.Prompt != nil {
					texts = append(texts, *node.Image.Prompt)
				}
			}
			for _, text := range texts {
				for _, token := range imageMergeToken.FindAllStringSubmatch(text, -1) {
					value := strings.TrimSpace(token[2])
					parts := strings.FieldsFunc(value, func(r rune) bool { return r == ':' || r == '：' })
					if len(parts) > 0 {
						nodeReferences[node.ID] = append(nodeReferences[node.ID], strings.TrimSpace(parts[0]))
					}
				}
			}
		}
	}
	for changed := true; changed; {
		changed = false
		for node, references := range nodeReferences {
			for _, reference := range references {
				if affected[reference] && !affected[node] {
					affected[node], changed = true, true
				}
			}
		}
		for _, wf := range []WorkflowDTO{before, after} {
			for _, edge := range wf.Edges {
				if edge.Kind != "version" && affected[edge.From] && !affected[edge.To] {
					affected[edge.To], changed = true, true
				}
			}
		}
	}
	return affected
}

// 只读检查原任务，失败不停止任务、不核销费用、不补写任何检查点。
func (s *service) checkImageMergeBusy(ctx context.Context, owner int64, workflowID string, stored workflowFile, affected map[string]bool) error {
	for _, node := range stored.Workflow.Nodes {
		if !affected[node.ID] {
			continue
		}
		if g := node.ImageGeneration; g != nil && (g.Paused || !slices.Contains([]string{"succeeded", "failed", "stopped"}, g.Status)) {
			return domain.ErrImageMergeBusy
		}
		if _, active := s.nodeSubmissionActive.Load(nodeSubmissionKey(owner, workflowID, node.ID)); active || s.imageJobRunning(owner, workflowID, node.ID) || s.workflowNodeRunActive(owner, workflowID, node.ID, "") {
			return domain.ErrImageMergeBusy
		}
		if repo, ok := s.repo.(nodeSubmissionRepository); ok {
			if _, err := repo.PendingNodeSubmission(ctx, workflowID, node.ID); err == nil {
				return domain.ErrImageMergeBusy
			} else if !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
				return err
			}
		}
		if repo, ok := s.repo.(nodeImageRepository); ok {
			if _, err := repo.PendingNodeImageSubmission(ctx, workflowID, node.ID); err == nil {
				return domain.ErrImageMergeBusy
			} else if !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
				return err
			}
		}
		if active, err := s.videoConnectorActive(ctx, workflowID, node.ID); err != nil {
			return err
		} else if active {
			return domain.ErrImageMergeBusy
		}
		if repo, ok := s.repo.(nodeVideoStatusRepository); ok {
			view, err := repo.LoadNodeVideoStatus(ctx, workflowID, []string{node.ID})
			if err != nil {
				return err
			}
			for _, run := range append(view.Runs, view.LegacyRuns...) {
				state := run.States[node.ID]
				if (run.Status == "running" || run.Status == "paused") && (state.Status == "running" || state.Status == "queued") || state.VideoProgress != nil && state.VideoProgress.Phase == "submission_unknown" {
					return domain.ErrImageMergeBusy
				}
			}
		}
		if s.canvasVideos != nil {
			jobs, err := s.canvasVideos.LoadNodeStatus(ctx, owner, workflowID, []string{node.ID})
			if err != nil {
				return err
			}
			for _, job := range jobs {
				if job.Submission == "intent" || job.Submission == "unknown" {
					return domain.ErrImageMergeBusy
				}
				if cp := job.Checkpoint; cp != nil {
					if cp.Submission == "intent" || cp.Submission == "unknown" {
						return domain.ErrImageMergeBusy
					}
					if cp.Stage == "exec_intent" && cp.Submission != "rejected" && job.Submission != "rejected" {
						return domain.ErrImageMergeBusy
					}
					if cp.Stage == "create_intent" || cp.Stage == "node_intent" {
						// 与原回收保护一致：仅明确业务拒绝证明没有未知创建写入。
						d := job.Diagnostic
						if job.Phase != "failed" || job.Reason != "generation_failed" || d == nil || d.HTTPStatus == nil || *d.HTTPStatus < 200 || *d.HTTPStatus >= 300 || d.BusinessCode == nil || *d.BusinessCode == 0 {
							return domain.ErrImageMergeBusy
						}
					}
					for _, ref := range cp.References {
						if ref.Phase == "intent" || ref.Phase == "register_intent" {
							return domain.ErrImageMergeBusy
						}
					}
				}
			}
		}
	}
	if err := s.checkImageMergeBrowserWrites(ctx, owner, workflowID, affected); err != nil {
		return err
	}
	if stored.LastRun == nil && stored.LastRunID != "" {
		if repo, ok := s.repo.(definitionRepository); ok {
			run, err := repo.LoadRun(ctx, workflowID, stored.LastRunID)
			if err != nil {
				return err
			}
			stored.LastRun = &run
		}
	}
	runs := slices.Clone(stored.Runs)
	if stored.LastRun != nil {
		runs = append(runs, *stored.LastRun)
	}
	for _, run := range runs {
		for id, state := range run.States {
			if affected[id] && (state.Status == "queued" || state.Status == "running" || state.VideoProgress != nil && state.VideoProgress.Phase == "submission_unknown") && (run.Status == "running" || run.Status == "paused" || state.VideoProgress != nil && state.VideoProgress.Phase == "submission_unknown") {
				return domain.ErrImageMergeBusy
			}
		}
	}
	batches := slices.Clone(stored.VideoBatchHistory)
	if stored.VideoBatch != nil {
		batches = append(batches, stored.VideoBatch.Batch)
	}
	for _, batch := range batches {
		for _, item := range batch.Items {
			if affected[item.NodeID] && !slices.Contains([]string{"done", "failed", "stopped"}, item.Status) {
				return domain.ErrImageMergeBusy
			}
		}
	}
	if s.imageDeliveries != nil {
		items, err := s.imageDeliveries.List(ctx)
		if err != nil {
			return err
		}
		for _, item := range items {
			if item.OwnerID == owner && item.WorkflowID == workflowID && affected[item.NodeID] {
				return domain.ErrImageMergeBusy
			}
		}
	}
	if s.imageSubmissions != nil {
		items, err := s.imageSubmissions.List(ctx)
		if err != nil {
			return err
		}
		for _, item := range items {
			if item.Delivery.OwnerID == owner && item.Delivery.WorkflowID == workflowID && affected[item.Delivery.NodeID] {
				return domain.ErrImageMergeBusy
			}
		}
	}
	return nil
}

// 轻量状态投影不含ReferenceUploads；这里只读原持久回执，不恢复、取消或更改原上传。
func (s *service) checkImageMergeBrowserWrites(ctx context.Context, owner int64, workflowID string, affected map[string]bool) error {
	if s.browserVideos == nil {
		return nil
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	for _, storeOwner := range []int64{owner, 0} {
		state, err := s.browserVideos.Load(ctx, storeOwner)
		if err != nil {
			return err
		}
		for _, job := range state.Jobs {
			if browserJobOwner(storeOwner, job) != owner || job.WorkflowID != workflowID || !affected[job.NodeID] {
				continue
			}
			if job.Phase == "stopped" && job.SubmissionStarted && job.ResultAssetID == "" || job.ErrorCode == "uncertain" || job.ErrorCode == "node_creation_unconfirmed" {
				return domain.ErrImageMergeBusy
			}
			for _, upload := range job.ReferenceUploads {
				if upload.Phase == "uploading" || upload.Phase == "uncertain" {
					return domain.ErrImageMergeBusy
				}
			}
		}
	}
	return nil
}
