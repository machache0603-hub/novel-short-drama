package domain

// 元数据仅用于申请上传，不包含原图或临时授权。
type BrowserReferenceMetadata struct {
	Size    int64  `json:"size"`
	Mime    string `json:"mime"`
	Width   int    `json:"width"`
	Height  int    `json:"height"`
	SHA256  string `json:"sha256"`
	MD5     string `json:"md5"`
	Preview string `json:"preview"`
}

type BrowserReferenceUploadRequest struct {
	ID            string `json:"id"`
	URL           string `json:"url"`
	Authorization string `json:"authorization"`
	SHA256        string `json:"sha256"`
}

// 回执可持久化；上传地址和授权只在发送过程的内存中使用。
type BrowserReferenceUpload struct {
	ID        string `json:"id"`
	AssetID   string `json:"assetId"`
	SHA256    string `json:"sha256"`
	Target    string `json:"target"`
	Phase     string `json:"phase"`
	UpdatedAt string `json:"updatedAt"`
}
