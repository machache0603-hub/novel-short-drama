package app

import (
	"context"
	"fmt"
	"net/url"
	"strings"
)

func providerOrigin(base string) string {
	u, err := url.Parse(base)
	if err != nil || u.Host == "" {
		return base
	}
	return strings.ToLower(u.Scheme + "://" + u.Host)
}

// 同一服务商的不同模型共用额度，不把模型名误当服务商。
func (s *service) providerKeys(ctx context.Context, owner int64) map[string]string {
	keys := map[string]string{}
	switch p := s.rawProviderFor(ctx, "").(type) {
	case *openAIProvider:
		keys["text:"] = providerOrigin(p.BaseURL())
	case *anthropicProvider:
		keys["text:"] = providerOrigin(p.BaseURL())
	}
	if s.models != nil {
		for _, m := range s.models.List(owner) {
			keys["text:"+m.Ref] = providerOrigin(m.Base)
		}
	}
	if s.videoModels != nil {
		for _, m := range s.videoModels.List(owner) {
			keys["video:"+m.Ref] = providerOrigin(m.Base)
		}
	}
	return keys
}

// ready queue 每条边只处理一次；不再在每个节点完成后扫描整张图。
func (s *service) schedule(ctx context.Context, wf WorkflowDTO, r *liveRun, retained map[string]NodeRunDTO) bool {
	deps, next := map[string][]string{}, map[string][]string{}
	remaining, failedUp := map[string]int{}, map[string]bool{}
	nodes := map[string]NodeDTO{}
	for _, n := range wf.Nodes {
		nodes[n.ID] = n
	}
	seenDependencies := make(map[[2]string]bool, len(wf.Edges))
	for _, e := range wf.Edges {
		// 版本连线只保留来源关系，新版本使用保存的输入/参考图快照。
		if e.Kind == "version" {
			continue
		}
		// 多个接口接到同一上游时，仅等待/汇聚一次完整结果，不重复执行或复制正文。
		pair := [2]string{e.From, e.To}
		if seenDependencies[pair] {
			continue
		}
		seenDependencies[pair] = true
		deps[e.To] = append(deps[e.To], e.From)
		if _, skip := retained[e.To]; skip {
			continue
		}
		if _, skip := retained[e.From]; !skip {
			remaining[e.To]++
			next[e.From] = append(next[e.From], e.To)
		}
	}
	queue := []string{}
	for _, n := range wf.Nodes {
		if state, skip := retained[n.ID]; skip {
			r.mu.Lock()
			if state.Status == "done" {
				r.log("info", fmt.Sprintf("「%s」复用上次输出,跳过执行", n.Title))
			} else {
				r.log("info", fmt.Sprintf("「%s」未参与本次执行，保留原状态", n.Title))
			}
			r.mu.Unlock()
			continue
		}
		if remaining[n.ID] == 0 {
			queue = append(queue, n.ID)
		}
	}
	keys := s.providerKeys(ctx, r.ownerID)
	done := make(chan string, len(wf.Nodes))
	running, head := 0, 0
	anyFailed := false
	complete := func(id string, failed bool) {
		for _, child := range next[id] {
			remaining[child]--
			failedUp[child] = failedUp[child] || failed
			if remaining[child] == 0 {
				queue = append(queue, child)
			}
		}
	}
	for head < len(queue) || running > 0 {
		// Every dependency-ready task enters the shared queue. The gate, rather
		// than a second invisible per-workflow queue, enforces all capacities.
		for ctx.Err() == nil && head < len(queue) {
			id := queue[head]
			head++
			n := nodes[id]
			if failedUp[id] {
				if a := r.admissions[id]; a != nil {
					a.release()
				}
				r.mu.Lock()
				r.states[id].Status, r.states[id].Error = "failed", "上游任务失败,已跳过"
				r.touch(id)
				r.log("error", fmt.Sprintf("「%s」因上游失败被跳过", n.Title))
				r.mu.Unlock()
				anyFailed = true
				complete(id, true)
				continue
			}
			running++
			go func() {
				ctx := withRunQueue(ctx, r, id)
				if a := r.admissions[id]; a != nil {
					defer a.release()
				}
				kind := "text:"
				if n.Role == roleVideo {
					kind = "video:"
				}
				key, found := keys[kind+n.Model]
				if !found {
					key = keys[kind]
				}
				if n.IO || n.Role == roleImage || r.admissions[id] != nil {
					key = ""
				}
				release, err := s.slots.Acquire(ctx, r.ownerID, key)
				if err != nil {
					done <- id
					return
				}
				defer release()
				s.runNode(ctx, n, deps[id], nodes, r, done)
			}()
		}
		if running == 0 {
			break
		}
		id := <-done
		running--
		r.mu.Lock()
		failed := r.states[id].Status == "failed"
		r.mu.Unlock()
		anyFailed = anyFailed || failed
		complete(id, failed)
	}
	return anyFailed
}
