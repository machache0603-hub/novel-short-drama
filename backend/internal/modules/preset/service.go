package preset

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"backend/internal/pkg/ctxutil"
)

// 内容长度与数量上限。
const (
	maxTitleLen      = 100
	maxCategoryLen   = 24
	maxExtras        = 20
	maxExtraTitle    = 40
	maxExtraNote     = 120
	maxExtraBody     = 4000
	maxNameLen       = 40
	maxCollectionLen = 40
	maxAliasLen      = 24
	maxAliases       = 8
	maxNoteLen       = 60
	maxImages        = 12
	maxRelLabelLen   = 24
	maxLibraryScope  = 128
)

// Repository 持久化接口,定义在使用方,由文件与 PostgreSQL 两个实现满足。
type Repository interface {
	ListPrompts(ctx context.Context, userID int64) ([]promptEntity, error)
	GetPrompt(ctx context.Context, userID, id int64) (promptEntity, error)
	CreatePrompt(ctx context.Context, p promptEntity) (promptEntity, error)
	UpdatePrompt(ctx context.Context, p promptEntity) error
	DeletePrompt(ctx context.Context, userID, id int64) error

	ListCharacters(ctx context.Context, userID int64, libraryScope *string) ([]characterEntity, map[int64][]characterImageEntity, error)
	GetCharacter(ctx context.Context, userID, id int64) (characterEntity, []characterImageEntity, error)
	CreateCharacter(ctx context.Context, c characterEntity) (characterEntity, error)
	UpdateCharacter(ctx context.Context, c characterEntity) error
	DeleteCharacter(ctx context.Context, userID, id int64) error
	ListCharacterCategories(ctx context.Context, userID int64, libraryScope string) ([]characterCategoryEntity, error)
	CreateCharacterCategory(ctx context.Context, category characterCategoryEntity) (characterCategoryEntity, error)
	RenameCharacterCategory(ctx context.Context, userID int64, libraryScope, from, to string) error
	DeleteCharacterCategory(ctx context.Context, userID int64, libraryScope, name string) error
	SetCharacterImages(ctx context.Context, userID, characterID int64, images []characterImageEntity) error
	SetCharacterPos(ctx context.Context, userID, id int64, x, y int) error
	ClearCharacterPos(ctx context.Context, userID, id int64) error

	ListRelations(ctx context.Context, userID int64, libraryScope *string) ([]characterRelationEntity, error)
	UpsertRelation(ctx context.Context, rel characterRelationEntity) (characterRelationEntity, error)
	DeleteRelation(ctx context.Context, userID, id int64) error

	ListCanvasImages(ctx context.Context, userID int64, libraryScope string) ([]canvasImageEntity, error)
	CreateCanvasImage(ctx context.Context, e canvasImageEntity) (canvasImageEntity, error)
	SetCanvasImagePos(ctx context.Context, userID, id int64, x, y int) error
	DeleteCanvasImage(ctx context.Context, userID, id int64) error
	RebaseLocalAssetRefs(ctx context.Context, userID int64, libraryScope, fromAssetID, toAssetID string) error
	ClaimLegacyScope(ctx context.Context, userID int64, libraryScope string) error
}

