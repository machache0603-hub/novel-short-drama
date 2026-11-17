package videoapi

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"regexp"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/publicerr"
)

var aliasPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$`)
var idempotencyPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$`)
var fileIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,96}$`)

func randomID(prefix string, count int) (string, error) {
	data := make([]byte, count)
	if _, err := rand.Read(data); err != nil {
		return "", err
	}
	return prefix + hex.EncodeToString(data), nil
}
func digest(value []byte) string {
	h := sha256.Sum256(value)
	return hex.EncodeToString(h[:])
}
func isPending(status string) bool { return status == "queued" || status == "in_progress" }
func apiError(status int, code, message string) *Error {
	return &Error{Status: status, Code: code, Message: message}
}
func safeError(err error) *Error {
	var public *Error
	if errors.As(err, &public) {
		copy := *public
		switch copy.Code {
		case "invalid_request":
			copy.Message = publicerr.Parameters
		case "model_unavailable", "service_unavailable":
			copy.Message = publicerr.Unavailable
		case "task_interrupted", "processing_interrupted", "result_unavailable":
			copy.Message = publicerr.Uncertain
		}
		return &copy
	}
	return apiError(500, "internal_error", "请求暂时无法处理，请稍后查询原任务或联系管理员。")
}
func validateRequest(req Request) error {
	if !aliasPattern.MatchString(req.Model) {
		return apiError(400, "invalid_model", "model 必须是 /v1/models 返回的稳定模型 ID。")
	}
	if strings.TrimSpace(req.Prompt) == "" || len([]rune(req.Prompt)) > 30000 {
		return apiError(400, "invalid_prompt", "prompt 必须包含 1 至 30000 个字符，且需符合所选模型上限。")
	}
	if req.Duration < 0 || req.Duration > 30 {
		return apiError(400, "invalid_duration", "duration 必须为 0 至 30 的整数；0 表示使用模型默认时长。")
	}
	switch req.Mode {
	case "", "text", "omni", "first", "frames":
	default:
		return apiError(400, "invalid_mode", "mode 只能为 text、omni、first、frames。")
	}
	if len(req.Resolution) > 16 || len(req.AspectRatio) > 16 || len(req.CameraMovement) > 16 {
		return apiError(400, "invalid_parameters", "视频参数值过长。")
	}
	counts := map[string]int{}
	for _, media := range req.Media {
		switch media.Type {
		case "reference_image", "reference_video", "reference_audio", "first_frame", "last_frame":
		default:
			return apiError(400, "invalid_media", "不支持的 media.type。")
		}
		counts[media.Type]++
		if (media.URL == "") == (media.FileID == "") {
			return apiError(400, "invalid_media", "每项 media 必须且只能填写 url 或 file_id。")
		}
		if media.FileID != "" && !fileIDPattern.MatchString(media.FileID) {
			return apiError(400, "invalid_media", "file_id 格式无效。")
		}
		if media.URL != "" {
			u, err := url.Parse(media.URL)
			if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" || len(media.URL) > 8192 {
				return apiError(400, "invalid_media_url", "参考素材必须为公网 HTTPS 文件直链。")
			}
			host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
			ip := net.ParseIP(host)
			if host == "localhost" || strings.HasSuffix(host, ".localhost") || (ip != nil && (!ip.IsGlobalUnicast() || ip.IsPrivate())) {
				return apiError(400, "invalid_media_url", "参考素材不得使用本机或私网地址。")
			}
		}
	}
	if counts["reference_image"] > 30 || counts["reference_video"] > 10 || counts["reference_audio"] > 10 || counts["first_frame"] > 1 || counts["last_frame"] > 1 {
		return apiError(400, "too_many_media", "参考素材数量超限；还需符合所选模型的具体上限。")
	}
	if counts["last_frame"] > 0 && counts["first_frame"] == 0 {
		return apiError(400, "invalid_media", "last_frame 必须同时提供 first_frame。")
	}
	if counts["first_frame"] > 0 && counts["reference_image"]+counts["reference_video"]+counts["reference_audio"] > 0 {
		return apiError(400, "invalid_media", "首尾帧与全能参考素材不能混用。")
	}
	return nil
}

func existingTask(s *state, owner int64, key, hash string) (taskRecord, bool, error) {
	for _, task := range s.Tasks {
		if task.OwnerID == owner && task.Idempotency == key {
			if task.RequestHash != hash {
				return taskRecord{}, false, apiError(409, "idempotency_conflict", "同一 Idempotency-Key 已用于不同的请求。")
			}
			return task, true, nil
		}
	}
	return taskRecord{}, false, nil
}
func pendingLimit(s *state, owner int64) error {
	total, owned := 0, 0
	for _, task := range s.Tasks {
		if isPending(task.Status) {
			total++
			if task.OwnerID == owner {
				owned++
			}
		}
	}
	if total >= maxPending || owned >= maxOwnerPending {
		return apiError(429, "queue_full", "当前排队任务已达上限，请等待已有任务完成。")
	}
	return nil
}

func (m *Module) createTask(ctx context.Context, key Key, idem string, req Request) (Task, error) {
	// Serialize acceptance, not generation: concurrent retries must not even
	// prepare a second billing/usage snapshot for the same idempotency key.
	m.submitMu.Lock()
	defer m.submitMu.Unlock()
	if !idempotencyPattern.MatchString(idem) {
		return Task{}, apiError(400, "invalid_idempotency_key", "请提供 1 至 128 位有效 Idempotency-Key。")
	}
	if err := validateRequest(req); err != nil {
		return Task{}, err
	}
	body, err := json.Marshal(req)
	if err != nil {
		return Task{}, err
	}
	hash := digest(body)
	var old taskRecord
	var found bool
	var alias Alias
	err = m.repo.access(ctx, false, func(s *state) error {
		var err error
		old, found, err = existingTask(s, key.UserID, idem, hash)
		if err != nil || found {
			return err
		}
		alias = s.Aliases[req.Model]
		if alias.ID == "" || !alias.Enabled {
			return apiError(404, "model_not_found", "模型不存在或已停用。")
		}
		return pendingLimit(s, key.UserID)
	})
	if err != nil {
		return Task{}, err
	}
	if found {
		return old.Task, nil
	}
	id, err := randomID("video_", 16)
	if err != nil {
		return Task{}, err
	}
	req.TaskID = id
	prepared, err := m.engine.Prepare(ctx, alias.RouteRef, req)
	if err != nil {
		return Task{}, err
	}
	release := func() {
		if prepared.Release != nil {
			prepared.Release()
		}
	}
	if prepared.Run == nil {
		release()
		return Task{}, fmt.Errorf("video API engine returned no runner")
	}
	task := taskRecord{Task: Task{ID: id, Object: "video", Model: req.Model, Status: "queued", CreatedAt: time.Now().Unix()},
		OwnerID: key.UserID, KeyID: key.ID, Idempotency: idem, RequestHash: hash, RouteRef: alias.RouteRef, Request: req}
	task.Billing, task.FrozenExecution = prepared.Billing, prepared.FrozenExecution
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.accepting || m.ctx.Err() != nil {
		release()
		return Task{}, apiError(503, "service_unavailable", "服务正在启动或关闭，请稍后再试。")
	}
	err = m.repo.access(ctx, true, func(s *state) error {
		var err error
		old, found, err = existingTask(s, key.UserID, idem, hash)
		if err != nil || found {
			return err
		}
		if latest := s.Keys[key.ID]; latest.ID == "" || latest.RevokedAt != "" {
			return apiError(401, "invalid_api_key", "API Key 已撤销。")
		}
		current := s.Aliases[req.Model]
		if !current.Enabled || current.RouteRef != alias.RouteRef {
			return apiError(409, "model_changed", "模型映射已更新，请使用原 Idempotency-Key 重试。")
		}
		if err := pendingLimit(s, key.UserID); err != nil {
			return err
		}
		s.Tasks[id] = task
		return nil
	})
	if err != nil || found {
		release()
		if found {
			return old.Task, nil
		}
		return Task{}, err
	}
	// maxPending includes running work, so this bounded channel always has room.
	m.queue <- work{id: id, prepared: prepared}
	return task.Task, nil
}

func (m *Module) worker() {
	defer m.wg.Done()
	for {
		select {
		case item := <-m.queue:
			m.execute(item)
		case <-m.ctx.Done():
			for {
				select {
				case item := <-m.queue:
					m.interrupt(item)
				default:
					return
				}
			}
		}
	}
}
func (m *Module) interrupt(item work) {
	if item.prepared.Release != nil {
		defer item.prepared.Release()
	}
	_ = m.updateTask(item.id, func(task *taskRecord) {
		task.Status = "interrupted"
		task.Error = &TaskError{Code: "processing_interrupted", Message: "服务关闭中断等待；请联系管理员核对原任务，不要重复提交。"}
	})
}
func (m *Module) execute(item work) {
	if m.ctx.Err() != nil {
		m.interrupt(item)
		return
	}
	if item.prepared.Release != nil {
		defer item.prepared.Release()
	}
	defer func() {
		if recover() != nil {
			m.logger.Error("video API execution panic", "taskId", item.id)
			_ = m.updateTask(item.id, func(task *taskRecord) {
				task.Status = "interrupted"
				task.Error = &TaskError{Code: "processing_interrupted", Message: "本站处理被中断，请联系管理员核对原任务。"}
			})
		}
	}()
	var owner int64
	if err := m.updateTask(item.id, func(task *taskRecord) {
		task.Started = true
		owner = task.OwnerID
	}); err != nil {
		m.logger.Error("video API claim persistence failed", "taskId", item.id)
		return
	}
	user, err := m.users.CheckUser(m.ctx, owner)
	if err != nil {
		_ = m.updateTask(item.id, func(task *taskRecord) {
			task.Status = "failed"
			task.Error = &TaskError{Code: "account_unavailable", Message: "账户不可用，任务未提交。"}
		})
		return
	}
	ctx := ctxutil.WithCurrentUser(m.ctx, user)
	result, err := item.prepared.Run(ctx, func(status string) {
		if status != "queued" && status != "in_progress" {
			return
		}
		_ = m.updateTask(item.id, func(task *taskRecord) { task.Status = status })
	})
	if saveErr := m.updateTask(item.id, func(task *taskRecord) {
		task.CompletedAt = time.Now().Unix()
		if err != nil {
			e := safeError(err)
			task.Status = "failed"
			task.Error = &TaskError{Code: e.Code, Message: e.Message}
			if e.Code == "task_interrupted" || m.ctx.Err() != nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				task.Status = "interrupted"
				task.Error = &TaskError{Code: "processing_interrupted", Message: "本站等待已中断；上游可能仍在处理，请联系管理员核对原任务，不要重复提交。"}
			}
		} else if result.AssetID == "" {
			task.Status = "interrupted"
			task.Error = &TaskError{Code: "result_unavailable", Message: "未能保存成片，请联系管理员核对原任务。"}
		} else {
			task.Status = "completed"
			task.OutputAssetID, task.OutputMime, task.OutputName = result.AssetID, result.Mime, result.Name
			task.ContentURL = "/v1/videos/" + task.ID + "/content"
		}
	}); saveErr != nil {
		m.logger.Error("video API result persistence failed", "taskId", item.id)
	}
}
func (m *Module) updateTask(id string, fn func(*taskRecord)) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return m.repo.access(ctx, true, func(s *state) error {
		task, exists := s.Tasks[id]
		if !exists {
			return fmt.Errorf("video API task disappeared")
		}
		fn(&task)
		s.Tasks[id] = task
		return nil
	})
}
func (m *Module) lookupTask(ctx context.Context, owner int64, id string) (taskRecord, error) {
	var task taskRecord
	err := m.repo.access(ctx, false, func(s *state) error {
		task = s.Tasks[id]
		if task.ID == "" || task.OwnerID != owner {
			return apiError(404, "task_not_found", "任务不存在。")
		}
		return nil
	})
	return task, err
}
