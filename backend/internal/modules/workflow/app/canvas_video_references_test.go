package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf16"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
)

func canvasReferenceFixture(t *testing.T, mixed bool) (*service, context.Context, string, string, string, *externalTestAssets) {
	t.Helper()
	return canvasReferenceFixtureFor(t, "electron", mixed)
}

func canvasReferenceFixtureFor(t *testing.T, runtime string, mixed bool, original ...AssetFile) (*service, context.Context, string, string, string, *externalTestAssets) {
	t.Helper()
	s, ctx, token, device := canvasFixture(t, runtime)
	worker := domain.WithCanvasClient(context.Background(), "0.1.3", 1)
	if work, err := s.ClaimCanvasVideo(worker, token); err != nil || work != nil {
		t.Fatal(work, err)
	}
	images := newReferenceContractAssets(t)
	assets := &externalTestAssets{files: map[string]AssetFile{
		"own":               {Name: "own.png", Mime: "image/png", Data: images.files["own"]},
		"connected-current": {Name: "linked.png", Mime: "image/png", Data: images.files["connected-current"]},
		"clip":              {Name: "clip.mp4", Mime: "video/mp4", Data: []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")},
	}}
	if len(original) > 0 {
		assets.files["own"] = original[0]
	}
	s.assets = assets
	detail, err := s.Create(ctx, "参考协议测试")
	if err != nil {
		t.Fatal(err)
	}
	node := NodeDTO{ID: "video", Title: "参考镜头", Role: roleVideo, Model: "canvas-protocol:" + device + ":seedance-2.0-fast", Input: "保持{{参考图:own}}", Attachments: []AttachmentDTO{{AssetID: "own", Name: "own.png", Kind: "img"}}, Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, AspectRatio: "16:9"}}
	if mixed {
		node.Attachments = append([]AttachmentDTO{{AssetID: "clip", Name: "clip.mp4", Kind: "video"}}, node.Attachments...)
		node.Input += "，跟随{{附件:clip.mp4}}动作"
	}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "参考协议测试", Nodes: []NodeDTO{node}}); err != nil {
		t.Fatal(err)
	}
	id, err := s.StartRun(ctx, detail.Workflow.ID, node.ID, "single")
	if err != nil {
		t.Fatal(err)
	}
	return s, domain.WithCanvasAttempt(worker, 1), token, device, id, assets
}

func TestCanvasReferencesUpgradeWithoutRePairAndOldClientCompatibility(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "chrome")
	models, err := s.canvasVideoModels(ctx)
	if err != nil || len(models) != 1 || len(models[0].Modes) != 1 {
		t.Fatal(models, err)
	}
	capable := domain.WithCanvasClient(context.Background(), "0.1.3", 1)
	if _, err = s.ClaimCanvasVideo(capable, token); err != nil {
		t.Fatal(err)
	}
	devices, err := s.CanvasVideoDevices(ctx)
	if err != nil || devices[0].Version != "0.1.3" || devices[0].ReferencesVersion != 1 || devices[0].ID != device {
		t.Fatal(devices, err)
	}
	models, err = s.canvasVideoModels(ctx)
	if err != nil || len(models[0].Modes) != 2 || models[0].DefaultMode != "text" || models[0].Modes[1].ID != "omni" || models[0].Modes[1].ImageMax != 10 || models[0].Modes[1].VideoMax != 1 || models[0].Modes[1].AudioMax != 0 || models[0].Modes[1].TotalMediaMax != 11 {
		t.Fatal(models, err)
	}
	_, id := canvasWorkflow(t, s, ctx, device)
	old, err := s.ClaimCanvasVideo(context.Background(), token)
	if err != nil || old == nil || old.ID != id || len(old.References) != 0 {
		t.Fatal("old text client compatibility", old, err)
	}
	models, err = s.canvasVideoModels(ctx)
	if err != nil || len(models[0].Modes) != 1 {
		t.Fatal("old heartbeat retained reference capability", models, err)
	}
}

