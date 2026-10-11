package preset

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

// fsRepository 文件回落实现:未配置 DATABASE_URL 时,全部数据存 dataDir/presets.json。
// 数据量小,整文件读写 + 互斥即可。
type fsRepository struct {
	mu   sync.Mutex
	path string
	data fsData
}

type fsData struct {
	NextID       int64                     `json:"nextId"`
	Prompts      []promptEntity            `json:"prompts"`
	Characters   []characterEntity         `json:"characters"`
	Categories   []characterCategoryEntity `json:"characterCategories,omitempty"`
	Images       []characterImageEntity    `json:"images"`
	Relations    []characterRelationEntity `json:"relations,omitempty"`
	CanvasImages []canvasImageEntity       `json:"canvasImages,omitempty"`
}

func newFSRepository(dataDir string) (*fsRepository, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create preset data dir: %w", err)
	}
	r := &fsRepository{path: filepath.Join(dataDir, "presets.json"), data: fsData{NextID: 1}}
	raw, err := os.ReadFile(r.path)
	if err != nil {
		if os.IsNotExist(err) {
			return r, nil
		}
		return nil, fmt.Errorf("read presets file: %w", err)
	}
	if err := json.Unmarshal(raw, &r.data); err != nil {
		return nil, fmt.Errorf("parse presets file: %w", err)
	}
	if r.data.NextID < 1 {
		r.data.NextID = 1
	}
	// 兼容旧版单段附表字段:迁移为一条附加提示词
	for i := range r.data.Prompts {
		p := &r.data.Prompts[i]
		if p.LegacyExtra != "" && len(p.Extras) == 0 {
			p.Extras = []promptExtra{{Title: "替换词表", Body: p.LegacyExtra}}
		}
		p.LegacyExtra = ""
	}
	return r, nil
}

// save 原子落盘:先写临时文件再重命名。调用方须持有 r.mu。
func (r *fsRepository) save() error {
	raw, err := json.MarshalIndent(r.data, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal presets: %w", err)
	}
	tmp := r.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return fmt.Errorf("write presets tmp: %w", err)
	}
	if err := os.Rename(tmp, r.path); err != nil {
		return fmt.Errorf("rename presets file: %w", err)
	}
	return nil
}

/* ---------- 提示词 ---------- */

func (r *fsRepository) ListPrompts(_ context.Context, userID int64) ([]promptEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []promptEntity{}
	for _, p := range r.data.Prompts {
		if p.UserID == userID {
			out = append(out, p)
		}
	}
	return out, nil
}

func (r *fsRepository) GetPrompt(_ context.Context, userID, id int64) (promptEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, p := range r.data.Prompts {
		if p.UserID == userID && p.ID == id {
			return p, nil
		}
	}
	return promptEntity{}, ErrPromptNotFound
}

func (r *fsRepository) CreatePrompt(_ context.Context, p promptEntity) (promptEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	p.ID = r.data.NextID
	r.data.NextID++
	r.data.Prompts = append(r.data.Prompts, p)
	return p, r.save()
}

func (r *fsRepository) UpdatePrompt(_ context.Context, p promptEntity) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Prompts {
		if r.data.Prompts[i].ID == p.ID && r.data.Prompts[i].UserID == p.UserID {
			r.data.Prompts[i] = p
			return r.save()
		}
	}
	return ErrPromptNotFound
}

func (r *fsRepository) DeletePrompt(_ context.Context, userID, id int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Prompts {
		if r.data.Prompts[i].ID == id && r.data.Prompts[i].UserID == userID {
			r.data.Prompts = append(r.data.Prompts[:i], r.data.Prompts[i+1:]...)
			return r.save()
		}
	}
	return ErrPromptNotFound
}

/* ---------- 角色卡 ---------- */

func (r *fsRepository) imagesOf(characterID int64) []characterImageEntity {
	out := []characterImageEntity{}
	for _, im := range r.data.Images {
		if im.CharacterID == characterID {
			out = append(out, im)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SortOrder < out[j].SortOrder })
	return out
}

