package miaowu

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
)

var catalogModelID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 ._-]{0,127}$`)

func seedanceModelID(id string) bool {
	return catalogModelID.MatchString(id) && strings.Contains(strings.ToLower(id), "seedance")
}

type catalogItem struct {
	ID      string          `json:"id"`
	Type    string          `json:"type"`
	Schema  json.RawMessage `json:"request_schema"`
	Pricing json.RawMessage `json:"pricing_display"`
}

// Discover uses the video catalog, not the unrelated OpenAI text-model list.
// It performs only authenticated GETs and never submits a generation request.
func Discover(ctx context.Context, base, key string, resolvers ...netguard.Resolver) ([]contract.CatalogVideoModel, error) {
	s := New(base, key, Models()[0], resolvers...)
	if err := s.ValidateConfig(ctx); err != nil {
		return nil, err
	}
	s.client.Timeout = 30 * time.Second
	defer s.client.CloseIdleConnections()
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	return s.discover(ctx)
}

func (s *service) catalogRequest(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.base+path, nil)
	if err != nil {
		return fmt.Errorf("构造喵呜模型目录请求失败")
	}
	req.Header.Set("Authorization", "Bearer "+s.key)
	resp, err := s.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("读取喵呜模型目录失败，请稍后重试")
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, (4<<20)+1))
	if err != nil || len(data) > 4<<20 {
		return fmt.Errorf("喵呜模型目录响应读取失败或超过限制")
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("喵呜模型目录 HTTP %d：%s", resp.StatusCode, s.safeMessage(errorMessage(data)))
	}
	if json.Unmarshal(data, out) != nil {
		return fmt.Errorf("喵呜模型目录不是有效 JSON")
	}
	return nil
}

func (s *service) discover(ctx context.Context) ([]contract.CatalogVideoModel, error) {
	var envelope struct {
		Data json.RawMessage `json:"data"`
	}
	if err := s.catalogRequest(ctx, "/v1/dream/model_list?type=video", &envelope); err != nil {
		return nil, err
	}
	var items []catalogItem
	if len(envelope.Data) == 0 || envelope.Data[0] != '[' || json.Unmarshal(envelope.Data, &items) != nil || len(items) > 1000 {
		return nil, fmt.Errorf("喵呜视频模型目录结构无效")
	}
	entries := make([]contract.CatalogVideoModel, 0)
	seen := make(map[string]bool)
	for _, item := range items {
		if item.ID == "" || item.Type == "" {
			return nil, fmt.Errorf("喵呜视频模型目录条目缺少型号或类型")
		}
		if !strings.Contains(strings.ToLower(item.ID), "seedance") || item.Type != "video" {
			continue
		}
		if !seedanceModelID(item.ID) || seen[item.ID] {
			return nil, fmt.Errorf("喵呜视频模型目录包含无效或重复型号")
		}
		seen[item.ID] = true
		if len(item.Schema) == 0 || string(item.Schema) == "null" {
			var detail struct {
				Data catalogItem `json:"data"`
			}
			if err := s.catalogRequest(ctx, "/v1/dream/model_schema?model="+url.QueryEscape(item.ID), &detail); err != nil {
				return nil, err
			}
			if detail.Data.ID != item.ID || detail.Data.Type != "video" {
				return nil, fmt.Errorf("喵呜模型参数目录返回了不匹配的型号")
			}
			item = detail.Data
		}
		entry := contract.CatalogVideoModel{Model: item.ID}
		if err := parseCatalogSchema(&entry, item.Schema); err != nil {
			entry.Error = err.Error()
		} else if err := parseCatalogPricing(&entry, item.Pricing); err != nil {
			entry.Error = err.Error()
		}
		entries = append(entries, entry)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Model < entries[j].Model })
	return entries, nil
}

type schema map[string]json.RawMessage

func object(raw json.RawMessage, allowed ...string) (schema, error) {
	var v schema
	if len(raw) == 0 || raw[0] != '{' || json.Unmarshal(raw, &v) != nil {
		return nil, fmt.Errorf("模型参数结构不完整，需人工适配")
	}
	for k := range v {
		if k != "title" && k != "description" && !slices.Contains(allowed, k) {
			return nil, fmt.Errorf("模型参数包含暂不支持的约束，需人工适配")
		}
	}
	return v, nil
}
func schemaString(s schema, field string) string {
	var v string
	_ = json.Unmarshal(s[field], &v)
	return v
}
func schemaInt(s schema, field string, fallback int) (int, error) {
	if _, ok := s[field]; !ok {
		return fallback, nil
	}
	var v int
	if string(s[field]) == "null" || json.Unmarshal(s[field], &v) != nil {
		return 0, fmt.Errorf("模型参数整数约束无效")
	}
	return v, nil
}
func required(s schema, allowed ...string) error {
	if s["required"] == nil {
		return nil
	}
	var names []string
	if string(s["required"]) == "null" || json.Unmarshal(s["required"], &names) != nil {
		return fmt.Errorf("模型必填字段无效")
	}
	for _, name := range names {
		if !slices.Contains(allowed, name) {
			return fmt.Errorf("模型要求暂不支持的必填字段，需人工适配")
		}
	}
	return nil
}
func objectSchema(raw json.RawMessage, root bool) (schema, error) {
	allowed := []string{"type", "properties", "required", "additionalProperties"}
	if root {
		allowed = append(allowed, "$schema", "x-dream-schema-version", "x-dream-pricing")
	}
	s, err := object(raw, allowed...)
	if err != nil {
		return nil, err
	}
	if schemaString(s, "type") != "object" {
		return nil, fmt.Errorf("模型参数不是受支持的对象结构")
	}
	if additional := s["additionalProperties"]; additional != nil && string(additional) != "false" {
		return nil, fmt.Errorf("模型参数结构未限制额外字段，需人工核对")
	}
	return s, nil
}

func parseCatalogSchema(entry *contract.CatalogVideoModel, raw json.RawMessage) error {
	root, err := objectSchema(raw, true)
	if err != nil {
		return err
	}
	if err = required(root, "model", "params"); err != nil {
		return err
	}
	version, err := schemaInt(root, "x-dream-schema-version", 1)
	if err != nil || version != 1 {
		return fmt.Errorf("喵呜模型参数版本暂不支持")
	}
	props, err := object(root["properties"], "model", "params")
	if err != nil {
		return err
	}
	model, err := object(props["model"], "type")
	if err != nil || schemaString(model, "type") != "string" {
		return fmt.Errorf("模型标识参数暂不支持")
	}
	params, err := objectSchema(props["params"], false)
	if err != nil {
		return err
	}
	if err = required(params, "prompt", "seconds", "ratio", "size"); err != nil {
		return err
	}
	p, err := object(params["properties"], "prompt", "seconds", "size", "ratio", "image_urls", "video_urls", "audio_urls")
	if err != nil {
		return err
	}
	prompt, err := object(p["prompt"], "type", "minLength", "maxLength")
	if err != nil || schemaString(prompt, "type") != "string" {
		return fmt.Errorf("提示词参数约束暂不支持")
	}
	promptMin, err := schemaInt(prompt, "minLength", 0)
	if err != nil || promptMin < 0 || promptMin > 1 {
		return fmt.Errorf("提示词最短长度约束暂不支持")
	}
	entry.PromptMax, err = schemaInt(prompt, "maxLength", 0)
	if err != nil || entry.PromptMax < 0 || entry.PromptMax > 1000000 || (prompt["maxLength"] != nil && entry.PromptMax == 0) {
		return fmt.Errorf("提示词最长长度约束无效")
	}
	minSeconds, maxSeconds, durationOptions, err := catalogDurations(p["seconds"])
	if err != nil {
		return err
	}
	resolutions, err := enumStrings(p["size"])
	if err != nil {
		return fmt.Errorf("清晰度参数约束暂不支持")
	}
	ratios, err := enumStrings(p["ratio"])
	if err != nil {
		return fmt.Errorf("画幅参数约束暂不支持")
	}
	images, err := referenceMax(p["image_urls"])
	if err != nil {
		return err
	}
	videos, err := referenceMax(p["video_urls"])
	if err != nil {
		return err
	}
	audios, err := referenceMax(p["audio_urls"])
	if err != nil {
		return err
	}
	m := contract.VideoModeDTO{ID: "text", Name: "文生视频", Workflow: entry.Model, DurationMin: minSeconds, DurationMax: maxSeconds,
		DurationDefault: min(max(5, minSeconds), maxSeconds), DurationOptions: durationOptions, Resolutions: resolutions, AspectRatios: ratios, PromptMax: entry.PromptMax}
	if len(durationOptions) > 0 && !slices.Contains(durationOptions, m.DurationDefault) {
		m.DurationDefault = durationOptions[0]
	}
	entry.Modes = []contract.VideoModeDTO{m}
	if images+videos+audios > 0 {
		m.ID, m.Name, m.ImageMax, m.VideoMax, m.AudioMax = "omni", "参考素材", images, videos, audios
		entry.Modes = append(entry.Modes, m)
	}
	return nil
}

// The catalog publishes either a continuous integer-string range or an exact
// string enum. Never widen an enum into its enclosing min/max interval.
func catalogDurations(raw json.RawMessage) (int, int, []int, error) {
	var fields schema
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return 0, 0, nil, fmt.Errorf("时长参数约束暂不支持")
	}
	if _, enumerated := fields["enum"]; enumerated {
		values, err := enumStrings(raw)
		if err != nil {
			return 0, 0, nil, fmt.Errorf("时长枚举约束暂不支持")
		}
		options := make([]int, 0, len(values))
		for _, value := range values {
			n, err := strconv.Atoi(value)
			if err != nil || n < 1 || n > 600 || strconv.Itoa(n) != value {
				return 0, 0, nil, fmt.Errorf("时长枚举须为 1～600 秒的整数字符串")
			}
			options = append(options, n)
		}
		slices.Sort(options)
		return options[0], options[len(options)-1], options, nil
	}
	seconds, err := object(raw, "type", "pattern", "x-dream-integer-string-min", "x-dream-integer-string-max")
	if err != nil || schemaString(seconds, "type") != "string" || schemaString(seconds, "pattern") != "^[1-9][0-9]*$" {
		return 0, 0, nil, fmt.Errorf("时长参数约束暂不支持")
	}
	minimum, err := schemaInt(seconds, "x-dream-integer-string-min", 0)
	if err != nil {
		return 0, 0, nil, err
	}
	maximum, err := schemaInt(seconds, "x-dream-integer-string-max", 0)
	if err != nil || minimum < 1 || maximum < minimum || maximum > 600 {
		return 0, 0, nil, fmt.Errorf("时长上下限无效或超出支持范围")
	}
	return minimum, maximum, nil, nil
}

func enumStrings(raw json.RawMessage) ([]string, error) {
	s, err := object(raw, "type", "enum")
	if err != nil || schemaString(s, "type") != "string" {
		return nil, fmt.Errorf("不是字符串枚举")
	}
	var values []string
	if json.Unmarshal(s["enum"], &values) != nil || len(values) == 0 || len(values) > 64 {
		return nil, fmt.Errorf("枚举值无效")
	}
	seen := make(map[string]bool)
	for _, v := range values {
		if v == "" || strings.TrimSpace(v) != v || len(v) > 64 || seen[v] {
			return nil, fmt.Errorf("枚举值无效")
		}
		seen[v] = true
	}
	return values, nil
}

func referenceMax(raw json.RawMessage) (int, error) {
	if len(raw) == 0 {
		return 0, nil
	}
	s, err := object(raw, "type", "items", "minItems", "maxItems")
	if err != nil || schemaString(s, "type") != "array" {
		return 0, fmt.Errorf("参考素材参数约束暂不支持")
	}
	items, err := object(s["items"], "type")
	if err != nil || schemaString(items, "type") != "string" {
		return 0, fmt.Errorf("参考素材链接约束暂不支持")
	}
	minItems, err := schemaInt(s, "minItems", 0)
	if err != nil || minItems != 0 {
		return 0, fmt.Errorf("模型要求必填参考素材，需人工适配")
	}
	maxItems, err := schemaInt(s, "maxItems", -1)
	if err != nil || maxItems < 0 || maxItems > 100 {
		return 0, fmt.Errorf("参考素材数量上限无效")
	}
	return maxItems, nil
}

func parseCatalogPricing(entry *contract.CatalogVideoModel, raw json.RawMessage) error {
	var display struct {
		Currency string                     `json:"currency"`
		Groups   map[string]json.RawMessage `json:"groups"`
	}
	if json.Unmarshal(raw, &display) != nil || display.Currency != "CNY" {
		return fmt.Errorf("缺少可识别的人民币上游价格")
	}
	group, err := object(display.Groups["default"], "unit", "rules")
	if err != nil {
		return fmt.Errorf("上游默认分组价格规则暂不支持")
	}
	switch schemaString(group, "unit") {
	case "per_call":
		entry.PricingMode = "per_request"
	case "per_second":
		entry.PricingMode = "per_second"
	default:
		return fmt.Errorf("上游计费单位暂不支持")
	}
	var rules []json.RawMessage
	if json.Unmarshal(group["rules"], &rules) != nil || len(rules) == 0 || len(rules) > 100 {
		return fmt.Errorf("上游价格规则无效")
	}
	prices := make(map[string]string)
	m := entry.Modes[0]
	for _, rawRule := range rules {
		rule, err := object(rawRule, "size", "price", "seconds_max")
		if err != nil {
			return fmt.Errorf("上游价格存在暂不支持的条件，需人工适配")
		}
		size := schemaString(rule, "size")
		if !slices.Contains(m.Resolutions, size) || prices[size] != "" {
			return fmt.Errorf("上游价格清晰度重复或不匹配")
		}
		maxSeconds, err := schemaInt(rule, "seconds_max", m.DurationMax)
		if err != nil || maxSeconds < m.DurationMax {
			return fmt.Errorf("上游存在分段时长价格，需人工适配")
		}
		var value float64
		if string(rule["price"]) == "null" || json.Unmarshal(rule["price"], &value) != nil || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 1000000 {
			return fmt.Errorf("上游价格金额无效")
		}
		price := strings.TrimRight(strings.TrimRight(strconv.FormatFloat(value, 'f', 6, 64), "0"), ".")
		if price == "" {
			price = "0"
		}
		if value > 0 && price == "0" {
			return fmt.Errorf("上游价格精度超出支持范围")
		}
		prices[size] = price
	}
	for _, size := range m.Resolutions {
		if prices[size] == "" {
			return fmt.Errorf("部分清晰度缺少上游价格")
		}
	}
	entry.UnitPrice, entry.ResolutionPrices = prices[m.Resolutions[0]], prices
	return nil
}

func validCatalogModes(entry contract.CatalogVideoModel) bool {
	if entry.PromptMax < 0 || len(entry.Modes) < 1 || len(entry.Modes) > 2 {
		return false
	}
	for i, m := range entry.Modes {
		if m.Workflow != entry.Model || (i == 0 && m.ID != "text") || (i == 1 && m.ID != "omni") || m.PromptMax != entry.PromptMax || m.DurationMin < 1 || m.DurationMax < m.DurationMin || m.DurationMax > 600 || m.DurationDefault < m.DurationMin || m.DurationDefault > m.DurationMax || len(m.Resolutions) == 0 || len(m.AspectRatios) == 0 || m.Seed || m.GenerateAudio || len(m.CameraMovements) > 0 || m.ImageMin != 0 || m.ImageMax < 0 || m.ImageMax > 100 || m.VideoMax < 0 || m.VideoMax > 100 || m.AudioMax < 0 || m.AudioMax > 100 {
			return false
		}
		if len(m.DurationOptions) > 0 {
			if len(m.DurationOptions) > 64 || !slices.Contains(m.DurationOptions, m.DurationDefault) {
				return false
			}
			seen := make(map[int]bool)
			for _, seconds := range m.DurationOptions {
				if seconds < m.DurationMin || seconds > m.DurationMax || seen[seconds] {
					return false
				}
				seen[seconds] = true
			}
		}
		if i == 0 && (m.ImageMax != 0 || m.VideoMax != 0 || m.AudioMax != 0) {
			return false
		}
	}
	return true
}