func TestCanvasReferencesPreserveMixedOrderSnapshotAndPrompt(t *testing.T) {
	s, worker, token, _, id, _ := canvasReferenceFixture(t, true)
	if old, err := s.ClaimCanvasVideo(context.Background(), token); err != nil || old != nil {
		t.Fatal("old client claimed references", old, err)
	}
	job, err := s.ClaimCanvasVideo(worker, token)
	if err != nil || job == nil || job.ID != id || len(job.References) != 2 {
		t.Fatal(job, err)
	}
	if job.Params.Mode != "omni" || job.Params.DurationSec != 15 || job.Params.AspectRatio != "16:9" || job.Prompt != "保持{{ref 2}}，跟随{{ref 1}}动作" {
		t.Fatal(job)
	}
	for i, ref := range job.References {
		if ref.ReferenceIndex != i || len(ref.SHA256) != 64 || len(ref.MD5) != 32 || ref.Size == 0 {
			t.Fatal(ref)
		}
	}
	if job.References[0].Kind != "video" || job.References[0].AssetID != "clip" || job.References[1].Kind != "image" || job.References[1].Width != 4 || job.References[1].Height != 3 {
		t.Fatal(job.References)
	}
	state, err := s.canvasVideos.Load(testWorkflowContext(), 1)
	if err != nil || len(state.Jobs) != 1 || !reflect.DeepEqual(state.Jobs[0].References, job.References) || state.Jobs[0].BillingPolicy != "personal_unbilled" {
		t.Fatal(state, err)
	}
	if got := state.Jobs[0].Run.States["video"].VideoSnapshot.References; !reflect.DeepEqual(got, []string{"clip.mp4", "own.png"}) {
		t.Fatal(got)
	}
}

func TestCanvasReferenceReadRequiresNarrowJobAttemptAndPinnedBytes(t *testing.T) {
	s, worker, token, _, id, assets := canvasReferenceFixture(t, false)
	ref, data, err := s.CanvasVideoReference(worker, token, id, "own")
	if err != nil || !bytes.Equal(data, assets.files["own"].Data) || ref.SHA256 != fmt.Sprintf("%x", sha256.Sum256(data)) {
		t.Fatal(ref, err)
	}
	for _, test := range []struct {
		ctx              context.Context
		token, id, asset string
	}{
		{domain.WithCanvasClient(context.Background(), "0.1.3", 1), token, id, "own"},
		{domain.WithCanvasAttempt(worker, 2), token, id, "own"},
		{domain.WithCanvasAttempt(context.Background(), 1), token, id, "own"},
		{worker, strings.Replace(token, "cv.", "bv.", 1), id, "own"},
		{worker, token, "cv_other", "own"},
		{worker, token, id, "connected-current"},
	} {
		if _, _, err = s.CanvasVideoReference(test.ctx, test.token, test.id, test.asset); err == nil {
			t.Fatal("unauthorized reference read", test)
		}
	}
	meta, err := s.CanvasVideoReferenceMetadata(worker, token, id, "own")
	if err != nil || !reflect.DeepEqual(meta, ref) {
		t.Fatal(meta, err)
	}
	pairing, err := s.CanvasVideoPairing(testWorkflowContext())
	if err != nil {
		t.Fatal(err)
	}
	other, err := s.PairCanvasVideo(context.Background(), pairing.Code, "另一设备", "chrome", "0.1.2")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.CanvasVideoReference(worker, other["token"], id, "own"); err == nil {
		t.Fatal("another paired device read this job's reference")
	}
	changed := assets.files["own"]
	changed.Data = append([]byte(nil), changed.Data...)
	changed.Data[len(changed.Data)-1] ^= 1
	assets.files["own"] = changed
	if _, _, err = s.CanvasVideoReference(worker, token, id, "own"); err == nil {
		t.Fatal("same-size content change accepted")
	}
	changed.Data = data
	changed.Mime = "image/jpeg"
	assets.files["own"] = changed
	if got, err := s.CanvasVideoReferenceMetadata(worker, token, id, "own"); err != nil || got.Mime != ref.Mime {
		t.Fatal("extension-only MIME must not invalidate identical pinned bytes", got, err)
	}
	changed.Data = append(append([]byte(nil), data...), 0)
	assets.files["own"] = changed
	if _, _, err = s.CanvasVideoReference(worker, token, id, "own"); err == nil {
		t.Fatal("changed size accepted")
	}
}

