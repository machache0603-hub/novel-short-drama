package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/rating"
	"encoding/json"
	"time"
)

type MessageDTO struct {
	ID        string      `json:"id"`
	Role      string      `json:"role"`
	Content   string      `json:"content"`
	Calls     []chat.Call `json:"calls,omitempty"`
	CallID    string      `json:"callId,omitempty"`
	Status    string      `json:"status,omitempty"`
	Code      int         `json:"code,omitempty"`
	CreatedAt time.Time   `json:"createdAt"`
	// State 是上游协议的续轮状态（思考签名、Responses 输出项、reasoning_content），只在服务器保存，
	// 对外返回对话时一律清除；旧后端读到会忽略。
	State json.RawMessage `json:"state,omitempty"`
	// ModelCall 是产生这条助手消息的那次模型调用的关联编号与当时记入对话的费用（旧消息没有）。
	// 钱包是唯一账本，这里只是引用；旧后端读到会忽略。
	ModelCall *ModelCallDTO `json:"modelCall,omitempty"`
}

// ModelCallDTO 一次模型调用：使用记录编号（网站模型的扣费编号为 "text_" + UsageID）、模型、来源、
// 本轮第几次调用，以及当时记入对话的金额与是否待核对。
type ModelCallDTO struct {
	UsageID    string    `json:"usageId,omitempty"`
	Model      string    `json:"model"`
	Source     string    `json:"source"`
	Round      int       `json:"round"`
	At         time.Time `json:"at"`
	CostMicros int64     `json:"costMicros"`
	Pending    bool      `json:"pending,omitempty"`
	// InputTokens / OutputTokens 是上游报告的本次调用用量（只作界面显示上下文与用量，计费以使用记录和钱包为准）；
	// 上游未报告或旧消息为空。旧后端读到会忽略。
	InputTokens  *int `json:"inputTokens,omitempty"`
	OutputTokens *int `json:"outputTokens,omitempty"`
	// MessageID 只用于对话级的 PendingCalls：这次调用所在的助手消息（消息可能已被裁剪）。
	MessageID string `json:"messageId,omitempty"`
}

// CallBillingDTO 由钱包与使用记录只读得到的一次调用的当前状态（不含服务商、Key、提示词或正文）。
type CallBillingDTO struct {
	Billing        *rating.Settlement `json:"billing,omitempty"`
	ChargeID       string             `json:"chargeId,omitempty"`
	ChargeStatus   string             `json:"chargeStatus"` // settled | pending | refunded | not_billed | none（无扣费）
	QuoteMicros    *int64             `json:"quoteMicros,omitempty"`
	ActualMicros   *int64             `json:"actualMicros,omitempty"`
	RefundedMicros *int64             `json:"refundedMicros,omitempty"`
	// RecomputedMicros 按使用记录保存的价格快照与用量重算的金额（不用当前价格）；无法核实时为空。
	RecomputedMicros    *int64 `json:"recomputedMicros,omitempty"`
	RecordFound         bool   `json:"recordFound"`
	RecordStatus        string `json:"recordStatus,omitempty"`
	StartedAt           string `json:"startedAt,omitempty"`
	FinishedAt          string `json:"finishedAt,omitempty"`
	InputTokens         *int   `json:"inputTokens,omitempty"`
	OutputTokens        *int   `json:"outputTokens,omitempty"`
	CacheCreationTokens *int   `json:"cacheCreationTokens,omitempty"`
	CacheReadTokens     *int   `json:"cacheReadTokens,omitempty"`
	Protocol            string `json:"protocol,omitempty"`
	PricingMode         string `json:"pricingMode,omitempty"`
	InputPrice          string `json:"inputPrice,omitempty"`
	OutputPrice         string `json:"outputPrice,omitempty"`
}

// WalletSummaryDTO 钱包当前余额（元，字符串）：总额、可用、预留（含待核对）。
type WalletSummaryDTO struct {
	Balance   string `json:"balance"`
	Available string `json:"available"`
	Held      string `json:"held"`
}

// ThreadBillingDTO GET /api/agent/threads/{id}/billing：对话费用诊断（只读）。
type ThreadBillingDTO struct {
	ThreadID string `json:"threadId"`
	// Recorded 是对话里保存的统计；UnsplitMicros 是拆分已结算 / 待核对之前产生的历史费用。
	Recorded struct {
		CostMicros    int64 `json:"costMicros"`
		SettledMicros int64 `json:"settledMicros"`
		PendingMicros int64 `json:"pendingMicros"`
		UnsplitMicros int64 `json:"unsplitMicros"`
		// TrimmedMicros 是已裁剪消息中调用的记入金额合计；UnlinkedPendingMicros 是没有调用编号、无法自动核实的待核对金额。
		TrimmedMicros         int64 `json:"trimmedMicros"`
		UnlinkedPendingMicros int64 `json:"unlinkedPendingMicros"`
	} `json:"recorded"`
	Wallet *WalletSummaryDTO `json:"wallet,omitempty"`
	Calls  []ThreadCallDTO   `json:"calls"`
	// UntrackedCalls 是旧版本产生、没有调用编号的助手回答条数，无法逐笔追踪。
	UntrackedCalls int `json:"untrackedCalls"`
	// TrimmedCalls 是所在消息已被裁剪的调用次数；其中仍待核对的仍逐条列在 Calls 中（Trimmed=true）。
	TrimmedCalls int      `json:"trimmedCalls"`
	Issues       []string `json:"issues"`
}

