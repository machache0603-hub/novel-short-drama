package app

import (
	"net/http"
	"slices"
	"strings"

	"backend/internal/modules/workflow/internal/task/contract"
)

// 连线图片只采用明确选中的版本；名称是本次请求的副本，不改历史附件或资产文件。
func namedImageReferenceSource(source NodeDTO) (NodeDTO, error) {
	if source.Role != roleImage {
		return source, nil
	}
	one := []NodeDTO{source}
	if err := normalizeImageNodes(one); err != nil {
		return NodeDTO{}, err
	}
	source = one[0]
	if source.Role == roleImage && strings.TrimSpace(source.Title) != "" {
		source.Attachments = slices.Clone(source.Attachments)
		for i := range source.Attachments {
			if source.Attachments[i].Kind == "img" {
				source.Attachments[i].Name = source.Title
			}
		}
	}
	return source, nil
}

// 文件名只进入新参考快照；真实文件头决定后缀，清理规则沿用用户产物命名。
// 这里只命名，不新增格式拒绝条件，也不改资产 MIME 或传输字节。
func imageReferenceSnapshotName(name string, file AssetFile) string {
	if strings.TrimSpace(name) == "" {
		name = file.Name
	}
	mime := http.DetectContentType(file.Data)
	if !strings.HasPrefix(mime, "image/") {
		mime = file.Mime
	}
	return contract.GeneratedAssetName(name, mime, file.Name)
}
