package asset

import (
	"backend/internal/pkg/keylock"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"path"
	"sort"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
)

const maxFileSize = 200 << 20  // 单文件上限 200MB
const maxBatchSize = 256 << 20 // 单批文件内容总量上限 256MB

// Repository 持久化接口,接口定义在使用方;PostgreSQL 与本地文件系统两种实现。
// All 只返回元数据(不含文件内容),树/筛选/标签聚合由 service 在内存中完成。
type Repository interface {
	DownloadStates(ctx context.Context) ([]DownloadStateDTO, error)
	MarkDownloaded(ctx context.Context, id string, req DownloadMarkReq) (DownloadStateDTO, error)
	All(ctx context.Context) ([]assetEntity, error)
	Get(ctx context.Context, id string) (assetEntity, error)
	Content(ctx context.Context, id string) ([]byte, error)
	EnsureDir(ctx context.Context, dirPath string) error
	InsertFile(ctx context.Context, e assetEntity, content []byte) error
	UpdateContent(ctx context.Context, id string, content []byte) error
	CopyFile(ctx context.Context, id, newID, newPath string) error
	UpdateMeta(ctx context.Context, id, newPath string, tags []string) error
	SetOrders(ctx context.Context, pairs []orderPair) error
	Delete(ctx context.Context, id string) error
	RenameDir(ctx context.Context, oldPath, newPath string) error
	DeleteDir(ctx context.Context, dirPath string) error
}

// Service 资产模块对外能力。
type Service interface {
	DownloadStates(ctx context.Context) ([]DownloadStateDTO, error)
	MarkDownloaded(ctx context.Context, id string, req DownloadMarkReq) (DownloadStateDTO, error)
	Tree(ctx context.Context) ([]DirNode, error)
	List(ctx context.Context, dir, kind, tag, q string) ([]AssetDTO, error)
	Tags(ctx context.Context) ([]TagCount, error)
	CreateDir(ctx context.Context, p string) error
	RenameDir(ctx context.Context, p, name string) (string, error)
	DeleteDir(ctx context.Context, p string) error
	// Upload 的 conflict 为同名冲突策略:空/"update" 就地覆盖旧资产内容(资产库「重传=更新」);
	// "rename" 自动加序号新建,绝不改动已有资产(锦囊「添加形象」等纯新增场景)。
	// 两种策略下,同名且内容完全相同都直接复用已有资产(返回其 DTO,不重复存储)。
	Upload(ctx context.Context, dir string, files []UploadFile, conflict string) ([]AssetDTO, error)
	File(ctx context.Context, id string) (AssetDTO, []byte, error)
	Update(ctx context.Context, id string, req UpdateReq) (AssetDTO, error)
	Copy(ctx context.Context, id, dir string) (AssetDTO, error)
	Move(ctx context.Context, id, dir string) (AssetDTO, error)
	Reorder(ctx context.Context, dir string, ids []string) error
	Delete(ctx context.Context, id string) error
}

// orderPair 一次排序写入:资产 id → 新的排序权重。
type orderPair struct {
	id    string
	order float64
}

type service struct {
	uploadLocks keylock.Locks // collision detection and updates are serialized per owner
	repo        Repository
	previews    *previewCache
	derived     *derivativeStore
	media       *mediaProcessor
}

func newService(repo Repository) *service {
	s := &service{repo: repo, previews: newPreviewCache()}
	s.media = newMediaProcessor(s)
	return s
}

func requireAssetOwner(ctx context.Context) error {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID <= 0 {
		return ErrUnauthorized
	}
	return nil
}

/* ---------- 查询 ---------- */

func (s *service) Tree(ctx context.Context) ([]DirNode, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return nil, err
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return nil, fmt.Errorf("load assets: %w", err)
	}
	// 子树文件计数
	counts := map[string]int{}
	for _, e := range all {
		if e.IsDir {
			continue
		}
		for dir := parentOf(e.Path); ; dir = parentOf(dir) {
			counts[dir]++
			if dir == "" {
				break
			}
		}
	}
	childrenOf := map[string][]assetEntity{}
	for _, e := range all {
		if e.IsDir {
			childrenOf[parentOf(e.Path)] = append(childrenOf[parentOf(e.Path)], e)
		}
	}
	var build func(dir string) []DirNode
	build = func(dir string) []DirNode {
		entries := childrenOf[dir]
		sort.Slice(entries, func(i, j int) bool { return entries[i].Path < entries[j].Path })
		nodes := []DirNode{}
		for _, e := range entries {
			nodes = append(nodes, DirNode{
				Name: path.Base(e.Path), Path: e.Path, Count: counts[e.Path], Children: build(e.Path),
			})
		}
		return nodes
	}
	return build(""), nil
}