func (r *fsRepository) ListCharacters(_ context.Context, userID int64, libraryScope *string) ([]characterEntity, map[int64][]characterImageEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []characterEntity{}
	images := map[int64][]characterImageEntity{}
	for _, c := range r.data.Characters {
		if c.UserID != userID || (libraryScope != nil && c.LibraryScope != *libraryScope) {
			continue
		}
		out = append(out, c)
		images[c.ID] = r.imagesOf(c.ID)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].SortOrder != out[j].SortOrder {
			return out[i].SortOrder < out[j].SortOrder
		}
		return out[i].ID < out[j].ID
	})
	return out, images, nil
}

func (r *fsRepository) GetCharacter(_ context.Context, userID, id int64) (characterEntity, []characterImageEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, c := range r.data.Characters {
		if c.UserID == userID && c.ID == id {
			return c, r.imagesOf(id), nil
		}
	}
	return characterEntity{}, nil, ErrCharacterNotFound
}

func (r *fsRepository) CreateCharacter(_ context.Context, c characterEntity) (characterEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	c.ID = r.data.NextID
	r.data.NextID++
	r.data.Characters = append(r.data.Characters, c)
	return c, r.save()
}

func (r *fsRepository) UpdateCharacter(_ context.Context, c characterEntity) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Characters {
		if r.data.Characters[i].ID == c.ID && r.data.Characters[i].UserID == c.UserID {
			r.data.Characters[i] = c
			return r.save()
		}
	}
	return ErrCharacterNotFound
}

func (r *fsRepository) ListCharacterCategories(_ context.Context, userID int64, libraryScope string) ([]characterCategoryEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []characterCategoryEntity{}
	for _, item := range r.data.Categories {
		if item.UserID == userID && (libraryScope == "*" || item.LibraryScope == libraryScope) {
			out = append(out, item)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].CreatedAt.Before(out[j].CreatedAt)
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func (r *fsRepository) CreateCharacterCategory(_ context.Context, item characterCategoryEntity) (characterCategoryEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, existing := range r.data.Categories {
		if existing.UserID == item.UserID && existing.LibraryScope == item.LibraryScope && existing.Name == item.Name {
			return existing, nil
		}
	}
	item.ID = r.data.NextID
	r.data.NextID++
	r.data.Categories = append(r.data.Categories, item)
	return item, r.save()
}

func (r *fsRepository) RenameCharacterCategory(_ context.Context, userID int64, libraryScope, from, to string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	index := -1
	for i, item := range r.data.Categories {
		if item.UserID != userID || item.LibraryScope != libraryScope {
			continue
		}
		if item.Name == to {
			return ErrCategoryTaken
		}
		if item.Name == from {
			index = i
		}
	}
	if index < 0 {
		return ErrCategoryNotFound
	}
	r.data.Categories[index].Name = to
	for i := range r.data.Characters {
		if r.data.Characters[i].UserID == userID && r.data.Characters[i].LibraryScope == libraryScope && r.data.Characters[i].Collection == from {
			r.data.Characters[i].Collection = to
		}
	}
	for i := range r.data.CanvasImages {
		if r.data.CanvasImages[i].UserID == userID && r.data.CanvasImages[i].LibraryScope == libraryScope && r.data.CanvasImages[i].Collection == from {
			r.data.CanvasImages[i].Collection = to
		}
	}
	return r.save()
}

func (r *fsRepository) DeleteCharacterCategory(_ context.Context, userID int64, libraryScope, name string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	index := -1
	for i, item := range r.data.Categories {
		if item.UserID == userID && item.LibraryScope == libraryScope && item.Name == name {
			index = i
			break
		}
	}
	if index < 0 {
		return ErrCategoryNotFound
	}
	r.data.Categories = append(r.data.Categories[:index], r.data.Categories[index+1:]...)
	for i := range r.data.Characters {
		if r.data.Characters[i].UserID == userID && r.data.Characters[i].LibraryScope == libraryScope && r.data.Characters[i].Collection == name {
			r.data.Characters[i].Collection = ""
		}
	}
	for i := range r.data.CanvasImages {
		if r.data.CanvasImages[i].UserID == userID && r.data.CanvasImages[i].LibraryScope == libraryScope && r.data.CanvasImages[i].Collection == name {
			r.data.CanvasImages[i].Collection = ""
		}
	}
	return r.save()
}

func (r *fsRepository) DeleteCharacter(_ context.Context, userID, id int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Characters {
		if r.data.Characters[i].ID == id && r.data.Characters[i].UserID == userID {
			r.data.Characters = append(r.data.Characters[:i], r.data.Characters[i+1:]...)
			kept := r.data.Images[:0]
			for _, im := range r.data.Images {
				if im.CharacterID != id {
					kept = append(kept, im)
				}
			}
			r.data.Images = kept
			// 该角色的关系一并清理
			keptRels := r.data.Relations[:0]
			for _, rel := range r.data.Relations {
				if rel.AID != id && rel.BID != id {
					keptRels = append(keptRels, rel)
				}
			}
			r.data.Relations = keptRels
			return r.save()
		}
	}
	return ErrCharacterNotFound
}

func (r *fsRepository) SetCharacterImages(_ context.Context, userID, characterID int64, images []characterImageEntity) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	found := false
	for _, c := range r.data.Characters {
		if c.ID == characterID && c.UserID == userID {
			found = true
			break
		}
	}
	if !found {
		return ErrCharacterNotFound
	}
	kept := r.data.Images[:0]
	for _, im := range r.data.Images {
		if im.CharacterID != characterID {
			kept = append(kept, im)
		}
	}
	r.data.Images = append(kept, images...)
	return r.save()
}

func (r *fsRepository) SetCharacterPos(_ context.Context, userID, id int64, x, y int) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Characters {
		if r.data.Characters[i].ID == id && r.data.Characters[i].UserID == userID {
			r.data.Characters[i].RelX, r.data.Characters[i].RelY = &x, &y
			return r.save()
		}
	}
	return ErrCharacterNotFound
}

