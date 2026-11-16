package agent

// 内部持久化实体永不直接作为 HTTP 返回值。
type userThreads struct {
	Threads []ThreadDTO `json:"threads"`
}