func TestCanvasReferenceReadsHonorAssetOwnerAndStop(t *testing.T) {
	s, worker, token, _, id, assets := canvasReferenceFixture(t, false)
	// A forged current user cannot change the owner reconstructed from cv token.
	foreign := ctxutil.WithCurrentUser(worker, ctxutil.User{ID: 999})
	if _, _, err := s.CanvasVideoReference(foreign, token, id, "own"); err != nil {
		t.Fatal(err)
	}
	assets.deny = "own"
	if _, _, err := s.CanvasVideoReference(worker, token, id, "own"); err == nil {
		t.Fatal("revoked asset ownership accepted")
	}
	assets.deny = ""
	state, _ := s.canvasVideos.Load(testWorkflowContext(), 1)
	if err := s.stopCanvasVideo(testWorkflowContext(), state.Jobs[0].WorkflowID, id); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.CanvasVideoReference(worker, token, id, "own"); err == nil {
		t.Fatal("stopped job released reference")
	}
}

func canvasReferenceIntent(t *testing.T, s *service, worker context.Context, token, id string) *domain.CanvasVideoCheckpoint {
	t.Helper()
	job, err := s.ClaimCanvasVideo(worker, token)
	if err != nil || job == nil {
		t.Fatal(job, err)
	}
	ref := job.References[0]
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "preparing", Stage: "workspace_ready", Submission: "none", ConversationID: "conversation1", WorkspaceID: "workspace1", WorkspaceVersion: "2", IDGenSession: "AbC0123456", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli(), References: []domain.CanvasVideoReferenceCheckpoint{{AssetID: ref.AssetID, ReferenceIndex: 0, SHA256: ref.SHA256, Phase: "intent"}}}
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	return cp
}

func TestCanvasReferenceUploadAndRegisterHaveIndependentOnceOnlyGrants(t *testing.T) {
	s, worker, token, _, id, _ := canvasReferenceFixture(t, false)
	cp := canvasReferenceIntent(t, s, worker, token, id)
	if _, err := s.PermitCanvasVideo(worker, token, id, "register:own"); err == nil {
		t.Fatal("registration before upload intent")
	}
	var allowed atomic.Int32
	var wg sync.WaitGroup
	for range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			permit, err := s.PermitCanvasVideo(worker, token, id, "reference:own")
			if err != nil {
				t.Error(err)
			}
			if permit["allowed"] {
				allowed.Add(1)
			}
		}()
	}
	wg.Wait()
	if allowed.Load() != 1 {
		t.Fatal("duplicate upload granted", allowed.Load())
	}
	cp.References[0].Phase, cp.References[0].URI, cp.References[0].Width, cp.References[0].Height, cp.References[0].Format = "uploaded", "tos-cn-i-image/one/file.png", 4, 3, "png"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	cp.References[0].Phase = "register_intent"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		permit, err := s.PermitCanvasVideo(worker, token, id, "register:own")
		if err != nil || permit["allowed"] != (i == 0) {
			t.Fatal(permit, err)
		}
	}
	cp.References[0].Phase, cp.References[0].ResourceID = "registered", "resource_123"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	cp.Stage, cp.ItemID = "node_intent", "node1"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	permit, err := s.PermitCanvasVideo(worker, token, id, "node_intent")
	if err != nil || !permit["allowed"] {
		t.Fatal(permit, err)
	}
	stored, err := s.CanvasVideoJob(worker, token, id)
	if err != nil || stored.Checkpoint.References[0].ResourceID != "resource_123" {
		t.Fatal(stored, err)
	}
	// Returned slices must not share mutable receipt state with a saved job.
	stored.Checkpoint.References[0].URI = "tos-other/changed"
	again, _ := s.CanvasVideoJob(worker, token, id)
	if again.Checkpoint.References[0].URI != "tos-cn-i-image/one/file.png" {
		t.Fatal("checkpoint aliasing")
	}
}

