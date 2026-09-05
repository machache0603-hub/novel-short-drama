package workflow

import (
	"context"
	"errors"
	"log/slog"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestWorkflowUserIsolation(t *testing.T) {
	dir := t.TempDir()
	repo, err := newFSRepository(dir, 1)
	if err != nil {
		t.Fatal(err)
	}
	models, err := newModelRegistry(newFileUserModelStore(dir, 1), nil)
	if err != nil {
		t.Fatal(err)
	}
	templates, err := newFileTemplateStore(dir, 1)
	if err != nil {
		t.Fatal(err)
	}
	videoModels, err := newVideoModelRegistry(newFileUserVideoModelStore(dir), nil)
	if err != nil {
		t.Fatal(err)
	}
	svc := newService(repo, models, videoModels, templates, nil, nil, nil, nil, slog.New(slog.DiscardHandler))
	ctx1 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	ctx2 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})

	wf1, err := svc.Create(ctx1, "用户一工作流")
	if err != nil {
		t.Fatal(err)
	}
	wf2, err := svc.Create(ctx2, "用户二工作流")
	if err != nil {
		t.Fatal(err)
	}
	list1, err1 := svc.List(ctx1)
	list2, err2 := svc.List(ctx2)
	if err1 != nil || err2 != nil || len(list1) != 1 || len(list2) != 1 || list1[0].ID != wf1.Workflow.ID || list2[0].ID != wf2.Workflow.ID {
		t.Fatalf("工作流列表发生串读: user1=%+v/%v user2=%+v/%v", list1, err1, list2, err2)
	}
	if _, err := svc.Get(ctx2, wf1.Workflow.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("用户二不得按 ID 读取用户一工作流: %v", err)
	}
	if err := svc.Delete(ctx2, wf1.Workflow.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("用户二不得删除用户一工作流: %v", err)
	}

	m1, err := svc.CreateModel(ctx1, UserModelReq{Name: "用户一模型", Base: "https://api.example.com/v1", Model: "model-a", Key: "key-a"})
	if err != nil {
		t.Fatal(err)
	}
	m2, err := svc.CreateModel(ctx2, UserModelReq{Name: "用户二模型", Base: "https://api.example.com/v1", Model: "model-b", Key: "key-b"})
	if err != nil {
		t.Fatal(err)
	}
	models1, _ := svc.Models(ctx1)
	models2, _ := svc.Models(ctx2)
	if len(models1) != 2 || len(models2) != 2 || models1[1].ID != m1.ID || models2[1].ID != m2.ID {
		t.Fatalf("用户模型发生串读: user1=%+v user2=%+v", models1, models2)
	}
	if _, err := svc.UpdateModel(ctx2, m1.ID, UserModelReq{Name: "越权", Base: "https://api.example.com/v1", Model: "x"}); !errors.Is(err, ErrModelNotFound) {
		t.Fatalf("用户二不得修改用户一模型: %v", err)
	}

	t1, err := svc.CreateTemplate(ctx1, TemplateReq{Title: "用户一模板", Instr: "执行任务一"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateTemplate(ctx2, TemplateReq{Title: "用户二模板", Instr: "执行任务二"}); err != nil {
		t.Fatal(err)
	}
	templates1, _ := svc.Templates(ctx1)
	templates2, _ := svc.Templates(ctx2)
	if len(templates1) != 1 || len(templates2) != 1 || templates1[0].Title == templates2[0].Title {
		t.Fatalf("任务模板发生串读: user1=%+v user2=%+v", templates1, templates2)
	}
	if err := svc.DeleteTemplate(ctx2, t1.ID); !errors.Is(err, ErrTemplateNotFound) {
		t.Fatalf("用户二不得删除用户一模板: %v", err)
	}
	if _, err := svc.List(context.Background()); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("匿名访问必须被拒绝: %v", err)
	}
}

func TestWorkflowFilesystemSameIDIsolation(t *testing.T) {
	repo, err := newFSRepository(t.TempDir(), 1)
	if err != nil {
		t.Fatal(err)
	}
	ctx1 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	ctx2 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})
	const id = "wf_same_id"
	if err := repo.Store(ctx1, workflowFile{Workflow: WorkflowDTO{ID: id, Name: "用户一"}}); err != nil {
		t.Fatal(err)
	}
	if err := repo.Store(ctx2, workflowFile{Workflow: WorkflowDTO{ID: id, Name: "用户二"}}); err != nil {
		t.Fatal(err)
	}
	f1, err1 := repo.Load(ctx1, id)
	f2, err2 := repo.Load(ctx2, id)
	if err1 != nil || err2 != nil || f1.Workflow.Name != "用户一" || f2.Workflow.Name != "用户二" {
		t.Fatalf("相同工作流 ID 发生物理覆盖: user1=%+v/%v user2=%+v/%v", f1, err1, f2, err2)
	}
}