// ThreadCallDTO 对话中的一次模型调用：第几轮提问、本轮第几次调用、对话记入的金额与钱包当前状态及发现的问题。
type ThreadCallDTO struct {
	MessageID       string          `json:"messageId"`
	Turn            int             `json:"turn"`
	Round           int             `json:"round"`
	At              time.Time       `json:"at"`
	Model           string          `json:"model"`
	Source          string          `json:"source"`
	UsageID         string          `json:"usageId,omitempty"`
	RecordedMicros  int64           `json:"recordedMicros"`
	RecordedPending bool            `json:"recordedPending"`
	Trimmed         bool            `json:"trimmed,omitempty"`
	Billing         *CallBillingDTO `json:"billing,omitempty"`
	Issues          []string        `json:"issues,omitempty"`
}

type ThreadDTO struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	TitleSet bool   `json:"titleSet,omitempty"` // 用户手动改过名，首条消息不再覆盖标题。
	CanvasID string `json:"canvasId"`
	// 画布名称只用于对话列表显示；旧后端读到会忽略，改写时丢弃也只影响显示。
	CanvasName string       `json:"canvasName,omitempty"`
	Model      string       `json:"model"`
	Messages   []MessageDTO `json:"messages"`
	Summary    string       `json:"summary,omitempty"`
	CostMicros int64        `json:"costMicros"`
	Pending    bool         `json:"pending"`
	// 网站模型费用拆分：已按真实用量结算的金额，与仍按预留报价计入、待核对的金额（CostMicros 为两者之和）。
	SettledMicros int64 `json:"settledMicros,omitempty"`
	PendingMicros int64 `json:"pendingMicros,omitempty"`
	// PendingCalls 是仍记为待核对的网站模型调用引用（编号、所在消息、模型、轮次、时间与当时记入金额，不含正文），
	// 独立于消息保存：消息超过 200 条被裁剪后，仍能按钱包结果更新费用；结算或退款后移除。
	// Trimmed* 统计已裁剪消息中的调用（用于裁剪后核对对话总额）；TrimCounted 表示自首次裁剪起都已计数。
	// 均为可选字段，旧后端读到会忽略，旧后端改写对话时会丢弃。
	PendingCalls      []ModelCallDTO `json:"pendingCalls,omitempty"`
	TrimmedCalls      int            `json:"trimmedCalls,omitempty"`
	TrimmedCostMicros int64          `json:"trimmedCostMicros,omitempty"`
	TrimmedUntracked  int            `json:"trimmedUntracked,omitempty"`
	TrimCounted       bool           `json:"trimCounted,omitempty"`
	CreatedAt         time.Time      `json:"createdAt"`
	UpdatedAt         time.Time      `json:"updatedAt"`
	// 以下两项只出现在响应里，不保存：搜索命中的正文片段、新建时自动清理的旧对话数。
	Match   string `json:"match,omitempty"`
	Trimmed int    `json:"trimmed,omitempty"`
}
type CreateReq struct {
	CanvasID string `json:"canvasId"`
	Title    string `json:"title"`
}
type SendReq struct {
	Content  string          `json:"content"`
	Model    string          `json:"model"`
	Page     string          `json:"page"`
	Mode     string          `json:"mode"`
	CanvasID string          `json:"canvasId"`
	ReadOnly bool            `json:"readOnly"`
	Context  json.RawMessage `json:"context"`
	Docs     json.RawMessage `json:"docs,omitempty"`
}
type RenameReq struct {
	Title string `json:"title"`
}
type UndoneReq struct {
	CallID string `json:"callId"`
}
type ToolResultReq struct {
	RunID  string          `json:"runId"`
	CallID string          `json:"callId"`
	Result json.RawMessage `json:"result"`
}
type EventDTO struct {
	Type   string     `json:"type"`
	RunID  string     `json:"runId,omitempty"`
	Text   string     `json:"text,omitempty"`
	Call   *chat.Call `json:"call,omitempty"`
	Thread *ThreadDTO `json:"thread,omitempty"`
	Risk   string     `json:"risk,omitempty"`
	Code   int        `json:"code,omitempty"`
}
type SettingsDTO struct {
	Revision        int64    `json:"revision"`
	EnabledSkills   []string `json:"enabledSkills"`
	Models          []string `json:"models"`
	DefaultModel    string   `json:"defaultModel"`
	CostLimitMicros int64    `json:"costLimitMicros"`
	// CostLimitEnabled 为 true 时才按 CostLimitMicros 限制单个对话的网站模型累计费用；缺省（含旧设置）为不限制，
	// 只受账户余额约束。CostLimitMicros 原值保留：旧后端读到会忽略本字段并继续按原上限执行，回退不会放开费用。
	CostLimitEnabled bool `json:"costLimitEnabled,omitempty"`
	// CallReserveMicros 是对话费用不限制时单次模型请求的最大预扣：预估费用超过时拒绝这次请求，
	// 缺少真实用量时最多冻结这么多为待核对，不会冻结整个余额。0 表示默认值（见 defaultCallReserveMicros）。
	CallReserveMicros int64 `json:"callReserveMicros,omitempty"`
}
type SkillDTO struct {
	ID               string   `json:"id"`
	Title            string   `json:"title"`
	SystemPrompt     string   `json:"-"`
	Tools            []string `json:"tools"`
	Modes            []string `json:"modes"`
	Pages            []string `json:"pages"`
	EnabledByDefault bool     `json:"enabledByDefault"`
}
type ToolDTO struct {
	chat.Tool
	Side    string   `json:"side"`
	Risk    string   `json:"risk"`
	Confirm string   `json:"confirm"`
	Scopes  []string `json:"scopes"`
}
type CatalogDTO struct {
	Available       string           `json:"available,omitempty"`
	Skills          []SkillDTO       `json:"skills"`
	Models          []chat.ModelInfo `json:"models"`
	Tools           []ToolDTO        `json:"tools"`
	DefaultModel    string           `json:"defaultModel"`
	CostLimitMicros int64            `json:"costLimitMicros"`
	ThreadLimit     int              `json:"threadLimit,omitempty"`
}
type AdminSettingsDTO struct {
	Settings SettingsDTO `json:"settings"`
	Catalog  CatalogDTO  `json:"catalog"`
}

