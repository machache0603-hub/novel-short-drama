package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/response"
	"context"
	"encoding/base64"
	"fmt"
	"math/big"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

// 历史 Messages 缓存输入计费核对（只读）：只依据每条使用记录自己保存的协议、缓存用量与价格快照，
// 不套用当前价格或官方价格，不估算欠款，不重新调用模型，也不补扣、退款或改写任何记录。
const (
	auditMissingProtocol = "missing_protocol" // 记录没有保存实际协议（本次增加对账字段之前的记录）
	auditNotMessages     = "not_messages"     // 协议不是 Messages，缓存部分本就计入输入
	auditMissingCache    = "missing_cache"    // Messages，但上游没有报告缓存用量
	auditMissingPrice    = "missing_price"    // 缺少按 Token 计价的价格快照或用量
	auditNoCacheUsage    = "no_cache_usage"   // Messages，缓存写入与读取都明确为 0
	auditVerifiable      = "verifiable"       // Messages 且有缓存用量与价格快照，可按快照重算核对
	auditNoReceipt       = "no_receipt"       // 没有计量回执（未发出、被拒绝或中断）
	auditMaxScan         = 20000              // 单次请求最多读取的使用记录条数（含不符合核对条件的记录）
	auditMaxItems        = 1000               // 单页最多返回的逐笔明细条数
)

type cacheAuditItem struct {
	ID                  string `json:"id"`
	CreatedAt           string `json:"createdAt"`
	Kind                string `json:"kind"`
	Model               string `json:"model,omitempty"`
	UserID              int64  `json:"userId"`
	Category            string `json:"category"`
	Billing             string `json:"billing"`              // settled | refunded | pending | no_receipt
	Comparison          string `json:"comparison,omitempty"` // consistent | mismatch | not_settled
	Protocol            string `json:"protocol,omitempty"`
	InputTokens         *int   `json:"inputTokens,omitempty"`
	OutputTokens        *int   `json:"outputTokens,omitempty"`
	CacheCreationTokens *int   `json:"cacheCreationTokens,omitempty"`
	CacheReadTokens     *int   `json:"cacheReadTokens,omitempty"`
	InputPrice          string `json:"inputPrice,omitempty"`
	OutputPrice         string `json:"outputPrice,omitempty"`
	ActualCost          string `json:"actualCost,omitempty"`
	RefundedCost        string `json:"refundedCost,omitempty"`
	RecomputedCost      string `json:"recomputedCost,omitempty"`
	DeltaMicros         *int64 `json:"deltaMicros,omitempty"` // 重算 - 实际（微元），只作为证据，不代表应补或应退
}

// cacheAuditReport 是一页核对结果。每页覆盖按“创建时间倒序、编号倒序”连续读取的一个窗口（windowStart 到 windowEnd）：
// counts 与 items 的统计范围就是这个窗口，窗口内应列出的明细一条不少。窗口因扫描上限或明细上限提前结束时，
// truncated=true、nextCursor 指向下一窗口；按 nextCursor 依次取完（truncated=false）并累加 counts 即为整个时间段的结果。
type cacheAuditReport struct {
	From        string `json:"from,omitempty"`
	To          string `json:"to,omitempty"`
	Cursor      string `json:"cursor,omitempty"`
	GeneratedAt string `json:"generatedAt"`
	// Scanned 是本页实际读取的记录数（含图片、视频等不符合条件的记录）；Eligible 是其中符合核对条件、计入 counts 的条数。
	Scanned  int `json:"scanned"`
	Eligible int `json:"eligible"`
	// Truncated 表示本页没有覆盖到时间段末尾（无论因为扫描上限还是明细上限），需要按 NextCursor 继续；
	// StopReason 为 scan_limit 或 item_limit，覆盖完整时为空。
	Truncated  bool   `json:"truncated"`
	StopReason string `json:"stopReason,omitempty"`
	NextCursor string `json:"nextCursor,omitempty"`
	ScanLimit  int    `json:"scanLimit"`
	ItemLimit  int    `json:"itemLimit"`
	// WindowStart / WindowEnd 是本页读取的第一条与最后一条记录（创建时间与编号），便于核对分页衔接。
	WindowStart *auditPosition            `json:"windowStart,omitempty"`
	WindowEnd   *auditPosition            `json:"windowEnd,omitempty"`
	Counts      map[string]map[string]int `json:"counts"` // 本页窗口内：分类 → 结算状态 → 条数
	Items       []cacheAuditItem          `json:"items"`  // 本页窗口内可核实、明确无缓存和缺少缓存用量的逐笔明细（不省略）
	Notes       []string                  `json:"notes"`
}

