package preset

// PromptExtraDTO 一条附加提示词:独立可复制的替换段,带名称与用途描述。
type PromptExtraDTO struct {
	Title string `json:"title"`
	Note  string `json:"note"`
	Body  string `json:"body"`
}

// PromptDTO 预设提示词;Extras 为附加提示词列表(复制时默认只复制主提示词 Body)。
type PromptDTO struct {
	ID        int64            `json:"id"`
	Title     string           `json:"title"`
	Category  string           `json:"category"`
	Body      string           `json:"body"`
	Extras    []PromptExtraDTO `json:"extras"`
	UseCount  int              `json:"useCount"`
	UpdatedAt string           `json:"updatedAt"`
}

// PromptReq 新建/更新提示词;Action=use 表示记一次使用(其余字段忽略)。
type PromptReq struct {
	Title    string           `json:"title"`
	Category string           `json:"category"`
	Body     string           `json:"body"`
	Extras   []PromptExtraDTO `json:"extras"`
	Action   string           `json:"action,omitempty"`
}

// CharacterImageDTO 一张角色形象:引用资产库文件 + 备注。
type CharacterImageDTO struct {
	AssetID   string `json:"assetId"`
	Note      string `json:"note"`
	IsPrimary bool   `json:"isPrimary"`
}

// CharacterDTO 角色卡。RelX/RelY 为关系图画布坐标,未拖入画布时缺省。
// Kind 为类型:character / scene / prop;Collection 为作品分类(如「桑麻纪」)。
type CharacterDTO struct {
	ID           int64               `json:"id"`
	LibraryScope string              `json:"libraryScope"`
	Name         string              `json:"name"`
	Aliases      []string            `json:"aliases"`
	Description  string              `json:"description"`
	Kind         string              `json:"kind"`
	Collection   string              `json:"collection"`
	Images       []CharacterImageDTO `json:"images"`
	RelX         *int                `json:"relX,omitempty"`
	RelY         *int                `json:"relY,omitempty"`
	UpdatedAt    string              `json:"updatedAt"`
}

// CharacterReq 新建/更新角色基本信息。
// Kind 留空时:新建默认 character,更新则保留原类型(不覆盖)。
// Collection 更新时始终按请求值保存,空串表示「未分类」。
type CharacterReq struct {
	Name        string   `json:"name"`
	Aliases     []string `json:"aliases"`
	Description string   `json:"description"`
	Kind        string   `json:"kind"`
	Collection  string   `json:"collection"`
}

// CharacterCategoryDTO 可独立存在的角色卡作品分类。
type CharacterCategoryDTO struct {
	Name string `json:"name"`
}

// CharacterCategoryReq 新建作品分类。
type CharacterCategoryReq struct {
	Name string `json:"name"`
}

// ImagesReq 整组保存角色形象(顺序即 sortOrder)。
type ImagesReq struct {
	Images []CharacterImageDTO `json:"images"`
}

// CharacterCardDTO 供其他模块(工作流 @ 引用)消费的角色卡摘要。
// Relations 为与其他角色的关系摘要文本(如「苏晨是林晚照的父亲,林晚照是苏晨的女儿」)。
type CharacterCardDTO struct {
	Name           string   `json:"name"`
	Aliases        []string `json:"aliases"`
	Description    string   `json:"description"`
	PrimaryAssetID string   `json:"primaryAssetId"`
	Relations      []string `json:"relations,omitempty"`
}

// RelationDTO 两个角色之间的关系:LabelAB 表示「A 是 B 的 X」,LabelBA 反之,均可为空。
type RelationDTO struct {
	ID      int64  `json:"id"`
	AID     int64  `json:"aId"`
	BID     int64  `json:"bId"`
	LabelAB string `json:"labelAb"`
	LabelBA string `json:"labelBa"`
}

// RelationReq 新建/更新关系(同一对角色只有一条,重复提交即覆盖称谓)。
type RelationReq struct {
	AID     int64  `json:"aId"`
	BID     int64  `json:"bId"`
	LabelAB string `json:"labelAb"`
	LabelBA string `json:"labelBa"`
}

// PositionReq 更新角色/参考图在关系图画布上的坐标(允许负值,画布无界)。
type PositionReq struct {
	X int `json:"x"`
	Y int `json:"y"`
}

// CanvasImageDTO 画布参考图节点。
type CanvasImageDTO struct {
	ID         int64  `json:"id"`
	AssetID    string `json:"assetId"`
	Collection string `json:"collection"`
	X          int    `json:"x"`
	Y          int    `json:"y"`
}

// CanvasImageReq 新建画布参考图请求。
type CanvasImageReq struct {
	AssetID    string `json:"assetId"`
	Collection string `json:"collection"`
	X          int    `json:"x"`
	Y          int    `json:"y"`
}

// RebaseLocalAssetRefsReq 本地资产目录改名后，批量迁移角色形象与画布参考图中的路径引用。
type RebaseLocalAssetRefsReq struct {
	FromPath string `json:"fromPath"`
	ToPath   string `json:"toPath"`
}