func TestCanvasUnknownReferenceRequiresExplicitResumeAndNeverReGrants(t *testing.T) {
	s, worker, token, _, id, _ := canvasReferenceFixture(t, false)
	cp := canvasReferenceIntent(t, s, worker, token, id)
	permit, err := s.PermitCanvasVideo(worker, token, id, "reference:own")
	if err != nil || !permit["allowed"] {
		t.Fatal(permit, err)
	}
	cp.Phase = "review"
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_upload_unknown", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	if work, err := s.ClaimCanvasVideo(worker, token); err != nil || work != nil {
		t.Fatal(work, err)
	}
	if err = s.ResumeCanvasVideo(testWorkflowContext(), id); err != nil {
		t.Fatal(err)
	}
	permit, err = s.PermitCanvasVideo(worker, token, id, "reference:own")
	if err != nil || permit["allowed"] {
		t.Fatal("unknown upload re-granted", permit, err)
	}
	cp.Phase = "preparing"
	cp.References = nil
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err == nil {
		t.Fatal("unknown upload checkpoint erased")
	}
}

func TestCanvasReferenceCheckpointRejectsUnknownIdentityAndUnsafeReceipts(t *testing.T) {
	s, worker, token, _, id, _ := canvasReferenceFixture(t, false)
	cp := canvasReferenceIntent(t, s, worker, token, id)
	_, _ = s.PermitCanvasVideo(worker, token, id, "reference:own")
	base := cloneCanvasCheckpoint(cp)
	base.References[0].Phase, base.References[0].URI, base.References[0].Width, base.References[0].Height = "uploaded", "tos-cn-i-image/one.png", 4, 3
	base.References[0].Format = "png"
	mutations := []func(*domain.CanvasVideoCheckpoint){
		func(c *domain.CanvasVideoCheckpoint) { c.References[0].URI = "https://signed.example/?token=secret" },
		func(c *domain.CanvasVideoCheckpoint) { c.References[0].URI = "tos-cn-i-image/../secret" },
		func(c *domain.CanvasVideoCheckpoint) { c.References[0].AssetID = "connected-current" },
		func(c *domain.CanvasVideoCheckpoint) { c.References[0].SHA256 = strings.Repeat("0", 64) },
		func(c *domain.CanvasVideoCheckpoint) { c.References[0].ReferenceIndex = 1 },
		func(c *domain.CanvasVideoCheckpoint) {
			c.References[0].Phase = "registered"
			c.References[0].ResourceID = "resource1"
		},
		func(c *domain.CanvasVideoCheckpoint) { c.Stage = "node_intent"; c.ItemID = "node1" },
	}
	for i, mutate := range mutations {
		copy := cloneCanvasCheckpoint(base)
		mutate(copy)
		if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: copy}); err == nil {
			t.Fatalf("unsafe receipt %d accepted", i)
		}
	}
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: base}); err != nil {
		t.Fatal(err)
	}
	changed := cloneCanvasCheckpoint(base)
	changed.References[0].URI = "tos-cn-i-image/different.png"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: changed}); err == nil {
		t.Fatal("saved upload receipt changed")
	}
}

func TestCanvasReferenceMediaLimitsAndUnsupportedAudio(t *testing.T) {
	images := newReferenceContractAssets(t)
	valid := contract.MediaInputDTO{AssetID: "own", Name: "own.png", Mime: "image/png", Data: images.files["own"]}
	if _, err := canvasReferenceSnapshot(valid, "image"); err != nil {
		t.Fatal(err)
	}
	for _, mutate := range []func(*contract.MediaInputDTO){
		func(i *contract.MediaInputDTO) { i.Data = videoReferenceImageFixture(t, "gif") },
		func(i *contract.MediaInputDTO) { i.Data = []byte("damaged image") },
		func(i *contract.MediaInputDTO) { i.Data = nil },
		func(i *contract.MediaInputDTO) { i.Data = make([]byte, canvasReferenceImageBytes+1) },
	} {
		item := valid
		mutate(&item)
		if _, err := canvasReferenceSnapshot(item, "image"); err == nil {
			t.Fatal("invalid image accepted")
		}
	}
	if _, err := canvasReferences(contract.RequestDTO{Audios: []contract.MediaInputDTO{{AssetID: "audio"}}}); err == nil {
		t.Fatal("unsupported audio accepted")
	}
	if _, err := canvasReferences(contract.RequestDTO{Images: make([]contract.MediaInputDTO, 11)}); err == nil {
		t.Fatal("eleven images accepted")
	}
	if _, err := canvasReferences(contract.RequestDTO{Videos: make([]contract.MediaInputDTO, 2)}); err == nil {
		t.Fatal("two videos accepted")
	}
	for _, item := range []contract.MediaInputDTO{{AssetID: "vid", Mime: "video/webm", Data: []byte("not-mp4")}, {AssetID: "vid", Mime: "video/mp4", Data: make([]byte, canvasReferenceVideoBytes+1)}} {
		if _, err := canvasReferenceSnapshot(item, "video"); err == nil {
			t.Fatal("invalid video accepted")
		}
	}
}