// Service 锦囊模块对外能力:预设提示词 + 角色卡。
type Service interface {
	ListPrompts(ctx context.Context, category, q string) ([]PromptDTO, error)
	CreatePrompt(ctx context.Context, req PromptReq) (PromptDTO, error)
	UpdatePrompt(ctx context.Context, id int64, req PromptReq) (PromptDTO, error)
	DeletePrompt(ctx context.Context, id int64) error

	ListCharacters(ctx context.Context, libraryScope *string) ([]CharacterDTO, error)
	ListCharacterCategories(ctx context.Context, libraryScope string) ([]CharacterCategoryDTO, error)
	CreateCharacterCategory(ctx context.Context, libraryScope string, req CharacterCategoryReq) (CharacterCategoryDTO, error)
	RenameCharacterCategory(ctx context.Context, libraryScope, name string, req CharacterCategoryReq) (CharacterCategoryDTO, error)
	DeleteCharacterCategory(ctx context.Context, libraryScope, name string) error
	CreateCharacter(ctx context.Context, libraryScope string, req CharacterReq) (CharacterDTO, error)
	UpdateCharacter(ctx context.Context, id int64, req CharacterReq) (CharacterDTO, error)
	DeleteCharacter(ctx context.Context, id int64) error
	SetCharacterImages(ctx context.Context, id int64, images []CharacterImageDTO) (CharacterDTO, error)
	SetCharacterPosition(ctx context.Context, id int64, req PositionReq) error
	ClearCharacterPosition(ctx context.Context, id int64) error

	ListRelations(ctx context.Context, libraryScope *string) ([]RelationDTO, error)
	UpsertRelation(ctx context.Context, libraryScope string, req RelationReq) (RelationDTO, error)
	DeleteRelation(ctx context.Context, id int64) error

	ListCanvasImages(ctx context.Context, libraryScope string) ([]CanvasImageDTO, error)
	CreateCanvasImage(ctx context.Context, libraryScope string, req CanvasImageReq) (CanvasImageDTO, error)
	SetCanvasImagePosition(ctx context.Context, id int64, req PositionReq) error
	DeleteCanvasImage(ctx context.Context, id int64) error
	RebaseLocalAssetRefs(ctx context.Context, libraryScope string, req RebaseLocalAssetRefsReq) error
	ClaimLegacyScope(ctx context.Context, libraryScope string) error

	// CharacterCard 按名字或别名取角色卡摘要,供工作流 {{角色:名字}} 引用展开。
	CharacterCard(ctx context.Context, name string) (CharacterCardDTO, error)
}

type service struct {
	repo Repository
}

func newService(repo Repository) *service { return &service{repo: repo} }

func presetUser(ctx context.Context) (ctxutil.User, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID <= 0 {
		return ctxutil.User{}, ErrUnauthorized
	}
	return u, nil
}

/* ---------- 提示词 ---------- */

func promptDTO(p promptEntity) PromptDTO {
	extras := make([]PromptExtraDTO, 0, len(p.Extras))
	for _, e := range p.Extras {
		extras = append(extras, PromptExtraDTO{Title: e.Title, Note: e.Note, Body: e.Body})
	}
	return PromptDTO{
		ID: p.ID, Title: p.Title, Category: p.Category, Body: p.Body, Extras: extras,
		UseCount: p.UseCount, UpdatedAt: p.UpdatedAt.Format(time.RFC3339),
	}
}

// promptExtrasOf 校验并转换附加提示词列表:全空的条目丢弃,数量与长度受限。
func promptExtrasOf(in []PromptExtraDTO) ([]promptExtra, error) {
	out := make([]promptExtra, 0, len(in))
	for _, e := range in {
		title, note := strings.TrimSpace(e.Title), strings.TrimSpace(e.Note)
		if title == "" && note == "" && strings.TrimSpace(e.Body) == "" {
			continue
		}
		if utf8.RuneCountInString(title) > maxExtraTitle ||
			utf8.RuneCountInString(note) > maxExtraNote ||
			utf8.RuneCountInString(e.Body) > maxExtraBody {
			return nil, ErrTooLong
		}
		out = append(out, promptExtra{Title: title, Note: note, Body: e.Body})
	}
	if len(out) > maxExtras {
		return nil, ErrTooLong
	}
	return out, nil
}

func validatePrompt(req *PromptReq) error {
	req.Title = strings.TrimSpace(req.Title)
	req.Category = strings.TrimSpace(req.Category)
	if req.Title == "" {
		return ErrEmptyTitle
	}
	if utf8.RuneCountInString(req.Title) > maxTitleLen ||
		utf8.RuneCountInString(req.Category) > maxCategoryLen {
		return ErrTooLong
	}
	return nil
}

func (s *service) ListPrompts(ctx context.Context, category, q string) ([]PromptDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return nil, err
	}
	items, err := s.repo.ListPrompts(ctx, u.ID)
	if err != nil {
		return nil, fmt.Errorf("list prompts: %w", err)
	}
	q = strings.ToLower(strings.TrimSpace(q))
	out := []PromptDTO{}
	for _, p := range items {
		if category != "" && p.Category != category {
			continue
		}
		if q != "" && !strings.Contains(strings.ToLower(p.Title), q) && !strings.Contains(strings.ToLower(p.Body), q) {
			continue
		}
		out = append(out, promptDTO(p))
	}
	// 最近更新在前,展示层再按「最近使用」二次排序
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
	return out, nil
}

