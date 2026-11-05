package app

import (
	"context"
	"fmt"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
)

// 真正提交前复查素材权限并重新签名，避免排队期间链接过期。
func (s *service) refreshMiaowuReferences(ctx context.Context, publicBase string, request videoRequest) (videoRequest, error) {
	for _, field := range []*[]contract.MediaInputDTO{&request.Images, &request.Videos, &request.Audios} {
		items := append([]contract.MediaInputDTO(nil), (*field)...)
		for i := range items {
			if s.assets == nil || s.videoLinks == nil || items[i].AssetID == "" {
				return request, fmt.Errorf("喵呜参考素材缺少可鉴权的资产，请重新选择")
			}
			if _, err := s.assets.ReadAsset(ctx, items[i].AssetID); err != nil {
				return request, fmt.Errorf("排队后的参考素材已不可访问，请重新选择")
			}
			link, err := s.videoLinks.linkFor(ctx, publicBase, items[i].AssetID, 2*time.Hour)
			if err != nil {
				return request, err
			}
			items[i].URL, items[i].Data = link, nil
		}
		*field = items
	}
	return request, nil
}
