package app

// This opt-in loopback site uses real workflow handlers and storage. It never
// contacts Doubao itself; a separately controlled client may be paired to it.
import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	workflowhttp "backend/internal/modules/workflow/http"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/response"
)

var canvasGuestSiteDirectory = flag.String("guest-site-dir", "", "private output directory for the opt-in loopback canvas integration site")
var canvasGuestSiteReference = flag.String("guest-site-reference", "", "explicit PNG/JPEG/WebP input copied into the isolated loopback site's reference asset set")
var canvasGuestSiteReferenceVideo = flag.String("guest-site-reference-video", "", "optional explicit MP4 input copied into the isolated loopback site's reference asset set")

type canvasGuestSiteAsset struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Dir       string    `json:"dir"`
	Kind      string    `json:"kind"`
	Mime      string    `json:"mime"`
	Size      int64     `json:"size"`
	Version   string    `json:"version"`
	UpdatedAt time.Time `json:"updatedAt"`
	File      string    `json:"-"`
}

type canvasGuestSiteAssets struct {
	mu    sync.Mutex
	root  string
	owner int64
	items map[string]canvasGuestSiteAsset
}

func (a *canvasGuestSiteAssets) SaveAsset(ctx context.Context, dir, name string, data []byte) (string, string, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID != a.owner {
		return "", "", ErrUnauthorized
	}
	id := "as_guest_" + randHex(12)
	extension, mime := ".mp4", "video/mp4"
	if len(data) >= 4 && string(data[:4]) == "\x1a\x45\xdf\xa3" {
		extension, mime = ".webm", "video/webm"
	}
	file := filepath.Join(a.root, id+extension)
	if err := os.WriteFile(file, data, 0600); err != nil {
		return "", "", err
	}
	digest := sha256.Sum256(data)
	item := canvasGuestSiteAsset{ID: id, Name: filepath.Base(name), Dir: dir, Kind: "video", Mime: mime, Size: int64(len(data)), Version: hex.EncodeToString(digest[:]), UpdatedAt: time.Now().UTC(), File: file}
	a.mu.Lock()
	a.items[id] = item
	a.mu.Unlock()
	return id, item.Name, nil
}

func (a *canvasGuestSiteAssets) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID != a.owner {
		return AssetFile{}, ErrUnauthorized
	}
	a.mu.Lock()
	item, exists := a.items[id]
	a.mu.Unlock()
	if !exists {
		return AssetFile{}, os.ErrNotExist
	}
	data, err := os.ReadFile(item.File)
	return AssetFile{Name: item.Name, Mime: item.Mime, Data: data}, err
}