func (s *service) CreatePrompt(ctx context.Context, req PromptReq) (PromptDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return PromptDTO{}, err
	}
	if err := validatePrompt(&req); err != nil {
		return PromptDTO{}, err
	}
	extras, err := promptExtrasOf(req.Extras)
	if err != nil {
		return PromptDTO{}, err
	}
	now := time.Now()
	p, err := s.repo.CreatePrompt(ctx, promptEntity{
		UserID: u.ID, Title: req.Title, Category: req.Category, Body: req.Body, Extras: extras,
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		return PromptDTO{}, fmt.Errorf("create prompt: %w", err)
	}
	return promptDTO(p), nil
}

func (s *service) UpdatePrompt(ctx context.Context, id int64, req PromptReq) (PromptDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return PromptDTO{}, err
	}
	p, err := s.repo.GetPrompt(ctx, u.ID, id)
	if err != nil {
		return PromptDTO{}, err
	}
	if req.Action == "use" {
		// 记一次使用:不动内容与 UpdatedAt,避免打乱「最近更新」排序
		p.UseCount++
	} else {
		if err := validatePrompt(&req); err != nil {
			return PromptDTO{}, err
		}
		extras, err := promptExtrasOf(req.Extras)
		if err != nil {
			return PromptDTO{}, err
		}
		p.Title, p.Category, p.Body, p.Extras = req.Title, req.Category, req.Body, extras
		p.UpdatedAt = time.Now()
	}
	if err := s.repo.UpdatePrompt(ctx, p); err != nil {
		return PromptDTO{}, fmt.Errorf("update prompt %d: %w", id, err)
	}
	return promptDTO(p), nil
}

func (s *service) DeletePrompt(ctx context.Context, id int64) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	if err := s.repo.DeletePrompt(ctx, u.ID, id); err != nil {
		return fmt.Errorf("delete prompt %d: %w", id, err)
	}
	return nil
}

/* ---------- 角色卡 ---------- */

// 角色分类:character(人物,默认)/ scene(场景)/ prop(道具)。
const kindCharacter = "character"

// normalizeKind 把外部传入的分类归一到已知代码,未知/空值回落 character。
func normalizeKind(kind string) string {
	switch strings.TrimSpace(kind) {
	case "scene":
		return "scene"
	case "prop":
		return "prop"
	default:
		return kindCharacter
	}
}

func reservedCollection(name string) bool {
	return name == "*" || name == "全部" || name == "未分类"
}

func characterDTO(c characterEntity, images []characterImageEntity) CharacterDTO {
	imgs := make([]CharacterImageDTO, 0, len(images))
	for _, im := range images {
		imgs = append(imgs, CharacterImageDTO{AssetID: im.AssetID, Note: im.Note, IsPrimary: im.IsPrimary})
	}
	aliases := c.Aliases
	if aliases == nil {
		aliases = []string{}
	}
	return CharacterDTO{
		ID: c.ID, LibraryScope: c.LibraryScope, Name: c.Name, Aliases: aliases, Description: c.Description,
		Kind: normalizeKind(c.Kind), Collection: c.Collection, Images: imgs, RelX: c.RelX, RelY: c.RelY,
		UpdatedAt: c.UpdatedAt.Format(time.RFC3339),
	}
}

func validateCharacter(req *CharacterReq) error {
	req.Name = strings.TrimSpace(req.Name)
	req.Collection = strings.TrimSpace(req.Collection)
	if req.Name == "" {
		return ErrEmptyName
	}
	if reservedCollection(req.Collection) {
		return ErrInvalidCategory
	}
	if utf8.RuneCountInString(req.Name) > maxNameLen ||
		utf8.RuneCountInString(req.Collection) > maxCollectionLen {
		return ErrTooLong
	}
	aliases := make([]string, 0, len(req.Aliases))
	seen := map[string]bool{}
	for _, a := range req.Aliases {
		a = strings.TrimSpace(a)
		if a == "" || a == req.Name || seen[a] {
			continue
		}
		if utf8.RuneCountInString(a) > maxAliasLen {
			return ErrTooLong
		}
		seen[a] = true
		aliases = append(aliases, a)
	}
	if len(aliases) > maxAliases {
		return ErrTooLong
	}
	req.Aliases = aliases
	return nil
}

