package preset

import (
	"context"
	"errors"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func testCtx() context.Context {
	return ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
}

func newTestService(t *testing.T) *service {
	t.Helper()
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatalf("初始化仓库失败: %v", err)
	}
	return newService(repo)
}

func TestPromptCRUD(t *testing.T) {
	ctx := testCtx()
	svc := newTestService(t)

	if _, err := svc.CreatePrompt(ctx, PromptReq{Title: "  "}); !errors.Is(err, ErrEmptyTitle) {
		t.Fatalf("空标题应被拒绝: %v", err)
	}
	p, err := svc.CreatePrompt(ctx, PromptReq{Title: "分镜细化", Category: "分镜", Body: "拆成 6-8 个镜头,主角为 {{角色}}"})
	if err != nil {
		t.Fatalf("创建提示词失败: %v", err)
	}
	// 主提示词正文不设字数上限,长文本应能完整保存。
	longBody := strings.Repeat("长篇提示词", 3000)
	longPrompt, err := svc.CreatePrompt(ctx, PromptReq{Title: "长篇提示词", Body: longBody})
	if err != nil || longPrompt.Body != longBody {
		t.Fatalf("长篇主提示词应完整保存: %v", err)
	}
	// 记一次使用:内容不变,useCount +1
	used, err := svc.UpdatePrompt(ctx, p.ID, PromptReq{Action: "use"})
	if err != nil || used.UseCount != 1 || used.Title != "分镜细化" {
		t.Fatalf("记使用异常: %v, %+v", err, used)
	}
	// 常规更新
	upd, err := svc.UpdatePrompt(ctx, p.ID, PromptReq{Title: "分镜细化 · 三段式", Category: "分镜", Body: p.Body})
	if err != nil || upd.Title != "分镜细化 · 三段式" || upd.UseCount != 1 {
		t.Fatalf("更新异常: %v, %+v", err, upd)
	}
	// 分类与搜索过滤
	if _, err := svc.CreatePrompt(ctx, PromptReq{Title: "台词润色", Category: "台词"}); err != nil {
		t.Fatal(err)
	}
	list, err := svc.ListPrompts(ctx, "分镜", "")
	if err != nil || len(list) != 1 || list[0].Category != "分镜" {
		t.Fatalf("分类过滤异常: %v, %+v", err, list)
	}
	list, _ = svc.ListPrompts(ctx, "", "润色")
	if len(list) != 1 || list[0].Title != "台词润色" {
		t.Fatalf("搜索过滤异常: %+v", list)
	}
	if err := svc.DeletePrompt(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.UpdatePrompt(ctx, p.ID, PromptReq{Action: "use"}); !errors.Is(err, ErrPromptNotFound) {
		t.Fatalf("删除后应不存在: %v", err)
	}
}

func TestCharacterCRUDAndImages(t *testing.T) {
	ctx := testCtx()
	svc := newTestService(t)
	category, err := svc.CreateCharacterCategory(ctx, "", CharacterCategoryReq{Name: " 桑麻纪 "})
	if err != nil || category.Name != "桑麻纪" {
		t.Fatalf("创建作品分类异常: %v, %+v", err, category)
	}
	categories, err := svc.ListCharacterCategories(ctx, "")
	if err != nil || len(categories) != 1 || categories[0].Name != "桑麻纪" {
		t.Fatalf("读取作品分类异常: %v, %+v", err, categories)
	}

	c, err := svc.CreateCharacter(ctx, "", CharacterReq{
		Name: "林晚照", Aliases: []string{"晚晚", " 晚晚 ", "林晚照", ""}, Description: "茶庄独女",
		Collection: "桑麻纪",
	})
	if err != nil {
		t.Fatalf("创建角色失败: %v", err)
	}
	// 别名去重、去空、剔除与主名相同项
	if len(c.Aliases) != 1 || c.Aliases[0] != "晚晚" {
		t.Fatalf("别名清洗异常: %+v", c.Aliases)
	}
	// 未指定分类默认 character
	if c.Kind != "character" {
		t.Fatalf("默认分类应为 character: %q", c.Kind)
	}
	if c.Collection != "桑麻纪" {
		t.Fatalf("作品分类未保存: %+v", c)
	}
	if _, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "林晚照", Collection: "桑麻纪"}); !errors.Is(err, ErrNameTaken) {
		t.Fatalf("同名角色应被拒绝: %v", err)
	}
	// 人物、场景、道具是独立名册：跨类型允许同名，同一类型仍拒绝重复。
	if _, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "同名资料", Kind: "character", Collection: "桑麻纪"}); err != nil {
		t.Fatalf("创建同名测试人物失败: %v", err)
	}
	sameNameScene, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "同名资料", Kind: "scene", Collection: "桑麻纪"})
	if err != nil || sameNameScene.Kind != "scene" {
		t.Fatalf("人物与场景应允许同名: %v, %+v", err, sameNameScene)
	}
	if _, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "同名资料", Kind: "scene", Collection: "桑麻纪"}); !errors.Is(err, ErrNameTaken) {
		t.Fatalf("同类型同名场景应被拒绝: %v", err)
	}
	if _, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "同名资料", Kind: "prop", Collection: "桑麻纪"}); err != nil {
		t.Fatalf("人物、场景、道具应可分别保存同名资料: %v", err)
	}

	// 分类:创建时指定 scene;非法值归一到 character
	scene, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "望江茶楼", Kind: "scene"})
	if err != nil || scene.Kind != "scene" {
		t.Fatalf("场景分类异常: %v, %+v", err, scene)
	}
	weird, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "神秘物件", Kind: "unknown-x"})
	if err != nil || weird.Kind != "character" {
		t.Fatalf("非法分类应归一 character: %v, %+v", err, weird)
	}
	// 更新:分类留空保留原值,显式传入才覆盖
	kept, err := svc.UpdateCharacter(ctx, scene.ID, CharacterReq{Name: "望江茶楼", Description: "改描述"})
	if err != nil || kept.Kind != "scene" {
		t.Fatalf("留空分类应保留原值: %v, %+v", err, kept)
	}
	moved, err := svc.UpdateCharacter(ctx, scene.ID, CharacterReq{Name: "望江茶楼", Kind: "prop"})
	if err != nil || moved.Kind != "prop" {
		t.Fatalf("显式分类应覆盖: %v, %+v", err, moved)
	}

	// 形象:未标主形象时第一张自动为主
	got, err := svc.SetCharacterImages(ctx, c.ID, []CharacterImageDTO{
		{AssetID: "as_1", Note: "日常装"},
		{AssetID: "as_2", Note: "夜行装"},
	})
	if err != nil || len(got.Images) != 2 || !got.Images[0].IsPrimary || got.Images[1].IsPrimary {
		t.Fatalf("默认主形象异常: %v, %+v", err, got.Images)
	}
	// 重复标主形象时只保留第一个
	got, err = svc.SetCharacterImages(ctx, c.ID, []CharacterImageDTO{
		{AssetID: "as_1", IsPrimary: true},
		{AssetID: "as_2", IsPrimary: true},
	})
	if err != nil || !got.Images[0].IsPrimary || got.Images[1].IsPrimary {
		t.Fatalf("主形象唯一性异常: %v, %+v", err, got.Images)
	}

	// 按别名取角色卡(供工作流 {{角色:名字}})
	card, err := svc.CharacterCard(ctx, "晚晚")
	if err != nil || card.Name != "林晚照" || card.PrimaryAssetID != "as_1" || card.Description != "茶庄独女" {
		t.Fatalf("角色卡查询异常: %v, %+v", err, card)
	}
	if _, err := svc.CharacterCard(ctx, "不存在"); !errors.Is(err, ErrCharacterNotFound) {
		t.Fatalf("未知角色应报不存在: %v", err)
	}

	// 用户隔离:另一个用户看不到
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if list, _ := svc.ListCharacters(other, nil); len(list) != 0 {
		t.Fatalf("角色应按用户隔离: %+v", list)
	}
	if err := svc.DeleteCharacter(ctx, c.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CharacterCard(ctx, "林晚照"); !errors.Is(err, ErrCharacterNotFound) {
		t.Fatalf("删除后应不存在: %v", err)
	}
}