type auditPosition struct {
	CreatedAt string `json:"createdAt"`
	ID        string `json:"id"`
}

// cacheAuditQuery 由处理器解析；ScanLimit / ItemLimit 为 0 时使用默认上限。
type cacheAuditQuery struct {
	From, To, Cursor     string
	ScanLimit, ItemLimit int
}

func encodeAuditCursor(r domain.UsageRecord) string {
	return base64.RawURLEncoding.EncodeToString([]byte(r.CreatedAt + "|" + r.ID))
}

func decodeAuditCursor(cursor string) (auditPosition, error) {
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return auditPosition{}, errAuditCursor
	}
	at, id, ok := strings.Cut(string(raw), "|")
	if _, perr := time.Parse(time.RFC3339Nano, at); !ok || perr != nil || id == "" || len(id) > 128 {
		return auditPosition{}, errAuditCursor
	}
	return auditPosition{CreatedAt: at, ID: id}, nil
}

var errAuditCursor = errs.InvalidParam(10001, "核对报告的游标无效，请从第一页重新开始")

func auditListable(category string) bool {
	return category == auditVerifiable || category == auditMissingCache || category == auditNoCacheUsage
}

func auditBilling(u *meter.Usage) string {
	switch {
	case u == nil:
		return "no_receipt"
	case u.Settled && u.RefundedCost != "":
		return "refunded"
	case u.Settled:
		return "settled"
	default:
		return "pending"
	}
}

func classifyCacheAudit(r domain.UsageRecord) cacheAuditItem {
	item := cacheAuditItem{ID: r.ID, CreatedAt: r.CreatedAt, Kind: r.Kind, Model: r.Model, UserID: r.UserID, Billing: auditBilling(r.Usage)}
	u := r.Usage
	if u == nil {
		item.Category = auditNoReceipt
		return item
	}
	item.Protocol, item.InputTokens, item.OutputTokens = u.Protocol, u.InputTokens, u.OutputTokens
	item.CacheCreationTokens, item.CacheReadTokens = u.CacheCreationTokens, u.CacheReadTokens
	item.InputPrice, item.OutputPrice, item.ActualCost, item.RefundedCost = u.InputPrice, u.OutputPrice, u.ActualCost, u.RefundedCost
	switch {
	case u.Protocol == "":
		item.Category = auditMissingProtocol
		return item
	case u.Protocol != "messages":
		item.Category = auditNotMessages
		return item
	case u.CacheCreationTokens == nil || u.CacheReadTokens == nil:
		item.Category = auditMissingCache
		return item
	case u.PricingMode != "per_token" || u.InputPrice == "" || u.OutputPrice == "" || u.InputTokens == nil || u.OutputTokens == nil:
		item.Category = auditMissingPrice
		return item
	}
	item.Category = auditVerifiable
	if *u.CacheCreationTokens == 0 && *u.CacheReadTokens == 0 {
		item.Category = auditNoCacheUsage
	}
	price := modelPrice{Mode: "per_token", InputPrice: u.InputPrice, OutputPrice: u.OutputPrice}
	if receipt := price.Receipt(meter.Usage{InputTokens: u.InputTokens, OutputTokens: u.OutputTokens, Status: "succeeded"}); receipt.Settled {
		item.RecomputedCost = receipt.ActualCost
	}
	item.Comparison = "not_settled"
	if item.Billing == "settled" && item.RecomputedCost != "" {
		actual, ok1 := new(big.Rat).SetString(u.ActualCost)
		again, ok2 := new(big.Rat).SetString(item.RecomputedCost)
		if ok1 && ok2 {
			delta := new(big.Rat).Sub(again, actual)
			delta.Mul(delta, big.NewRat(1000000, 1))
			if delta.IsInt() && delta.Num().IsInt64() {
				d := delta.Num().Int64()
				item.DeltaMicros = &d
			}
			item.Comparison = "consistent"
			if again.Cmp(actual) != 0 {
				item.Comparison = "mismatch"
			}
		}
	}
	return item
}

