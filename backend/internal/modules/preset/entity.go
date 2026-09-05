package preset

import "time"

// promptExtra 一条附加提示词:独立可复制的替换段(如「晨曦」光影变体)。
type promptExtra struct {
	Title string `json:"title"` // 名称,如「晨曦」
	Note  string `json:"note"`  // 用途描述:这段是干什么用的
	Body  string `json:"body"`  // 提示词内容
}

// promptEntity 预设提示词。Extras 为附加提示词列表,每条独立。
// LegacyExtra 兼容旧版文件数据的单段附表字段,加载时迁移为一条附加提示词。
type promptEntity struct {
	ID          int64         `json:"id"`
	UserID      int64         `json:"userId"`
	Title       string        `json:"title"`
	Category    string        `json:"category"`
	Body        string        `json:"body"`
	Extras      []promptExtra `json:"extras,omitempty"`
	LegacyExtra string        `json:"extra,omitempty"`
	UseCount    int           `json:"useCount"`
	CreatedAt   time.Time     `json:"createdAt"`
	UpdatedAt   time.Time     `json:"updatedAt"`
}

// characterEntity 角色卡。RelX/RelY 为关系图画布坐标,未拖入画布时为 nil。
// Kind 为分类:character(人物)/ scene(场景)/ prop(道具),空值按 character 处理。
type characterEntity struct {
	ID           int64     `json:"id"`
	UserID       int64     `json:"userId"`
	LibraryScope string    `json:"libraryScope,omitempty"`
	Name         string    `json:"name"`
	Aliases      []string  `json:"aliases"`
	Description  string    `json:"description"`
	Kind         string    `json:"kind"`
	Collection   string    `json:"collection"`
	SortOrder    int       `json:"sortOrder"`
	RelX         *int      `json:"relX,omitempty"`
	RelY         *int      `json:"relY,omitempty"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// characterCategoryEntity 角色卡作品分类;独立保存,因此空分类也能在分类栏中保留。
type characterCategoryEntity struct {
	ID           int64     `json:"id"`
	UserID       int64     `json:"userId"`
	LibraryScope string    `json:"libraryScope,omitempty"`
	Name         string    `json:"name"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// canvasImageEntity 关系图画布上的参考图节点:独立图片贴片(不是角色),引用资产库文件。
type canvasImageEntity struct {
	ID           int64     `json:"id"`
	UserID       int64     `json:"userId"`
	LibraryScope string    `json:"libraryScope,omitempty"`
	AssetID      string    `json:"assetId"`
	Collection   string    `json:"collection"`
	X            int       `json:"x"`
	Y            int       `json:"y"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// characterRelationEntity 两个角色之间的关系,双向各自称谓(可只填一边)。
// 约定 AID < BID(service 层归一),LabelAB 表示「A 是 B 的 X」,LabelBA 反之。
type characterRelationEntity struct {
	ID           int64     `json:"id"`
	UserID       int64     `json:"userId"`
	LibraryScope string    `json:"libraryScope,omitempty"`
	AID          int64     `json:"aId"`
	BID          int64     `json:"bId"`
	LabelAB      string    `json:"labelAb"`
	LabelBA      string    `json:"labelBa"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// characterImageEntity 角色形象:只存资产库引用,不存图片本体。
type characterImageEntity struct {
	CharacterID int64  `json:"characterId"`
	AssetID     string `json:"assetId"`
	Note        string `json:"note"`
	IsPrimary   bool   `json:"isPrimary"`
	SortOrder   int    `json:"sortOrder"`
}
