package app

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/netguard"
)

const (
	externalImageLimit      = 5 << 20
	externalAudioLimit      = 15 << 20
	externalVideoLimit      = 100 << 20
	externalTotalMediaLimit = 250 << 20
)

func externalMediaURL(raw string) (*url.URL, error) {
	if len(raw) > 8192 {
		return nil, fmt.Errorf("参考素材 URL 过长")
	}
	return netguard.PublicHTTPSURL(raw)
}

func externalMediaLimit(kind string) int {
	switch kind {
	case "reference_image", "first_frame", "last_frame":
		return externalImageLimit
	case "reference_audio":
		return externalAudioLimit
	case "reference_video":
		return externalVideoLimit
	}
	return 0
}

// Use file signatures rather than a caller-controlled MIME header. The common
// public contract deliberately supports a bounded format subset across drivers.
func externalValidateMedia(kind string, data []byte) (string, error) {
	limit := externalMediaLimit(kind)
	if len(data) == 0 || limit == 0 || len(data) > limit {
		return "", fmt.Errorf("参考素材为空或超过此类型的大小限制")
	}
	detected := http.DetectContentType(data)
	switch kind {
	case "reference_image", "first_frame", "last_frame":
		switch detected {
		case "image/png", "image/jpeg":
			if _, _, err := image.DecodeConfig(bytes.NewReader(data)); err != nil {
				return "", fmt.Errorf("参考图片文件已损坏")
			}
			return detected, nil
		case "image/webp":
			return detected, nil
		}
		return "", fmt.Errorf("参考图片须为 PNG、JPEG 或 WebP")
	case "reference_video":
		if detected == "video/mp4" {
			return detected, nil
		}
		if len(data) >= 16 && string(data[4:8]) == "ftyp" && string(data[8:12]) == "qt  " {
			return "video/quicktime", nil
		}
		return "", fmt.Errorf("参考视频须为 MP4 或 MOV")
	case "reference_audio":
		if detected == "audio/wave" || detected == "audio/x-wav" || detected == "audio/wav" {
			return "audio/wav", nil
		}
		if detected == "audio/mpeg" || len(data) >= 3 && (string(data[:3]) == "ID3" || data[0] == 0xff && data[1]&0xe0 == 0xe0 && data[1]&0x06 != 0) {
			return "audio/mpeg", nil
		}
		return "", fmt.Errorf("参考音频须为 MP3 或 WAV")
	}
	return "", fmt.Errorf("不支持的参考素材类型")
}

func externalMediaExtension(mime string) string {
	switch mime {
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/webp":
		return ".webp"
	case "audio/mpeg":
		return ".mp3"
	case "audio/wav":
		return ".wav"
	case "video/quicktime":
		return ".mov"
	default:
		return ".mp4"
	}
}

func externalDownloadMedia(ctx context.Context, client *http.Client, raw string, maxBytes int) ([]byte, error) {
	if _, err := externalMediaURL(raw); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return nil, fmt.Errorf("无法读取参考素材")
	}
	// Never attach the public API key or an upstream credential.
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("参考素材下载失败，请检查公网 HTTPS 直链")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("参考素材下载返回 HTTP %d，请提供文件直链", resp.StatusCode)
	}
	if resp.ContentLength > int64(maxBytes) {
		return nil, fmt.Errorf("参考素材超过允许大小")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, int64(maxBytes)+1))
	if err != nil || len(data) == 0 || len(data) > maxBytes {
		return nil, fmt.Errorf("参考素材下载不完整或超过允许大小")
	}
	return data, nil
}

func (s *service) externalVideoMedia(ctx context.Context, input ExternalVideoRequest, req videoRequest) (videoRequest, error) {
	client := netguard.NewPublicHTTPClient(2*time.Minute, s.videoModels.resolver)
	defer client.CloseIdleConnections()
	request := req
	request.Images, request.Videos, request.Audios = nil, nil, nil
	total := 0
	for i, media := range input.Media {
		if err := ctx.Err(); err != nil {
			return request, err
		}
		item := contract.MediaInputDTO{AssetID: media.FileID}
		var err error
		if media.FileID != "" {
			file, e := s.assets.ReadAsset(ctx, media.FileID)
			if e != nil {
				return request, fmt.Errorf("参考文件不存在或无权访问")
			}
			item.Name, item.Data = file.Name, file.Data
		} else {
			item.Data, err = externalDownloadMedia(ctx, client, media.URL, externalMediaLimit(media.Type))
			if err != nil {
				return request, err
			}
		}
		item.Mime, err = externalValidateMedia(media.Type, item.Data)
		if err != nil {
			return request, err
		}
		total += len(item.Data)
		if total > externalTotalMediaLimit {
			return request, fmt.Errorf("本次参考素材总大小不能超过 250MB")
		}
		if item.AssetID == "" {
			name := fmt.Sprintf("%s-reference-%d%s", input.TaskID, i+1, externalMediaExtension(item.Mime))
			item.AssetID, item.Name, err = s.assetSink.SaveAsset(ctx, "工作流附件", name, item.Data)
			if err != nil {
				return request, fmt.Errorf("保存参考素材失败")
			}
		}
		switch media.Type {
		case "first_frame":
			request.Params.FirstFrameAssetID = item.AssetID
			request.Images = append(request.Images, item)
		case "last_frame":
			request.Params.LastFrameAssetID = item.AssetID
			request.Images = append(request.Images, item)
		case "reference_image":
			request.Images = append(request.Images, item)
		case "reference_video":
			request.Videos = append(request.Videos, item)
		case "reference_audio":
			request.Audios = append(request.Audios, item)
		}
	}
	return request, nil
}

// Provider adapters receive the same media identity but the representation they
// require: authenticated upload bytes for YiHong, signed private asset URLs for
// URL-based drivers. URLs are minted after the provider slot is acquired.
func (s *service) externalVideoAttemptMedia(ctx context.Context, p routeTarget, req videoRequest) (videoRequest, error) {
	for _, field := range []*[]contract.MediaInputDTO{&req.Images, &req.Videos, &req.Audios} {
		items := append([]contract.MediaInputDTO(nil), (*field)...)
		for i := range items {
			if _, err := s.assets.ReadAsset(ctx, items[i].AssetID); err != nil {
				return req, fmt.Errorf("排队后的参考素材已不可访问")
			}
			if (p.Protocol == seedance.Protocol || p.Protocol == videotasks.Protocol) && strings.HasPrefix(items[i].Mime, "image/") {
				if config, _, err := image.DecodeConfig(bytes.NewReader(items[i].Data)); err == nil {
					ratio := float64(config.Width) / float64(config.Height)
					if config.Width < 300 || config.Width > 6000 || config.Height < 300 || config.Height > 6000 || ratio < .4 || ratio > 2.5 {
						return req, fmt.Errorf("此模型参考图片宽高须为 300～6000 像素，宽高比须为 0.4～2.5")
					}
				}
			}
			if p.Protocol == yihong.Protocol {
				continue
			}
			link, err := s.videoLinks.linkFor(ctx, p.PublicBase, items[i].AssetID, 2*time.Hour)
			if err != nil {
				return req, err
			}
			items[i].URL, items[i].Data = link, nil
		}
		*field = items
	}
	return req, nil
}