func validLibraryScope(raw string, require bool) (string, error) {
	scope := strings.TrimSpace(raw)
	if require && scope == "" {
		return "", ErrEmptyLibraryScope
	}
	if utf8.RuneCountInString(scope) > maxLibraryScope {
		return "", ErrTooLong
	}
	return scope, nil
}

// nameTaken 只检查当前资产目录、当前资料类型；人物、场景、道具是三套独立名册，
// 因此不同目录或不同类型都允许同名。
func (s *service) nameTaken(ctx context.Context, userID int64, libraryScope, kind, name string, exceptID int64) (bool, error) {
	items, _, err := s.repo.ListCharacters(ctx, userID, &libraryScope)
	if err != nil {
		return false, err
	}
	for _, c := range items {
		if c.ID != exceptID && normalizeKind(c.Kind) == normalizeKind(kind) && c.Name == name {
			return true, nil
		}
	}
	return false, nil
}

func (s *service) ListCharacterCategories(ctx context.Context, libraryScope string) ([]CharacterCategoryDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return nil, err
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return nil, err
	}
	items, err := s.repo.ListCharacterCategories(ctx, u.ID, libraryScope)
	if err != nil {
		return nil, fmt.Errorf("list character categories: %w", err)
	}
	out := make([]CharacterCategoryDTO, 0, len(items))
	for _, item := range items {
		out = append(out, CharacterCategoryDTO{Name: item.Name})
	}
	return out, nil
}

func (s *service) CreateCharacterCategory(ctx context.Context, libraryScope string, req CharacterCategoryReq) (CharacterCategoryDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return CharacterCategoryDTO{}, err
	}
	name, err := validCollectionName(req.Name)
	if err != nil {
		return CharacterCategoryDTO{}, err
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return CharacterCategoryDTO{}, err
	}
	now := time.Now()
	item, err := s.repo.CreateCharacterCategory(ctx, characterCategoryEntity{
		UserID: u.ID, LibraryScope: libraryScope, Name: name, CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		return CharacterCategoryDTO{}, fmt.Errorf("create character category: %w", err)
	}
	return CharacterCategoryDTO{Name: item.Name}, nil
}

func validCollectionName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" {
		return "", ErrEmptyCategory
	}
	if reservedCollection(name) {
		return "", ErrInvalidCategory
	}
	if utf8.RuneCountInString(name) > maxCollectionLen {
		return "", ErrTooLong
	}
	return name, nil
}

func (s *service) RenameCharacterCategory(ctx context.Context, libraryScope, current string, req CharacterCategoryReq) (CharacterCategoryDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return CharacterCategoryDTO{}, err
	}
	from, err := validCollectionName(current)
	if err != nil {
		return CharacterCategoryDTO{}, err
	}
	to, err := validCollectionName(req.Name)
	if err != nil {
		return CharacterCategoryDTO{}, err
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return CharacterCategoryDTO{}, err
	}
	if from == to {
		return CharacterCategoryDTO{Name: to}, nil
	}
	if err := s.repo.RenameCharacterCategory(ctx, u.ID, libraryScope, from, to); err != nil {
		return CharacterCategoryDTO{}, fmt.Errorf("rename character category: %w", err)
	}
	return CharacterCategoryDTO{Name: to}, nil
}

func (s *service) DeleteCharacterCategory(ctx context.Context, libraryScope, name string) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	name, err = validCollectionName(name)
	if err != nil {
		return err
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return err
	}
	if err := s.repo.DeleteCharacterCategory(ctx, u.ID, libraryScope, name); err != nil {
		return fmt.Errorf("delete character category: %w", err)
	}
	return nil
}

func (s *service) ensureCharacterCategory(ctx context.Context, userID int64, libraryScope, name string) error {
	if name == "" {
		return nil
	}
	now := time.Now()
	_, err := s.repo.CreateCharacterCategory(ctx, characterCategoryEntity{
		UserID: userID, LibraryScope: libraryScope, Name: name, CreatedAt: now, UpdatedAt: now,
	})
	return err
}

