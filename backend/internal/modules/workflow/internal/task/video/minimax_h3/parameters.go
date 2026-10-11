package minimaxh3

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"math/big"
	"slices"
	"strings"
	"unicode/utf8"

	"backend/internal/modules/workflow/internal/task/contract"
)

const maxSeed int64 = 999999999999999
const maxReferenceBytes = 5 << 20

// 参数取自 AutoDL 各工作流的 input_rules（2026-09-06）。
// “全模态”在此明确对应多图参考，不宣称该工作流支持视频/音频参考。
func modes() []contract.VideoModeDTO {
	return []contract.VideoModeDTO{
		{ID: "text", Name: "文生视频", Workflow: TextWorkflow, DurationMax: 15, PromptMax: 200000, Resolutions: []string{"480p", "768p"}},
		{ID: "omni", Name: "全模态", Workflow: OmniWorkflow, DurationMax: 10, PromptMax: 500000, ImageMin: 1, ImageMax: 9, Resolutions: []string{"480p", "768p", "1080p"}, Seed: true},
		{ID: "frames", Name: "首尾帧", Workflow: FramesWorkflow, DurationMax: 15, PromptMax: 2000000, ImageMin: 2, ImageMax: 2, Resolutions: []string{"480p", "768p"}},
	}
}

func supportedWorkflow(workflow string) bool {
	return slices.ContainsFunc(modes(), func(m contract.VideoModeDTO) bool { return m.Workflow == workflow })
}

func (s *service) Modes() ([]contract.VideoModeDTO, string) {
	mode, _ := modeFor(s.workflow, "")
	return modes(), mode.ID
}

func modeFor(workflow, id string) (contract.VideoModeDTO, error) {
	for _, mode := range modes() {
		if (id != "" && mode.ID == id) || (id == "" && mode.Workflow == workflow) {
			return mode, nil
		}
	}
	return contract.VideoModeDTO{}, fmt.Errorf("请选择文生视频、全模态或首尾帧模式")
}

// ValidateParams 供运行预检使用，不读取媒体、不请求厂商、不消耗额度。
func (s *service) ValidateParams(ctx context.Context, p contract.VideoParamsDTO) error {
	if err := s.ValidateConfig(ctx); err != nil {
		return err
	}
	mode, err := modeFor(s.workflow, p.Mode)
	if err != nil {
		return err
	}
	return validateParams(mode, p)
}

func validateParams(mode contract.VideoModeDTO, p contract.VideoParamsDTO) error {
	if p.DurationSec < 0 || p.DurationSec > mode.DurationMax {
		return fmt.Errorf("%s时长支持 1～%d 秒，留空默认 5 秒", mode.Name, mode.DurationMax)
	}
	if p.Resolution != "" && !slices.Contains(mode.Resolutions, p.Resolution) {
		return fmt.Errorf("%s分辨率支持 %s", mode.Name, strings.Join(mode.Resolutions, "/"))
	}
	if !slices.Contains([]string{"", "9:16", "16:9", "1:1"}, p.AspectRatio) {
		return fmt.Errorf("H3 仅支持竖屏、横屏或方形")
	}
	if p.Seed != nil && (!mode.Seed || *p.Seed < 1 || *p.Seed > maxSeed) {
		if !mode.Seed {
			return fmt.Errorf("%s工作流未开放随机种子参数", mode.Name)
		}
		return fmt.Errorf("随机种子需为 1～999999999999999 的整数")
	}
	if mode.ID == "frames" && (p.FirstFrameAssetID == "" || p.LastFrameAssetID == "") {
		return fmt.Errorf("请分别指定首帧和尾帧图片")
	}
	return nil
}

func prepareRequest(req contract.VideoRequestDTO, workflows ...string) (submitRequest, error) {
	workflow := TextWorkflow
	if len(workflows) > 0 {
		workflow = workflows[0]
	}
	mode, err := modeFor(workflow, req.Params.Mode)
	if err != nil {
		return submitRequest{}, err
	}
	if err := validateParams(mode, req.Params); err != nil {
		return submitRequest{}, err
	}
	prompt := strings.TrimSpace(req.Prompt)
	if n := utf8.RuneCountInString(prompt); n == 0 || n > mode.PromptMax {
		return submitRequest{}, fmt.Errorf("%s提示词需要 1～%d 个字符", mode.Name, mode.PromptMax)
	}
	if len(req.Audios) > 0 {
		return submitRequest{}, fmt.Errorf("当前 H3 工作流不支持参考音频，请移除音频附件")
	}
	images := req.Images
	if mode.ID == "frames" {
		images = nil
		for _, id := range []string{req.Params.FirstFrameAssetID, req.Params.LastFrameAssetID} {
			index := slices.IndexFunc(req.Images, func(image contract.MediaInputDTO) bool { return image.AssetID == id })
			if index < 0 {
				return submitRequest{}, fmt.Errorf("指定的首帧或尾帧图片不可用，请重新选择")
			}
			images = append(images, req.Images[index])
		}
	}
	if len(images) < mode.ImageMin || len(images) > mode.ImageMax {
		return submitRequest{}, fmt.Errorf("%s需要 %d～%d 张参考图", mode.Name, mode.ImageMin, mode.ImageMax)
	}
	body := submitRequest{Prompt: prompt, Duration: req.Params.DurationSec, Seed: req.Params.Seed}
	if mode.Seed && body.Seed == nil {
		// 不省略 seed：厂商默认是固定值。每次重新生成必须真的取新随机种子。
		value, err := rand.Int(rand.Reader, big.NewInt(maxSeed))
		if err != nil {
			return submitRequest{}, fmt.Errorf("生成随机种子失败: %w", err)
		}
		seed := value.Int64() + 1
		body.Seed = &seed
	}
	res, ratio := req.Params.Resolution, req.Params.AspectRatio
	if res != "" || ratio != "" {
		if res == "" {
			res = "768p"
		}
		switch ratio {
		case "16:9":
			res += "横"
		case "1:1":
			res += "(1:1)"
		default:
			res += "竖"
		}
		body.Resolution = res
	}
	slots := []*string{&body.RefImage0, &body.RefImage1, &body.RefImage2, &body.RefImage3, &body.RefImage4, &body.RefImage5, &body.RefImage6, &body.RefImage7, &body.RefImage8}
	if mode.ID == "frames" {
		slots = []*string{&body.FirstFrame, &body.LastFrame}
	}
	for i, image := range images {
		// 与 AutoDL 官方在线调用一致，使用 data:<mime>;base64 格式。
		mime, err := referenceMIME(image.Data)
		if err != nil {
			return submitRequest{}, fmt.Errorf("参考图 %d: %w", i+1, err)
		}
		*slots[i] = "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(image.Data)
	}
	return body, nil
}