func (r *fsRepository) ClearCharacterPos(_ context.Context, userID, id int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Characters {
		if r.data.Characters[i].ID == id && r.data.Characters[i].UserID == userID {
			r.data.Characters[i].RelX, r.data.Characters[i].RelY = nil, nil
			return r.save()
		}
	}
	return ErrCharacterNotFound
}

/* ---------- 画布参考图 ---------- */

func (r *fsRepository) ListCanvasImages(_ context.Context, userID int64, libraryScope string) ([]canvasImageEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []canvasImageEntity{}
	for _, e := range r.data.CanvasImages {
		if e.UserID == userID && (libraryScope == "*" || e.LibraryScope == libraryScope) {
			out = append(out, e)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (r *fsRepository) CreateCanvasImage(_ context.Context, e canvasImageEntity) (canvasImageEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	e.ID = r.data.NextID
	r.data.NextID++
	r.data.CanvasImages = append(r.data.CanvasImages, e)
	return e, r.save()
}

func (r *fsRepository) SetCanvasImagePos(_ context.Context, userID, id int64, x, y int) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.CanvasImages {
		if r.data.CanvasImages[i].ID == id && r.data.CanvasImages[i].UserID == userID {
			r.data.CanvasImages[i].X, r.data.CanvasImages[i].Y = x, y
			return r.save()
		}
	}
	return ErrCanvasImageNotFound
}

func (r *fsRepository) DeleteCanvasImage(_ context.Context, userID, id int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.CanvasImages {
		if r.data.CanvasImages[i].ID == id && r.data.CanvasImages[i].UserID == userID {
			r.data.CanvasImages = append(r.data.CanvasImages[:i], r.data.CanvasImages[i+1:]...)
			return r.save()
		}
	}
	return ErrCanvasImageNotFound
}

func rebaseLocalAssetID(assetID, fromAssetID, toAssetID string) string {
	if assetID == fromAssetID {
		return toAssetID
	}
	if strings.HasPrefix(assetID, fromAssetID+"/") {
		return toAssetID + strings.TrimPrefix(assetID, fromAssetID)
	}
	return assetID
}

func (r *fsRepository) RebaseLocalAssetRefs(_ context.Context, userID int64, libraryScope, fromAssetID, toAssetID string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	characterIDs := map[int64]bool{}
	for _, character := range r.data.Characters {
		if character.UserID == userID && character.LibraryScope == libraryScope {
			characterIDs[character.ID] = true
		}
	}
	for i := range r.data.Images {
		if characterIDs[r.data.Images[i].CharacterID] {
			r.data.Images[i].AssetID = rebaseLocalAssetID(r.data.Images[i].AssetID, fromAssetID, toAssetID)
		}
	}
	for i := range r.data.CanvasImages {
		item := &r.data.CanvasImages[i]
		if item.UserID == userID && item.LibraryScope == libraryScope {
			item.AssetID = rebaseLocalAssetID(item.AssetID, fromAssetID, toAssetID)
		}
	}
	return r.save()
}

/* ---------- 角色关系 ---------- */

func (r *fsRepository) ListRelations(_ context.Context, userID int64, libraryScope *string) ([]characterRelationEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []characterRelationEntity{}
	for _, rel := range r.data.Relations {
		if rel.UserID == userID && (libraryScope == nil || rel.LibraryScope == *libraryScope) {
			out = append(out, rel)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (r *fsRepository) UpsertRelation(_ context.Context, rel characterRelationEntity) (characterRelationEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Relations {
		ex := &r.data.Relations[i]
		if ex.UserID == rel.UserID && ex.AID == rel.AID && ex.BID == rel.BID {
			ex.LibraryScope, ex.LabelAB, ex.LabelBA, ex.UpdatedAt = rel.LibraryScope, rel.LabelAB, rel.LabelBA, rel.UpdatedAt
			return *ex, r.save()
		}
	}
	rel.ID = r.data.NextID
	r.data.NextID++
	r.data.Relations = append(r.data.Relations, rel)
	return rel, r.save()
}

func (r *fsRepository) DeleteRelation(_ context.Context, userID, id int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Relations {
		if r.data.Relations[i].ID == id && r.data.Relations[i].UserID == userID {
			r.data.Relations = append(r.data.Relations[:i], r.data.Relations[i+1:]...)
			return r.save()
		}
	}
	return ErrRelationNotFound
}

func (r *fsRepository) ClaimLegacyScope(_ context.Context, userID int64, libraryScope string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Characters {
		if r.data.Characters[i].UserID == userID && r.data.Characters[i].LibraryScope == "" {
			r.data.Characters[i].LibraryScope = libraryScope
		}
	}
	// 目标作用域已有同名分类时，不再保留待迁移的重复分类。
	existing := map[string]bool{}
	for _, item := range r.data.Categories {
		if item.UserID == userID && item.LibraryScope == libraryScope {
			existing[item.Name] = true
		}
	}
	categories := r.data.Categories[:0]
	for i := range r.data.Categories {
		item := r.data.Categories[i]
		if item.UserID == userID && item.LibraryScope == "" {
			if existing[item.Name] {
				continue
			}
			item.LibraryScope = libraryScope
			existing[item.Name] = true
		}
		categories = append(categories, item)
	}
	r.data.Categories = categories
	for i := range r.data.Relations {
		if r.data.Relations[i].UserID == userID && r.data.Relations[i].LibraryScope == "" {
			r.data.Relations[i].LibraryScope = libraryScope
		}
	}
	for i := range r.data.CanvasImages {
		if r.data.CanvasImages[i].UserID == userID && r.data.CanvasImages[i].LibraryScope == "" {
			r.data.CanvasImages[i].LibraryScope = libraryScope
		}
	}
	return r.save()
}