func TestCharacterDescriptionUnlimited(t *testing.T) {
	ctx := testCtx()
	svc := newTestService(t)
	createdDescription := strings.Repeat("人物设定第一稿。", 2_000)

	created, err := svc.CreateCharacter(ctx, "", CharacterReq{
		Name: "长篇人物", Description: createdDescription,
	})
	if err != nil || created.Description != createdDescription {
		t.Fatalf("超长人物描述应完整创建: %v", err)
	}

	updatedDescription := createdDescription + strings.Repeat("人物设定补充。", 2_000)
	updated, err := svc.UpdateCharacter(ctx, created.ID, CharacterReq{
		Name: created.Name, Description: updatedDescription,
	})
	if err != nil || updated.Description != updatedDescription {
		t.Fatalf("超长人物描述应完整更新: %v", err)
	}

	card, err := svc.CharacterCard(ctx, created.Name)
	if err != nil || card.Description != updatedDescription {
		t.Fatalf("超长人物描述应完整读回: %v", err)
	}
}

func TestCharacterCategoryRenameDeleteScopesCanvasImages(t *testing.T) {
	ctx := testCtx()
	svc := newTestService(t)
	if _, err := svc.CreateCharacterCategory(ctx, "", CharacterCategoryReq{Name: "桑麻纪"}); err != nil {
		t.Fatal(err)
	}
	character, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "林晚照", Collection: "桑麻纪"})
	if err != nil {
		t.Fatal(err)
	}
	canvas, err := svc.CreateCanvasImage(ctx, "", CanvasImageReq{AssetID: "as_ref", Collection: "桑麻纪", X: 10, Y: 20})
	if err != nil || canvas.Collection != "桑麻纪" {
		t.Fatalf("参考图应归入作品分类: %+v err=%v", canvas, err)
	}

	renamed, err := svc.RenameCharacterCategory(ctx, "", "桑麻纪", CharacterCategoryReq{Name: "桑麻新纪"})
	if err != nil || renamed.Name != "桑麻新纪" {
		t.Fatalf("重命名分类失败: %+v err=%v", renamed, err)
	}
	emptyScope := ""
	characters, _ := svc.ListCharacters(ctx, &emptyScope)
	canvasImages, _ := svc.ListCanvasImages(ctx, "")
	if len(characters) != 1 || characters[0].ID != character.ID || characters[0].Collection != "桑麻新纪" {
		t.Fatalf("角色未随分类重命名迁移: %+v", characters)
	}
	if len(canvasImages) != 1 || canvasImages[0].Collection != "桑麻新纪" {
		t.Fatalf("参考图未随分类重命名迁移: %+v", canvasImages)
	}

	if err := svc.DeleteCharacterCategory(ctx, "", "桑麻新纪"); err != nil {
		t.Fatal(err)
	}
	characters, _ = svc.ListCharacters(ctx, &emptyScope)
	canvasImages, _ = svc.ListCanvasImages(ctx, "")
	if characters[0].Collection != "" || canvasImages[0].Collection != "" {
		t.Fatalf("删除分类后内容应移到未分类: characters=%+v canvas=%+v", characters, canvasImages)
	}
	if err := svc.DeleteCharacterCategory(ctx, "", "桑麻新纪"); !errors.Is(err, ErrCategoryNotFound) {
		t.Fatalf("重复删除应返回分类不存在: %v", err)
	}
}