// cacheAudit 只读扫描文本类使用记录（文本、辅助请求、智能助手，以及其他按 Token 计价的记录），一次返回一页。
// 每次最多读取 ScanLimit 条记录（含不符合条件的记录），每页最多 ItemLimit 条明细；先到哪个上限就在那条记录之前结束，
// 该记录由下一页处理，不会被跳过或省略。按游标逐批读取，不一次性加载全部记录；请求取消时立即返回。
func (s *service) cacheAudit(ctx context.Context, q cacheAuditQuery) (cacheAuditReport, error) {
	if q.ScanLimit <= 0 || q.ScanLimit > auditMaxScan {
		q.ScanLimit = auditMaxScan
	}
	if q.ItemLimit <= 0 || q.ItemLimit > auditMaxItems {
		q.ItemLimit = auditMaxItems
	}
	out := cacheAuditReport{From: q.From, To: q.To, Cursor: q.Cursor, GeneratedAt: time.Now().UTC().Format(time.RFC3339), ScanLimit: q.ScanLimit, ItemLimit: q.ItemLimit, Counts: map[string]map[string]int{}, Items: []cacheAuditItem{}}
	filter := domain.UsageFilter{From: q.From, To: q.To, Page: 1, PageSize: 100}
	if q.Cursor != "" {
		pos, err := decodeAuditCursor(q.Cursor)
		if err != nil {
			return out, err
		}
		filter.AfterCreatedAt, filter.AfterID = pos.CreatedAt, pos.ID
	}
	textKinds := []string{"text", "assist", "agent"}
	var last *domain.UsageRecord
	complete := false
read:
	for {
		if err := ctx.Err(); err != nil {
			return out, err
		}
		list, err := s.usage.List(ctx, filter)
		if err != nil {
			return out, fmt.Errorf("list usage records: %w", err)
		}
		for i := range list.List {
			r := list.List[i]
			if out.Scanned >= q.ScanLimit {
				out.StopReason = "scan_limit"
				break read
			}
			eligible := slices.Contains(textKinds, r.Kind) || r.Usage != nil && r.Usage.PricingMode == "per_token"
			var item cacheAuditItem
			if eligible {
				item = classifyCacheAudit(r)
				if auditListable(item.Category) && len(out.Items) >= q.ItemLimit {
					out.StopReason = "item_limit"
					break read
				}
			}
			out.Scanned++
			last = &list.List[i]
			if out.WindowStart == nil {
				out.WindowStart = &auditPosition{CreatedAt: r.CreatedAt, ID: r.ID}
			}
			if !eligible {
				continue
			}
			out.Eligible++
			if out.Counts[item.Category] == nil {
				out.Counts[item.Category] = map[string]int{}
			}
			out.Counts[item.Category][item.Billing]++
			if auditListable(item.Category) {
				out.Items = append(out.Items, item)
			}
		}
		if len(list.List) < filter.PageSize {
			complete = true
			break
		}
		filter.AfterCreatedAt, filter.AfterID = last.CreatedAt, last.ID
	}
	if last != nil {
		out.WindowEnd = &auditPosition{CreatedAt: last.CreatedAt, ID: last.ID}
	}
	if !complete {
		out.Truncated = true
		if last != nil {
			out.NextCursor = encodeAuditCursor(*last)
		} else {
			// 本页一条都没读（只可能是上限为 0 以外的异常情况）：沿用原游标，避免返回无法继续的结果。
			out.NextCursor = q.Cursor
		}
	}
	out.Notes = []string{
		"只依据每条记录保存的协议、缓存用量与价格快照；不套用当前价格或官方价格，不估算欠款，不重新调用模型。",
		"missing_protocol：记录没有保存实际协议，无法判断是否经 Messages，也没有单独的缓存用量，无法核实是否少计。",
		"counts 与 items 只覆盖本页窗口；truncated 为 true 时用 nextCursor 取下一页，直到 truncated 为 false，累加各页 counts 得到整个时间段的统计。",
		"本报告不补扣、不退款、不改写任何记录；如需调整，须逐笔核对证据并另行授权，按扣费编号幂等处理。",
	}
	switch out.StopReason {
	case "scan_limit":
		out.Notes = append(out.Notes, fmt.Sprintf("本页已读取 %d 条记录（扫描上限），其余记录请用 nextCursor 继续。", q.ScanLimit))
	case "item_limit":
		out.Notes = append(out.Notes, fmt.Sprintf("本页明细已达 %d 条上限，在下一条应列出的记录之前结束；其余记录与明细请用 nextCursor 继续。", q.ItemLimit))
	}
	return out, nil
}

func (m *Module) registerUsageAudit(mux *http.ServeMux, guard func(http.ResponseWriter, *http.Request) bool) {
	mux.HandleFunc("GET /api/admin/usage-records/cache-audit", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		f, err := parseUsageFilter(r)
		if err != nil {
			response.Error(w, err)
			return
		}
		q := cacheAuditQuery{From: f.From, To: f.To, Cursor: r.URL.Query().Get("cursor")}
		if v := r.URL.Query().Get("limit"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 1 || n > auditMaxItems {
				response.Error(w, errs.InvalidParam(10001, "limit 须为 1–1000"))
				return
			}
			q.ItemLimit = n
		}
		out, err := m.svc.cacheAudit(r.Context(), q)
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, out)
	})
}
