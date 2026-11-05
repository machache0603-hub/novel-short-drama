package asset

// DirNode 目录树节点。
type DirNode struct {
	Name     string    `json:"name"`
	Path     string    `json:"path"`
	Count    int       `json:"count"` // 目录内(含子树)的文件数
	Children []DirNode `json:"children"`
}

// AssetDTO 资产条目。
type AssetDTO struct {
	ContentVersion string   `json:"-"`
	ID             string   `json:"id"`
	Name           string   `json:"name"`
	Path           string   `json:"path"`
	Dir            string   `json:"dir"`
	Kind           string   `json:"kind"` // img / audio / video / doc
	Mime           string   `json:"mime"`
	Size           int64    `json:"size"`
	Tags           []string `json:"tags"`
	UpdatedAt      string   `json:"updatedAt"`
	PreviewVersion string   `json:"previewVersion"`
}

// TagCount 标签及使用次数。
type TagCount struct {
	Tag   string `json:"tag"`
	Count int    `json:"count"`
}

// CreateDirReq 新建目录请求。
type CreateDirReq struct {
	Path string `json:"path"`
}

// RenameDirReq 重命名目录请求；Name 只允许单个目录名，不改变父目录。
type RenameDirReq struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

// RenameDirResp 重命名后的规范化目录路径。
type RenameDirResp struct {
	Path string `json:"path"`
}

// UpdateReq 更新资产元数据请求(改名 / 设置标签)。
type UpdateReq struct {
	Name string   `json:"name"`
	Tags []string `json:"tags"`
}

// CopyReq 复制(粘贴)请求:Dir 为目标目录,空串表示根目录。
type CopyReq struct {
	Dir string `json:"dir"`
}

// MoveReq 移动请求:Dir 为目标目录,空串表示根目录。
type MoveReq struct {
	Dir string `json:"dir"`
}

// ReorderReq 手动排序请求:IDs 为 dir 目录下按新顺序排列的全部资产 id。
type ReorderReq struct {
	Dir string   `json:"dir"`
	IDs []string `json:"ids"`
}

// UploadFile 一个待入库的上传文件(RelPath 相对目标目录,可含子目录层级)。
type UploadFile struct {
	RelPath string
	Data    []byte
}
