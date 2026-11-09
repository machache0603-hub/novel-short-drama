package app

import (
	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/filedownload"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

func TestImageValidationRequiresThreeIdenticalCompleteResults(t *testing.T) {
	r := domain.ImageDelivery{}
	for i, step := range []struct {
		err    error
		count  int
		review bool
	}{
		{&filedownload.ImageValidationError{SHA256: "a", Reason: "decode_failed"}, 1, false},
		{context.DeadlineExceeded, 1, false},
		{&filedownload.Error{Code: "Range error"}, 1, false},
		{&filedownload.ImageValidationError{SHA256: "b", Reason: "unsupported_format"}, 1, false},
		{&filedownload.ImageValidationError{SHA256: "b", Reason: "unsupported_format"}, 2, false},
		{&filedownload.ImageValidationError{SHA256: "b", Reason: "unsupported_format"}, 3, true},
	} {
		if got := trackImageValidation(&r, step.err); got != step.review || r.InvalidCount != step.count {
			t.Fatalf("step %d: %+v", i, r)
		}
	}
}

func reviewFixture(t *testing.T, policy int) (*service, domain.ImageDelivery, context.Context) {
	t.Helper()
	s := deliveryService(t)
	ctx := testWorkflowContext()
	var err error
	s.usage, err = repository.NewUsageStore(ctx, t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	wf, _ := s.Create(ctx, "review")
	r := domain.ImageDelivery{ID: "img_review", OwnerID: 1, WorkflowID: wf.Workflow.ID, NodeID: "image", UsageID: "ur_review", ValidationPolicy: policy, Source: domain.ImageDeliverySource{URL: "https://example.com/private?token=secret", Credential: "private-key"}, Version: ImageVersionDTO{ID: "img_review", Source: "generated"}}
	f, _ := s.loadDefinition(ctx, wf.Workflow.ID)
	f.Workflow.Nodes = []NodeDTO{{ID: "image", Role: roleImage, IO: true, ImageGeneration: &ImageGenerationDTO{ID: r.ID, Status: "running", Phase: "downloading"}}}
	if err = s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err = s.imageDeliveries.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	if err = s.usage.Save(ctx, domain.UsageRecord{ID: r.UsageID, Kind: "image", UserID: 1, Status: "running"}); err != nil {
		t.Fatal(err)
	}
	return s, r, ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99, Role: "admin"})
}

func TestImageDeliveryLegacyRestartIsReadOnlyAndAdminRetryUsesOriginal(t *testing.T) {
	s, r, admin := reviewFixture(t, 0)
	var gets atomic.Int32
	s.imageDownload = func(_ context.Context, src domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		if !reflect.DeepEqual(src, r.Source) {
			t.Error("source changed")
		}
		gets.Add(1)
		return imagegen.MediaDTO{Mime: "image/png", Name: "original.png", Data: []byte("fixture")}, nil
	}
	s.resumeImageDeliveries()
	s.imageDeliveryWG.Wait()
	rows, _ := s.imageDeliveries.List(admin)
	if gets.Load() != 0 || !reflect.DeepEqual(rows[0], r) {
		t.Fatal("legacy restart mutated or downloaded")
	}
	if err := s.reviewImageDelivery(testWorkflowContext(), r.UsageID, "retry"); err == nil {
		t.Fatal("nonadmin allowed")
	}
	if err := s.reviewImageDelivery(admin, r.UsageID, "retry"); err != nil {
		t.Fatal(err)
	}
	s.imageDeliveryWG.Wait()
	if gets.Load() != 1 {
		t.Fatal("retry did not fetch exactly original once")
	}
	n := waitDelivered(t, s, r.WorkflowID, r.NodeID)
	if n.ImageCurrentID != r.ID {
		t.Fatal("identity changed")
	}
}