func TestCanvasReferenceSnapshotSanitizesFilenameAndMatchesCoreIdentityLimits(t *testing.T) {
	images := newReferenceContractAssets(t)
	item := contract.MediaInputDTO{AssetID: "own", Name: `C:\private\picture.png`, Mime: "image/png", Data: images.files["own"]}
	ref, err := canvasReferenceSnapshot(item, "image")
	if err != nil || ref.Name != "picture.png" || item.Name != `C:\private\picture.png` {
		t.Fatal(ref, item, err)
	}
	item.Name = "../" + strings.Repeat("😀", 200) + ".png"
	ref, err = canvasReferenceSnapshot(item, "image")
	if err != nil || len(utf16.Encode([]rune(ref.Name))) > 255 || strings.ContainsAny(ref.Name, "/\\\x00") {
		t.Fatal(ref, err)
	}
	for _, invalid := range []string{"0", "asset/other", "asset\\other", strings.Repeat("a", 201)} {
		item.AssetID = invalid
		if _, err := canvasReferenceSnapshot(item, "image"); err == nil {
			t.Fatal("core-incompatible ID accepted", invalid)
		}
	}
}

func TestCanvasUnknownRegistrationPreservesReceiptAndConsumedGrant(t *testing.T) {
	s, worker, token, _, id, _ := canvasReferenceFixture(t, false)
	cp := canvasReferenceIntent(t, s, worker, token, id)
	_, _ = s.PermitCanvasVideo(worker, token, id, "reference:own")
	cp.References[0].Phase, cp.References[0].URI, cp.References[0].Width, cp.References[0].Height, cp.References[0].Format = "register_intent", "tos-cn-i-image/one.png", 4, 3, "png"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	permit, err := s.PermitCanvasVideo(worker, token, id, "register:own")
	if err != nil || !permit["allowed"] {
		t.Fatal(permit, err)
	}
	failed := cloneCanvasCheckpoint(cp)
	failed.Phase = "failed"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "failed", Checkpoint: failed}); err == nil {
		t.Fatal("unknown registration marked failed")
	}
	cp.Phase = "review"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_register_unknown", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	if err := s.ResumeCanvasVideo(testWorkflowContext(), id); err != nil {
		t.Fatal(err)
	}
	permit, err = s.PermitCanvasVideo(worker, token, id, "register:own")
	if err != nil || permit["allowed"] {
		t.Fatal("unknown registration re-granted", permit, err)
	}
	stored, err := s.CanvasVideoJob(worker, token, id)
	if err != nil || stored.Checkpoint.References[0].URI != cp.References[0].URI || stored.Checkpoint.References[0].Phase != "register_intent" {
		t.Fatal(stored, err)
	}
}

