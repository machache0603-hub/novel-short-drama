package app

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func TestWorkflowTrashRestorePreservesGraphAndRejectsStaleRequests(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "原画布")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	nodes, edges := testGraph()
	req := SaveReq{Name: "原画布", Nodes: nodes, Edges: edges}
	if err := s.Save(ctx, id, req); err != nil {
		t.Fatal(err)
	}
	before, err := s.repo.Load(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.TrashWorkflow(ctx, id); err != nil {
		t.Fatal(err)
	}
	if items, err := s.List(ctx); err != nil || len(items) != 0 {
		t.Fatal(items, err)
	}
	if items, err := s.TrashedWorkflows(ctx); err != nil || len(items) != 1 {
		t.Fatal(items, err)
	}
	for _, run := range []func() error{
		func() error { _, err := s.Get(ctx, id); return err },
		func() error { return s.Save(ctx, id, req) },
		func() error { _, err := s.StartRun(ctx, id, "a", "single"); return err },
		func() error { return s.GenerateImage(ctx, id, "a") },
	} {
		if err := run(); !errors.Is(err, ErrNotFound) {
			t.Fatal("trashed workflow accepted a stale request", err)
		}
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if _, err := s.RestoreWorkflow(other, id); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if _, err := s.RestoreWorkflow(ctxutil.WithReadOnly(ctx, true), id); !errors.Is(err, ErrUnauthorized) {
		t.Fatal(err)
	}
	if err := s.TrashWorkflow(ctxutil.WithReadOnly(ctx, true), id); !errors.Is(err, ErrUnauthorized) {
		t.Fatal(err)
	}
	if item, err := s.RestoreWorkflow(ctx, id); err != nil || item.ID != id || item.NodeCount != len(nodes) {
		t.Fatal(item, err)
	}
	after, err := s.repo.Load(ctx, id)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatal("restore changed the graph", err)
	}
}

func TestWorkflowTrashBlocksPendingWork(t *testing.T) {
	cases := map[string]func(*testing.T, *service, context.Context, *workflowFile){
		"live run": func(_ *testing.T, s *service, _ context.Context, f *workflowFile) {
			s.runs["live"] = &liveRun{wfID: f.Workflow.ID, ownerID: 1, status: "running"}
		},
		"persisted run": func(_ *testing.T, _ *service, _ context.Context, f *workflowFile) {
			f.LastRun = &RunDTO{ID: "rn_pending", Status: "running"}
		},
		"paused image": func(_ *testing.T, _ *service, _ context.Context, f *workflowFile) {
			f.Workflow.Nodes = []NodeDTO{{ID: "i", ImageGeneration: &ImageGenerationDTO{ID: "img_pending", Status: "running", Paused: true}}}
		},
		"removed node still running": func(_ *testing.T, _ *service, _ context.Context, f *workflowFile) {
			f.DeletedNodeHistory = []NodeDTO{{ID: "i", ImageGeneration: &ImageGenerationDTO{ID: "img_pending", Status: "running"}}}
		},
		"paused batch": func(_ *testing.T, _ *service, _ context.Context, f *workflowFile) {
			f.VideoBatch = &repository.VideoBatchRecord{Batch: domain.VideoBatchDTO{Status: "paused"}}
		},
		"batch review": func(_ *testing.T, _ *service, _ context.Context, f *workflowFile) {
			f.VideoBatchHistory = []domain.VideoBatchDTO{{Status: "done", Items: []domain.VideoBatchItem{{Status: "review"}}}}
		},
		"result delivery review": func(t *testing.T, s *service, ctx context.Context, f *workflowFile) {
			var err error
			s.imageDeliveries, err = repository.NewImageDeliveryStore(ctx, t.TempDir(), nil)
			if err != nil {
				t.Fatal(err)
			}
			if err := s.imageDeliveries.Save(ctx, domain.ImageDelivery{ID: "img_pending", OwnerID: 1, WorkflowID: f.Workflow.ID, ReviewRequired: true}); err != nil {
				t.Fatal(err)
			}
		},
		"image submission": func(t *testing.T, s *service, ctx context.Context, f *workflowFile) {
			var err error
			s.imageSubmissions, err = repository.NewImageSubmissionStore(ctx, t.TempDir(), nil)
			if err != nil {
				t.Fatal(err)
			}
			if err := s.imageSubmissions.Save(ctx, domain.ImageSubmission{Delivery: domain.ImageDelivery{ID: "img_pending", OwnerID: 1, WorkflowID: f.Workflow.ID}, Submission: contract.ImageTaskSubmission{Base: "https://example.test", Credential: "fixture", IdempotencyKey: "fixture", Body: []byte(`{}`)}}); err != nil {
				t.Fatal(err)
			}
		},
	}
	for name, setup := range cases {
		t.Run(name, func(t *testing.T) {
			s := newTestService(t)
			ctx := testWorkflowContext()
			detail, err := s.Create(ctx, "busy")
			if err != nil {
				t.Fatal(err)
			}
			f, err := s.repo.Load(ctx, detail.Workflow.ID)
			if err != nil {
				t.Fatal(err)
			}
			setup(t, s, ctx, &f)
			if err := s.repo.Store(ctx, f); err != nil {
				t.Fatal(err)
			}
			if err := s.TrashWorkflow(ctx, f.Workflow.ID); err == nil || !strings.Contains(err.Error(), "暂不能删除") {
				t.Fatal(err)
			}
			if _, err := s.repo.Load(ctx, f.Workflow.ID); err != nil {
				t.Fatal("blocked delete changed canvas", err)
			}
		})
	}
}