func (a *canvasGuestSiteAssets) importReference(input, kind string) (AttachmentDTO, error) {
	file, err := os.Open(input)
	if err != nil {
		return AttachmentDTO{}, err
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil || !stat.Mode().IsRegular() {
		return AttachmentDTO{}, fmt.Errorf("reference input must be a regular file")
	}
	limit := int64(canvasReferenceImageBytes)
	if kind == "video" {
		limit = canvasReferenceVideoBytes
	}
	if stat.Size() <= 0 || stat.Size() > limit {
		return AttachmentDTO{}, fmt.Errorf("reference input exceeds the documented size limit")
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return AttachmentDTO{}, err
	}
	ext := strings.ToLower(filepath.Ext(input))
	mime := map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4"}[ext]
	id := "as_guest_reference_" + kind
	ref, err := canvasReferenceSnapshot(contract.MediaInputDTO{AssetID: id, Name: filepath.Base(input), Mime: mime, Data: data}, kind)
	if err != nil {
		return AttachmentDTO{}, err
	}
	// Always copy into the isolated data root; neither clients nor asset writes
	// can modify the caller's explicitly selected original reference file.
	copyPath := filepath.Join(a.root, id+ext)
	if err = os.WriteFile(copyPath, data, 0600); err != nil {
		return AttachmentDTO{}, err
	}
	attachmentKind := "img"
	if kind == "video" {
		attachmentKind = "video"
	}
	a.items[id] = canvasGuestSiteAsset{ID: id, Name: ref.Name, Dir: "访客隔离参考素材", Kind: attachmentKind, Mime: ref.Mime, Size: ref.Size, Version: ref.SHA256, UpdatedAt: time.Now().UTC(), File: copyPath}
	return AttachmentDTO{AssetID: id, Name: ref.Name, Kind: attachmentKind, Mime: ref.Mime}, nil
}

func (a *canvasGuestSiteAssets) register(mux *http.ServeMux) {
	get := func(id string) (canvasGuestSiteAsset, bool) {
		a.mu.Lock()
		defer a.mu.Unlock()
		item, exists := a.items[id]
		return item, exists
	}
	list := func() []canvasGuestSiteAsset {
		a.mu.Lock()
		defer a.mu.Unlock()
		items := []canvasGuestSiteAsset{}
		for _, item := range a.items {
			items = append(items, item)
		}
		sort.Slice(items, func(i, j int) bool { return items[i].ID < items[j].ID })
		return items
	}
	mux.HandleFunc("GET /api/assets", func(w http.ResponseWriter, r *http.Request) { response.OK(w, list()) })
	mux.HandleFunc("GET /api/assets/media-manifest", func(w http.ResponseWriter, r *http.Request) {
		assets := []canvasGuestSiteAsset{}
		for _, id := range strings.Split(r.URL.Query().Get("ids"), ",") {
			if item, exists := get(id); exists {
				assets = append(assets, item)
			}
		}
		response.OK(w, map[string]any{"ownerId": a.owner, "assets": assets})
	})
	mux.HandleFunc("GET /api/assets/{id}/identity", func(w http.ResponseWriter, r *http.Request) {
		item, exists := get(r.PathValue("id"))
		if !exists {
			http.NotFound(w, r)
			return
		}
		response.OK(w, map[string]any{"id": item.ID, "version": item.Version, "kind": item.Kind, "mime": item.Mime, "size": item.Size, "sha256": item.Version})
	})
	mux.HandleFunc("GET /api/assets/{id}/raw", func(w http.ResponseWriter, r *http.Request) {
		item, exists := get(r.PathValue("id"))
		if !exists {
			http.NotFound(w, r)
			return
		}
		file, err := os.Open(item.File)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		w.Header().Set("Content-Type", item.Mime)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Asset-Version", item.Version)
		w.Header().Set("ETag", `"`+item.Version+`"`)
		http.ServeContent(w, r, item.Name, item.UpdatedAt, file)
	})
	for _, endpoint := range []string{"GET /api/assets/download-states", "GET /api/assets/tree", "GET /api/assets/tags"} {
		mux.HandleFunc(endpoint, func(w http.ResponseWriter, r *http.Request) { response.OK(w, []any{}) })
	}
}

func TestCanvasVideoGuestLiveSite(t *testing.T) {
	if strings.TrimSpace(*canvasGuestSiteDirectory) == "" {
		t.Skip("opt in with -args -guest-site-dir <private directory>; no remote generation is started by this site")
	}
	output, err := filepath.Abs(*canvasGuestSiteDirectory)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(output, 0700); err != nil {
		t.Fatal(err)
	}
	_, source, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot locate the frontend artifact")
	}
	dist := filepath.Clean(filepath.Join(filepath.Dir(source), "..", "..", "..", "..", "..", "fronted", "dist"))
	if _, err = os.Stat(filepath.Join(dist, "index.html")); err != nil {
		t.Fatal("build fronted/dist before starting the isolated site", err)
	}
	const owner int64 = 99871
	private := t.TempDir()
	assetDir := filepath.Join(private, "assets")
	if err = os.MkdirAll(assetDir, 0700); err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: owner, Name: "访客通道隔离验收", Role: "user"})
	s := newTestService(t)
	s.canvasVideos = repository.NewCanvasVideoStore(filepath.Join(private, "canvas-video"), nil)
	s.browserVideos = repository.NewBrowserVideoStore(filepath.Join(private, "browser-video"), nil)
	s.taskDefaults = repository.NewTaskDefaultsStore(filepath.Join(private, "task-defaults"), nil)
	assets := &canvasGuestSiteAssets{root: assetDir, owner: owner, items: map[string]canvasGuestSiteAsset{}}
	s.assetSink, s.assets = assets, assets
	detail, err := s.Create(ctx, "未登录访客 Fast 隔离验收")
	if err != nil {
		t.Fatal(err)
	}
	const nodeID = "guest-video"
	node := NodeDTO{ID: nodeID, Title: "访客 Fast 视频", Role: roleVideo, X: 520, Y: 280, Model: "", Input: "固定镜头，晨光照在平静池塘上，一只纸船缓缓漂过。", Video: &VideoParamsDTO{Mode: "text", DurationSec: 5, AspectRatio: "16:9"}}
	if strings.TrimSpace(*canvasGuestSiteReference) != "" {
		attachment, importErr := assets.importReference(*canvasGuestSiteReference, "image")
		if importErr != nil {
			t.Fatal("cannot import explicit isolated reference image", importErr)
		}
		node.Attachments = append(node.Attachments, attachment)
		node.Input = "以{{参考图:" + attachment.AssetID + "}}为外观参考，固定镜头，保持主体轮廓与颜色，主体轻微自然运动，背景平稳。"
	}
	if strings.TrimSpace(*canvasGuestSiteReferenceVideo) != "" {
		attachment, importErr := assets.importReference(*canvasGuestSiteReferenceVideo, "video")
		if importErr != nil {
			t.Fatal("cannot import explicit isolated reference video", importErr)
		}
		node.Attachments = append(node.Attachments, attachment)
		node.Input += "参考{{附件:" + attachment.Name + "}}中的缓慢运动，画面稳定。"
	}
	if len(node.Attachments) != 0 {
		node.Video.Mode, node.Video.DurationSec = "omni", 15
	}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: detail.Workflow.Name, Nodes: []NodeDTO{node}}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	h := workflowhttp.NewHandler(s)
	h.RegisterRoutes(mux)
	h.RegisterBrowserRoutes(mux)
	h.RegisterCanvasVideoRoutes(mux)
	h.RegisterBrowserWorkerRoutes(mux)
	h.RegisterCanvasVideoWorkerRoutes(mux)
	(&Module{svc: s, example: &repository.ExampleStore{Path: filepath.Join(private, "example.json")}}).registerExampleRoutes(mux)
	assets.register(mux)
	mux.HandleFunc("GET /api/users/me", func(w http.ResponseWriter, r *http.Request) {
		response.OK(w, map[string]any{"id": owner, "nickname": "访客通道隔离验收", "role": "user"})
	})
	mux.HandleFunc("GET /api/wallet", func(w http.ResponseWriter, r *http.Request) {
		response.OK(w, map[string]any{"available": "0", "balance": "0", "held": "0", "currency": "CNY"})
	})
	mux.HandleFunc("GET /api/characters", func(w http.ResponseWriter, r *http.Request) { response.OK(w, []any{}) })
	mux.HandleFunc("GET /api/presets", func(w http.ResponseWriter, r *http.Request) { response.OK(w, []any{}) })
	mux.HandleFunc("GET /__guest-site/health", func(w http.ResponseWriter, r *http.Request) {
		response.OK(w, map[string]any{"isolated": true, "workflowId": detail.Workflow.ID, "owner": owner, "automaticRemoteRequests": false})
	})
	mux.Handle("GET /", http.FileServer(http.Dir(dist)))
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	base := "http://" + listener.Addr().String()
	allowedHost := listener.Addr().String()
	server := &http.Server{ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 5 * time.Minute, WriteTimeout: 5 * time.Minute, IdleTimeout: 30 * time.Second}
	server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != allowedHost {
			http.Error(w, "isolated loopback host required", http.StatusForbidden)
			return
		}
		origin := r.Header.Get("Origin")
		if origin != "" && origin != base {
			parsed, parseErr := url.Parse(origin)
			extension := parseErr == nil && parsed.Scheme == "chrome-extension" && len(parsed.Host) == 32 && strings.Trim(parsed.Host, "abcdefghijklmnop") == "" && strings.HasPrefix(r.URL.Path, "/api/canvas-video/")
			if !extension {
				http.Error(w, "isolated test origin required", http.StatusForbidden)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Canvas-Job-Attempt, X-Canvas-References-Version, X-Canvas-Client-Version")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		}
		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		local := ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: owner, Name: "访客通道隔离验收", Role: "user"})
		mux.ServeHTTP(w, r.WithContext(local))
	})
	serveError := make(chan error, 1)
	go func() { serveError <- server.Serve(listener) }()
	defer func() {
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	ready := map[string]any{"url": base, "uiUrl": base + "/#/storyboard-flow", "wfId": detail.Workflow.ID, "nodeId": nodeID, "owner": owner, "dataDir": private, "assetDir": assetDir, "stopFile": filepath.Join(output, "stop"), "expiresAt": time.Now().Add(30 * time.Minute).UTC().Format(time.RFC3339), "automaticRemoteRequests": false}
	ready["referenceMode"], ready["referenceAssets"] = node.Video.Mode == "omni", node.Attachments
	encoded, err := json.MarshalIndent(ready, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(output, "site-ready.json.tmp"), encoded, 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(filepath.Join(output, "site-ready.json.tmp"), filepath.Join(output, "site-ready.json")); err != nil {
		t.Fatal(err)
	}
	fmt.Printf("canvas guest site ready: %s (workflow %s, isolated owner %d)\n", base, detail.Workflow.ID, owner)
	ticker, deadline := time.NewTicker(time.Second), time.NewTimer(30*time.Minute)
	defer ticker.Stop()
	defer deadline.Stop()
	for {
		select {
		case err = <-serveError:
			if err != nil && err != http.ErrServerClosed {
				t.Fatal(err)
			}
			return
		case <-deadline.C:
			return
		case <-ticker.C:
			if _, err = os.Stat(filepath.Join(output, "stop")); err == nil {
				return
			} else if !os.IsNotExist(err) {
				t.Fatal(err)
			}
		}
	}
}