func (s *service) List(ctx context.Context, dir, kind, tag, q string) ([]AssetDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return nil, err
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return nil, fmt.Errorf("load assets: %w", err)
	}
	q = strings.ToLower(strings.TrimSpace(q))
	global := tag != "" || q != "" || dir == "*" // 标签/搜索为全库筛选;dir="*" 显式列全库,否则取目录直接子项
	type sortable struct {
		AssetDTO
		order float64
		at    time.Time
	}
	out := []sortable{}
	for _, e := range all {
		if e.IsDir {
			continue
		}
		if !global && parentOf(e.Path) != dir {
			continue
		}
		if kind != "" && kind != "all" && e.Kind != kind {
			continue
		}
		if tag != "" && !contains(e.Tags, tag) {
			continue
		}
		if q != "" && !strings.Contains(strings.ToLower(path.Base(e.Path)), q) {
			continue
		}
		out = append(out, sortable{AssetDTO: toDTO(e), order: e.Order, at: e.UpdatedAt})
	}
	// 手动排序权重优先(0=未排序排最前),同权重按更新时间倒序
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].order != out[j].order {
			return out[i].order < out[j].order
		}
		if out[i].at.Equal(out[j].at) {
			return out[i].ID < out[j].ID
		}
		return out[i].at.After(out[j].at)
	})
	dtos := make([]AssetDTO, len(out))
	for i, x := range out {
		dtos[i] = x.AssetDTO
	}
	return dtos, nil
}

func (s *service) Tags(ctx context.Context) ([]TagCount, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return nil, err
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return nil, fmt.Errorf("load assets: %w", err)
	}
	counts := map[string]int{}
	for _, e := range all {
		for _, t := range e.Tags {
			counts[t]++
		}
	}
	out := []TagCount{}
	for t, c := range counts {
		out = append(out, TagCount{Tag: t, Count: c})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Tag < out[j].Tag
	})
	return out, nil
}

/* ---------- 目录 ---------- */

func (s *service) CreateDir(ctx context.Context, p string) error {
	if err := requireAssetOwner(ctx); err != nil {
		return err
	}
	rel, err := cleanPath(p)
	if err != nil {
		return err
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return fmt.Errorf("load assets: %w", err)
	}
	for _, e := range all {
		if e.Path == rel {
			return ErrExists
		}
	}
	if err := s.repo.EnsureDir(ctx, rel); err != nil {
		return fmt.Errorf("create dir %s: %w", rel, err)
	}
	return nil
}

// RenameDir 只更换目录末级名称，并同步改写整棵子树的目录与文件路径。
func (s *service) RenameDir(ctx context.Context, p, rawName string) (string, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return "", err
	}
	oldPath, err := cleanPath(p)
	if err != nil {
		return "", err
	}
	name, err := cleanEntryName(rawName)
	if err != nil {
		return "", err
	}
	newPath := joinPath(parentOf(oldPath), name)
	if newPath == oldPath {
		return oldPath, nil
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return "", fmt.Errorf("load assets: %w", err)
	}
	found := false
	for _, e := range all {
		if e.Path == oldPath && e.IsDir {
			found = true
		}
		if e.Path == newPath || strings.HasPrefix(e.Path, newPath+"/") {
			return "", ErrExists
		}
	}
	if !found {
		return "", ErrNotFound
	}
	if err := s.repo.RenameDir(ctx, oldPath, newPath); err != nil {
		return "", fmt.Errorf("rename dir %s to %s: %w", oldPath, newPath, err)
	}
	return newPath, nil
}

func (s *service) DeleteDir(ctx context.Context, p string) error {
	if err := requireAssetOwner(ctx); err != nil {
		return err
	}
	rel, err := cleanPath(p)
	if err != nil {
		return err
	}
	if err := s.repo.DeleteDir(ctx, rel); err != nil {
		return fmt.Errorf("delete dir %s: %w", rel, err)
	}
	return nil
}

/* ---------- 文件 ---------- */

