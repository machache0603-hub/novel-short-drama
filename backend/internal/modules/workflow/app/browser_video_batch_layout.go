package app

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"backend/internal/modules/workflow/domain"
)

// 本站视频卡片 236×132.75，取一半作为同一行/列的容差。
const (
	batchRowTolerance = 66.0
	batchColTolerance = 118.0
	batchRetryLimit   = 100000
)

type batchCell struct {
	Row, Col int
}

// 按本站画布坐标聚类出行列，保留本地的空位；坐标重叠时改按任务顺序排列。
func batchGrid(wf WorkflowDTO, items []domain.VideoBatchItem) map[string]batchCell {
	type point struct {
		id   string
		x, y float64
	}
	points := []point{}
	for _, item := range items {
		i := slices.IndexFunc(wf.Nodes, func(n NodeDTO) bool { return n.ID == item.NodeID })
		if i < 0 {
			continue
		}
		points = append(points, point{item.NodeID, wf.Nodes[i].X, wf.Nodes[i].Y})
	}
	cluster := func(values []float64, tolerance float64) []float64 {
		slices.Sort(values)
		starts := []float64{}
		for _, v := range values {
			if len(starts) == 0 || v-starts[len(starts)-1] > tolerance {
				starts = append(starts, v)
			}
		}
		return starts
	}
	index := func(starts []float64, v float64) int {
		found := 0
		for i, start := range starts {
			if v >= start {
				found = i
			}
		}
		return found
	}
	xs, ys := []float64{}, []float64{}
	for _, p := range points {
		xs, ys = append(xs, p.x), append(ys, p.y)
	}
	cols, rows := cluster(xs, batchColTolerance), cluster(ys, batchRowTolerance)
	out, used := map[string]batchCell{}, map[batchCell]bool{}
	for _, p := range points {
		cell := batchCell{index(rows, p.y), index(cols, p.x)}
		if used[cell] {
			out = nil
			break
		}
		used[cell], out[p.id] = true, cell
	}
	if out != nil {
		return out
	}
	width := max(1, min(len(cols), 10))
	if width == 1 && len(points) > 1 {
		width = min(len(points), 5)
	}
	out = map[string]batchCell{}
	for i, p := range points {
		out[p.id] = batchCell{i / width, i % width}
	}
	return out
}

// 整批统一单元格形状，混合画幅使用方形单元格，避免相邻节点重叠。
func batchShape(wf WorkflowDTO, items []domain.VideoBatchItem) string {
	shape := ""
	for _, item := range items {
		i := slices.IndexFunc(wf.Nodes, func(n NodeDTO) bool { return n.ID == item.NodeID })
		if i < 0 || wf.Nodes[i].Video == nil {
			return "square"
		}
		current := "square"
		if w, h, ok := strings.Cut(wf.Nodes[i].Video.AspectRatio, ":"); ok {
			a, errA := strconv.ParseFloat(w, 64)
			b, errB := strconv.ParseFloat(h, 64)
			if errA == nil && errB == nil && a > b {
				current = "landscape"
			} else if errA == nil && errB == nil && a < b {
				current = "portrait"
			}
		}
		if shape != "" && shape != current {
			return "square"
		}
		shape = current
	}
	if shape == "" {
		return "square"
	}
	return shape
}

// 只用于给参考图预留一行位置；判断偏宽不影响生成。
func batchUsesReferences(wf WorkflowDTO, items []domain.VideoBatchItem) bool {
	for _, item := range items {
		i := slices.IndexFunc(wf.Nodes, func(n NodeDTO) bool { return n.ID == item.NodeID })
		if i < 0 {
			continue
		}
		n := wf.Nodes[i]
		override := ""
		if n.VideoInputOverride != nil {
			override = *n.VideoInputOverride
		}
		if len(n.Attachments) > 0 || strings.Contains(n.Input+override, "{{参考图:") || strings.Contains(n.Input+override, "{{图片:") {
			return true
		}
		for _, e := range wf.Edges {
			if e.To != n.ID || e.Kind == "version" {
				continue
			}
			if slices.ContainsFunc(wf.Nodes, func(source NodeDTO) bool { return source.ID == e.From && source.Role == roleImage }) {
				return true
			}
		}
	}
	return false
}

// 画布已出现成片（开始回传即算）的数量达到目标后，整批不再自动重试。
func batchRetryLeft(state domain.BrowserVideoState, j domain.BrowserVideoJob) int {
	if j.Batch == nil || j.Batch.RetryTarget <= 0 {
		return 0
	}
	if j.Batch.RetryEach {
		left := 0
		for _, other := range state.Jobs {
			if browserBatchSame(j, other) && !browserTerminal(other) && !browserResultReady(other) {
				left++
			}
		}
		return left
	}
	ready := 0
	for _, other := range state.Jobs {
		if browserBatchSame(j, other) && browserResultReady(other) {
			ready++
		}
	}
	return max(0, j.Batch.RetryTarget-ready)
}

func batchRetryOpen(state domain.BrowserVideoState, j domain.BrowserVideoJob) bool {
	return batchRetryLeft(state, j) > 0
}

func batchRetryJobs(state domain.BrowserVideoState, j domain.BrowserVideoJob, device string) []string {
	if !batchRetryOpen(state, j) {
		return nil
	}
	ids := []string{}
	for _, other := range state.Jobs {
		if browserBatchSame(j, other) && other.DeviceID == device && other.SubmissionStarted && (other.Phase == "accepted" || other.Phase == "generating") {
			ids = append(ids, other.ID)
		}
	}
	return ids
}

// 整批屏障放行后，同一账号下可以在同一时刻发出的任务；号池只放行剩余并发名额。
func batchSubmitPeers(state domain.BrowserVideoState, j domain.BrowserVideoJob, device string) []string {
	if j.Batch == nil || j.Batch.Command != "submit" {
		return nil
	}
	peers := []domain.BrowserVideoJob{}
	for _, other := range state.Jobs {
		if browserBatchSame(j, other) && other.DeviceID == device && !browserTerminal(other) && !other.SubmissionStarted && other.Phase == "preparing" && other.Batch.Command == "submit" && other.Batch.Verified {
			peers = append(peers, other)
		}
	}
	slices.SortStableFunc(peers, func(a, b domain.BrowserVideoJob) int { return a.Batch.Order - b.Batch.Order })
	if j.Pool && !j.Batch.SubmitAll {
		active := 0
		for _, other := range state.Jobs {
			if other.SubmissionStarted && !browserTerminal(other) {
				active++
			}
		}
		room := 0
		if state.Pool != nil && state.Pool.Enabled {
			room = max(0, max(1, state.Pool.Concurrency)-active)
		}
		peers = peers[:min(len(peers), room)]
	}
	ids := make([]string, 0, len(peers))
	for _, p := range peers {
		ids = append(ids, p.ID)
	}
	return ids
}

// 原节点自动重试期间的进度说明；百分比仍来自豆包画布本节点。
func browserRetryLabel(j domain.BrowserVideoJob) string {
	if j.Batch == nil || j.Batch.Retries <= 0 || j.Phase != "accepted" && j.Phase != "generating" {
		return ""
	}
	return fmt.Sprintf("生成失败后自动重试，第 %d 次", j.Batch.Retries)
}