func TestCharacterLibrariesFollowAssetDirectoryScope(t *testing.T) {
	ctx := testCtx()
	svc := newTestService(t)
	scopeA, scopeB := "dir-a", "dir-b"

	a, err := svc.CreateCharacter(ctx, scopeA, CharacterReq{Name: "同名主角", Collection: "项目"})
	if err != nil {
		t.Fatal(err)
	}
	b, err := svc.CreateCharacter(ctx, scopeB, CharacterReq{Name: "同名主角", Collection: "项目"})
	if err != nil {
		t.Fatalf("不同资产目录应允许同名角色: %v", err)
	}
	listA, _ := svc.ListCharacters(ctx, &scopeA)
	listB, _ := svc.ListCharacters(ctx, &scopeB)
	if len(listA) != 1 || listA[0].ID != a.ID || listA[0].LibraryScope != scopeA ||
		len(listB) != 1 || listB[0].ID != b.ID || listB[0].LibraryScope != scopeB {
		t.Fatalf("角色卡未按资产目录隔离: A=%+v B=%+v", listA, listB)
	}
	categoriesA, _ := svc.ListCharacterCategories(ctx, scopeA)
	categoriesB, _ := svc.ListCharacterCategories(ctx, scopeB)
	if len(categoriesA) != 1 || len(categoriesB) != 1 {
		t.Fatalf("分类应随目录独立保存: A=%+v B=%+v", categoriesA, categoriesB)
	}
	if _, err := svc.UpsertRelation(ctx, scopeA, RelationReq{AID: a.ID, BID: b.ID}); !errors.Is(err, ErrCharacterNotFound) {
		t.Fatalf("不应建立跨目录角色关系: %v", err)
	}

	legacy, err := svc.CreateCharacter(ctx, "", CharacterReq{Name: "旧角色"})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.ClaimLegacyScope(ctx, "dir-legacy"); err != nil {
		t.Fatalf("旧角色卡归入当前目录失败: %v", err)
	}
	emptyScope, legacyScope := "", "dir-legacy"
	empty, _ := svc.ListCharacters(ctx, &emptyScope)
	claimed, _ := svc.ListCharacters(ctx, &legacyScope)
	if len(empty) != 0 || len(claimed) != 1 || claimed[0].ID != legacy.ID {
		t.Fatalf("旧数据迁移结果异常: empty=%+v claimed=%+v", empty, claimed)
	}
}