func (s *service) ListCharacters(ctx context.Context, libraryScope *string) ([]CharacterDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return nil, err
	}
	if libraryScope != nil {
		validated, validateErr := validLibraryScope(*libraryScope, false)
		if validateErr != nil {
			return nil, validateErr
		}
		libraryScope = &validated
	}
	items, imagesByID, err := s.repo.ListCharacters(ctx, u.ID, libraryScope)
	if err != nil {
		return nil, fmt.Errorf("list characters: %w", err)
	}
	out := []CharacterDTO{}
	for _, c := range items {
		out = append(out, characterDTO(c, imagesByID[c.ID]))
	}
	return out, nil
}

func (s *service) CreateCharacter(ctx context.Context, libraryScope string, req CharacterReq) (CharacterDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return CharacterDTO{}, err
	}
	if err := validateCharacter(&req); err != nil {
		return CharacterDTO{}, err
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return CharacterDTO{}, err
	}
	kind := normalizeKind(req.Kind)
	taken, err := s.nameTaken(ctx, u.ID, libraryScope, kind, req.Name, 0)
	if err != nil {
		return CharacterDTO{}, fmt.Errorf("create character: %w", err)
	}
	if taken {
		return CharacterDTO{}, ErrNameTaken
	}
	if err := s.ensureCharacterCategory(ctx, u.ID, libraryScope, req.Collection); err != nil {
		return CharacterDTO{}, fmt.Errorf("ensure character category: %w", err)
	}
	now := time.Now()
	c, err := s.repo.CreateCharacter(ctx, characterEntity{
		UserID: u.ID, LibraryScope: libraryScope, Name: req.Name, Aliases: req.Aliases, Description: req.Description,
		Kind: kind, Collection: req.Collection, CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		return CharacterDTO{}, fmt.Errorf("create character: %w", err)
	}
	return characterDTO(c, nil), nil
}

func (s *service) UpdateCharacter(ctx context.Context, id int64, req CharacterReq) (CharacterDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return CharacterDTO{}, err
	}
	c, images, err := s.repo.GetCharacter(ctx, u.ID, id)
	if err != nil {
		return CharacterDTO{}, err
	}
	if err := validateCharacter(&req); err != nil {
		return CharacterDTO{}, err
	}
	targetKind := normalizeKind(c.Kind)
	if strings.TrimSpace(req.Kind) != "" {
		targetKind = normalizeKind(req.Kind)
	}
	taken, err := s.nameTaken(ctx, u.ID, c.LibraryScope, targetKind, req.Name, id)
	if err != nil {
		return CharacterDTO{}, fmt.Errorf("update character %d: %w", id, err)
	}
	if taken {
		return CharacterDTO{}, ErrNameTaken
	}
	if err := s.ensureCharacterCategory(ctx, u.ID, c.LibraryScope, req.Collection); err != nil {
		return CharacterDTO{}, fmt.Errorf("ensure character category: %w", err)
	}
	c.Name, c.Aliases, c.Description, c.Collection = req.Name, req.Aliases, req.Description, req.Collection
	// 分类留空表示本次不改(名字/描述编辑不应重置分类),显式传入才归一覆盖
	if strings.TrimSpace(req.Kind) != "" {
		c.Kind = targetKind
	}
	c.UpdatedAt = time.Now()
	if err := s.repo.UpdateCharacter(ctx, c); err != nil {
		return CharacterDTO{}, fmt.Errorf("update character %d: %w", id, err)
	}
	return characterDTO(c, images), nil
}

func (s *service) DeleteCharacter(ctx context.Context, id int64) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	if err := s.repo.DeleteCharacter(ctx, u.ID, id); err != nil {
		return fmt.Errorf("delete character %d: %w", id, err)
	}
	return nil
}