// MatchReq 参考图 AI 匹配：只发送核对窗口里需要判断的条目与候选图片的文字信息；
// Vision 为 true 时由组装层读取候选图片的本人缩略图一并发送。所有内容都作为数据交给模型，不当作指令。
type MatchReq struct {
	CanvasID   string          `json:"canvasId"`
	Model      string          `json:"model"`
	Vision     bool            `json:"vision"`
	Body       string          `json:"body"`
	Rows       []MatchRowReq   `json:"rows"`
	Candidates []MatchImageReq `json:"candidates"`
}

// MatchRowReq 一个待匹配条目；Candidates 是核对窗口给出的优先候选编号（可为空，表示可从全部候选中选）。
type MatchRowReq struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Kind       string   `json:"kind,omitempty"`
	Text       string   `json:"text,omitempty"`
	Candidates []string `json:"candidates,omitempty"`
}

// MatchImageReq 一张候选图片的文字信息；AssetID 只用于读取本人缩略图，不发送给模型。
type MatchImageReq struct {
	ID       string   `json:"id"`
	AssetID  string   `json:"assetId"`
	Title    string   `json:"title"`
	FileName string   `json:"fileName,omitempty"`
	Subject  string   `json:"subject,omitempty"`
	Look     string   `json:"look,omitempty"`
	Keywords []string `json:"keywords,omitempty"`
	Kind     string   `json:"kind,omitempty"`
}

// MatchSuggestionDTO 模型给出的一条建议；Candidate 为空表示模型认为没有合适图片。
type MatchSuggestionDTO struct {
	Row       string `json:"row"`
	Candidate string `json:"candidate"`
	Reason    string `json:"reason"`
}

// MatchResultDTO 建议只供核对窗口预选，不写画布。费用与对话相同：Pending 表示仍待核对。
// Invalid 表示模型已回复但内容无法识别（费用照常按实际用量结算）。
type MatchResultDTO struct {
	Suggestions []MatchSuggestionDTO `json:"suggestions"`
	CostMicros  int64                `json:"costMicros"`
	Pending     bool                 `json:"pending"`
	Personal    bool                 `json:"personal"`
	ImagesSent  int                  `json:"imagesSent"`
	Invalid     bool                 `json:"invalid,omitempty"`
}

// MatchEstimateDTO 点击前的费用上限预估（与实际预留同一报价实现）；Known=false 表示只能按实际用量结算。
type MatchEstimateDTO struct {
	Known         bool  `json:"known"`
	MaxMicros     int64 `json:"maxMicros"`
	Personal      bool  `json:"personal"`
	Free          bool  `json:"free"`
	Images        int   `json:"images"`
	ReserveMicros int64 `json:"reserveMicros"`
	OverReserve   bool  `json:"overReserve"`
}