func (s *service) Upload(ctx context.Context, dir string, files []UploadFile, conflict string) (out []AssetDTO, retErr error) {
	defer func() {
		if retErr == nil && s.derived != nil {
			for _, item := range out {
				if item.Kind == "video" || item.Kind == "audio" {
					s.media.enqueue(ctx, item.ID)
				}
			}
		}
	}()
	owner, _ := ctxutil.CurrentUser(ctx)
	unlock := s.uploadLocks.Lock(owner.ID)
	defer unlock()
	if err := requireAssetOwner(ctx); err != nil {
		return nil, err
	}
	if len(files) == 0 {
		return nil, ErrEmptyUpload
	}
	dirRel := ""
	if strings.TrimSpace(dir) != "" {
		var err error
		if dirRel, err = cleanPath(dir); err != nil {
			return nil, err
		}
	}
	var total int64
	for _, f := range files {
		if len(f.Data) > maxFileSize {
			return nil, ErrTooLarge
		}
		total += int64(len(f.Data))
		if total > maxBatchSize {
			return nil, ErrBatchTooLarge
		}
		if _, err := cleanPath(joinPath(dirRel, f.RelPath)); err != nil {
			return nil, err
		}
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return nil, fmt.Errorf("load assets: %w", err)
	}
	taken := map[string]bool{}
	existing := map[string]assetEntity{} // 路径 → 已有文件(拖回原目录时不生成副本)
	for _, e := range all {
		taken[e.Path] = true
		if !e.IsDir {
			existing[e.Path] = e
		}
	}

	createdIDs := []string{}
	type overwrittenFile struct {
		id   string
		data []byte
	}
	overwritten := []overwrittenFile{}
	defer func() {
		if retErr == nil {
			return
		}
		var rollbackErr error
		for i := len(createdIDs) - 1; i >= 0; i-- {
			if err := s.repo.Delete(ctx, createdIDs[i]); err != nil {
				rollbackErr = errors.Join(rollbackErr, err)
			}
		}
		for i := len(overwritten) - 1; i >= 0; i-- {
			old := overwritten[i]
			if err := s.repo.UpdateContent(ctx, old.id, old.data); err != nil {
				rollbackErr = errors.Join(rollbackErr, err)
			}
		}
		if rollbackErr != nil {
			retErr = fmt.Errorf("%w; rollback upload: %v", retErr, rollbackErr)
		}
	}()

	out = []AssetDTO{}
	batch := map[string]bool{} // 同一批内出现过的路径
	for _, f := range files {
		rel, err := cleanPath(joinPath(dirRel, f.RelPath))
		if err != nil {
			return nil, err
		}
		if batch[rel] {
			rel = freePath(rel, taken) // 同一批里重名的文件仍加序号区分
		}
		if e, ok := existing[rel]; ok && !batch[rel] {
			// 目标目录已有同名文件:内容相同直接复用已有资产(不重复存储);
			// 内容不同按策略处理——update 就地覆盖(保留 id 与标签),rename 加序号新建
			old, cerr := s.repo.Content(ctx, e.ID)
			if cerr != nil {
				return nil, fmt.Errorf("read existing file %s: %w", rel, cerr)
			}
			if bytes.Equal(old, f.Data) {
				out = append(out, toDTO(e))
				continue
			}
			if conflict == "rename" {
				rel = freePath(rel, taken) // 改名走下方新建分支,绝不改动已有资产
			} else {
				if err := s.repo.UpdateContent(ctx, e.ID, f.Data); err != nil {
					return nil, fmt.Errorf("update file %s: %w", rel, err)
				}
				overwritten = append(overwritten, overwrittenFile{id: e.ID, data: old})
				e, err = s.repo.Get(ctx, e.ID)
				if err != nil {
					return nil, err
				}
				batch[rel] = true
				out = append(out, toDTO(e))
				continue
			}
		}
		if parent := parentOf(rel); parent != "" {
			if err := s.repo.EnsureDir(ctx, parent); err != nil {
				return nil, fmt.Errorf("ensure dir %s: %w", parent, err)
			}
		}
		e := assetEntity{
			ID:   "as_" + randHex(6),
			Path: rel, Kind: kindOf(rel), Mime: mimeOf(rel),
			Size: int64(len(f.Data)), Tags: []string{}, UpdatedAt: time.Now(),
		}
		if err := s.repo.InsertFile(ctx, e, f.Data); err != nil {
			return nil, fmt.Errorf("store file %s: %w", rel, err)
		}
		createdIDs = append(createdIDs, e.ID)
		e, err = s.repo.Get(ctx, e.ID)
		if err != nil {
			return nil, err
		}
		taken[rel] = true
		batch[rel] = true
		existing[rel] = e
		out = append(out, toDTO(e))
	}
	return out, nil
}

