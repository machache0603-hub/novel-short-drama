package providers

import (
	aicontract "backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/modules/workflow/providers/pricing"
	"context"
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/jackc/pgx/v5/pgxpool"
)

// ManagedTextProvider is an administrator-managed OpenAI-compatible text
// provider. The API key is persisted server-side and is never returned to the
// browser; the workflow application masks it for admin responses.
type ManagedTextProvider struct {
	ID      string                   `json:"id"`
	Name    string                   `json:"name"`
	Base    string                   `json:"base"`
	Key     string                   `json:"key,omitempty"`
	Models  []string                 `json:"models"`
	Enabled bool                     `json:"enabled"`
	Prices  map[string]pricing.Price `json:"prices,omitempty"`
	// Settings 是服务商默认的模型系列、接口协议与网关预设；ModelSettings 按型号覆盖（含能力与思考参数）。
	// 均为可选：旧配置没有这些字段时保持原有按地址推断的调用方式。
	Settings               aicontract.Settings                     `json:"settings,omitempty"`
	ModelSettings          map[string]aicontract.Settings          `json:"modelSettings,omitempty"`
	ExecutionSettings      aicontract.ExecutionSettings            `json:"executionSettings,omitempty"`
	ModelExecutionSettings map[string]aicontract.ExecutionSettings `json:"modelExecutionSettings,omitempty"`
}

// EffectiveSettings 返回某型号生效的配置：服务商默认 + 型号覆盖。
func (p ManagedTextProvider) EffectiveSettings(model string) aicontract.Settings {
	return p.Settings.Merge(p.ModelSettings[model])
}

// EffectiveExecutionSettings 的旧字段回读仅用于兼容；新界面单独持久化执行设置。
func (p ManagedTextProvider) EffectiveExecutionSettings(model string) aicontract.ExecutionSettings {
	s := aicontract.ExecutionSettings{}
	if price, ok := p.Prices[model]; ok {
		s = aicontract.ExecutionSettings{MaxOutputTokens: price.MaxOutputTokens, OutputTokenParameter: price.OutputTokenParameter, SupportsTools: price.SupportsTools}
	}
	return s.Merge(p.ExecutionSettings).Merge(p.ModelExecutionSettings[model])
}

// TextProviderStore persists administrator-managed text providers.
type TextProviderStore struct {
	Path string
	Pool *pgxpool.Pool
}

func (s *TextProviderStore) Load(ctx context.Context) ([]ManagedTextProvider, error) {
	out := []ManagedTextProvider{}
	if s.Pool != nil {
		rows, err := s.Pool.Query(ctx, "SELECT config FROM platform_text_providers ORDER BY id")
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var data []byte
			var p ManagedTextProvider
			if err := rows.Scan(&data); err != nil {
				return nil, err
			}
			if err := json.Unmarshal(data, &p); err != nil {
				return nil, err
			}
			out = append(out, p)
		}
		return out, rows.Err()
	}
	data, err := os.ReadFile(s.Path)
	if os.IsNotExist(err) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *TextProviderStore) Save(ctx context.Context, items []ManagedTextProvider) error {
	if s.Pool != nil {
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err := tx.Exec(ctx, "DELETE FROM platform_text_providers"); err != nil {
			return err
		}
		for _, p := range items {
			data, err := json.Marshal(p)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, "INSERT INTO platform_text_providers(id,config) VALUES($1,$2)", p.ID, data); err != nil {
				return err
			}
		}
		return tx.Commit(ctx)
	}
	data, err := json.Marshal(items)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.Path), ".text-providers-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.Path)
}
