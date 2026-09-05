package workspace

// TreeNode 目录树节点。路径为相对工作区根的路径,统一使用 / 分隔。
type TreeNode struct {
	Type     string     `json:"type"` // "file" | "dir"
	Name     string     `json:"name"`
	Path     string     `json:"path"`
	Children []TreeNode `json:"children,omitempty"`
}

// FileDTO 文件内容。
type FileDTO struct {
	Path    string `json:"path"`
	Name    string `json:"name"`
	Content string `json:"content"`
}

// SaveFileReq 保存文件请求。
type SaveFileReq struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

// CreateReq 新建文件/文件夹请求。
type CreateReq struct {
	Path  string `json:"path"`
	IsDir bool   `json:"isDir"`
}

// RenameReq 重命名(移动)请求。
type RenameReq struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// SearchMatch 单行命中。
type SearchMatch struct {
	Line int    `json:"line"`
	Text string `json:"text"`
}

// SearchResult 单文件搜索结果。
type SearchResult struct {
	Path    string        `json:"path"`
	Name    string        `json:"name"`
	Matches []SearchMatch `json:"matches"`
}
