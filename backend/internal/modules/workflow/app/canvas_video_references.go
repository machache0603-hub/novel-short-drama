package app

import (
	"bytes"
	"context"
	"crypto/md5"
	"crypto/sha256"
	"fmt"
	"image"
	"math"
	"reflect"
	"regexp"
	"slices"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
)

const canvasReferenceImageBytes = 20 << 20
const canvasReferenceVideoBytes = 100 << 20

var canvasClientVersion = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`)
var canvasReferenceID = regexp.MustCompile(`^[A-Za-z0-9_:-]{1,200}$`)
var canvasSHA256 = regexp.MustCompile(`^[a-f0-9]{64}$`)
var canvasMD5 = regexp.MustCompile(`^[a-f0-9]{32}$`)
var canvasImageURI = regexp.MustCompile(`^tos-[A-Za-z0-9_-]+/[A-Za-z0-9_./-]+$`)
var canvasVideoVID = regexp.MustCompile(`^v[A-Za-z0-9_-]{1,127}$`)
var canvasMediaCodec = regexp.MustCompile(`^[A-Za-z0-9_.,-]{1,64}$`)
var canvasPromptReference = regexp.MustCompile(`\{\{ref\s*:?\s*([0-9]+)\}\}`)

func validCanvasClientVersion(version string) bool {
	return len(version) <= 32 && canvasClientVersion.MatchString(version)
}

func canvasNeedsReferences(j domain.CanvasVideoJob) bool {
	return len(j.References) > 0 || j.Params.Mode == "omni"
}

func canvasReferenceFilename(name, mime string) string {
	return videoReferenceFilename(name, mime)
}

func canvasReferenceSnapshot(item contract.MediaInputDTO, kind string, imageNumber ...int) (domain.CanvasVideoReference, error) {
	out := domain.CanvasVideoReference{AssetID: item.AssetID, ReferenceIndex: item.ReferenceIndex, Kind: kind, Name: canvasReferenceFilename(item.Name, item.Mime), Mime: item.Mime, Size: int64(len(item.Data)), SHA256: fmt.Sprintf("%x", sha256.Sum256(item.Data)), MD5: fmt.Sprintf("%x", md5.Sum(item.Data))}
	if item.AssetID == "0" || !canvasReferenceID.MatchString(item.AssetID) {
		return out, canvasError("参考素材身份或名称无效")
	}
	if kind == "image" {
		number := item.ReferenceIndex + 1
		if len(imageNumber) > 0 {
			number = imageNumber[0]
		}
		if len(item.Data) > canvasReferenceImageBytes {
			return out, canvasError(videoReferenceImageError(number, item.Name, "超过 20MB 单张上限，请压缩后重新上传").Error())
		}
		cfg, mime, err := videoReferenceImageConfig(item.Data, number, item.Name)
		if err != nil {
			return out, canvasError(err.Error())
		}
		if _, _, err = image.Decode(bytes.NewReader(item.Data)); err != nil {
			return out, canvasError(videoReferenceImageError(number, item.Name, "：参考图文件无法解码，请检查原素材").Error())
		}
		out.Mime, out.Name = mime, canvasReferenceFilename(item.Name, mime)
		out.Width, out.Height = cfg.Width, cfg.Height
	} else if kind == "video" {
		if item.Mime != "video/mp4" || len(item.Data) < 16 || len(item.Data) > canvasReferenceVideoBytes || string(item.Data[4:8]) != "ftyp" || string(item.Data[8:12]) == "qt  " {
			return out, canvasError("画布协议参考视频仅支持不超过 100MB 的 MP4")
		}
	} else {
		return out, canvasError("画布协议当前不支持参考音频")
	}
	return out, nil
}

// Called while assembling one authorized asset at a time. All large buffers
// become unreachable before the next asset is read; only verified metadata is
// retained in the request. Other execution channels keep their original DTOs.
func compactCanvasReference(item contract.MediaInputDTO, kind string, imageNumber ...int) (contract.MediaInputDTO, error) {
	ref, err := canvasReferenceSnapshot(item, kind, imageNumber...)
	if err != nil {
		return contract.MediaInputDTO{}, err
	}
	item.Name, item.Mime, item.Size = ref.Name, ref.Mime, ref.Size
	item.SHA256, item.MD5, item.Width, item.Height = ref.SHA256, ref.MD5, ref.Width, ref.Height
	item.Data = nil
	return item, nil
}

func canvasReferenceFromMetadata(item contract.MediaInputDTO, kind string) (domain.CanvasVideoReference, error) {
	ref := domain.CanvasVideoReference{AssetID: item.AssetID, ReferenceIndex: item.ReferenceIndex, Kind: kind, Name: item.Name, Mime: item.Mime, Size: item.Size, SHA256: item.SHA256, MD5: item.MD5, Width: item.Width, Height: item.Height}
	if item.AssetID == "0" || !canvasReferenceID.MatchString(item.AssetID) || !canvasSHA256.MatchString(item.SHA256) || !canvasMD5.MatchString(item.MD5) || item.Size <= 0 || item.Name == "" || canvasReferenceFilename(item.Name, item.Mime) != item.Name {
		return ref, canvasError("参考素材快照元数据无效")
	}
	if kind == "image" {
		if item.Size > canvasReferenceImageBytes || !slices.Contains([]string{"image/png", "image/jpeg", "image/webp"}, item.Mime) || item.Width <= 0 || item.Height <= 0 || int64(item.Width)*int64(item.Height) > 40_000_000 {
			return ref, canvasError("参考图快照元数据无效")
		}
	} else if kind == "video" {
		if item.Size > canvasReferenceVideoBytes || item.Mime != "video/mp4" || item.Width != 0 || item.Height != 0 {
			return ref, canvasError("参考视频快照元数据无效")
		}
	} else {
		return ref, canvasError("参考素材快照类型无效")
	}
	return ref, nil
}

func canvasReferences(req contract.RequestDTO) ([]domain.CanvasVideoReference, error) {
	if len(req.Audios) != 0 {
		return nil, canvasError("开发文档未提供音频上传协议，画布协议当前不支持参考音频")
	}
	if len(req.Images) > 10 || len(req.Videos) > 1 {
		return nil, canvasError("画布协议最多支持 10 张参考图和 1 段参考视频")
	}
	refs := make([]domain.CanvasVideoReference, 0, len(req.Images)+len(req.Videos))
	for _, group := range []struct {
		kind  string
		items []contract.MediaInputDTO
	}{{"image", req.Images}, {"video", req.Videos}} {
		for number, item := range group.items {
			var ref domain.CanvasVideoReference
			var err error
			if item.Data == nil {
				ref, err = canvasReferenceFromMetadata(item, group.kind)
			} else {
				ref, err = canvasReferenceSnapshot(item, group.kind, number+1)
			}
			if err != nil {
				return nil, err
			}
			refs = append(refs, ref)
		}
	}
	slices.SortFunc(refs, func(a, b domain.CanvasVideoReference) int { return a.ReferenceIndex - b.ReferenceIndex })
	seen := map[string]bool{}
	for i := range refs {
		if refs[i].ReferenceIndex != i || seen[refs[i].AssetID] {
			return nil, canvasError("参考素材顺序无效")
		}
		seen[refs[i].AssetID] = true
	}
	return refs, nil
}

// Workers may read only a pinned asset from their own live attempt. The owner
// context is reconstructed from the narrow token, never supplied by the worker.
func (s *service) CanvasVideoReference(ctx context.Context, token, id, assetID string) (domain.CanvasVideoReference, []byte, error) {
	ctx, finishTiming := s.traceCanvasRequest(ctx, "reference")
	defer finishTiming()
	canvasMu := s.canvasTokenMutex(ctx, token)
	s.lockCanvasTimed(ctx, canvasMu)
	owner, device, state, err := s.canvasAuth(ctx, token)
	canvasMu.Unlock()
	if err != nil {
		return domain.CanvasVideoReference{}, nil, err
	}
	i := canvasJobIndex(state, id, device)
	if i < 0 || domain.CanvasAttempt(ctx) == 0 || state.Jobs[i].Attempt != domain.CanvasAttempt(ctx) || canvasTerminal(state.Jobs[i]) {
		return domain.CanvasVideoReference{}, nil, ErrRunNotFound
	}
	if !domain.CanvasReferencesCapable(ctx) {
		return domain.CanvasVideoReference{}, nil, canvasError("请更新画布协议客户端以读取参考素材")
	}
	if !canvasWorkerMatches(ctx, state.Jobs[i]) {
		return domain.CanvasVideoReference{}, nil, ErrUnauthorized
	}
	index := slices.IndexFunc(state.Jobs[i].References, func(ref domain.CanvasVideoReference) bool { return ref.AssetID == assetID })
	if index < 0 || s.assets == nil {
		return domain.CanvasVideoReference{}, nil, ErrUnauthorized
	}
	ref := state.Jobs[i].References[index]
	file, err := s.assets.ReadAsset(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner}), assetID)
	if err != nil {
		return domain.CanvasVideoReference{}, nil, canvasError("无法读取原参考素材，请核对原任务资产")
	}
	if int64(len(file.Data)) != ref.Size || fmt.Sprintf("%x", sha256.Sum256(file.Data)) != ref.SHA256 {
		return domain.CanvasVideoReference{}, nil, canvasError("参考素材内容已变更，请结束原任务后重新发送")
	}
	// Revocation, stop, or attempt changes during storage I/O must not release bytes.
	s.lockCanvasTimed(ctx, canvasMu)
	_, currentDevice, latest, err := s.canvasAuth(ctx, token)
	if err == nil {
		i = canvasJobIndex(latest, id, currentDevice)
		if i < 0 || latest.Jobs[i].Attempt != domain.CanvasAttempt(ctx) || canvasTerminal(latest.Jobs[i]) || !canvasWorkerMatches(ctx, latest.Jobs[i]) {
			err = ErrRunNotFound
		}
	}
	canvasMu.Unlock()
	if err != nil {
		return domain.CanvasVideoReference{}, nil, err
	}
	return ref, file.Data, nil
}

func (s *service) CanvasVideoReferenceMetadata(ctx context.Context, token, id, assetID string) (domain.CanvasVideoReference, error) {
	ctx, finishTiming := s.traceCanvasRequest(ctx, "reference_metadata")
	defer finishTiming()
	ref, _, err := s.CanvasVideoReference(ctx, token, id, assetID)
	return ref, err
}

func canvasReferenceReceiptValid(ref domain.CanvasVideoReference, receipt domain.CanvasVideoReferenceCheckpoint) bool {
	if receipt.Phase == "intent" {
		return receipt.URI == "" && receipt.VID == "" && receipt.ResourceID == "" && receipt.Width == 0 && receipt.Height == 0 && receipt.Format == "" && receipt.Codec == "" && receipt.Duration == 0
	}
	if !slices.Contains([]string{"uploaded", "register_intent", "registered"}, receipt.Phase) {
		return false
	}
	if receipt.Width <= 0 || receipt.Height <= 0 || receipt.Width > 100000 || receipt.Height > 100000 || math.IsNaN(receipt.Duration) || math.IsInf(receipt.Duration, 0) || receipt.Duration < 0 || receipt.Duration > 86400 {
		return false
	}
	if receipt.Codec != "" && !canvasMediaCodec.MatchString(receipt.Codec) {
		return false
	}
	if ref.Kind == "image" {
		if len(receipt.URI) > 2000 || !canvasImageURI.MatchString(receipt.URI) || strings.Contains(receipt.URI, "..") || receipt.VID != "" || receipt.Width != ref.Width || receipt.Height != ref.Height || receipt.Format != strings.TrimPrefix(ref.Mime, "image/") || receipt.Codec != "" || receipt.Duration != 0 {
			return false
		}
	} else if ref.Kind == "video" {
		if !canvasVideoVID.MatchString(receipt.VID) || receipt.URI != "" || receipt.Format != "mp4" || receipt.Duration <= 0 {
			return false
		}
	} else {
		return false
	}
	if receipt.Phase == "registered" {
		return receipt.ResourceID != "0" && canvasReferenceID.MatchString(receipt.ResourceID)
	}
	return receipt.ResourceID == ""
}

func validCanvasReferenceCheckpoints(j domain.CanvasVideoJob, cp *domain.CanvasVideoCheckpoint) bool {
	if len(cp.References) > len(j.References) {
		return false
	}
	if len(cp.References) > 0 && (cp.WorkspaceID == "" || cp.ConversationID == "" || !slices.Contains([]string{"workspace_ready", "node_intent", "node_ready", "exec_intent", "accepted", "generating", "downloading", "received"}, cp.Stage)) {
		return false
	}
	ranks := map[string]int{"intent": 1, "uploaded": 2, "register_intent": 3, "registered": 4}
	for i, receipt := range cp.References {
		ref := j.References[i]
		if receipt.AssetID != ref.AssetID || receipt.SHA256 != ref.SHA256 || receipt.ReferenceIndex != i || !canvasReferenceReceiptValid(ref, receipt) {
			return false
		}
		reused := canvasReusedReference(j, i, receipt)
		if ranks[receipt.Phase] >= 2 && !j.WriteGrants["reference:"+ref.AssetID] && !reused {
			return false
		}
		if ranks[receipt.Phase] >= 4 && !j.WriteGrants["register:"+ref.AssetID] && !reused {
			return false
		}
	}
	if old := j.Checkpoint; old != nil {
		if len(cp.References) < len(old.References) {
			return false
		}
		for i, prior := range old.References {
			next := cp.References[i]
			if ranks[next.Phase] < ranks[prior.Phase] {
				return false
			}
			// Once uploaded, every receipt field is immutable. Registration may
			// append only its resource ID and advance the closed phase.
			if ranks[prior.Phase] >= 2 {
				a, b := prior, next
				a.Phase, b.Phase = "", ""
				if prior.ResourceID == "" {
					b.ResourceID = ""
				}
				if !reflect.DeepEqual(a, b) {
					return false
				}
			}
		}
	}
	if slices.Contains([]string{"node_intent", "node_ready", "exec_intent", "accepted", "generating", "downloading", "received"}, cp.Stage) {
		if len(cp.References) != len(j.References) {
			return false
		}
		for _, ref := range cp.References {
			if ref.Phase != "registered" {
				return false
			}
		}
	}
	return true
}

func cloneCanvasCheckpoint(cp *domain.CanvasVideoCheckpoint) *domain.CanvasVideoCheckpoint {
	if cp == nil {
		return nil
	}
	out := *cp
	out.References = append([]domain.CanvasVideoReferenceCheckpoint(nil), cp.References...)
	return &out
}