func TestWorkflowTrashChecksPersonalAndPoolJobsByOwner(t *testing.T) {
	for _, owner := range []int64{0, 1} {
		for _, phase := range []string{"queued", "paused", "uncertain", "done"} {
			t.Run(phase+itoa(int(owner)), func(t *testing.T) {
				s := newTestService(t)
				ctx := testWorkflowContext()
				detail, err := s.Create(ctx, "browser")
				if err != nil {
					t.Fatal(err)
				}
				s.browserVideos = repository.NewBrowserVideoStore(t.TempDir(), nil)
				job := domain.BrowserVideoJob{ID: "job", OwnerID: 1, Pool: owner == 0, WorkflowID: detail.Workflow.ID, Phase: phase, Published: false}
				if err := s.browserVideos.Save(ctx, owner, domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{job}}); err != nil {
					t.Fatal(err)
				}
				if err := s.TrashWorkflow(ctx, detail.Workflow.ID); err == nil {
					t.Fatal("unfinished browser job was deleted")
				}
				job.Phase, job.Published = "done", true
				if err := s.browserVideos.Save(ctx, owner, domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{job}}); err != nil {
					t.Fatal(err)
				}
				if err := s.TrashWorkflow(ctx, detail.Workflow.ID); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}

type failingTrashRepo struct {
	Repository
	repository.TrashRepository
}

func (f failingTrashRepo) SetTrashed(context.Context, string, string) error {
	return errors.New("fixture storage failure")
}

func TestWorkflowTrashFailureAndPreviewLeaveDefinitionIntact(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "keep")
	if err != nil {
		t.Fatal(err)
	}
	original := s.repo
	s.repo = failingTrashRepo{Repository: original, TrashRepository: original.(repository.TrashRepository)}
	if err := s.TrashWorkflow(ctx, detail.Workflow.ID); err == nil {
		t.Fatal("storage error ignored")
	}
	if _, err := original.Load(ctx, detail.Workflow.ID); err != nil {
		t.Fatal(err)
	}
	s.repo = original
	f, _ := original.Load(ctx, detail.Workflow.ID)
	f.Workflow.PreviewKind = "task-states-v1"
	if err := original.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := s.TrashWorkflow(ctx, detail.Workflow.ID); !errors.Is(err, ErrWorkflowPreview) {
		t.Fatal(err)
	}
}