func (s *service) SetCharacterImages(ctx context.Context, id int64, images []CharacterImageDTO) (CharacterDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return CharacterDTO{}, err
	}
	c, _, err := s.repo.GetCharacter(ctx, u.ID, id)
	if err != nil {
		return CharacterDTO{}, err
	}
	if len(images) > maxImages {
		return CharacterDTO{}, ErrTooManyImages
	}
	ents := make([]characterImageEntity, 0, len(images))
	primarySeen := false
	for i, im := range images {
		if strings.TrimSpace(im.AssetID) == "" {
			return CharacterDTO{}, ErrEmptyAssetID
		}
		if utf8.RuneCountInString(im.Note) > maxNoteLen {
			return CharacterDTO{}, ErrTooLong
		}
		// 每角色至多一个主形象:重复标记时保留第一个
		isPrimary := im.IsPrimary && !primarySeen
		if isPrimary {
			primarySeen = true
		}
		ents = append(ents, characterImageEntity{
			CharacterID: id, AssetID: im.AssetID, Note: strings.TrimSpace(im.Note),
			IsPrimary: isPrimary, SortOrder: i,
		})
	}
	// 有形象但没标主形象时,第一张自动为主形象
	if len(ents) > 0 && !primarySeen {
		ents[0].IsPrimary = true
	}
	if err := s.repo.SetCharacterImages(ctx, u.ID, id, ents); err != nil {
		return CharacterDTO{}, fmt.Errorf("set character %d images: %w", id, err)
	}
	c.UpdatedAt = time.Now()
	if err := s.repo.UpdateCharacter(ctx, c); err != nil {
		return CharacterDTO{}, fmt.Errorf("set character %d images: %w", id, err)
	}
	return characterDTO(c, ents), nil
}

// CharacterCard 按名字或别名匹配角色(供工作流 {{角色:名字}} 展开),
// 并携带 TA 的关系摘要文本(仅含至少填了一边称谓的关系)。
func (s *service) CharacterCard(ctx context.Context, name string) (CharacterCardDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return CharacterCardDTO{}, err
	}
	name = strings.TrimSpace(name)
	items, imagesByID, err := s.repo.ListCharacters(ctx, u.ID, nil)
	if err != nil {
		return CharacterCardDTO{}, fmt.Errorf("character card %s: %w", name, err)
	}
	for _, c := range items {
		hit := c.Name == name
		for _, a := range c.Aliases {
			if a == name {
				hit = true
				break
			}
		}
		if !hit {
			continue
		}
		primary := ""
		for _, im := range imagesByID[c.ID] {
			if im.IsPrimary {
				primary = im.AssetID
				break
			}
		}
		aliases := c.Aliases
		if aliases == nil {
			aliases = []string{}
		}
		relations, err := s.relationBriefs(ctx, u.ID, c.LibraryScope, c.ID, items)
		if err != nil {
			return CharacterCardDTO{}, fmt.Errorf("character card %s: %w", name, err)
		}
		return CharacterCardDTO{
			Name: c.Name, Aliases: aliases, Description: c.Description,
			PrimaryAssetID: primary, Relations: relations,
		}, nil
	}
	return CharacterCardDTO{}, ErrCharacterNotFound
}

/* ---------- 角色关系 ---------- */

// relationBriefs 生成某角色的关系摘要文本,两边都没填称谓的连线不注入。
func (s *service) relationBriefs(ctx context.Context, userID int64, libraryScope string, charID int64, items []characterEntity) ([]string, error) {
	rels, err := s.repo.ListRelations(ctx, userID, &libraryScope)
	if err != nil {
		return nil, err
	}
	nameByID := make(map[int64]string, len(items))
	for _, c := range items {
		nameByID[c.ID] = c.Name
	}
	var out []string
	for _, r := range rels {
		if r.AID != charID && r.BID != charID {
			continue
		}
		aName, bName := nameByID[r.AID], nameByID[r.BID]
		if aName == "" || bName == "" {
			continue
		}
		var parts []string
		if r.LabelAB != "" {
			parts = append(parts, fmt.Sprintf("%s是%s的%s", aName, bName, r.LabelAB))
		}
		if r.LabelBA != "" {
			parts = append(parts, fmt.Sprintf("%s是%s的%s", bName, aName, r.LabelBA))
		}
		if len(parts) > 0 {
			out = append(out, strings.Join(parts, ","))
		}
	}
	return out, nil
}

