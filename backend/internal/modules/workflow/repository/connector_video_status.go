package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
	"unicode/utf8"

	"backend/internal/modules/workflow/domain"
	"github.com/jackc/pgx/v5"
)

const connectorStatusCacheBytes int64 = 64 << 20
const connectorStatusCacheOwners = 16

type connectorStatusKey struct {
	owner int64
	wf    string
	node  string
}

type connectorStatusStamp struct {
	file    os.FileInfo
	version string
}

func (s connectorStatusStamp) equal(other connectorStatusStamp) bool {
	if s.version != other.version {
		return false
	}
	if s.file == nil || other.file == nil {
		return s.file == nil && other.file == nil
	}
	return s.file.Size() == other.file.Size() && s.file.ModTime().Equal(other.file.ModTime()) && os.SameFile(s.file, other.file)
}

type connectorStatusEntry struct {
	stamp    connectorStatusStamp
	jobs     map[connectorStatusKey][]json.RawMessage
	metadata json.RawMessage
	bytes    int64
	used     uint64
}

type connectorStatusCache struct {
	mu       sync.Mutex
	entries  map[int64]*connectorStatusEntry
	bytes    int64
	sequence uint64
	builds   uint64
}

func (c *connectorStatusCache) putLocked(owner int64, entry *connectorStatusEntry) {
	if c.entries == nil {
		c.entries = map[int64]*connectorStatusEntry{}
	}
	if old := c.entries[owner]; old != nil {
		c.bytes -= old.bytes
		delete(c.entries, owner)
	}
	if entry == nil || entry.bytes > connectorStatusCacheBytes {
		return
	}
	c.sequence++
	entry.used = c.sequence
	for len(c.entries) >= connectorStatusCacheOwners || c.bytes+entry.bytes > connectorStatusCacheBytes {
		var oldestOwner int64
		var oldest *connectorStatusEntry
		for id, candidate := range c.entries {
			if oldest == nil || candidate.used < oldest.used {
				oldestOwner, oldest = id, candidate
			}
		}
		if oldest == nil {
			break
		}
		c.bytes -= oldest.bytes
		delete(c.entries, oldestOwner)
	}
	c.entries[owner] = entry
	c.bytes += entry.bytes
}

func (c *connectorStatusCache) update(owner int64, entry *connectorStatusEntry, stamp connectorStatusStamp) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if entry != nil {
		entry.stamp = stamp
	}
	c.putLocked(owner, entry)
}

// read 在有界索引锁下仅探测文件身份/数据库版本；不向可变业务 Load 借出缓存对象。
func (c *connectorStatusCache) read(ctx context.Context, owner int64, probe func(context.Context) (connectorStatusStamp, error), build func(context.Context) (*connectorStatusEntry, error)) (*connectorStatusEntry, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for range 3 {
		before, err := probe(ctx)
		if err != nil {
			c.putLocked(owner, nil)
			return nil, err
		}
		if entry := c.entries[owner]; entry != nil && entry.stamp.equal(before) {
			c.sequence++
			entry.used = c.sequence
			return entry, nil
		}
		entry, err := build(ctx)
		if err != nil {
			c.putLocked(owner, nil)
			return nil, err
		}
		after, err := probe(ctx)
		if err != nil {
			return nil, err
		}
		if !before.equal(after) {
			continue
		}
		entry.stamp = after
		c.builds++
		c.putLocked(owner, entry)
		return entry, nil
	}
	return nil, fmt.Errorf("视频状态正在更新，请稍后再试")
}

func connectorStatusFileStamp(root string, owner int64) (connectorStatusStamp, error) {
	info, err := os.Stat(filepath.Join(root, fmt.Sprintf("%d.json", owner)))
	if errors.Is(err, os.ErrNotExist) {
		return connectorStatusStamp{version: "missing"}, nil
	}
	return connectorStatusStamp{file: info}, err
}

func connectorStatusRun(run domain.RunDTO, nodeID string) domain.RunDTO {
	run.Logs = nil
	state := run.States[nodeID]
	if state.InputSnapshot != nil {
		copy := *state.InputSnapshot
		copy.Prompt = ""
		state.InputSnapshot, state.SnapshotTruncated = &copy, true
	}
	if state.VideoSnapshot != nil {
		copy := *state.VideoSnapshot
		copy.Prompt = ""
		state.VideoSnapshot, state.SnapshotTruncated = &copy, true
	}
	end := 0
	for n := 0; n < 420 && end < len(state.Output); n++ {
		_, size := utf8.DecodeRuneInString(state.Output[end:])
		end += size
	}
	if end < len(state.Output) {
		state.Output, state.OutputTruncated = state.Output[:end], true
	}
	run.States = map[string]domain.NodeRunDTO{nodeID: state}
	return run
}