func TestCanvasLinkedReferencePromptUsesStableOrderAndRejectsAmbiguousNames(t *testing.T) {
	s := newTestService(t)
	images := newReferenceContractAssets(t)
	s.assets = &externalTestAssets{files: map[string]AssetFile{
		"own":               {Mime: "image/png", Data: images.files["own"]},
		"connected-current": {Mime: "image/png", Data: images.files["connected-current"]},
		"clip":              {Mime: "video/mp4", Data: []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")},
	}}
	n := NodeDTO{ID: "v", Role: roleVideo, Model: "canvas-protocol:one:seedance-2.0-fast", Video: &VideoParamsDTO{Mode: "omni"}, Attachments: []AttachmentDTO{{AssetID: "own", Name: "same.png", Kind: "img"}}}
	nodes := map[string]NodeDTO{"linked": {ID: "linked", MediaDisplayOnly: true, Attachments: []AttachmentDTO{{AssetID: "clip", Name: "clip.mp4", Kind: "video"}, {AssetID: "connected-current", Name: "same.png", Kind: "img"}}}}
	req := taskRequest(n, "run")
	req.Input = "{{附件:clip.mp4}}和{{参考图:connected-current}}"
	if err := s.prepareVideoReferences(testWorkflowContext(), n, []string{"linked", "linked"}, nodes, &req); err != nil {
		t.Fatal(err)
	}
	for _, item := range append(append([]contract.MediaInputDTO(nil), req.Images...), req.Videos...) {
		if item.Data != nil || item.Size <= 0 || len(item.SHA256) != 64 || len(item.MD5) != 32 {
			t.Fatal("canvas preparation retained media buffers or lost snapshot identity", item.AssetID)
		}
	}
	refs, err := canvasReferences(req)
	if err != nil || len(refs) != 3 || refs[0].AssetID != "own" || refs[1].AssetID != "clip" || refs[2].AssetID != "connected-current" || req.Input != "{{ref 2}}和{{ref 3}}" {
		t.Fatal(refs, req.Input, err)
	}
	req = taskRequest(n, "run")
	req.Input = "{{附件:same.png}}"
	if err := s.prepareVideoReferences(testWorkflowContext(), n, []string{"linked"}, nodes, &req); err == nil {
		t.Fatal("ambiguous filename selected a different reference")
	}
}

func TestCanvasReferenceCompactionPinsMetadataWithoutKeepingMediaBuffers(t *testing.T) {
	images := newReferenceContractAssets(t)
	imageInput := contract.MediaInputDTO{AssetID: "own", Name: "own.png", Mime: "image/png", Data: images.files["own"]}
	compact, err := compactCanvasReference(imageInput, "image")
	if err != nil || compact.Data != nil || compact.Size != int64(len(imageInput.Data)) || compact.Width != 4 || compact.Height != 3 {
		t.Fatal(compact, err)
	}
	ref, err := canvasReferenceFromMetadata(compact, "image")
	original, originalErr := canvasReferenceSnapshot(imageInput, "image")
	if err != nil || originalErr != nil || !reflect.DeepEqual(ref, original) {
		t.Fatal(ref, original, err, originalErr)
	}
	// The original byte DTO used by other channels remains unchanged.
	if !bytes.Equal(imageInput.Data, images.files["own"]) || imageInput.Size != 0 || imageInput.MD5 != "" {
		t.Fatal("compaction changed another execution channel's input")
	}
	corrupt := compact
	corrupt.SHA256 = "not-a-digest"
	if _, err := canvasReferenceFromMetadata(corrupt, "image"); err == nil {
		t.Fatal("corrupt compact snapshot accepted")
	}
	corrupt = compact
	corrupt.Size = canvasReferenceImageBytes + 1
	if _, err := canvasReferenceFromMetadata(corrupt, "image"); err == nil {
		t.Fatal("oversized compact snapshot accepted")
	}
}

func TestCanvasReferenceContentFormatCorrectsOnlySnapshotAndPreservesClientReceipts(t *testing.T) {
	for _, tc := range []struct{ format, name, mime, want string }{
		{"jpeg", "营地·种植区.png", "image/png", "营地·种植区.jpg"},
		{"webp", "人物 林昭.png", "image/png", "人物 林昭.webp"},
		{"png", "林芽.jpg", "image/jpeg", "林芽.png"},
		{"jpeg", "没有扩展名", "application/octet-stream", "没有扩展名.jpg"},
		{"jpeg", "原格式.jpeg", "image/jpeg", "原格式.jpeg"},
	} {
		t.Run(tc.format+"-"+tc.name, func(t *testing.T) {
			item := contract.MediaInputDTO{AssetID: "original", ReferenceIndex: 1, Name: tc.name, Mime: tc.mime, Data: videoReferenceImageFixture(t, tc.format)}
			ref, err := canvasReferenceSnapshot(item, "image")
			if err != nil || ref.Mime != "image/"+tc.format || ref.Name != tc.want || canvasReferenceFilename(ref.Name, ref.Mime) != ref.Name {
				t.Fatal(ref, err)
			}
			compact, err := compactCanvasReference(item, "image")
			if err != nil {
				t.Fatal(err)
			}
			fromMetadata, err := canvasReferenceFromMetadata(compact, "image")
			if err != nil || !reflect.DeepEqual(fromMetadata, ref) || item.Name != tc.name || item.Mime != tc.mime {
				t.Fatal("snapshot compaction changed the asset or contract", fromMetadata, ref, err)
			}
			receipt := domain.CanvasVideoReferenceCheckpoint{AssetID: ref.AssetID, ReferenceIndex: ref.ReferenceIndex, SHA256: ref.SHA256, Phase: "uploaded", URI: "tos-fixture/original.png", Width: ref.Width, Height: ref.Height, Format: tc.format}
			if !canvasReferenceReceiptValid(ref, receipt) {
				t.Fatal("existing client format receipt rejected", receipt)
			}
		})
	}
	for _, mime := range []string{"image/jpeg", "image/png", "image/webp"} {
		name := canvasReferenceFilename(strings.Repeat("😀", 200)+".wrong", mime)
		if len(utf16.Encode([]rune(name))) > 255 || canvasReferenceFilename(name, mime) != name || !strings.HasSuffix(name, map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[mime]) {
			t.Fatal("extension must survive truncation and normalization", name)
		}
	}
}

func TestCanvasReferenceMislabeledAssetReadsInBothRuntimesWithoutRewritingOldSnapshots(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		for _, format := range []string{"jpeg", "webp", "png"} {
			t.Run(runtime+"-"+format, func(t *testing.T) {
				original := AssetFile{Name: "own.png", Mime: "image/png", Data: videoReferenceImageFixture(t, format)}
				if format == "png" {
					original.Mime = "image/jpeg"
				}
				s, worker, token, _, id, assets := canvasReferenceFixtureFor(t, runtime, false, original)
				before, err := s.canvasVideos.Load(testWorkflowContext(), 1)
				if err != nil {
					t.Fatal(err)
				}
				ref, data, err := s.CanvasVideoReference(worker, token, id, "own")
				if err != nil || ref.Mime != "image/"+format || !bytes.Equal(data, original.Data) || assets.files["own"].Mime != original.Mime || assets.files["own"].Name != original.Name {
					t.Fatal(ref, err)
				}
				if _, err := s.CanvasVideoReferenceMetadata(worker, token, id, "own"); err != nil {
					t.Fatal(err)
				}
				after, err := s.canvasVideos.Load(testWorkflowContext(), 1)
				if err != nil || !reflect.DeepEqual(before.Jobs, after.Jobs) {
					t.Fatal("reading must not migrate or rewrite the old job", err)
				}
				changed := original
				changed.Data = append(append([]byte(nil), data...), 0)
				assets.files["own"] = changed
				if _, _, err := s.CanvasVideoReference(worker, token, id, "own"); err == nil {
					t.Fatal("different-size bytes accepted")
				}
				changed.Data = append([]byte(nil), data...)
				changed.Data[len(changed.Data)-1] ^= 1
				assets.files["own"] = changed
				if _, _, err := s.CanvasVideoReference(worker, token, id, "own"); err == nil {
					t.Fatal("same-size changed bytes accepted")
				}
			})
		}
	}
}

