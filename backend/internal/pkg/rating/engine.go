package rating

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"sort"
	"strconv"
	"strings"
)

const MaxMoney int64 = 9000000000000000

func Fingerprint(value any) string {
	raw, err := json.Marshal(value)
	if err != nil {
		return ""
	}
	h := sha256.Sum256(raw)
	return hex.EncodeToString(h[:])
}
func Yuan(value int64) string {
	return new(big.Rat).SetFrac(big.NewInt(value), big.NewInt(1000000)).FloatString(6)
}
func Micros(value string) (int64, error) {
	if value == "" || strings.TrimSpace(value) != value || strings.ContainsAny(value, "eE/+ -") {
		return 0, fmt.Errorf("金额须为非负十进制，最多六位小数")
	}
	parts := strings.Split(value, ".")
	if len(parts) > 2 || len(parts[0]) == 0 || len(parts[0]) > 10 {
		return 0, fmt.Errorf("金额格式或范围无效")
	}
	for _, c := range value {
		if c != '.' && (c < '0' || c > '9') {
			return 0, fmt.Errorf("金额格式无效")
		}
	}
	if len(parts) == 2 && (len(parts[1]) > 6 || parts[1] == "") {
		return 0, fmt.Errorf("金额最多六位小数")
	}
	n, ok := new(big.Rat).SetString(value)
	if !ok || n.Sign() < 0 {
		return 0, fmt.Errorf("金额无效")
	}
	n.Mul(n, big.NewRat(1000000, 1))
	if !n.IsInt() || !n.Num().IsInt64() || n.Num().Int64() > MaxMoney {
		return 0, fmt.Errorf("金额超出范围")
	}
	return n.Num().Int64(), nil
}
func DefaultPolicy() ChargePolicy {
	return ChargePolicy{Success: "logical_success", StorageFailure: "charge", Auxiliary: "platform", QuantityRounding: "ceiling", SettlementRounding: "half_up", ReservationRounding: "ceiling"}
}
func Metrics() []Metric {
	return []Metric{
		{ID: InvocationCount, Unit: "invocation", Sources: []string{SourceSuccess, SourceLegacy}, Aggregation: "latest"},
		{ID: InputTokens, Unit: "token", Sources: []string{SourceProvider, SourceLegacy}, Aggregation: "latest", Includes: []string{"cache_creation_tokens", "cache_read_tokens"}},
		{ID: OutputTokens, Unit: "token", Sources: []string{SourceProvider, SourceLegacy}, Aggregation: "latest", Includes: []string{"reasoning_tokens"}},
		{ID: RequestedDuration, Unit: "millisecond", Sources: []string{SourceRequest}, Aggregation: "latest"},
		{ID: OutputDuration, Unit: "millisecond", Sources: []string{SourceProvider}, Aggregation: "latest"},
		{ID: ProviderDuration, Unit: "millisecond", Sources: []string{SourceProvider}, Aggregation: "latest"},
		{ID: LegacyReportedCost, Unit: "micro_cny", Sources: []string{SourceLegacy}, Aggregation: "latest", LegacyOnly: true},
	}
}
func metric(id string) (Metric, bool) {
	for _, v := range Metrics() {
		if v.ID == id {
			return v, true
		}
	}
	return Metric{}, false
}
func contains(items []string, value string) bool {
	for _, v := range items {
		if v == value {
			return true
		}
	}
	return false
}
func Validate(v Version) error {
	if v.Schema != SchemaVersion || v.Semantics != SemanticsVersion || v.Currency != "CNY" {
		return fmt.Errorf("不支持的价格数据或计算版本/币种")
	}
	if v.Subject == "" || len(v.Subject) > 500 || !contains([]string{"retail", "cost", "personal_reference"}, v.Scope) {
		return fmt.Errorf("价格归属无效")
	}
	if !contains([]string{"logical_success", "legacy_terminal"}, v.Policy.Success) || !contains([]string{"charge", "refund"}, v.Policy.StorageFailure) || !contains([]string{"platform", "user"}, v.Policy.Auxiliary) || v.Policy.QuantityRounding != "ceiling" || v.Policy.SettlementRounding != "half_up" || v.Policy.ReservationRounding != "ceiling" {
		return fmt.Errorf("收费条件与舍入语义须明确")
	}
	if len(v.Items) == 0 || len(v.Items) > 64 {
		return fmt.Errorf("价格项数量须为1–64")
	}
	ids := map[string]bool{}
	for _, p := range v.Items {
		if p.ID == "" || ids[p.ID] {
			return fmt.Errorf("价格项编号为空或重复")
		}
		ids[p.ID] = true
		definition, ok := metric(p.Metric)
		if !ok || definition.LegacyOnly && !v.Legacy {
			return fmt.Errorf("尚无可靠计量的指标 %s", p.Metric)
		}
		if p.Basis <= 0 || p.Basis > 1000000000000000 || p.RateMicros < 0 || p.RateMicros > MaxMoney || p.Step < 0 || p.Minimum < 0 {
			return fmt.Errorf("价格项基数、步长、最低量或金额无效")
		}
		if len(p.Conditions) > 4 {
			return fmt.Errorf("规格条件过多")
		}
		fields := map[string]bool{}
		for _, c := range p.Conditions {
			if !contains([]string{"resolution", "quality", "audio", "mode"}, c.Field) || c.Op != "in" || len(c.Values) == 0 || len(c.Values) > 32 {
				return fmt.Errorf("仅支持受控规格字段的in条件")
			}
			if fields[c.Field] {
				return fmt.Errorf("同一价格项的规格字段不能重复")
			}
			fields[c.Field] = true
			values := map[string]bool{}
			for _, s := range c.Values {
				if len(s) == 0 || len(s) > 64 || values[s] {
					return fmt.Errorf("规格取值无效")
				}
				values[s] = true
			}
		}
	}
	return nil
}
func matches(item Item, spec Specification) bool {
	for _, c := range item.Conditions {
		if !contains(c.Values, spec[c.Field]) {
			return false
		}
	}
	return true
}
func selected(v Version, spec Specification) ([]Item, error) {
	found := map[string]bool{}
	out := []Item{}
	required := map[string]bool{}
	for _, i := range v.Items {
		required[i.Metric] = true
		if matches(i, spec) {
			if found[i.Metric] {
				return nil, fmt.Errorf("规格匹配多个 %s 价格项", i.Metric)
			}
			found[i.Metric] = true
			out = append(out, i)
		}
	}
	for m := range required {
		if !found[m] {
			return nil, fmt.Errorf("规格缺少 %s 的价格", m)
		}
	}
	return out, nil
}
func ValidateOffering(v Version, o Offering) error {
	if err := Validate(v); err != nil {
		return err
	}
	if v.Subject != o.Subject || v.Kind != o.Kind || v.Scope != o.Scope {
		return fmt.Errorf("价格与对外模型归属不一致")
	}
	for _, i := range v.Items {
		if !contains(o.Metrics, i.Metric) {
			return fmt.Errorf("模型不能可靠提供 %s", i.Metric)
		}
		for _, c := range o.Candidates {
			if c.Active && !contains(c.Metrics, i.Metric) {
				return fmt.Errorf("候选 %s 不能提供 %s", c.ID, i.Metric)
			}
		}
	}
	domains := o.Domains
	if len(domains) == 0 {
		domains = v.Domains
	}
	specs := []Specification{{}}
	keys := make([]string, 0, len(domains))
	for k := range domains {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if !contains([]string{"resolution", "quality", "audio", "mode"}, k) || len(domains[k]) == 0 {
			return fmt.Errorf("规格范围无效")
		}
		values := map[string]bool{}
		for _, value := range domains[k] {
			if value == "" || len(value) > 64 || values[value] {
				return fmt.Errorf("规格范围取值为空、过长或重复")
			}
			values[value] = true
		}
		next := []Specification{}
		for _, s := range specs {
			for _, value := range domains[k] {
				copy := Specification{}
				for a, b := range s {
					copy[a] = b
				}
				copy[k] = value
				next = append(next, copy)
				if len(next) > 4096 {
					return fmt.Errorf("规格组合过多")
				}
			}
		}
		specs = next
	}
	for _, s := range specs {
		if _, e := selected(v, s); e != nil {
			return e
		}
	}
	return nil
}
func rounded(n *big.Rat, up bool) (int64, error) {
	if n.Sign() < 0 {
		return 0, fmt.Errorf("金额不能为负")
	}
	q, r := new(big.Int), new(big.Int)
	q.QuoRem(n.Num(), n.Denom(), r)
	if r.Sign() > 0 && (up || new(big.Int).Lsh(r, 1).Cmp(n.Denom()) >= 0) {
		q.Add(q, big.NewInt(1))
	}
	if !q.IsInt64() || q.Int64() > MaxMoney {
		return 0, fmt.Errorf("金额超出范围")
	}
	return q.Int64(), nil
}
func Evaluate(in Evaluation) (Result, error) {
	out := Result{VersionID: in.Version.ID, Semantics: in.Version.Semantics, Lines: []Line{}, Status: "ready"}
	if err := Validate(in.Version); err != nil {
		return out, err
	}
	items, err := selected(in.Version, in.Specification)
	if err != nil {
		return out, err
	}
	total := new(big.Rat)
	amounts := []*big.Rat{}
	for _, p := range items {
		quantity, ok := in.Quantities[p.Metric]
		if !ok {
			out.Status = "review"
			out.Reasons = append(out.Reasons, "missing_metric:"+p.Metric)
			continue
		}
		if quantity < 0 {
			return out, fmt.Errorf("用量不能为负")
		}
		billed := big.NewInt(quantity)
		if p.Minimum > quantity {
			billed.SetInt64(p.Minimum)
		}
		if p.Step > 1 {
			billed.Add(billed, big.NewInt(p.Step-1))
			billed.Quo(billed, big.NewInt(p.Step))
			billed.Mul(billed, big.NewInt(p.Step))
		}
		if !billed.IsInt64() {
			return out, fmt.Errorf("计费量溢出")
		}
		amount := new(big.Rat).SetFrac(new(big.Int).Mul(billed, big.NewInt(p.RateMicros)), big.NewInt(p.Basis))
		total.Add(total, amount)
		amounts = append(amounts, amount)
		floor := new(big.Int).Quo(amount.Num(), amount.Denom())
		if !floor.IsInt64() || floor.Int64() > MaxMoney {
			return out, fmt.Errorf("金额超出范围")
		}
		out.Lines = append(out.Lines, Line{ItemID: p.ID, Metric: p.Metric, ActualQuantity: quantity, BillableQuantity: billed.Int64(), Basis: p.Basis, RateMicros: p.RateMicros, ExactMicros: amount.RatString(), AmountMicros: floor.Int64()})
	}
	if out.Status == "review" {
		out.Fingerprint = Fingerprint(out)
		return out, nil
	}
	out.TotalMicros, err = rounded(total, in.Reserve)
	if err != nil {
		return out, err
	}
	// 总额只舍入一次，再按余数分配微元，使展示明细与总额一致。
	floorSum := int64(0)
	order := make([]int, len(out.Lines))
	for i, line := range out.Lines {
		floorSum += line.AmountMicros
		order[i] = i
	}
	sort.SliceStable(order, func(a, b int) bool {
		i, j := order[a], order[b]
		left := new(big.Rat).Sub(amounts[i], new(big.Rat).SetInt64(out.Lines[i].AmountMicros))
		right := new(big.Rat).Sub(amounts[j], new(big.Rat).SetInt64(out.Lines[j].AmountMicros))
		return left.Cmp(right) > 0
	})
	for i := int64(0); i < out.TotalMicros-floorSum; i++ {
		out.Lines[order[i%int64(len(order))]].AmountMicros++
	}
	out.Fingerprint = Fingerprint(out)
	return out, nil
}
func MakeQuote(v Version, spec Specification, expected map[string]int64, authorized int64) (Quote, error) {
	q := CloneQuote(Quote{EstimateKnown: true, Subject: v.Subject, Version: v, Specification: spec, Expected: expected, AuthorizedMicros: authorized})
	r, e := Evaluate(Evaluation{Version: q.Version, Specification: q.Specification, Quantities: q.Expected, Reserve: true})
	if e != nil {
		return Quote{}, e
	}
	if r.Status != "ready" && !IsFree(q.Version) {
		return Quote{}, fmt.Errorf("报价缺少必要计量: %s", strings.Join(r.Reasons, ","))
	}
	if authorized < 0 || authorized > MaxMoney || r.TotalMicros > authorized {
		return Quote{}, fmt.Errorf("预留超过授权消费上限")
	}
	q.EstimatedMicros, q.ReservedMicros = r.TotalMicros, r.TotalMicros
	q.AuthorizationSource = "known_quote"
	q.Fingerprint = Fingerprint(q)
	q.ID = q.Fingerprint
	return q, nil
}