func canvasStatusIndex(owner int64, state domain.CanvasVideoState) (*connectorStatusEntry, error) {
	entry := &connectorStatusEntry{jobs: map[connectorStatusKey][]json.RawMessage{}}
	indices := connectorStatusJobIndices(len(state.Jobs), func(i int) (connectorStatusKey, string, bool) {
		j := state.Jobs[i]
		return connectorStatusKey{owner, j.WorkflowID, j.NodeID}, j.Run.StartedAt, !j.Published || j.Phase != "done" && j.Phase != "failed" && j.Phase != "stopped"
	})
	for _, index := range indices {
		job := state.Jobs[index]
		// 只保留状态投影需要的闭合字段，不缓存提示词、成片URL、账务或检查点写许可。
		job.Prompt = ""
		job.WriteGrants, job.ClaimHistory = nil, nil
		job.SessionID, job.WorkerID, job.ClaimID = "", "", ""
		job.Run = connectorStatusRun(job.Run, job.NodeID)
		job.UsageRecord = nil
		data, err := json.Marshal(job)
		if err != nil {
			return nil, err
		}
		key := connectorStatusKey{owner, job.WorkflowID, job.NodeID}
		entry.jobs[key] = append(entry.jobs[key], data)
		entry.bytes += int64(len(data)) + 128
	}
	return entry, nil
}

func browserStatusIndex(owner int64, state domain.BrowserVideoState) (*connectorStatusEntry, error) {
	entry := &connectorStatusEntry{jobs: map[connectorStatusKey][]json.RawMessage{}}
	meta := domain.BrowserVideoState{}
	if state.Pool != nil {
		meta.Pool = &domain.BrowserPoolSettings{Enabled: state.Pool.Enabled}
	}
	for _, device := range state.Devices {
		device.TokenHash, device.Name, device.HostRequestID = "", "", ""
		device.CanvasCache = domain.BrowserVideoCanvasCache{}
		meta.Devices = append(meta.Devices, device)
	}
	for _, job := range state.Jobs {
		if job.Phase == "queued" {
			meta.Jobs = append(meta.Jobs, domain.BrowserVideoJob{ID: job.ID, Pool: job.Pool, DeviceID: job.DeviceID, Phase: job.Phase})
		}
	}
	indices := connectorStatusJobIndices(len(state.Jobs), func(i int) (connectorStatusKey, string, bool) {
		j := state.Jobs[i]
		o := owner
		if j.Pool {
			o = j.OwnerID
		}
		return connectorStatusKey{o, j.WorkflowID, j.NodeID}, j.Run.StartedAt, !j.Published || j.Phase != "done" && j.Phase != "failed" && j.Phase != "stopped"
	})
	for _, index := range indices {
		job := state.Jobs[index]
		job.Prompt, job.SessionURL = "", ""
		job.PromptParts, job.ReferenceUploads, job.UsageRecord = nil, nil, nil
		job.CanvasCache, job.Target = nil, nil
		job.Run = connectorStatusRun(job.Run, job.NodeID)
		data, err := json.Marshal(job)
		if err != nil {
			return nil, err
		}
		jobOwner := owner
		if job.Pool {
			jobOwner = job.OwnerID
		}
		key := connectorStatusKey{jobOwner, job.WorkflowID, job.NodeID}
		entry.jobs[key] = append(entry.jobs[key], data)
		entry.bytes += int64(len(data)) + 128
	}
	data, err := json.Marshal(meta)
	entry.metadata, entry.bytes = data, entry.bytes+int64(len(data))
	return entry, err
}

func (s *CanvasVideoStore) statusStamp(ctx context.Context, owner int64) (connectorStatusStamp, error) {
	if s.pool == nil {
		return connectorStatusFileStamp(s.root, owner)
	}
	var version string
	err := s.pool.QueryRow(ctx, "SELECT xmin::text FROM workflow_canvas_video WHERE user_id=$1", owner).Scan(&version)
	if errors.Is(err, pgx.ErrNoRows) {
		return connectorStatusStamp{version: "missing"}, nil
	}
	return connectorStatusStamp{version: version}, err
}