func TestCanvasReferenceImageErrorsIdentifyImageAndReasonWithoutPaths(t *testing.T) {
	for _, tc := range []struct {
		name string
		data []byte
		want string
	}{
		{"GIF", videoReferenceImageFixture(t, "gif"), "不是有效的 PNG/JPEG/WebP"},
		{"damaged", []byte("private invalid data"), "不是有效的 PNG/JPEG/WebP"},
		{"AVIF", []byte("\x00\x00\x00\x20ftypavif0000000000000000"), "不是有效的 PNG/JPEG/WebP"},
		{"pixels", videoReferenceOversizedPNG(t), "为 7000×6000，超过 4000 万像素上限"},
		{"decode", videoReferenceImageFixture(t, "png")[:33], "参考图文件无法解码"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := canvasReferenceSnapshot(contract.MediaInputDTO{AssetID: "original", Name: `C:\private\营地·种植区.png`, Mime: "image/png", Data: tc.data}, "image", 3)
			if err == nil || !strings.Contains(err.Error(), "第 3 张参考图「营地·种植区.png」") || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), "private") {
				t.Fatal(err)
			}
		})
	}
}

func TestCanvasReferenceLegacyNameAndCheckpointRemainUnchanged(t *testing.T) {
	s, worker, token, _, id, _ := canvasReferenceFixture(t, false)
	state, err := s.canvasVideos.Load(testWorkflowContext(), 1)
	if err != nil {
		t.Fatal(err)
	}
	state.Jobs[0].References[0].Name = "旧版保存的别名.jpg"
	if err := s.canvasVideos.Save(testWorkflowContext(), 1, state); err != nil {
		t.Fatal(err)
	}
	_ = canvasReferenceIntent(t, s, worker, token, id)
	before, _ := s.canvasVideos.Load(testWorkflowContext(), 1)
	ref, _, err := s.CanvasVideoReference(worker, token, id, "own")
	if err != nil || ref.Name != "旧版保存的别名.jpg" || ref.Mime != "image/png" {
		t.Fatal("old snapshot was normalized while reading", ref, err)
	}
	after, _ := s.canvasVideos.Load(testWorkflowContext(), 1)
	if !reflect.DeepEqual(before.Jobs, after.Jobs) {
		t.Fatal("old checkpoint or snapshot changed")
	}
}

