package asset

import "time"

// assetEntity 数据库/文件系统中的一条资产记录:目录与文件都是一行,目录无内容。
type assetEntity struct {
	ContentVersion string
	ID             string
	Path           string // 规范化相对路径(/ 分隔),目录与文件共用命名空间
	IsDir          bool
	Kind           string // img / audio / video / doc;目录为空串
	Mime           string
	Size           int64
	Tags           []string
	Order          float64 // 手动排序权重:0=未排序(按时间倒序靠前),拖拽排序后为 1..N
	UpdatedAt      time.Time
}
