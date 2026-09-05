package asset

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"backend/internal/pkg/ctxutil"
)

type failInsertRepository struct {
	Repository
	failAt  int
	inserts int
}

func (r *failInsertRepository) InsertFile(ctx context.Context, e assetEntity, content []byte) error {
	r.inserts++
	if r.inserts == r.failAt {
		return fmt.Errorf("forced insert failure")
	}
	return r.Repository.InsertFile(ctx, e, content)
}

func newTestService(t *testing.T) *service {
	t.Helper()
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatalf("初始化仓库失败: %v", err)
	}
	return newService(repo)
}

func TestKindOf(t *testing.T) {
	cases := map[string]string{
		"a/b.PNG": "img", "c.jpeg": "img", "x.webp": "img",
		"bgm.mp3": "audio", "环境音.WAV": "audio",
		"成片.mp4": "video", "预告.mov": "video",
		"备忘.md": "doc", "无后缀": "doc",
	}
	for p, want := range cases {
		if got := kindOf(p); got != want {
			t.Fatalf("kindOf(%q) = %q, want %q", p, got, want)
		}
	}
}

func TestCleanPath(t *testing.T) {
	if _, err := cleanPath("../逃逸.png"); !errors.Is(err, ErrInvalidPath) {
		t.Fatal("路径逃逸应被拒绝")
	}
	if _, err := cleanPath("a/.hidden/b.png"); !errors.Is(err, ErrInvalidPath) {
		t.Fatal("隐藏段应被拒绝")
	}
	if p, err := cleanPath("/场景//青石巷/雨夜.png"); err != nil || p != "场景/青石巷/雨夜.png" {
		t.Fatalf("规整不符: %q err=%v", p, err)
	}
}

func TestMoveAndReorder(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	svc := newTestService(t)
	up := func(dir, name, data string) AssetDTO {
		t.Helper()
		out, err := svc.Upload(ctx, dir, []UploadFile{{RelPath: name, Data: []byte(data)}}, "")
		if err != nil || len(out) != 1 {
			t.Fatalf("上传 %s/%s 失败: %v", dir, name, err)
		}
		return out[0]
	}

	// 移动:保留原文件名;拖回原目录 = 无操作;目标已有同名才加序号
	a := up("甲", "图.png", "A")
	moved, err := svc.Move(ctx, a.ID, "乙")
	if err != nil || moved.Path != "乙/图.png" {
		t.Fatalf("移动应保留原名: %+v err=%v", moved, err)
	}
	same, err := svc.Move(ctx, a.ID, "乙")
	if err != nil || same.Path != "乙/图.png" {
		t.Fatalf("拖回原目录应无操作: %+v err=%v", same, err)
	}
	b := up("甲", "图.png", "B")
	moved2, err := svc.Move(ctx, b.ID, "乙")
	if err != nil || moved2.Path != "乙/图 (2).png" {
		t.Fatalf("目标重名应加序号: %+v err=%v", moved2, err)
	}

	// 排序:按传入顺序写入权重,列表按新顺序返回
	items, _ := svc.List(ctx, "乙", "", "", "")
	if len(items) != 2 {
		t.Fatalf("乙目录应有 2 项: %d", len(items))
	}
	rev := []string{items[1].ID, items[0].ID}
	if err := svc.Reorder(ctx, "乙", rev); err != nil {
		t.Fatalf("排序失败: %v", err)
	}
	after, _ := svc.List(ctx, "乙", "", "", "")
	if after[0].ID != rev[0] || after[1].ID != rev[1] {
		t.Fatalf("排序未生效: %+v", after)
	}
}

