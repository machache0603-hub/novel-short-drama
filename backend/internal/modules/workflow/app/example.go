package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

func exampleError(w http.ResponseWriter, err error) {
	response.Error(w, errs.New(60021, err.Error()))
}
func exampleAdmin(w http.ResponseWriter, r *http.Request) bool {
	u, err := workflowUser(r.Context())
	if err != nil || u.Role != "admin" {
		response.Error(w, errs.Forbidden(10003, "仅管理员可配置示例画布"))
		return false
	}
	return true
}
func exampleView(e domain.ExampleCanvas) any {
	return struct {
		Enabled          bool   `json:"enabled"`
		SourceUserID     int64  `json:"sourceUserId"`
		SourceWorkflowID string `json:"sourceWorkflowId"`
		Revision         string `json:"revision"`
		Name             string `json:"name"`
		NodeCount        int    `json:"nodeCount"`
	}{e.Enabled, e.SourceUserID, e.SourceWorkflowID, e.Revision, e.Detail.Workflow.Name, len(e.Detail.Workflow.Nodes)}
}
func (m *Module) registerExampleAdminRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/example-canvas", func(w http.ResponseWriter, r *http.Request) {
		if !exampleAdmin(w, r) {
			return
		}
		e, err := m.example.Load(r.Context())
		if err != nil {
			exampleError(w, fmt.Errorf("读取示例失败"))
			return
		}
		response.OK(w, exampleView(e))
	})
	mux.HandleFunc("PUT /api/admin/example-canvas", func(w http.ResponseWriter, r *http.Request) {
		if !exampleAdmin(w, r) {
			return
		}
		var req struct {
			Enabled          bool   `json:"enabled"`
			SourceUserID     int64  `json:"sourceUserId"`
			SourceWorkflowID string `json:"sourceWorkflowId"`
		}
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		d.DisallowUnknownFields()
		if d.Decode(&req) != nil || d.Decode(new(any)) != io.EOF {
			exampleError(w, fmt.Errorf("配置格式不正确"))
			return
		}
		e, err := m.example.Load(r.Context())
		if err != nil {
			exampleError(w, fmt.Errorf("读取示例失败"))
			return
		}
		if req.Enabled {
			e, err = m.publishExample(r.Context(), req.SourceUserID, req.SourceWorkflowID)
			if err != nil {
				exampleError(w, err)
				return
			}
		} else {
			e.Enabled = false
		}
		if err = m.example.Save(r.Context(), e); err != nil {
			exampleError(w, fmt.Errorf("保存示例失败"))
			return
		}
		response.OK(w, exampleView(e))
	})
}

// Only media explicitly referenced by the published snapshot is exposed. The
// bytes are captured at publication, so source edits/deletion cannot change it.
var exampleMediaToken = regexp.MustCompile(`\{\{参考图:([^}]+)\}\}`)

