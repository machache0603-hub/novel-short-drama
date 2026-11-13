package app

import (
	"bytes"
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"image"
	"image/jpeg"
	_ "image/png"
	"regexp"
	"time"

	"backend/internal/modules/workflow/domain"
	doubaoweb "backend/internal/modules/workflow/internal/task/video/doubao_web"
	"backend/internal/pkg/ctxutil"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

func browserImageMetadata(_ string, data []byte) (domain.BrowserReferenceMetadata, error) {
	return browserImageMetadataFor(data, 1, "")
}

func browserImageMetadataFor(data []byte, number int, name string) (domain.BrowserReferenceMetadata, error) {
	var out domain.BrowserReferenceMetadata
	cfg, mime, err := videoReferenceImageConfig(data, number, name)
	if err != nil {
		return out, browserError(err.Error())
	}
	out = domain.BrowserReferenceMetadata{Size: int64(len(data)), Mime: mime, Width: cfg.Width, Height: cfg.Height, SHA256: fmt.Sprintf("%x", sha256.Sum256(data)), MD5: fmt.Sprintf("%x", md5.Sum(data))}
	decoded, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return domain.BrowserReferenceMetadata{}, browserError(videoReferenceImageError(number, name, "：参考图文件无法解码，请检查原素材").Error())
	}
	w, h := cfg.Width, cfg.Height
	if max(w, h) > 256 {
		w, h = max(1, w*256/max(w, h)), max(1, h*256/max(w, h))
	}
	preview := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.ApproxBiLinear.Scale(preview, preview.Bounds(), decoded, decoded.Bounds(), draw.Src, nil)
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, preview, &jpeg.Options{Quality: 70}); err != nil {
		return domain.BrowserReferenceMetadata{}, browserError(videoReferenceImageError(number, name, "无法生成参考图预览，请检查原素材").Error())
	}
	out.Preview = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(encoded.Bytes())
	return out, nil
}

func (s *service) BrowserReferenceMetadata(ctx context.Context, token, jobID, assetID string) (domain.BrowserReferenceMetadata, error) {
	release, err := s.acquireBrowserImageSlot(ctx)
	if err != nil {
		return domain.BrowserReferenceMetadata{}, err
	}
	defer release()
	name, number, _, data, err := s.browserReference(ctx, token, jobID, assetID)
	if err != nil {
		return domain.BrowserReferenceMetadata{}, err
	}
	return browserImageMetadataFor(data, number, name)
}