func TestRenameDirMovesWholeSubtree(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	svc := newTestService(t)
	if err := svc.CreateDir(ctx, "场景/青石巷/雨夜"); err != nil {
		t.Fatalf("建目录失败: %v", err)
	}
	items, err := svc.Upload(ctx, "场景/青石巷/雨夜", []UploadFile{{RelPath: "全景.png", Data: []byte("image")}}, "")
	if err != nil || len(items) != 1 {
		t.Fatalf("上传失败: items=%+v err=%v", items, err)
	}
	original := items[0]
	if _, err := svc.Update(ctx, original.ID, UpdateReq{Name: original.Name, Tags: []string{"夜景"}}); err != nil {
		t.Fatalf("设置标签失败: %v", err)
	}

	newPath, err := svc.RenameDir(ctx, "场景/青石巷", "古巷")
	if err != nil || newPath != "场景/古巷" {
		t.Fatalf("重命名目录失败: path=%q err=%v", newPath, err)
	}
	moved, err := svc.List(ctx, "场景/古巷/雨夜", "", "", "")
	if err != nil || len(moved) != 1 || moved[0].ID != original.ID || moved[0].Path != "场景/古巷/雨夜/全景.png" {
		t.Fatalf("子树资产路径未同步: items=%+v err=%v", moved, err)
	}
	if len(moved[0].Tags) != 1 || moved[0].Tags[0] != "夜景" {
		t.Fatalf("重命名不应丢失标签: %+v", moved[0].Tags)
	}
	if _, data, err := svc.File(ctx, original.ID); err != nil || string(data) != "image" {
		t.Fatalf("重命名不应改变资产 id 或内容: data=%q err=%v", data, err)
	}
	tree, err := svc.Tree(ctx)
	if err != nil || len(tree) != 1 || len(tree[0].Children) != 1 || tree[0].Children[0].Path != "场景/古巷" {
		t.Fatalf("目录树未更新: tree=%+v err=%v", tree, err)
	}

	if err := svc.CreateDir(ctx, "场景/已存在"); err != nil {
		t.Fatalf("创建冲突目录失败: %v", err)
	}
	if _, err := svc.RenameDir(ctx, "场景/古巷", "已存在"); !errors.Is(err, ErrExists) {
		t.Fatalf("同名目录应拒绝: %v", err)
	}
	if _, err := svc.RenameDir(ctx, "场景/不存在", "新名称"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("不存在目录应返回 ErrNotFound: %v", err)
	}
	if _, err := svc.RenameDir(ctx, "场景/古巷", "非法/名称"); !errors.Is(err, ErrInvalidName) {
		t.Fatalf("跨层级名称应拒绝: %v", err)
	}
}