func (s *service) ListRelations(ctx context.Context, libraryScope *string) ([]RelationDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return nil, err
	}
	if libraryScope != nil {
		validated, validateErr := validLibraryScope(*libraryScope, false)
		if validateErr != nil {
			return nil, validateErr
		}
		libraryScope = &validated
	}
	rels, err := s.repo.ListRelations(ctx, u.ID, libraryScope)
	if err != nil {
		return nil, fmt.Errorf("list relations: %w", err)
	}
	out := []RelationDTO{}
	for _, r := range rels {
		out = append(out, RelationDTO{ID: r.ID, AID: r.AID, BID: r.BID, LabelAB: r.LabelAB, LabelBA: r.LabelBA})
	}
	return out, nil
}

// UpsertRelation 建立/更新两个角色的关系;同一对角色只保留一条(A/B 顺序归一为小 id 在前)。
func (s *service) UpsertRelation(ctx context.Context, libraryScope string, req RelationReq) (RelationDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return RelationDTO{}, err
	}
	if req.AID == req.BID {
		return RelationDTO{}, ErrRelationSelf
	}
	labelAB, labelBA := strings.TrimSpace(req.LabelAB), strings.TrimSpace(req.LabelBA)
	if utf8.RuneCountInString(labelAB) > maxRelLabelLen || utf8.RuneCountInString(labelBA) > maxRelLabelLen {
		return RelationDTO{}, ErrTooLong
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return RelationDTO{}, err
	}
	// 两个角色必须都存在且归当前用户
	a, _, err := s.repo.GetCharacter(ctx, u.ID, req.AID)
	if err != nil || a.LibraryScope != libraryScope {
		if err == nil {
			err = ErrCharacterNotFound
		}
		return RelationDTO{}, err
	}
	b, _, err := s.repo.GetCharacter(ctx, u.ID, req.BID)
	if err != nil || b.LibraryScope != libraryScope {
		if err == nil {
			err = ErrCharacterNotFound
		}
		return RelationDTO{}, err
	}
	aID, bID := req.AID, req.BID
	if aID > bID {
		aID, bID = bID, aID
		labelAB, labelBA = labelBA, labelAB
	}
	now := time.Now()
	rel, err := s.repo.UpsertRelation(ctx, characterRelationEntity{
		UserID: u.ID, LibraryScope: libraryScope, AID: aID, BID: bID, LabelAB: labelAB, LabelBA: labelBA,
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		return RelationDTO{}, fmt.Errorf("upsert relation %d-%d: %w", aID, bID, err)
	}
	return RelationDTO{ID: rel.ID, AID: rel.AID, BID: rel.BID, LabelAB: rel.LabelAB, LabelBA: rel.LabelBA}, nil
}

func (s *service) DeleteRelation(ctx context.Context, id int64) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	if err := s.repo.DeleteRelation(ctx, u.ID, id); err != nil {
		return fmt.Errorf("delete relation %d: %w", id, err)
	}
	return nil
}

// SetCharacterPosition 更新角色在关系图画布上的坐标(拖入画布或拖动排布时调用)。
func (s *service) SetCharacterPosition(ctx context.Context, id int64, req PositionReq) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	if err := s.repo.SetCharacterPos(ctx, u.ID, id, req.X, req.Y); err != nil {
		return fmt.Errorf("set character %d position: %w", id, err)
	}
	return nil
}

// ClearCharacterPosition 把角色移出关系图画布(清空坐标,角色与关系保留)。
func (s *service) ClearCharacterPosition(ctx context.Context, id int64) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	if err := s.repo.ClearCharacterPos(ctx, u.ID, id); err != nil {
		return fmt.Errorf("clear character %d position: %w", id, err)
	}
	return nil
}

/* ---------- 画布参考图 ---------- */

func canvasImageDTO(e canvasImageEntity) CanvasImageDTO {
	return CanvasImageDTO{ID: e.ID, AssetID: e.AssetID, Collection: e.Collection, X: e.X, Y: e.Y}
}

func (s *service) ListCanvasImages(ctx context.Context, libraryScope string) ([]CanvasImageDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return nil, err
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return nil, err
	}
	items, err := s.repo.ListCanvasImages(ctx, u.ID, libraryScope)
	if err != nil {
		return nil, fmt.Errorf("list canvas images: %w", err)
	}
	out := []CanvasImageDTO{}
	for _, e := range items {
		out = append(out, canvasImageDTO(e))
	}
	return out, nil
}