func exampleAssetIDs(detail WorkflowDetail) map[string]bool {
	data, _ := json.Marshal(detail)
	var value any
	_ = json.Unmarshal(data, &value)
	ids := map[string]bool{}
	var walk func(any)
	walk = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			for k, v := range x {
				if k == "assetId" || k == "outputAssetId" || k == "firstFrameAssetId" || k == "lastFrameAssetId" {
					if s, ok := v.(string); ok && s != "" {
						ids[s] = true
					}
				}
				walk(v)
			}
		case []any:
			for _, v := range x {
				walk(v)
			}
		case string:
			for _, match := range exampleMediaToken.FindAllStringSubmatch(x, -1) {
				ids[match[1]] = true
			}
		}
	}
	walk(value)
	return ids
}
func (m *Module) publishExample(ctx context.Context, userID int64, id string) (domain.ExampleCanvas, error) {
	if userID <= 0 || id == "" {
		return domain.ExampleCanvas{}, fmt.Errorf("请选择来源用户和画布")
	}
	source := ctxutil.WithReadOnly(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: userID, Role: "user"}), true)
	detail, err := m.svc.Get(source, id)
	if err != nil {
		return domain.ExampleCanvas{}, fmt.Errorf("来源画布不存在或无法读取")
	}
	if len(detail.Workflow.Nodes) == 0 {
		return domain.ExampleCanvas{}, fmt.Errorf("示例画布至少需要一个任务块")
	}
	if detail.LastRun != nil && (detail.LastRun.Status == "running" || detail.LastRun.Status == "queued") {
		return domain.ExampleCanvas{}, fmt.Errorf("请等待来源画布运行结束后发布")
	}
	// The example includes the current graph and current result only, never the
	// source's run logs, usage records, or past generations.
	for i := range detail.Workflow.Nodes {
		n := &detail.Workflow.Nodes[i]
		if n.ImageGeneration != nil && (n.ImageGeneration.Status == "running" || n.ImageGeneration.Status == "queued") {
			return domain.ExampleCanvas{}, fmt.Errorf("请等待图片生成结束后发布")
		}
		n.ResultHistory = nil
		n.ResultCurrentID = ""
		n.ImageGeneration = nil
		if strings.HasPrefix(n.Model, "user:") {
			n.Model = ""
		}
		if len(n.ImageHistory) > 0 {
			chosen := n.ImageHistory[len(n.ImageHistory)-1]
			for _, v := range n.ImageHistory {
				if v.ID == n.ImageCurrentID {
					chosen = v
				}
			}
			n.ImageHistory = []ImageVersionDTO{chosen}
			n.ImageCurrentID = chosen.ID
		}
	}
	if detail.LastRun != nil {
		detail.LastRun.Logs = nil
		detail.LastRun.Memory = nil
		for id, state := range detail.LastRun.States {
			state.Usage = nil
			state.Tokens = 0
			state.DurationMs = 0
			detail.LastRun.States[id] = state
		}
	}
	detail.Workflow.ID = "example"
	media := map[string]domain.ExampleMedia{}
	total := 0
	for assetID := range exampleAssetIDs(detail) {
		if m.svc.assets == nil {
			return domain.ExampleCanvas{}, fmt.Errorf("素材服务不可用")
		}
		file, err := m.svc.assets.ReadAsset(source, assetID)
		if err != nil {
			return domain.ExampleCanvas{}, fmt.Errorf("示例引用的素材无法读取，请检查附件")
		}
		total += len(file.Data)
		if total > 200<<20 {
			return domain.ExampleCanvas{}, fmt.Errorf("示例素材总量不能超过 200MB")
		}
		media[assetID] = domain.ExampleMedia{Name: file.Name, Mime: file.Mime, Data: file.Data}
	}
	return domain.ExampleCanvas{Enabled: true, SourceUserID: userID, SourceWorkflowID: id, Revision: randHex(12), Detail: detail, Media: media}, nil
}
func (m *Module) registerExampleRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/workflows/example", func(w http.ResponseWriter, r *http.Request) {
		if _, err := workflowUser(r.Context()); err != nil {
			response.Error(w, err)
			return
		}
		e, err := m.example.Load(r.Context())
		if err != nil {
			exampleError(w, fmt.Errorf("读取示例失败"))
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		if !e.Enabled {
			response.OK(w, nil)
			return
		}
		response.OK(w, struct {
			Revision string         `json:"revision"`
			Detail   WorkflowDetail `json:"detail"`
		}{e.Revision, publicresponse.Detail(e.Detail)})
	})
	mux.HandleFunc("GET /api/workflows/example/assets/{assetID}", func(w http.ResponseWriter, r *http.Request) {
		if _, err := workflowUser(r.Context()); err != nil {
			response.Error(w, err)
			return
		}
		e, err := m.example.Load(r.Context())
		if err != nil || !e.Enabled || r.URL.Query().Get("revision") != e.Revision {
			http.NotFound(w, r)
			return
		}
		media, ok := e.Media[r.PathValue("assetID")]
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// Never serve active documents (HTML/SVG) inline on the application origin.
		mime := strings.Split(media.Mime, ";")[0]
		switch mime {
		case "image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4", "video/webm", "audio/mpeg", "audio/wav", "audio/ogg", "audio/mp4", "audio/webm":
			w.Header().Set("Content-Type", mime)
		default:
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("Content-Disposition", "attachment")
		}
		http.ServeContent(w, r, media.Name, time.Time{}, bytes.NewReader(media.Data))
	})
}