func TestUploadListAndIsolation(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	svc := newTestService(t)

	if err := svc.CreateDir(ctx, "场景/青石巷"); err != nil {
		t.Fatalf("建目录失败: %v", err)
	}
	upload := func(name, data string) []AssetDTO {
		out, err := svc.Upload(ctx, "场景/青石巷", []UploadFile{{RelPath: name, Data: []byte(data)}}, "")
		if err != nil {
			t.Fatalf("上传失败: %v", err)
		}
		return out
	}
	first := upload("雨夜.png", "png-bytes")[0]
	if first.Path != "场景/青石巷/雨夜.png" || first.Kind != "img" {
		t.Fatalf("上传不符: %+v", first)
	}
	// 同名同内容再传(拖回原目录):复用已有资产,不生成 (2) 副本、不重复存储
	if again := upload("雨夜.png", "png-bytes"); len(again) != 1 || again[0].ID != first.ID {
		t.Fatalf("同内容重传应复用已有资产,得到 %+v", again)
	}
	// 同名不同内容:就地覆盖更新,保留原 id
	updated := upload("雨夜.png", "png-bytes-v2")
	if len(updated) != 1 || updated[0].ID != first.ID || updated[0].Path != first.Path {
		t.Fatalf("同名不同内容应就地覆盖: %+v", updated)
	}
	_ = upload("雨夜.png", "png-bytes") // 覆盖回原内容,便于后续断言
	second := upload("雨夜二.png", "png-bytes")[0]

	// 文件夹上传:相对路径携带层级,自动补目录
	if _, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "BGM/主题曲.mp3", Data: []byte("mp3")}}, ""); err != nil {
		t.Fatalf("带层级上传失败: %v", err)
	}
	tree, err := svc.Tree(ctx)
	if err != nil || len(tree) != 2 {
		t.Fatalf("目录树不符: %+v err=%v", tree, err)
	}

	// 列表只含目录直接子项
	items, err := svc.List(ctx, "场景/青石巷", "", "", "")
	if err != nil || len(items) != 2 {
		t.Fatalf("目录列表不符: %d err=%v", len(items), err)
	}

	// 标签:设置后可全库聚合与筛选
	if _, err := svc.Update(ctx, first.ID, UpdateReq{Name: "雨夜全景.png", Tags: []string{"雨戏", "夜景", "雨戏"}}); err != nil {
		t.Fatalf("更新失败: %v", err)
	}
	tags, _ := svc.Tags(ctx)
	if len(tags) != 2 {
		t.Fatalf("标签应去重聚合,得到 %+v", tags)
	}
	tagged, _ := svc.List(ctx, "", "", "雨戏", "")
	if len(tagged) != 1 || tagged[0].Name != "雨夜全景.png" {
		t.Fatalf("标签筛选不符: %+v", tagged)
	}
	// 类型筛选(作用于当前目录)+ 全库搜索
	audio, _ := svc.List(ctx, "BGM", "audio", "", "")
	if len(audio) != 1 || audio[0].Name != "主题曲.mp3" {
		t.Fatalf("类型筛选不符: %+v", audio)
	}
	hit, _ := svc.List(ctx, "", "", "", "全景")
	if len(hit) != 1 {
		t.Fatalf("搜索不符: %+v", hit)
	}

	// 复制到其他目录(粘贴):保留原文件名不加序号
	pasted, err := svc.Copy(ctx, first.ID, "BGM")
	if err != nil || pasted.Path != "BGM/雨夜全景.png" {
		t.Fatalf("跨目录粘贴应保留原名: %+v err=%v", pasted, err)
	}
	if err := svc.Delete(ctx, pasted.ID); err != nil {
		t.Fatalf("删粘贴副本失败: %v", err)
	}

	// 复制到根目录(空串=根):保留原名
	root, err := svc.Copy(ctx, first.ID, "")
	if err != nil || root.Path != "雨夜全景.png" {
		t.Fatalf("粘贴到根目录不符: %+v err=%v", root, err)
	}
	if err := svc.Delete(ctx, root.ID); err != nil {
		t.Fatalf("删根副本失败: %v", err)
	}

	// 复制到同目录:必然重名,自动加序号,标签一并复制
	copied, err := svc.Copy(ctx, first.ID, "场景/青石巷")
	if err != nil || copied.Path != "场景/青石巷/雨夜全景 (2).png" {
		t.Fatalf("复制不符: %+v err=%v", copied, err)
	}
	if len(copied.Tags) != 2 || copied.ID == first.ID {
		t.Fatalf("副本应带标签且用新 id: %+v", copied)
	}
	if _, cdata, err := svc.File(ctx, copied.ID); err != nil || string(cdata) != "png-bytes" {
		t.Fatalf("副本内容不符: %q err=%v", cdata, err)
	}
	if err := svc.Delete(ctx, copied.ID); err != nil {
		t.Fatalf("删副本失败: %v", err)
	}

	// 读取内容与删除
	dto, data, err := svc.File(ctx, second.ID)
	if err != nil || string(data) != "png-bytes" || dto.Size != int64(len(data)) {
		t.Fatalf("读取不符: %+v err=%v", dto, err)
	}
	if err := svc.Delete(ctx, second.ID); err != nil {
		t.Fatalf("删除失败: %v", err)
	}
	if _, _, err := svc.File(ctx, second.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("删除后应 ErrNotFound,得到 %v", err)
	}
	// 删除目录子树
	if err := svc.DeleteDir(ctx, "场景"); err != nil {
		t.Fatalf("删目录失败: %v", err)
	}
	left, _ := svc.List(ctx, "", "", "", "")
	all, _ := svc.List(ctx, "BGM", "", "", "")
	if len(left) != 0 || len(all) != 1 {
		t.Fatalf("删除目录后剩余不符: root=%d bgm=%d", len(left), len(all))
	}
}

