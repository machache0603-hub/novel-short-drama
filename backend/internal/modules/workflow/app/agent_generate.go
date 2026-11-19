package app

import (
	"context"
	"fmt"
	"math/big"
	"strings"

	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

// AgentImage 是随助手一次性请求下发的一张缩略图，由组装层读取本人素材并缩小后传入。
type AgentImage struct {
	Name string
	Mime string
	Data []byte
}

// AgentEstimateDTO 一次性请求的报价上限（只计算，不预留、不写钱包）。
// Known=false 表示该价格方案无法预先确定金额，只能按实际用量结算。
type AgentEstimateDTO struct {
	Known     bool  `json:"known"`
	MaxMicros int64 `json:"maxMicros"`
	Personal  bool  `json:"personal"`
	Free      bool  `json:"free"`
}

func (s *service) agentModelVisible(ctx context.Context, ref string) error {
	visible, err := s.Models(ctx)
	if err != nil {
		return err
	}
	for _, v := range visible {
		if v.Ref == ref {
			return nil
		}
	}
	return ErrModelNotFound
}

func agentSingleTurn(req chat.Request) (string, string, error) {
	if len(req.Messages) != 1 || req.Messages[0].Role != "user" || len(req.Tools) > 0 {
		return "", "", fmt.Errorf("一次性请求只能包含一条用户消息")
	}
	return req.System, req.Messages[0].Content, nil
}

func agentImageInputs(images []AgentImage) []imageInput {
	out := make([]imageInput, 0, len(images))
	for _, item := range images {
		out = append(out, imageInput{Name: item.Name, Mime: item.Mime, Data: item.Data})
	}
	return out
}

// AgentEstimate 按与实际预留相同的报价实现估算一次性请求的最高费用；本人模型不经过本站钱包。
func (m *Module) AgentEstimate(ctx context.Context, ref string, req chat.Request, images int) (AgentEstimateDTO, error) {
	s := m.svc
	if err := s.agentModelVisible(ctx, ref); err != nil {
		return AgentEstimateDTO{}, err
	}
	instruction, input, err := agentSingleTurn(req)
	if err != nil {
		return AgentEstimateDTO{}, err
	}
	if strings.HasPrefix(ref, "user:") {
		return AgentEstimateDTO{Known: true, Personal: true}, nil
	}
	// 与实际调用相同，先冻结分组售价快照再报价；受理只计数，报价后立即释放。
	admission, err := s.admitRouteRef(ctx, "text", ref)
	if err != nil {
		return AgentEstimateDTO{}, err
	}
	if admission != nil {
		defer admission.release()
		ctx = withAdmission(ctx, admission)
	}
	placeholders := make([]imageInput, images)
	_, _, quote, err := (billedText{s: s, provider: s.rawProviderFor(ctx, ref), ref: ref}).quote(ctx, "estimate_"+randHex(8), ai.InputTokenBudget(instruction, input, placeholders))
	if err != nil {
		return AgentEstimateDTO{}, err
	}
	if quote.Billing != nil && quote.Billing.Payer == "platform" || zeroTextPrice(quote.EstimatedCost) {
		return AgentEstimateDTO{Known: true, Free: true}, nil
	}
	value, ok := new(big.Rat).SetString(quote.EstimatedCost)
	if !ok {
		return AgentEstimateDTO{}, nil
	}
	value.Mul(value, big.NewRat(1000000, 1))
	return AgentEstimateDTO{Known: true, MaxMicros: new(big.Int).Quo(value.Num(), value.Denom()).Int64()}, nil
}

// AgentGenerate 助手的一次性非流式调用（如参考图 AI 匹配）：与 AgentStream 相同的可见性校验、路由受理、
// 使用记录与钱包预留/结算；可附带缩略图，模型未开启图片输入时拒绝且不发送请求。
func (m *Module) AgentGenerate(ctx context.Context, ref, title string, req chat.Request, images []AgentImage, ceiling int64) (result chat.Result, err error) {
	s := m.svc
	if err = s.agentModelVisible(ctx, ref); err != nil {
		return result, err
	}
	instruction, input, err := agentSingleTurn(req)
	if err != nil {
		return result, err
	}
	admission, err := s.admitRouteRef(ctx, "text", ref)
	if err != nil {
		return result, err
	}
	if admission != nil {
		defer admission.release()
		ctx = withAdmission(ctx, admission)
		if len(admission.targets) > 0 && admission.targets[0].Price != nil && admission.targets[0].Price.Plan != nil {
			snapshot := *admission.targets[0].Price.Plan
			result.PriceSnapshot = &snapshot
			ctx = rating.WithSnapshot(ctx, snapshot)
		}
	}
	personal := strings.HasPrefix(ref, "user:")
	trace, err := s.beginUsage(ctx, "agent", title, ref, "", "", "")
	if err != nil {
		return result, err
	}
	ctx = withUsage(ctx, trace)
	if trace != nil {
		result.UsageID = trace.r.ID
	}
	trace.running()
	defer func() { trace.finish(usageOutcome(err), nil, nil, !personal) }()
	ctx = chat.WithCostCeiling(ctx, ceiling)
	ctx = meter.WithObserver(ctx, func(u meter.Usage) error {
		// 与对话相同：已结算取实际费用；未结算（待核对）取本笔预留报价并标记 Pending。
		value := u.ActualCost
		result.Pending = !u.Settled
		if !u.Settled {
			value = u.EstimatedCost
		}
		if v, ok := new(big.Rat).SetString(value); ok {
			v.Mul(v, big.NewRat(1000000, 1))
			result.CostMicros = new(big.Int).Quo(v.Num(), v.Denom()).Int64()
		}
		trace.receipt(u)
		return nil
	})
	provider := s.providerFor(ctx, ref)
	var text string
	if len(images) > 0 {
		vision, ok := provider.(visionCapable)
		if !ok {
			return result, fmt.Errorf("此模型不支持图片输入")
		}
		text, _, err = vision.GenerateWithImages(ctx, instruction, input, agentImageInputs(images))
	} else {
		text, _, err = provider.Generate(ctx, instruction, input)
	}
	if personal {
		result.CostMicros, result.Pending = 0, false
	}
	result.Message = chat.Message{Role: "assistant", Content: text}
	return result, err
}