func TestRebaseLocalAssetRefsFollowsRenamedDirectory(t *testing.T) {
	ctx := testCtx()
	svc := newTestService(t)
	scope := "dir-local"
	character, err := svc.CreateCharacter(ctx, scope, CharacterReq{Name: "林晚照"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetCharacterImages(ctx, character.ID, []CharacterImageDTO{
		{AssetID: "local:人物/林晚照/日常.png"},
		{AssetID: "local:人物志/不应改.png"},
		{AssetID: "as_platform"},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateCanvasImage(ctx, scope, CanvasImageReq{AssetID: "local:人物/参考/构图.png"}); err != nil {
		t.Fatal(err)
	}
	other, err := svc.CreateCharacter(ctx, "other-scope", CharacterReq{Name: "另一本地库"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetCharacterImages(ctx, other.ID, []CharacterImageDTO{{AssetID: "local:人物/保持.png"}}); err != nil {
		t.Fatal(err)
	}

	if err := svc.RebaseLocalAssetRefs(ctx, scope, RebaseLocalAssetRefsReq{FromPath: "人物", ToPath: "角色"}); err != nil {
		t.Fatalf("迁移本地资产引用失败: %v", err)
	}
	characters, _ := svc.ListCharacters(ctx, &scope)
	want := []string{"local:角色/林晚照/日常.png", "local:人物志/不应改.png", "as_platform"}
	for i, image := range characters[0].Images {
		if image.AssetID != want[i] {
			t.Fatalf("角色形象引用迁移异常: got=%q want=%q", image.AssetID, want[i])
		}
	}
	canvas, _ := svc.ListCanvasImages(ctx, scope)
	if len(canvas) != 1 || canvas[0].AssetID != "local:角色/参考/构图.png" {
		t.Fatalf("画布参考图引用迁移异常: %+v", canvas)
	}
	otherScope := "other-scope"
	others, _ := svc.ListCharacters(ctx, &otherScope)
	if others[0].Images[0].AssetID != "local:人物/保持.png" {
		t.Fatalf("不应迁移其他资产目录作用域: %+v", others[0].Images)
	}
	if err := svc.RebaseLocalAssetRefs(ctx, scope, RebaseLocalAssetRefsReq{FromPath: "../人物", ToPath: "角色"}); !errors.Is(err, ErrInvalidAssetPath) {
		t.Fatalf("非法本地目录路径应被拒绝: %v", err)
	}
}