func TestUploadConflictPolicies(t *testing.T) {
	repo, err := newFSRepository(t.TempDir(), 1)
	if err != nil {
		t.Fatal(err)
	}
	svc := newService(repo)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})

	up := func(conflict, content string) AssetDTO {
		t.Helper()
		items, err := svc.Upload(ctx, "形象", []UploadFile{{RelPath: "主角.png", Data: []byte(content)}}, conflict)
		if err != nil || len(items) != 1 {
			t.Fatalf("上传失败: items=%+v err=%v", items, err)
		}
		return items[0]
	}

	first := up("", "v1")
	// 同名同内容:任一策略都复用已有资产(名字不变、不重复存)
	same := up("rename", "v1")
	if same.ID != first.ID || same.Name != "主角.png" {
		t.Fatalf("同内容应复用已有资产: %+v", same)
	}
	// rename:同名不同内容 → 加序号新建,原资产内容不变
	renamed := up("rename", "v2")
	if renamed.ID == first.ID || renamed.Name != "主角 (2).png" {
		t.Fatalf("rename 策略应加序号新建: %+v", renamed)
	}
	if _, data, _ := svc.File(ctx, first.ID); string(data) != "v1" {
		t.Fatalf("rename 策略不得改动已有资产: %q", data)
	}
	// 默认 update:同名不同内容 → 就地覆盖(保留 id)
	updated := up("", "v3")
	if updated.ID != first.ID {
		t.Fatalf("update 策略应保留原 id: %+v", updated)
	}
	if _, data, _ := svc.File(ctx, first.ID); string(data) != "v3" {
		t.Fatalf("update 策略应覆盖内容: %q", data)
	}
}

func TestUploadRollsBackPartialBatch(t *testing.T) {
	baseRepo, err := newFSRepository(t.TempDir(), 1)
	if err != nil {
		t.Fatal(err)
	}
	repo := &failInsertRepository{Repository: baseRepo, failAt: 2}
	svc := newService(repo)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	_, err = svc.Upload(ctx, "", []UploadFile{
		{RelPath: "一.txt", Data: []byte("one")},
		{RelPath: "二.txt", Data: []byte("two")},
	}, "")
	if err == nil {
		t.Fatal("第二个文件写入失败时整批上传应失败")
	}
	items, listErr := svc.List(ctx, "*", "", "", "")
	if listErr != nil || len(items) != 0 {
		t.Fatalf("失败批次不得残留已写入文件: items=%+v err=%v", items, listErr)
	}
}

func TestUploadRestoresOverwrittenFileOnFailure(t *testing.T) {
	baseRepo, err := newFSRepository(t.TempDir(), 1)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	baseSvc := newService(baseRepo)
	original, err := baseSvc.Upload(ctx, "", []UploadFile{{RelPath: "已有.txt", Data: []byte("old")}}, "")
	if err != nil {
		t.Fatal(err)
	}

	repo := &failInsertRepository{Repository: baseRepo, failAt: 1}
	svc := newService(repo)
	_, err = svc.Upload(ctx, "", []UploadFile{
		{RelPath: "已有.txt", Data: []byte("new")},
		{RelPath: "新文件.txt", Data: []byte("new-file")},
	}, "")
	if err == nil {
		t.Fatal("后续新文件写入失败时整批上传应失败")
	}
	_, data, readErr := baseSvc.File(ctx, original[0].ID)
	if readErr != nil || string(data) != "old" {
		t.Fatalf("批次失败后应恢复被覆盖文件: data=%q err=%v", data, readErr)
	}
}

func TestAssetUserIsolation(t *testing.T) {
	repo, err := newFSRepository(t.TempDir(), 1)
	if err != nil {
		t.Fatal(err)
	}
	svc := newService(repo)
	ctx1 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	ctx2 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})

	upload := func(ctx context.Context, content string) AssetDTO {
		t.Helper()
		items, err := svc.Upload(ctx, "场景", []UploadFile{{RelPath: "同名.png", Data: []byte(content)}}, "")
		if err != nil || len(items) != 1 {
			t.Fatalf("上传失败: items=%+v err=%v", items, err)
		}
		return items[0]
	}
	a1 := upload(ctx1, "owner-one")
	a2 := upload(ctx2, "owner-two")
	if a1.ID == a2.ID {
		t.Fatal("不同用户素材不得复用同一业务 ID")
	}
	_, data1, err1 := svc.File(ctx1, a1.ID)
	_, data2, err2 := svc.File(ctx2, a2.ID)
	if err1 != nil || err2 != nil || string(data1) != "owner-one" || string(data2) != "owner-two" {
		t.Fatalf("同路径素材发生串读: user1=%q/%v user2=%q/%v", data1, err1, data2, err2)
	}
	if _, _, err := svc.File(ctx2, a1.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("用户二不得按 ID 读取用户一素材: %v", err)
	}
	if _, err := svc.List(context.Background(), "", "", "", ""); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("匿名访问必须被拒绝: %v", err)
	}
}