func TestImageDeliveryReviewStopsRetriesAndRefundCannotPublish(t *testing.T) {
	s, r, admin := reviewFixture(t, 1)
	var gets atomic.Int32
	s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		gets.Add(1)
		_, _, err := filedownload.ValidateImage([]byte("not an image"))
		return imagegen.MediaDTO{}, err
	}
	s.resumeImageDeliveries()
	s.imageDeliveryWG.Wait()
	rows, _ := s.imageDeliveries.List(admin)
	if gets.Load() != 3 || !rows[0].ReviewRequired || rows[0].InvalidCount != 3 {
		t.Fatal("failed to stop", gets.Load(), rows)
	}
	s.resumeImageDeliveries()
	s.imageDeliveryWG.Wait()
	if gets.Load() != 3 {
		t.Fatal("review restarted")
	}
	usage, _ := s.usage.Get(admin, r.UsageID)
	if usage.Status != "review_required" || usage.InternalReason != "image_unsupported_format" {
		t.Fatal(usage)
	}
	list := []domain.UsageRecord{usage}
	if err := s.attachDeliveryReviews(admin, list); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(list[0])
	if strings.Contains(string(b), "private-key") || strings.Contains(string(b), "token=secret") {
		t.Fatal("private source exposed")
	}
	bill := &recordingBilling{begun: r.ID, userID: 1, completed: make(chan billingCompletion, 4), refundUsage: meter.Usage{ActualCost: "0", RefundedCost: "0.3", Settled: true, Status: "refunded"}, refundErrors: 1}
	s.billing = bill
	if err := s.reviewImageDelivery(admin, r.UsageID, "refund"); err == nil {
		t.Fatal("expected temporary wallet failure")
	}
	if err := s.reviewImageDelivery(admin, r.UsageID, "retry"); err == nil {
		t.Fatal("refund intent allowed delivery")
	}
	if err := s.reviewImageDelivery(admin, r.UsageID, "refund"); err != nil {
		t.Fatal(err)
	}
	if err := s.reviewImageDelivery(admin, r.UsageID, "refund"); err != nil {
		t.Fatal(err)
	}
	if bill.refundAttempts != 2 {
		t.Fatal("duplicate refund")
	}
	s.resumeImageDeliveries()
	s.imageDeliveryWG.Wait()
	if gets.Load() != 3 {
		t.Fatal("refunded result restarted")
	}
	n, err := s.ImageGeneration(testWorkflowContext(), r.WorkflowID, r.NodeID)
	if err != nil || n.ImageGeneration.Status != "failed" || n.ImageGeneration.Usage.RefundedCost != "0.3" {
		t.Fatal("refund state", n, err)
	}
}

func TestImageStateReasonsPreservePublicErrorAndRecordAdminReason(t *testing.T) {
	base := NodeDTO{Role: roleImage, ImageCurrentID: "v", ImageHistory: []ImageVersionDTO{{ID: "v", Source: "generated", Attachment: AttachmentDTO{Kind: "img", AssetID: "a"}}}}
	cases := []struct {
		node   NodeDTO
		reason string
	}{{NodeDTO{Role: roleImage, ImageHistory: base.ImageHistory}, "current_missing"}, {NodeDTO{Role: roleImage, ImageCurrentID: "v", ImageHistory: []ImageVersionDTO{{Source: "generated", Attachment: AttachmentDTO{Kind: "img", AssetID: "a"}}}}, "history_empty_id"}, {NodeDTO{Role: roleImage, Attachments: []AttachmentDTO{{Kind: "img"}}}, "attachment_invalid"}}
	for _, c := range cases {
		err := normalizeImageNodes([]NodeDTO{c.node})
		if !errors.Is(err, ErrInvalidImage) || domain.ImageInternalReason(err) != c.reason || strings.Contains(err.Error(), c.reason) {
			t.Fatal(c.reason, err)
		}
	}
	s, _, ctx := reviewFixture(t, 1)
	wf, _ := s.Create(ctx, "state")
	if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "state", Nodes: []NodeDTO{cases[0].node}}); !errors.Is(err, ErrInvalidImage) {
		t.Fatal(err)
	}
	page, _ := s.usage.List(ctx, domain.UsageFilter{Kind: "workflow", Page: 1, PageSize: 20})
	if len(page.List) != 1 || page.List[0].InternalReason != "current_missing" {
		t.Fatal(page)
	}
}
