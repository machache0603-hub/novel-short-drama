package domain

// TextCatalogRequest 的密钥只用于本次服务器目录查询，不落盘、不返回。
type TextCatalogRequest struct {
	ProviderID string `json:"providerId,omitempty"`
	Base       string `json:"base"`
	Key        string `json:"key"`
	Protocol   string `json:"protocol"`
	Gateway    string `json:"gateway,omitempty"`
}

// UserTextCatalogRequest 为本人模型连接读取上游模型目录。Key 只用于本次查询，不落盘、不返回；
// 留空时仅在本人已保存连接（connectionId）且地址未改时沿用该连接已保存的 Key。
type UserTextCatalogRequest struct {
	ConnectionID string `json:"connectionId,omitempty"`
	Base         string `json:"base"`
	Key          string `json:"key,omitempty"`
	Protocol     string `json:"protocol"`
	Gateway      string `json:"gateway,omitempty"`
}

type TextCatalogModel struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

type TextCatalogDTO struct {
	Models    []TextCatalogModel `json:"models"`
	Truncated bool               `json:"truncated"`
	Notice    string             `json:"notice,omitempty"`
}