func (s *service) File(ctx context.Context, id string) (AssetDTO, []byte, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return AssetDTO{}, nil, err
	}
	if repo, ok := s.repo.(interface {
		ContentSnapshot(context.Context, string) (assetEntity, []byte, error)
	}); ok {
		e, data, err := repo.ContentSnapshot(ctx, id)
		return toDTO(e), data, err
	}
	// Keep the response's content revision paired with the bytes across uploads.
	// The lock is released before HTTP streaming begins.
	owner, _ := ctxutil.CurrentUser(ctx)
	unlock := s.uploadLocks.Lock(owner.ID)
	defer unlock()
	if err := requireAssetOwner(ctx); err != nil {
		return AssetDTO{}, nil, err
	}
	e, err := s.repo.Get(ctx, id)
	if err != nil {
		return AssetDTO{}, nil, fmt.Errorf("get asset %s: %w", id, err)
	}
	data, err := s.repo.Content(ctx, id)
	if err != nil {
		return AssetDTO{}, nil, fmt.Errorf("read asset %s: %w", id, err)
	}
	return toDTO(e), data, nil
}

// Update 改名(同目录内)与设置标签。
func (s *service) Update(ctx context.Context, id string, req UpdateReq) (AssetDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return AssetDTO{}, err
	}
	e, err := s.repo.Get(ctx, id)
	if err != nil {
		return AssetDTO{}, fmt.Errorf("get asset %s: %w", id, err)
	}
	name, err := cleanEntryName(req.Name)
	if err != nil {
		return AssetDTO{}, ErrInvalidName
	}
	newPath := joinPath(parentOf(e.Path), name)
	tags := []string{}
	seen := map[string]bool{}
	for _, t := range req.Tags {
		t = strings.TrimSpace(t)
		if t != "" && !seen[t] {
			seen[t] = true
			tags = append(tags, t)
		}
	}
	if newPath != e.Path {
		all, err := s.repo.All(ctx)
		if err != nil {
			return AssetDTO{}, fmt.Errorf("load assets: %w", err)
		}
		for _, x := range all {
			if x.Path == newPath {
				return AssetDTO{}, ErrExists
			}
		}
	}
	if err := s.repo.UpdateMeta(ctx, id, newPath, tags); err != nil {
		return AssetDTO{}, fmt.Errorf("update asset %s: %w", id, err)
	}
	e.Path, e.Tags, e.Kind, e.Mime = newPath, tags, kindOf(newPath), mimeOf(newPath)
	e.UpdatedAt = time.Now()
	return toDTO(e), nil
}

// Copy 复制资产到 dir 目录(空串=根目录),标签一并复制。
// 粘贴语义:保留原文件名,仅目标路径已被占用时才追加序号。
func (s *service) Copy(ctx context.Context, id, dir string) (AssetDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return AssetDTO{}, err
	}
	e, err := s.repo.Get(ctx, id)
	if err != nil {
		return AssetDTO{}, fmt.Errorf("get asset %s: %w", id, err)
	}
	targetDir := ""
	if strings.TrimSpace(dir) != "" {
		if targetDir, err = cleanPath(dir); err != nil {
			return AssetDTO{}, err
		}
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return AssetDTO{}, fmt.Errorf("load assets: %w", err)
	}
	taken := map[string]bool{}
	for _, x := range all {
		taken[x.Path] = true
	}
	if targetDir != "" {
		if err := s.repo.EnsureDir(ctx, targetDir); err != nil {
			return AssetDTO{}, fmt.Errorf("ensure dir %s: %w", targetDir, err)
		}
	}
	newPath := freePath(joinPath(targetDir, path.Base(e.Path)), taken)
	newID := "as_" + randHex(6)
	if err := s.repo.CopyFile(ctx, id, newID, newPath); err != nil {
		return AssetDTO{}, fmt.Errorf("copy asset %s: %w", id, err)
	}
	e.ID, e.Path, e.UpdatedAt = newID, newPath, time.Now()
	return toDTO(e), nil
}

// Move 移动资产到 dir 目录(空串=根目录):保留原文件名,目标已占用才加序号。
func (s *service) Move(ctx context.Context, id, dir string) (AssetDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return AssetDTO{}, err
	}
	e, err := s.repo.Get(ctx, id)
	if err != nil {
		return AssetDTO{}, fmt.Errorf("get asset %s: %w", id, err)
	}
	targetDir := ""
	if strings.TrimSpace(dir) != "" {
		if targetDir, err = cleanPath(dir); err != nil {
			return AssetDTO{}, err
		}
	}
	if targetDir == parentOf(e.Path) {
		return toDTO(e), nil // 拖回原目录:什么都不发生
	}
	all, err := s.repo.All(ctx)
	if err != nil {
		return AssetDTO{}, fmt.Errorf("load assets: %w", err)
	}
	taken := map[string]bool{}
	for _, x := range all {
		taken[x.Path] = true
	}
	if targetDir != "" {
		if err := s.repo.EnsureDir(ctx, targetDir); err != nil {
			return AssetDTO{}, fmt.Errorf("ensure dir %s: %w", targetDir, err)
		}
	}
	newPath := freePath(joinPath(targetDir, path.Base(e.Path)), taken)
	if err := s.repo.UpdateMeta(ctx, id, newPath, e.Tags); err != nil {
		return AssetDTO{}, fmt.Errorf("move asset %s: %w", id, err)
	}
	e.Path, e.UpdatedAt = newPath, time.Now()
	return toDTO(e), nil
}