func (s *service) CreateCanvasImage(ctx context.Context, libraryScope string, req CanvasImageReq) (CanvasImageDTO, error) {
	u, err := presetUser(ctx)
	if err != nil {
		return CanvasImageDTO{}, err
	}
	if strings.TrimSpace(req.AssetID) == "" {
		return CanvasImageDTO{}, ErrEmptyAssetID
	}
	libraryScope, err = validLibraryScope(libraryScope, false)
	if err != nil {
		return CanvasImageDTO{}, err
	}
	req.Collection = strings.TrimSpace(req.Collection)
	if req.Collection != "" {
		if _, err := validCollectionName(req.Collection); err != nil {
			return CanvasImageDTO{}, err
		}
		if err := s.ensureCharacterCategory(ctx, u.ID, libraryScope, req.Collection); err != nil {
			return CanvasImageDTO{}, fmt.Errorf("ensure canvas image category: %w", err)
		}
	}
	now := time.Now()
	e, err := s.repo.CreateCanvasImage(ctx, canvasImageEntity{
		UserID: u.ID, LibraryScope: libraryScope, AssetID: strings.TrimSpace(req.AssetID), Collection: req.Collection, X: req.X, Y: req.Y,
		CreatedAt: now, UpdatedAt: now,
	})
	if err != nil {
		return CanvasImageDTO{}, fmt.Errorf("create canvas image: %w", err)
	}
	return canvasImageDTO(e), nil
}

func (s *service) SetCanvasImagePosition(ctx context.Context, id int64, req PositionReq) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	if err := s.repo.SetCanvasImagePos(ctx, u.ID, id, req.X, req.Y); err != nil {
		return fmt.Errorf("set canvas image %d position: %w", id, err)
	}
	return nil
}

func (s *service) DeleteCanvasImage(ctx context.Context, id int64) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	if err := s.repo.DeleteCanvasImage(ctx, u.ID, id); err != nil {
		return fmt.Errorf("delete canvas image %d: %w", id, err)
	}
	return nil
}

func validLocalAssetDirPath(raw string) (string, error) {
	path := strings.TrimSpace(raw)
	if path == "" || strings.HasPrefix(path, "/") || strings.HasSuffix(path, "/") || strings.Contains(path, "\\") {
		return "", ErrInvalidAssetPath
	}
	for _, part := range strings.Split(path, "/") {
		if part == "" || part == "." || part == ".." || strings.HasPrefix(part, ".") {
			return "", ErrInvalidAssetPath
		}
	}
	return path, nil
}

// RebaseLocalAssetRefs 在同一本地资产目录作用域内迁移路径型 asset id。
// 平台资产使用稳定 id，不会进入此流程。
func (s *service) RebaseLocalAssetRefs(ctx context.Context, libraryScope string, req RebaseLocalAssetRefsReq) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	libraryScope, err = validLibraryScope(libraryScope, true)
	if err != nil {
		return err
	}
	fromPath, err := validLocalAssetDirPath(req.FromPath)
	if err != nil {
		return err
	}
	toPath, err := validLocalAssetDirPath(req.ToPath)
	if err != nil {
		return err
	}
	if fromPath == toPath {
		return nil
	}
	if err := s.repo.RebaseLocalAssetRefs(ctx, u.ID, libraryScope, "local:"+fromPath, "local:"+toPath); err != nil {
		return fmt.Errorf("rebase local asset references: %w", err)
	}
	return nil
}

// ClaimLegacyScope 将升级前的未分目录角色卡数据一次性归入当前资产目录。
func (s *service) ClaimLegacyScope(ctx context.Context, libraryScope string) error {
	u, err := presetUser(ctx)
	if err != nil {
		return err
	}
	libraryScope, err = validLibraryScope(libraryScope, true)
	if err != nil {
		return err
	}
	if err := s.repo.ClaimLegacyScope(ctx, u.ID, libraryScope); err != nil {
		return fmt.Errorf("claim legacy character scope: %w", err)
	}
	return nil
}