func TestVideoReferenceChannelsKeepThreeCorrectedImagesInOriginalOrder(t *testing.T) {
	for _, model := range []string{"canvas-protocol:fixture:seedance-2.0-fast", "browser:fixture:seedance-2.0-fast"} {
		t.Run(model, func(t *testing.T) {
			s := newTestService(t)
			assets := &externalTestAssets{files: map[string]AssetFile{
				"camp":   {Name: "营地·种植区.png", Mime: "image/png", Data: videoReferenceImageFixture(t, "jpeg")},
				"person": {Name: "人物 林昭.png", Mime: "image/png", Data: videoReferenceImageFixture(t, "webp")},
				"child":  {Name: "林芽", Mime: "application/octet-stream", Data: videoReferenceImageFixture(t, "png")},
			}}
			s.assets = assets
			node := NodeDTO{ID: "video", Role: roleVideo, Model: model, Input: "{{参考图:camp}}、{{参考图:person}}、{{参考图:child}}", Video: &VideoParamsDTO{Mode: "omni"}}
			for _, id := range []string{"camp", "person", "child"} {
				node.Attachments = append(node.Attachments, AttachmentDTO{AssetID: id, Name: assets.files[id].Name, Kind: "img"})
			}
			req := taskRequest(node, "run")
			if err := s.prepareVideoReferences(testWorkflowContext(), node, nil, nil, &req); err != nil {
				t.Fatal(err)
			}
			for i, want := range []struct{ name, mime string }{{"营地·种植区.jpg", "image/jpeg"}, {"人物 林昭.webp", "image/webp"}, {"林芽.png", "image/png"}} {
				if req.Images[i].Name != want.name || req.Images[i].Mime != want.mime || req.Images[i].Data != nil {
					t.Fatal(req.Images[i])
				}
			}
			original := assets.files["child"]
			original.Data = videoReferenceOversizedPNG(t)
			assets.files["child"] = original
			req = taskRequest(node, "run")
			err := s.prepareVideoReferences(testWorkflowContext(), node, nil, nil, &req)
			if err == nil || !strings.Contains(err.Error(), "第 3 张参考图「林芽」为 7000×6000") {
				t.Fatal(err)
			}
		})
	}
}