// Reorder 按给定顺序写入 dir 目录下资产的排序权重(1..N)。
func (s *service) Reorder(ctx context.Context, dir string, ids []string) error {
	if err := requireAssetOwner(ctx); err != nil {
		return err
	}
	pairs := make([]orderPair, 0, len(ids))
	for i, id := range ids {
		pairs = append(pairs, orderPair{id: id, order: float64(i + 1)})
	}
	if err := s.repo.SetOrders(ctx, pairs); err != nil {
		return fmt.Errorf("reorder %s: %w", dir, err)
	}
	return nil
}

func (s *service) Delete(ctx context.Context, id string) error {
	if err := requireAssetOwner(ctx); err != nil {
		return err
	}
	if err := s.repo.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete asset %s: %w", id, err)
	}
	return nil
}

/* ---------- 工具 ---------- */

func toDTO(e assetEntity) AssetDTO {
	tags := e.Tags
	if tags == nil {
		tags = []string{}
	}
	return AssetDTO{
		ID: e.ID, Name: path.Base(e.Path), Path: e.Path, Dir: parentOf(e.Path),
		Kind: e.Kind, Mime: e.Mime, Size: e.Size, Tags: tags,
		UpdatedAt:      e.UpdatedAt.Format(time.RFC3339),
		PreviewVersion: contentRevision(e),
		ContentVersion: contentRevision(e),
	}
}

func parentOf(p string) string {
	if i := strings.LastIndexByte(p, '/'); i >= 0 {
		return p[:i]
	}
	return ""
}

func joinPath(dir, name string) string {
	name = strings.Trim(strings.ReplaceAll(name, "\\", "/"), "/")
	if dir == "" {
		return name
	}
	return dir + "/" + name
}

// cleanEntryName 校验单个文件/目录名；路径层级只能由调用方显式指定。
func cleanEntryName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || strings.ContainsAny(name, "/\\\x00") || strings.HasPrefix(name, ".") {
		return "", ErrInvalidName
	}
	return name, nil
}

// cleanPath 校验并规整相对路径:拒绝空路径、逃逸(..)与隐藏段。
func cleanPath(p string) (string, error) {
	p = strings.TrimSpace(strings.ReplaceAll(p, "\\", "/"))
	p = strings.Trim(p, "/")
	if p == "" {
		return "", ErrInvalidPath
	}
	cp := path.Clean(p)
	if cp == "." || cp == ".." || strings.HasPrefix(cp, "../") {
		return "", ErrInvalidPath
	}
	for _, seg := range strings.Split(cp, "/") {
		if seg == "" || strings.HasPrefix(seg, ".") {
			return "", ErrInvalidPath
		}
	}
	return cp, nil
}

// freePath 路径被占用时自动追加序号:name.png → name (2).png。
func freePath(rel string, taken map[string]bool) string {
	if !taken[rel] {
		return rel
	}
	ext := path.Ext(rel)
	stem := strings.TrimSuffix(rel, ext)
	for i := 2; ; i++ {
		next := fmt.Sprintf("%s (%d)%s", stem, i, ext)
		if !taken[next] {
			return next
		}
	}
}

var kindByExt = map[string]string{
	".png": "img", ".jpg": "img", ".jpeg": "img", ".gif": "img", ".webp": "img", ".svg": "img", ".bmp": "img", ".avif": "img",
	".mp3": "audio", ".wav": "audio", ".ogg": "audio", ".m4a": "audio", ".flac": "audio", ".aac": "audio",
	".mp4": "video", ".webm": "video", ".mov": "video", ".mkv": "video", ".avi": "video", ".m4v": "video",
}

// kindOf 按扩展名归类资产类型。
func kindOf(p string) string {
	if k, ok := kindByExt[strings.ToLower(path.Ext(p))]; ok {
		return k
	}
	return "doc"
}

func mimeOf(p string) string {
	if m := mime.TypeByExtension(strings.ToLower(path.Ext(p))); m != "" {
		return m
	}
	return "application/octet-stream"
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "fallback"
	}
	return hex.EncodeToString(b)
}