func (s *BrowserVideoStore) statusStamp(ctx context.Context, owner int64) (connectorStatusStamp, error) {
	if s.pool == nil {
		return connectorStatusFileStamp(s.root, owner)
	}
	var version string
	var err error
	if owner == 0 {
		err = s.pool.QueryRow(ctx, "SELECT xmin::text FROM workflow_browser_pools WHERE singleton=TRUE").Scan(&version)
	} else {
		err = s.pool.QueryRow(ctx, "SELECT xmin::text FROM workflow_browser_video WHERE user_id=$1", owner).Scan(&version)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return connectorStatusStamp{version: "missing"}, nil
	}
	return connectorStatusStamp{version: version}, err
}

func (s *CanvasVideoStore) refreshStatus(owner int64, state domain.CanvasVideoState) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	stamp, err := s.statusStamp(ctx, owner)
	if err != nil {
		s.status.update(owner, nil, connectorStatusStamp{})
		return
	}
	entry, _ := canvasStatusIndex(owner, state)
	s.status.update(owner, entry, stamp)
}

func (s *BrowserVideoStore) refreshStatus(owner int64, state domain.BrowserVideoState) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	stamp, err := s.statusStamp(ctx, owner)
	if err != nil {
		s.status.update(owner, nil, connectorStatusStamp{})
		return
	}
	entry, _ := browserStatusIndex(owner, state)
	s.status.update(owner, entry, stamp)
}

func (s *CanvasVideoStore) LoadNodeStatus(ctx context.Context, owner int64, wf string, nodeIDs []string) ([]domain.CanvasVideoJob, error) {
	entry, err := s.status.read(ctx, owner, func(ctx context.Context) (connectorStatusStamp, error) { return s.statusStamp(ctx, owner) }, func(ctx context.Context) (*connectorStatusEntry, error) {
		state, err := s.Load(ctx, owner)
		if err != nil {
			return nil, err
		}
		return canvasStatusIndex(owner, state)
	})
	if err != nil {
		return nil, err
	}
	jobs := []domain.CanvasVideoJob{}
	for _, nodeID := range nodeIDs {
		for _, raw := range entry.jobs[connectorStatusKey{owner, wf, nodeID}] {
			var job domain.CanvasVideoJob
			if err := json.Unmarshal(raw, &job); err != nil {
				return nil, err
			}
			jobs = append(jobs, job)
		}
	}
	return jobs, nil
}

func (s *BrowserVideoStore) LoadNodeStatus(ctx context.Context, storeOwner, userID int64, wf string, nodeIDs []string) (domain.BrowserVideoState, error) {
	entry, err := s.status.read(ctx, storeOwner, func(ctx context.Context) (connectorStatusStamp, error) { return s.statusStamp(ctx, storeOwner) }, func(ctx context.Context) (*connectorStatusEntry, error) {
		state, err := s.Load(ctx, storeOwner)
		if err != nil {
			return nil, err
		}
		return browserStatusIndex(storeOwner, state)
	})
	if err != nil {
		return domain.BrowserVideoState{}, err
	}
	var state domain.BrowserVideoState
	if err := json.Unmarshal(entry.metadata, &state); err != nil {
		return state, err
	}
	queued := map[string]int{}
	for i, job := range state.Jobs {
		queued[job.ID] = i
	}
	for _, nodeID := range nodeIDs {
		for _, raw := range entry.jobs[connectorStatusKey{userID, wf, nodeID}] {
			var job domain.BrowserVideoJob
			if err := json.Unmarshal(raw, &job); err != nil {
				return state, err
			}
			if i, exists := queued[job.ID]; exists {
				state.Jobs[i] = job
			} else {
				state.Jobs = append(state.Jobs, job)
			}
		}
	}
	return state, nil
}

// 每个任务块仅保留最新终态与所有在途状态，历史次数不增加热轮询解码量。
func connectorStatusJobIndices(count int, read func(int) (connectorStatusKey, string, bool)) []int {
	latest := map[connectorStatusKey]int{}
	times := map[connectorStatusKey]time.Time{}
	selected := []int{}
	for i := 0; i < count; i++ {
		key, started, pending := read(i)
		if pending {
			selected = append(selected, i)
			continue
		}
		at, _ := time.Parse(time.RFC3339Nano, started)
		old, exists := times[key]
		if !exists || !at.Before(old) {
			times[key], latest[key] = at, i
		}
	}
	for _, index := range latest {
		selected = append(selected, index)
	}
	sort.Ints(selected)
	return selected
}
