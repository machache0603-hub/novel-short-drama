package preset

import (
	"encoding/json"
	"net/http"
	"strconv"

	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

const (
	maxBodySize     = 1 << 20  // 关系等普通 JSON 请求体上限 1MB
	maxTextBodySize = 32 << 20 // 提示词、人物描述业务上不限制字数，传输层保留 32MB 安全边界
)

type handler struct {
	svc Service
}

func (h *handler) decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	return h.decodeWithLimit(w, r, dst, maxBodySize)
}

func (h *handler) decodePrompt(w http.ResponseWriter, r *http.Request, dst any) bool {
	return h.decodeWithLimit(w, r, dst, maxTextBodySize)
}

func (h *handler) decodeCharacter(w http.ResponseWriter, r *http.Request, dst any) bool {
	return h.decodeWithLimit(w, r, dst, maxTextBodySize)
}

func (h *handler) decodeWithLimit(w http.ResponseWriter, r *http.Request, dst any, limit int64) bool {
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	return true
}

func pathID(r *http.Request, name string) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	return id, err == nil && id > 0
}

func libraryScope(r *http.Request) string { return r.URL.Query().Get("scope") }

// 列表接口不带 scope 时保留“全部角色卡”能力，供工作流选择器使用；
// 显式 ?scope= 则代表历史空作用域。
func optionalLibraryScope(r *http.Request) *string {
	if !r.URL.Query().Has("scope") {
		return nil
	}
	scope := libraryScope(r)
	return &scope
}

/* ---------- 提示词 ---------- */

func (h *handler) listPrompts(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListPrompts(r.Context(), r.URL.Query().Get("category"), r.URL.Query().Get("q"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}

func (h *handler) createPrompt(w http.ResponseWriter, r *http.Request) {
	var req PromptReq
	if !h.decodePrompt(w, r, &req) {
		return
	}
	item, err := h.svc.CreatePrompt(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) updatePrompt(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrPromptNotFound)
		return
	}
	var req PromptReq
	if !h.decodePrompt(w, r, &req) {
		return
	}
	item, err := h.svc.UpdatePrompt(r.Context(), id, req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) deletePrompt(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrPromptNotFound)
		return
	}
	if err := h.svc.DeletePrompt(r.Context(), id); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

/* ---------- 角色卡 ---------- */

func (h *handler) listCharacterCategories(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListCharacterCategories(r.Context(), libraryScope(r))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}

func (h *handler) createCharacterCategory(w http.ResponseWriter, r *http.Request) {
	var req CharacterCategoryReq
	if !h.decode(w, r, &req) {
		return
	}
	item, err := h.svc.CreateCharacterCategory(r.Context(), libraryScope(r), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) renameCharacterCategory(w http.ResponseWriter, r *http.Request) {
	var req CharacterCategoryReq
	if !h.decode(w, r, &req) {
		return
	}
	item, err := h.svc.RenameCharacterCategory(r.Context(), libraryScope(r), r.PathValue("name"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) deleteCharacterCategory(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteCharacterCategory(r.Context(), libraryScope(r), r.PathValue("name")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) listCharacters(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListCharacters(r.Context(), optionalLibraryScope(r))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}

func (h *handler) createCharacter(w http.ResponseWriter, r *http.Request) {
	var req CharacterReq
	if !h.decodeCharacter(w, r, &req) {
		return
	}
	item, err := h.svc.CreateCharacter(r.Context(), libraryScope(r), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) updateCharacter(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrCharacterNotFound)
		return
	}
	var req CharacterReq
	if !h.decodeCharacter(w, r, &req) {
		return
	}
	item, err := h.svc.UpdateCharacter(r.Context(), id, req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) deleteCharacter(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrCharacterNotFound)
		return
	}
	if err := h.svc.DeleteCharacter(r.Context(), id); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) setCharacterImages(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrCharacterNotFound)
		return
	}
	var req ImagesReq
	if !h.decode(w, r, &req) {
		return
	}
	item, err := h.svc.SetCharacterImages(r.Context(), id, req.Images)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

/* ---------- 角色关系 ---------- */

func (h *handler) setCharacterPosition(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrCharacterNotFound)
		return
	}
	var req PositionReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.SetCharacterPosition(r.Context(), id, req); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) listRelations(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListRelations(r.Context(), optionalLibraryScope(r))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}

func (h *handler) upsertRelation(w http.ResponseWriter, r *http.Request) {
	var req RelationReq
	if !h.decode(w, r, &req) {
		return
	}
	item, err := h.svc.UpsertRelation(r.Context(), libraryScope(r), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) deleteRelation(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrRelationNotFound)
		return
	}
	if err := h.svc.DeleteRelation(r.Context(), id); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

/* ---------- 画布参考图 ---------- */

func (h *handler) clearCharacterPosition(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrCharacterNotFound)
		return
	}
	if err := h.svc.ClearCharacterPosition(r.Context(), id); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) listCanvasImages(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListCanvasImages(r.Context(), libraryScope(r))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}

func (h *handler) createCanvasImage(w http.ResponseWriter, r *http.Request) {
	var req CanvasImageReq
	if !h.decode(w, r, &req) {
		return
	}
	item, err := h.svc.CreateCanvasImage(r.Context(), libraryScope(r), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}

func (h *handler) setCanvasImagePosition(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrCanvasImageNotFound)
		return
	}
	var req PositionReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.SetCanvasImagePosition(r.Context(), id, req); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) deleteCanvasImage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r, "id")
	if !ok {
		response.Error(w, ErrCanvasImageNotFound)
		return
	}
	if err := h.svc.DeleteCanvasImage(r.Context(), id); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) rebaseLocalAssetRefs(w http.ResponseWriter, r *http.Request) {
	var req RebaseLocalAssetRefsReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.RebaseLocalAssetRefs(r.Context(), libraryScope(r), req); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) claimLegacyScope(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.ClaimLegacyScope(r.Context(), libraryScope(r)); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}
