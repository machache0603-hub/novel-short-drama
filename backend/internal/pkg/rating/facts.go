package rating

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

type factGroup struct {
	attempt string
	metric  string
}

type factSeries struct {
	kind    string
	source  string
	receipt string
	values  map[string]map[int64]Fact
}

func validFactIdentity(value string) bool {
	if value == "" || len(value) > 1024 || strings.TrimSpace(value) != value || !utf8.ValidString(value) {
		return false
	}
	for _, char := range value {
		if unicode.IsControl(char) {
			return false
		}
	}
	return true
}

// Quantities 保留旧入口，但事实必须属于同一任务及逻辑调用。目标尝试为空时只允许推断唯一尝试。
func Quantities(v Version, facts []Fact, attempt string) (map[string]int64, error) {
	if len(facts) == 0 {
		return map[string]int64{}, nil
	}
	operation, invocation := facts[0].OperationID, facts[0].InvocationID
	if attempt == "" {
		attempt = facts[0].AttemptID
		for _, fact := range facts {
			if fact.AttemptID != attempt {
				return nil, fmt.Errorf("未指定有效尝试，不能合并多个渠道尝试的用量")
			}
		}
	}
	return QuantitiesFor(v, facts, operation, invocation, attempt)
}

// QuantitiesFor 对目标身份作严格校验，仅汇总选中的渠道尝试。累计流按版本取最终值，增量按回执身份去重。
func QuantitiesFor(v Version, facts []Fact, operation, invocation, attempt string) (map[string]int64, error) {
	if !validFactIdentity(operation) || !validFactIdentity(invocation) || !validFactIdentity(attempt) {
		return nil, fmt.Errorf("用量任务、逻辑调用或渠道尝试身份无效")
	}
	groups := map[factGroup]*factSeries{}
	for _, fact := range facts {
		if !validFactIdentity(fact.OperationID) || !validFactIdentity(fact.InvocationID) || !validFactIdentity(fact.AttemptID) || !validFactIdentity(fact.ReceiptID) {
			return nil, fmt.Errorf("用量事实身份不完整或无效")
		}
		if fact.OperationID != operation || fact.InvocationID != invocation {
			return nil, fmt.Errorf("用量事实混入其他任务或逻辑调用")
		}
		definition, ok := metric(fact.Metric)
		if !ok || !contains(definition.Sources, fact.Source) || (fact.Source == SourceLegacy || definition.LegacyOnly) && !v.Legacy || fact.Quantity < 0 || fact.Version <= 0 || !contains([]string{"cumulative", "delta"}, fact.Kind) {
			return nil, fmt.Errorf("用量事实来源、版本或数量无效")
		}
		if (fact.Source == SourceRequest || fact.Metric == InvocationCount) && fact.Kind != "cumulative" {
			return nil, fmt.Errorf("请求时长及逻辑调用次数必须使用累计事实")
		}
		if fact.Metric == InvocationCount && fact.Quantity != 1 {
			return nil, fmt.Errorf("一次成功逻辑调用的计次用量必须为1")
		}
		if fact.AttemptID != attempt {
			continue
		}
		key := factGroup{attempt: fact.AttemptID, metric: fact.Metric}
		series, exists := groups[key]
		if !exists {
			series = &factSeries{kind: fact.Kind, source: fact.Source, receipt: fact.ReceiptID, values: map[string]map[int64]Fact{}}
			groups[key] = series
		}
		if series.kind != fact.Kind || series.source != fact.Source {
			return nil, fmt.Errorf("同一用量指标改变事实来源或混用累计与增量值")
		}
		if fact.Kind == "cumulative" && series.receipt != fact.ReceiptID {
			return nil, fmt.Errorf("同一累计用量流的回执身份发生冲突")
		}
		versions := series.values[fact.ReceiptID]
		if versions == nil {
			versions = map[int64]Fact{}
			series.values[fact.ReceiptID] = versions
		}
		if previous, exists := versions[fact.Version]; exists && previous != fact {
			return nil, fmt.Errorf("相同回执版本的用量冲突")
		}
		versions[fact.Version] = fact
	}
	quantities := map[string]int64{}
	for key, series := range groups {
		for _, versions := range series.values {
			ordered := make([]Fact, 0, len(versions))
			for _, fact := range versions {
				ordered = append(ordered, fact)
			}
			sort.Slice(ordered, func(i, j int) bool { return ordered[i].Version < ordered[j].Version })
			for i := 1; i < len(ordered); i++ {
				previous, next := ordered[i-1], ordered[i]
				if next.Quantity < previous.Quantity || previous.Final && (!next.Final || next.Quantity != previous.Quantity) || next.Source == SourceRequest && next.Quantity != previous.Quantity {
					return nil, fmt.Errorf("累计用量回退、已完成回执更改或冻结请求事实变化，需要人工核对")
				}
			}
			latest := ordered[len(ordered)-1]
			if !latest.Final {
				continue
			}
			if latest.Quantity > math.MaxInt64-quantities[key.metric] {
				return nil, fmt.Errorf("用量累计溢出")
			}
			quantities[key.metric] += latest.Quantity
		}
	}
	return quantities, nil
}

func exemptResult(v Version, status string) (Result, bool) {
	if status == "succeeded_storage_failed" && v.Policy.StorageFailure == "refund" || status == "failed" || status == "refunded" {
		result := Result{VersionID: v.ID, Semantics: v.Semantics, Status: "exempt", Lines: []Line{}}
		result.Fingerprint = Fingerprint(result)
		return result, true
	}
	if status != "succeeded" && status != "succeeded_storage_failed" {
		return Result{VersionID: v.ID, Semantics: v.Semantics, Status: "review", Reasons: []string{"execution_outcome_unknown"}}, true
	}
	return Result{}, false
}

func EvaluateFacts(v Version, spec Specification, facts []Fact, attempt, status string) (Result, error) {
	if result, done := exemptResult(v, status); done {
		return result, nil
	}
	quantities, err := Quantities(v, facts, attempt)
	if err != nil {
		return Result{}, err
	}
	return Evaluate(Evaluation{Version: v, Specification: spec, Quantities: quantities})
}

// EvaluateInvocationFacts 要求编排层传入目标调用身份，防止把另一个调用的合法回执用于本次收费。
func EvaluateInvocationFacts(v Version, spec Specification, facts []Fact, operation, invocation, attempt, status string) (Result, error) {
	if result, done := exemptResult(v, status); done {
		return result, nil
	}
	quantities, err := QuantitiesFor(v, facts, operation, invocation, attempt)
	if err != nil {
		return Result{}, err
	}
	return Evaluate(Evaluation{Version: v, Specification: spec, Quantities: quantities})
}
