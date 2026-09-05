// Package preset 锦囊模块:常用预设提示词与角色卡(名字、别名、描述、多形象引用资产库)。
// 角色卡供分镜工作流经 {{角色:名字}} 引用(消费者接口在 workflow 侧定义,main.go 适配注入)。
// 持久化:配置 DATABASE_URL 时存 PostgreSQL(prompt_presets / characters / character_images 表),
// 留空回落 JSON 文件(PRESET_DATA 目录)。错误码 12xxxx。
package preset

import (
	"fmt"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Module 模块门面,模块对外的唯一入口。
type Module struct {
	svc *service
	h   *handler
}

// New 组装 preset 模块。dataDir 为文件回落目录(pool 为 nil 时启用)。
func New(dataDir string, pool *pgxpool.Pool) (*Module, error) {
	var repo Repository
	if pool != nil {
		repo = newPGRepository(pool)
	} else {
		fsRepo, err := newFSRepository(dataDir)
		if err != nil {
			return nil, fmt.Errorf("init preset module: %w", err)
		}
		repo = fsRepo
	}
	svc := newService(repo)
	return &Module{svc: svc, h: &handler{svc: svc}}, nil
}

// Service 暴露给其他模块的能力入口。
func (m *Module) Service() Service { return m.svc }

// RegisterRoutes 注册本模块全部路由(挂在鉴权保护的 mux 上)。
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/presets/prompts", m.h.listPrompts)
	mux.HandleFunc("POST /api/presets/prompts", m.h.createPrompt)
	mux.HandleFunc("PUT /api/presets/prompts/{id}", m.h.updatePrompt)
	mux.HandleFunc("DELETE /api/presets/prompts/{id}", m.h.deletePrompt)
	mux.HandleFunc("GET /api/presets/character-categories", m.h.listCharacterCategories)
	mux.HandleFunc("POST /api/presets/character-categories", m.h.createCharacterCategory)
	mux.HandleFunc("PUT /api/presets/character-categories/{name}", m.h.renameCharacterCategory)
	mux.HandleFunc("DELETE /api/presets/character-categories/{name}", m.h.deleteCharacterCategory)
	mux.HandleFunc("GET /api/presets/characters", m.h.listCharacters)
	mux.HandleFunc("POST /api/presets/characters", m.h.createCharacter)
	mux.HandleFunc("PUT /api/presets/characters/{id}", m.h.updateCharacter)
	mux.HandleFunc("DELETE /api/presets/characters/{id}", m.h.deleteCharacter)
	mux.HandleFunc("PUT /api/presets/characters/{id}/images", m.h.setCharacterImages)
	mux.HandleFunc("PUT /api/presets/characters/{id}/position", m.h.setCharacterPosition)
	mux.HandleFunc("DELETE /api/presets/characters/{id}/position", m.h.clearCharacterPosition)
	mux.HandleFunc("GET /api/presets/relations", m.h.listRelations)
	mux.HandleFunc("POST /api/presets/relations", m.h.upsertRelation)
	mux.HandleFunc("DELETE /api/presets/relations/{id}", m.h.deleteRelation)
	mux.HandleFunc("GET /api/presets/canvas-images", m.h.listCanvasImages)
	mux.HandleFunc("POST /api/presets/canvas-images", m.h.createCanvasImage)
	mux.HandleFunc("PUT /api/presets/canvas-images/{id}/position", m.h.setCanvasImagePosition)
	mux.HandleFunc("DELETE /api/presets/canvas-images/{id}", m.h.deleteCanvasImage)
	mux.HandleFunc("PUT /api/presets/local-assets/rebase", m.h.rebaseLocalAssetRefs)
	mux.HandleFunc("POST /api/presets/character-library/claim-legacy", m.h.claimLegacyScope)
}