// 大图解码限制为一次一个，避免多个连接同时占用大量内存。
func (s *service) acquireBrowserImageSlot(ctx context.Context) (func(), error) {
	s.browserMu.Lock()
	if s.browserImageSlots == nil {
		s.browserImageSlots = make(chan struct{}, 1)
	}
	slots := s.browserImageSlots
	s.browserMu.Unlock()
	select {
	case slots <- struct{}{}:
		return func() { <-slots }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// 调用时持有 browserMu。仅当前准备任务可以直传自己的参考图。
func (s *service) browserUploadJob(ctx context.Context, token, jobID, assetID string) (int64, string, domain.BrowserVideoState, int, error) {
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return 0, "", state, -1, err
	}
	i := browserJobIndex(state, jobID, device)
	if i < 0 || state.Jobs[i].Phase != "preparing" || state.Jobs[i].SubmissionStarted || !validPoolAttempt(ctx, state.Jobs[i]) {
		return 0, "", state, -1, browserError("任务不在素材准备阶段，不能上传")
	}
	for _, ref := range state.Jobs[i].References {
		if ref.AssetID == assetID {
			return owner, device, state, i, nil
		}
	}
	return 0, "", state, -1, ErrUnauthorized
}

func (s *service) BrowserReferenceUpload(ctx context.Context, token, jobID, assetID string, req domain.BrowserReferenceUploadRequest) (domain.BrowserReferenceUpload, error) {
	var empty domain.BrowserReferenceUpload
	ticket := doubaoweb.Ticket{URL: req.URL, Authorization: req.Authorization}
	if !regexp.MustCompile(`^[a-zA-Z0-9-]{16,64}$`).MatchString(req.ID) || doubaoweb.Validate(ticket) != nil {
		return empty, browserError("本次参考图上传授权无效，请检查个人账号页面")
	}
	target := fmt.Sprintf("%x", sha256.Sum256([]byte(req.URL)))
	waiting := domain.BrowserReferenceUpload{ID: req.ID, AssetID: assetID, SHA256: req.SHA256, Phase: "waiting"}
	s.browserMu.Lock()
	owner, device, state, i, err := s.browserUploadJob(ctx, token, jobID, assetID)
	if err != nil {
		s.browserMu.Unlock()
		return empty, err
	}
	for _, old := range state.Jobs[i].ReferenceUploads {
		if old.AssetID != assetID {
			continue
		}
		if old.ID != req.ID || old.Target != target || old.SHA256 != req.SHA256 {
			s.browserMu.Unlock()
			return empty, browserError("参考图已有上传记录，请核对原上传，不会重复发送")
		}
		if old.Phase == "uploading" && !s.browserUploads[old.ID] {
			old.Phase = "uncertain"
		}
		s.browserMu.Unlock()
		return old, nil
	}
	if len(s.browserUploads) >= 4 {
		s.browserMu.Unlock()
		return waiting, nil
	}
	s.browserMu.Unlock()
	release, err := s.acquireBrowserImageSlot(ctx)
	if err != nil {
		return empty, err
	}
	defer release()
	name, number, _, data, err := s.browserReference(ctx, token, jobID, assetID)
	if err != nil {
		return empty, err
	}
	meta, err := browserImageMetadataFor(data, number, name)
	if err != nil {
		return empty, err
	}
	if meta.SHA256 != req.SHA256 {
		return empty, browserError("参考图内容已变更，请重新核对原任务素材")
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, i, err = s.browserUploadJob(ctx, token, jobID, assetID)
	if err != nil {
		return empty, err
	}
	for _, old := range state.Jobs[i].ReferenceUploads {
		if old.AssetID == assetID {
			return empty, browserError("参考图正在上传，请读取本次上传进度")
		}
	}
	if len(s.browserUploads) >= 4 {
		return waiting, nil
	}
	receipt := domain.BrowserReferenceUpload{ID: req.ID, AssetID: assetID, SHA256: meta.SHA256, Target: target, Phase: "uploading", UpdatedAt: nowStr()}
	state.Jobs[i].ReferenceUploads = append(state.Jobs[i].ReferenceUploads, receipt)
	if err := s.saveBrowserState(ctx, owner, state); err != nil {
		return empty, err
	}
	if s.browserUploads == nil {
		s.browserUploads = make(map[string]bool)
	}
	key := receipt.ID
	attempt := state.Jobs[i].Attempt
	s.browserUploads[key] = true
	upload := s.browserUpload
	if upload == nil {
		upload = doubaoweb.NewUploader().Upload
	}
	// 共用应用的关闭信号及后台等待组；授权不落盘、不写日志。
	if !s.startImageBackground(func() {
		s.runBrowserReferenceUpload(owner, device, jobID, attempt, receipt, ticket, meta.Mime, data, upload)
	}) {
		delete(s.browserUploads, key)
		return empty, browserError("服务正在重启，请稍后核对本次上传")
	}
	return receipt, nil
}

func (s *service) BrowserReferenceUploadStatus(ctx context.Context, token, jobID, assetID string) (domain.BrowserReferenceUpload, error) {
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	_, _, state, i, err := s.browserUploadJob(ctx, token, jobID, assetID)
	if err != nil {
		return domain.BrowserReferenceUpload{}, err
	}
	for _, result := range state.Jobs[i].ReferenceUploads {
		if result.AssetID == assetID {
			if result.Phase == "uploading" && !s.browserUploads[result.ID] {
				result.Phase = "uncertain"
			}
			return result, nil
		}
	}
	return domain.BrowserReferenceUpload{Phase: "none", AssetID: assetID}, nil
}

func (s *service) runBrowserReferenceUpload(owner int64, device, jobID string, attempt uint64, receipt domain.BrowserReferenceUpload, ticket doubaoweb.Ticket, mime string, data []byte, upload func(context.Context, doubaoweb.Ticket, string, []byte) error) {
	ctx, cancel := context.WithTimeout(s.imageDeliveryCtx, 2*time.Minute)
	defer cancel()
	done := make(chan struct{})
	defer close(done)
	// 停止本站任务后中断传输，晚到结果不能复活任务。
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.browserMu.Lock()
				st, e := s.browserVideos.Load(ctx, owner)
				i := browserJobIndex(st, jobID, device)
				active := e == nil && i >= 0 && st.Jobs[i].Attempt == attempt && st.Jobs[i].Phase == "preparing" && !st.Jobs[i].SubmissionStarted
				s.browserMu.Unlock()
				if !active {
					cancel()
					return
				}
			}
		}
	}()
	err := upload(ctx, ticket, mime, data)
	receipt.Phase = "uploaded"
	if err != nil {
		receipt.Phase = "uncertain"
	}
	receipt.UpdatedAt = nowStr()
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	defer delete(s.browserUploads, receipt.ID)
	persistCtx, end := context.WithTimeout(context.Background(), 5*time.Second)
	defer end()
	state, loadErr := s.browserVideos.Load(persistCtx, owner)
	i := browserJobIndex(state, jobID, device)
	if loadErr != nil || i < 0 || state.Jobs[i].Attempt != attempt || browserTerminal(state.Jobs[i]) {
		return
	}
	for n, old := range state.Jobs[i].ReferenceUploads {
		if old.ID == receipt.ID {
			state.Jobs[i].ReferenceUploads[n] = receipt
		}
	}
	_ = s.saveBrowserState(ctxutil.WithCurrentUser(persistCtx, ctxutil.User{ID: owner}), owner, state)
}
