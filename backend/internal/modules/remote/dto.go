package remote

// ConnectReq 连接请求:Password 与 PrivateKey 二选一(都填优先用私钥)。
type ConnectReq struct {
	Host       string `json:"host"` // IP 或域名
	Port       int    `json:"port"` // 默认 22
	User       string `json:"user"`
	Password   string `json:"password"`
	PrivateKey string `json:"privateKey"` // PEM 文本(如 ~/.ssh/id_ed25519 的内容)
}

// SessionDTO 连接会话信息(不含任何凭证)。
type SessionDTO struct {
	ID     string `json:"id"`
	Server string `json:"server"` // host:port
	User   string `json:"user"`
	Root   string `json:"root"` // 登录后的初始目录(一般是家目录)
}

// EntryDTO 远程目录里的一项。
type EntryDTO struct {
	Name      string `json:"name"`
	Path      string `json:"path"` // 远程绝对路径
	IsDir     bool   `json:"isDir"`
	Size      int64  `json:"size"`
	UpdatedAt string `json:"updatedAt"`
}

// WriteReq 写文件请求。
type WriteReq struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

// MkdirReq 新建目录请求。
type MkdirReq struct {
	Path string `json:"path"`
}

// RenameReq 重命名/移动请求。
type RenameReq struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// CopyReq 服务器端复制请求(from 文件复制到 toDir 目录下,保留文件名,重名加序号)。
type CopyReq struct {
	From  string `json:"from"`
	ToDir string `json:"toDir"`
}

// SearchHit 文本搜索命中。
type SearchHit struct {
	Path    string   `json:"path"`
	Name    string   `json:"name"`
	Matches []string `json:"matches"`
}