// IsFree 只识别有效且所有价格项明确为零的方案；缺失价格不能被解释为免费。
func IsFree(v Version) bool {
	if Validate(v) != nil {
		return false
	}
	for _, item := range v.Items {
		if item.RateMicros != 0 {
			return false
		}
	}
	return true
}

func BuildTemplate(t Template, subject, scope, kind string) (Version, error) {
	v := Version{Subject: subject, Scope: scope, Kind: kind, Currency: "CNY", Schema: SchemaVersion, Semantics: SemanticsVersion, Policy: DefaultPolicy(), Items: []Item{}}
	add := func(id, m string, basis int64, value string, conditions []Condition) error {
		rate, e := Micros(value)
		if e != nil {
			return e
		}
		v.Items = append(v.Items, Item{ID: id, Metric: m, Basis: basis, RateMicros: rate, Conditions: conditions})
		return nil
	}
	var err error
	switch t.Mode {
	case "per_request", "per_second":
		metric, basis := InvocationCount, int64(1)
		if t.Mode == "per_second" {
			metric, basis = t.DurationMetric, 1000
			if metric == "" {
				metric = RequestedDuration
			}
			if !contains([]string{RequestedDuration, OutputDuration, ProviderDuration}, metric) {
				return v, fmt.Errorf("时长来源须明确")
			}
		}
		if len(t.ResolutionPrices) == 0 {
			err = add("unit", metric, basis, t.UnitPrice, nil)
		} else {
			v.Domains = map[string][]string{"resolution": {}}
			keys := []string{}
			for k := range t.ResolutionPrices {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				v.Domains["resolution"] = append(v.Domains["resolution"], k)
				if err = add("resolution_"+k, metric, basis, t.ResolutionPrices[k], []Condition{{Field: "resolution", Op: "in", Values: []string{k}}}); err != nil {
					break
				}
			}
		}
	case "per_token":
		err = add("input", InputTokens, 1000000, t.InputPrice, nil)
		if err == nil {
			err = add("output", OutputTokens, 1000000, t.OutputPrice, nil)
		}
	default:
		return v, fmt.Errorf("不支持的价格模板")
	}
	if err != nil {
		return v, err
	}
	v.ID = Fingerprint(v)
	return v, Validate(v)
}
func Describe(v Version) Description {
	d := Description{Status: "unpriced", Label: "未定价", VersionID: v.ID, Scope: v.Scope, Legacy: v.Legacy}
	if Validate(v) != nil {
		return d
	}
	free := true
	parts := []string{}
	for _, i := range v.Items {
		free = free && i.RateMicros == 0
		unit, baseUnit := descriptionUnit(i)
		text := "¥" + strings.TrimRight(strings.TrimRight(Yuan(i.RateMicros), "0"), ".") + "/" + unit
		if len(i.Conditions) > 0 {
			conditions := make([]string, 0, len(i.Conditions))
			for _, condition := range i.Conditions {
				conditions = append(conditions, condition.Field+"="+strings.Join(condition.Values, ","))
			}
			text = strings.Join(conditions, "、") + " · " + text
		}
		if i.Step > 1 || i.Minimum > 0 {
			text += "（步长 " + strconv.FormatInt(max(i.Step, 1), 10) + baseUnit + "，最低 " + strconv.FormatInt(i.Minimum, 10) + baseUnit + "）"
		}
		parts = append(parts, text)
	}
	d.Status = "priced"
	d.Label = strings.Join(parts, "；")
	rules := []string{"仅对成功的逻辑模型调用计费，有效工具调用结果也属于成功；技术重试不增加计次"}
	if v.Policy.Success == "legacy_terminal" {
		rules[0] = "兼容历史任务的完成与失败退款口径"
	}
	if v.Policy.StorageFailure == "charge" {
		rules = append(rules, "上游成功后本站保存失败仍计费")
	} else {
		rules = append(rules, "本站保存失败时退款")
	}
	if v.Policy.Auxiliary == "user" {
		rules = append(rules, "用户承担明确列出的辅助调用费用")
	} else {
		rules = append(rules, "内部辅助调用费用由平台承担")
	}
	for _, item := range v.Items {
		switch item.Metric {
		case RequestedDuration:
			rules = append(rules, "时长只取受理时已校验的请求生成时长")
		case OutputDuration:
			rules = append(rules, "时长只取实际输出媒体时长，缺失时待核对")
		case ProviderDuration:
			rules = append(rules, "时长只取适配器明确报告的上游计费时长，缺失时待核对")
		}
		if item.Step > 1 || item.Minimum > 0 {
			_, baseUnit := descriptionUnit(item)
			rules = append(rules, "计量步长 "+strconv.FormatInt(max(item.Step, 1), 10)+baseUnit+"、最低计费量 "+strconv.FormatInt(item.Minimum, 10)+baseUnit+"，按步长向上取整")
		}
	}
	if v.Scope == "retail" && (v.Kind == "image" || v.Kind == "video") && !free {
		for _, item := range v.Items {
			if item.Metric == InputTokens || item.Metric == OutputTokens {
				rules = append(rules, "无法预估用量时，按当前可用余额与明确预算上限中的较小值预留并冻结授权；这不是预计费用，实际按可靠用量结算，未用预留释放")
				break
			}
		}
	}
	rules = append(rules, "预留金额向上取整；实际金额合计后四舍五入至微元（每元1000000微元）")
	d.Detail = strings.Join(rules, "；")
	if free {
		d.Status, d.Label = "free", "免费"
	}
	if v.Scope == "personal_reference" {
		d.Status = "own"
		d.Label = "自有渠道 · 不扣本站余额"
		d.Detail = "个人参考估算：" + strings.Join(parts, "；") + "；" + d.Detail
	} else if v.Scope == "cost" {
		d.Detail = "渠道成本规则估算，需要可靠用量回执；不是上游实际结算金额。" + d.Detail
	}
	return d
}

// 展示完整计价基数，不能把非标准基数误写成每次、每秒或每百万Token。
func descriptionUnit(item Item) (unit, baseUnit string) {
	n := strconv.FormatInt(item.Basis, 10)
	switch item.Metric {
	case InvocationCount:
		if item.Basis == 1 {
			return "次", "次"
		}
		return n + "次", "次"
	case InputTokens, OutputTokens:
		label := "输入"
		if item.Metric == OutputTokens {
			label = "输出"
		}
		if item.Basis == 1000000 {
			return label + "百万 Token", " Token"
		}
		return label + n + " Token", " Token"
	case RequestedDuration, OutputDuration, ProviderDuration:
		source := "按请求生成时长"
		if item.Metric == OutputDuration {
			source = "按输出媒体时长"
		} else if item.Metric == ProviderDuration {
			source = "按上游计费时长"
		}
		if item.Basis == 1000 {
			return "秒（" + source + "）", "毫秒"
		}
		return n + "毫秒（" + source + "）", "毫秒"
	case LegacyReportedCost:
		return n + "微元旧回执金额", "微元"
	}
	return n + " " + item.Metric, ""
}
