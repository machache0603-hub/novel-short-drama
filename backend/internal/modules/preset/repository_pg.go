package preset

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pgRepository PostgreSQL 实现(prompt_presets / characters / character_images 三张表)。
type pgRepository struct {
	pool *pgxpool.Pool
}

func newPGRepository(pool *pgxpool.Pool) *pgRepository { return &pgRepository{pool: pool} }

/* ---------- 提示词 ---------- */

func (r *pgRepository) ListPrompts(ctx context.Context, userID int64) ([]promptEntity, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, user_id, title, category, body, extras, use_count, created_at, updated_at
		FROM prompt_presets WHERE user_id = $1 ORDER BY updated_at DESC, id DESC`, userID)
	if err != nil {
		return nil, fmt.Errorf("query prompts: %w", err)
	}
	defer rows.Close()
	out := []promptEntity{}
	for rows.Next() {
		var p promptEntity
		var extras []byte
		if err := rows.Scan(&p.ID, &p.UserID, &p.Title, &p.Category, &p.Body, &extras, &p.UseCount, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan prompt: %w", err)
		}
		if err := json.Unmarshal(extras, &p.Extras); err != nil {
			return nil, fmt.Errorf("parse prompt %d extras: %w", p.ID, err)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (r *pgRepository) GetPrompt(ctx context.Context, userID, id int64) (promptEntity, error) {
	var p promptEntity
	var extras []byte
	err := r.pool.QueryRow(ctx, `
		SELECT id, user_id, title, category, body, extras, use_count, created_at, updated_at
		FROM prompt_presets WHERE user_id = $1 AND id = $2`, userID, id).
		Scan(&p.ID, &p.UserID, &p.Title, &p.Category, &p.Body, &extras, &p.UseCount, &p.CreatedAt, &p.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return promptEntity{}, ErrPromptNotFound
	}
	if err != nil {
		return promptEntity{}, fmt.Errorf("get prompt %d: %w", id, err)
	}
	if err := json.Unmarshal(extras, &p.Extras); err != nil {
		return promptEntity{}, fmt.Errorf("parse prompt %d extras: %w", id, err)
	}
	return p, nil
}

// marshalExtras 附加提示词列表 → JSONB 参数;nil 存为空数组。
func marshalExtras(extras []promptExtra) ([]byte, error) {
	if extras == nil {
		extras = []promptExtra{}
	}
	raw, err := json.Marshal(extras)
	if err != nil {
		return nil, fmt.Errorf("marshal prompt extras: %w", err)
	}
	return raw, nil
}

func (r *pgRepository) CreatePrompt(ctx context.Context, p promptEntity) (promptEntity, error) {
	extras, err := marshalExtras(p.Extras)
	if err != nil {
		return promptEntity{}, err
	}
	err = r.pool.QueryRow(ctx, `
		INSERT INTO prompt_presets (user_id, title, category, body, extras, use_count)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at, updated_at`,
		p.UserID, p.Title, p.Category, p.Body, extras, p.UseCount).
		Scan(&p.ID, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		return promptEntity{}, fmt.Errorf("insert prompt: %w", err)
	}
	return p, nil
}

func (r *pgRepository) UpdatePrompt(ctx context.Context, p promptEntity) error {
	extras, err := marshalExtras(p.Extras)
	if err != nil {
		return err
	}
	tag, err := r.pool.Exec(ctx, `
		UPDATE prompt_presets SET title = $1, category = $2, body = $3, extras = $4, use_count = $5, updated_at = $6
		WHERE user_id = $7 AND id = $8`,
		p.Title, p.Category, p.Body, extras, p.UseCount, p.UpdatedAt, p.UserID, p.ID)
	if err != nil {
		return fmt.Errorf("update prompt %d: %w", p.ID, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrPromptNotFound
	}
	return nil
}

func (r *pgRepository) DeletePrompt(ctx context.Context, userID, id int64) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM prompt_presets WHERE user_id = $1 AND id = $2`, userID, id)
	if err != nil {
		return fmt.Errorf("delete prompt %d: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrPromptNotFound
	}
	return nil
}

/* ---------- 角色卡 ---------- */

func (r *pgRepository) listImages(ctx context.Context, characterIDs []int64) (map[int64][]characterImageEntity, error) {
	images := map[int64][]characterImageEntity{}
	if len(characterIDs) == 0 {
		return images, nil
	}
	rows, err := r.pool.Query(ctx, `
		SELECT character_id, asset_id, note, is_primary, sort_order
		FROM character_images WHERE character_id = ANY($1) ORDER BY character_id, sort_order`, characterIDs)
	if err != nil {
		return nil, fmt.Errorf("query character images: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var im characterImageEntity
		if err := rows.Scan(&im.CharacterID, &im.AssetID, &im.Note, &im.IsPrimary, &im.SortOrder); err != nil {
			return nil, fmt.Errorf("scan character image: %w", err)
		}
		images[im.CharacterID] = append(images[im.CharacterID], im)
	}
	return images, rows.Err()
}

func (r *pgRepository) ListCharacters(ctx context.Context, userID int64, libraryScope *string) ([]characterEntity, map[int64][]characterImageEntity, error) {
	var scopeArg any
	if libraryScope != nil {
		scopeArg = *libraryScope
	}
	rows, err := r.pool.Query(ctx, `
		SELECT id, user_id, library_scope, name, aliases, description, kind, collection, sort_order, rel_x, rel_y, created_at, updated_at
		FROM characters
		WHERE user_id = $1 AND ($2::text IS NULL OR library_scope = $2)
		ORDER BY sort_order, id`, userID, scopeArg)
	if err != nil {
		return nil, nil, fmt.Errorf("query characters: %w", err)
	}
	defer rows.Close()
	out := []characterEntity{}
	ids := []int64{}
	for rows.Next() {
		var c characterEntity
		if err := rows.Scan(&c.ID, &c.UserID, &c.LibraryScope, &c.Name, &c.Aliases, &c.Description, &c.Kind, &c.Collection, &c.SortOrder, &c.RelX, &c.RelY, &c.CreatedAt, &c.UpdatedAt); err != nil {
			return nil, nil, fmt.Errorf("scan character: %w", err)
		}
		out = append(out, c)
		ids = append(ids, c.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	images, err := r.listImages(ctx, ids)
	if err != nil {
		return nil, nil, err
	}
	return out, images, nil
}

func (r *pgRepository) GetCharacter(ctx context.Context, userID, id int64) (characterEntity, []characterImageEntity, error) {
	var c characterEntity
	err := r.pool.QueryRow(ctx, `
		SELECT id, user_id, library_scope, name, aliases, description, kind, collection, sort_order, rel_x, rel_y, created_at, updated_at
		FROM characters WHERE user_id = $1 AND id = $2`, userID, id).
		Scan(&c.ID, &c.UserID, &c.LibraryScope, &c.Name, &c.Aliases, &c.Description, &c.Kind, &c.Collection, &c.SortOrder, &c.RelX, &c.RelY, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return characterEntity{}, nil, ErrCharacterNotFound
	}
	if err != nil {
		return characterEntity{}, nil, fmt.Errorf("get character %d: %w", id, err)
	}
	images, err := r.listImages(ctx, []int64{id})
	if err != nil {
		return characterEntity{}, nil, err
	}
	return c, images[id], nil
}

func (r *pgRepository) CreateCharacter(ctx context.Context, c characterEntity) (characterEntity, error) {
	err := r.pool.QueryRow(ctx, `
		INSERT INTO characters (user_id, library_scope, name, aliases, description, kind, collection, sort_order)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, created_at, updated_at`,
		c.UserID, c.LibraryScope, c.Name, c.Aliases, c.Description, c.Kind, c.Collection, c.SortOrder).
		Scan(&c.ID, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return characterEntity{}, fmt.Errorf("insert character: %w", err)
	}
	return c, nil
}

func (r *pgRepository) UpdateCharacter(ctx context.Context, c characterEntity) error {
	tag, err := r.pool.Exec(ctx, `
		UPDATE characters SET name = $1, aliases = $2, description = $3, kind = $4, collection = $5, sort_order = $6, updated_at = $7
		WHERE user_id = $8 AND id = $9`,
		c.Name, c.Aliases, c.Description, c.Kind, c.Collection, c.SortOrder, c.UpdatedAt, c.UserID, c.ID)
	if err != nil {
		return fmt.Errorf("update character %d: %w", c.ID, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrCharacterNotFound
	}
	return nil
}

func (r *pgRepository) ListCharacterCategories(ctx context.Context, userID int64, libraryScope string) ([]characterCategoryEntity, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, user_id, library_scope, name, created_at, updated_at
		FROM character_categories WHERE user_id = $1 AND ($2 = '*' OR library_scope = $2) ORDER BY created_at, id`, userID, libraryScope)
	if err != nil {
		return nil, fmt.Errorf("query character categories: %w", err)
	}
	defer rows.Close()
	out := []characterCategoryEntity{}
	for rows.Next() {
		var item characterCategoryEntity
		if err := rows.Scan(&item.ID, &item.UserID, &item.LibraryScope, &item.Name, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan character category: %w", err)
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *pgRepository) CreateCharacterCategory(ctx context.Context, item characterCategoryEntity) (characterCategoryEntity, error) {
	err := r.pool.QueryRow(ctx, `
		INSERT INTO character_categories (user_id, library_scope, name, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (user_id, library_scope, name) DO UPDATE SET name = EXCLUDED.name
		RETURNING id, created_at, updated_at`,
		item.UserID, item.LibraryScope, item.Name, item.CreatedAt, item.UpdatedAt).
		Scan(&item.ID, &item.CreatedAt, &item.UpdatedAt)
	if err != nil {
		return characterCategoryEntity{}, fmt.Errorf("insert character category: %w", err)
	}
	return item, nil
}

func (r *pgRepository) RenameCharacterCategory(ctx context.Context, userID int64, libraryScope, from, to string) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin rename character category: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var exists bool
	if err := tx.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM character_categories WHERE user_id = $1 AND library_scope = $2 AND name = $3)`, userID, libraryScope, from,
	).Scan(&exists); err != nil {
		return fmt.Errorf("check character category: %w", err)
	}
	if !exists {
		return ErrCategoryNotFound
	}
	if err := tx.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM character_categories WHERE user_id = $1 AND library_scope = $2 AND name = $3)`, userID, libraryScope, to,
	).Scan(&exists); err != nil {
		return fmt.Errorf("check target character category: %w", err)
	}
	if exists {
		return ErrCategoryTaken
	}
	if _, err := tx.Exec(ctx,
		`UPDATE character_categories SET name = $1, updated_at = now() WHERE user_id = $2 AND library_scope = $3 AND name = $4`, to, userID, libraryScope, from,
	); err != nil {
		return fmt.Errorf("rename character category: %w", err)
	}
	if _, err := tx.Exec(ctx,
		`UPDATE characters SET collection = $1, updated_at = now() WHERE user_id = $2 AND library_scope = $3 AND collection = $4`, to, userID, libraryScope, from,
	); err != nil {
		return fmt.Errorf("move characters to renamed category: %w", err)
	}
	if _, err := tx.Exec(ctx,
		`UPDATE preset_canvas_images SET collection = $1, updated_at = now() WHERE user_id = $2 AND library_scope = $3 AND collection = $4`, to, userID, libraryScope, from,
	); err != nil {
		return fmt.Errorf("move canvas images to renamed category: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit rename character category: %w", err)
	}
	return nil
}

func (r *pgRepository) DeleteCharacterCategory(ctx context.Context, userID int64, libraryScope, name string) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin delete character category: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	tag, err := tx.Exec(ctx, `DELETE FROM character_categories WHERE user_id = $1 AND library_scope = $2 AND name = $3`, userID, libraryScope, name)
	if err != nil {
		return fmt.Errorf("delete character category: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrCategoryNotFound
	}
	if _, err := tx.Exec(ctx,
		`UPDATE characters SET collection = '', updated_at = now() WHERE user_id = $1 AND library_scope = $2 AND collection = $3`, userID, libraryScope, name,
	); err != nil {
		return fmt.Errorf("unclassify characters: %w", err)
	}
	if _, err := tx.Exec(ctx,
		`UPDATE preset_canvas_images SET collection = '', updated_at = now() WHERE user_id = $1 AND library_scope = $2 AND collection = $3`, userID, libraryScope, name,
	); err != nil {
		return fmt.Errorf("unclassify canvas images: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit delete character category: %w", err)
	}
	return nil
}

func (r *pgRepository) DeleteCharacter(ctx context.Context, userID, id int64) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM characters WHERE user_id = $1 AND id = $2`, userID, id)
	if err != nil {
		return fmt.Errorf("delete character %d: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrCharacterNotFound
	}
	return nil
}

func (r *pgRepository) SetCharacterImages(ctx context.Context, userID, characterID int64, images []characterImageEntity) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin set images: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var owner int64
	err = tx.QueryRow(ctx, `SELECT user_id FROM characters WHERE id = $1`, characterID).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && owner != userID) {
		return ErrCharacterNotFound
	}
	if err != nil {
		return fmt.Errorf("check character %d: %w", characterID, err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM character_images WHERE character_id = $1`, characterID); err != nil {
		return fmt.Errorf("clear character %d images: %w", characterID, err)
	}
	for _, im := range images {
		if _, err := tx.Exec(ctx, `
			INSERT INTO character_images (character_id, asset_id, note, is_primary, sort_order)
			VALUES ($1, $2, $3, $4, $5)`,
			characterID, im.AssetID, im.Note, im.IsPrimary, im.SortOrder); err != nil {
			return fmt.Errorf("insert character %d image: %w", characterID, err)
		}
	}
	return tx.Commit(ctx)
}

func (r *pgRepository) SetCharacterPos(ctx context.Context, userID, id int64, x, y int) error {
	tag, err := r.pool.Exec(ctx, `
		UPDATE characters SET rel_x = $1, rel_y = $2 WHERE user_id = $3 AND id = $4`, x, y, userID, id)
	if err != nil {
		return fmt.Errorf("set character %d position: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrCharacterNotFound
	}
	return nil
}

func (r *pgRepository) ClearCharacterPos(ctx context.Context, userID, id int64) error {
	tag, err := r.pool.Exec(ctx, `
		UPDATE characters SET rel_x = NULL, rel_y = NULL WHERE user_id = $1 AND id = $2`, userID, id)
	if err != nil {
		return fmt.Errorf("clear character %d position: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrCharacterNotFound
	}
	return nil
}

/* ---------- 画布参考图 ---------- */

func (r *pgRepository) ListCanvasImages(ctx context.Context, userID int64, libraryScope string) ([]canvasImageEntity, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, user_id, library_scope, asset_id, collection, x, y, created_at, updated_at
		FROM preset_canvas_images WHERE user_id = $1 AND ($2 = '*' OR library_scope = $2) ORDER BY id`, userID, libraryScope)
	if err != nil {
		return nil, fmt.Errorf("query canvas images: %w", err)
	}
	defer rows.Close()
	out := []canvasImageEntity{}
	for rows.Next() {
		var e canvasImageEntity
		if err := rows.Scan(&e.ID, &e.UserID, &e.LibraryScope, &e.AssetID, &e.Collection, &e.X, &e.Y, &e.CreatedAt, &e.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan canvas image: %w", err)
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (r *pgRepository) CreateCanvasImage(ctx context.Context, e canvasImageEntity) (canvasImageEntity, error) {
	err := r.pool.QueryRow(ctx, `
		INSERT INTO preset_canvas_images (user_id, library_scope, asset_id, collection, x, y)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at, updated_at`,
		e.UserID, e.LibraryScope, e.AssetID, e.Collection, e.X, e.Y).
		Scan(&e.ID, &e.CreatedAt, &e.UpdatedAt)
	if err != nil {
		return canvasImageEntity{}, fmt.Errorf("insert canvas image: %w", err)
	}
	return e, nil
}

func (r *pgRepository) SetCanvasImagePos(ctx context.Context, userID, id int64, x, y int) error {
	tag, err := r.pool.Exec(ctx, `
		UPDATE preset_canvas_images SET x = $1, y = $2, updated_at = now() WHERE user_id = $3 AND id = $4`,
		x, y, userID, id)
	if err != nil {
		return fmt.Errorf("set canvas image %d position: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrCanvasImageNotFound
	}
	return nil
}

func (r *pgRepository) DeleteCanvasImage(ctx context.Context, userID, id int64) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM preset_canvas_images WHERE user_id = $1 AND id = $2`, userID, id)
	if err != nil {
		return fmt.Errorf("delete canvas image %d: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrCanvasImageNotFound
	}
	return nil
}

func (r *pgRepository) RebaseLocalAssetRefs(ctx context.Context, userID int64, libraryScope, fromAssetID, toAssetID string) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin rebase local asset references: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `
		UPDATE character_images ci
		SET asset_id = $1 || substring(ci.asset_id FROM char_length($2) + 1)
		FROM characters c
		WHERE ci.character_id = c.id
		  AND c.user_id = $3 AND c.library_scope = $4
		  AND (ci.asset_id = $2 OR left(ci.asset_id, char_length($2) + 1) = $2 || '/')`,
		toAssetID, fromAssetID, userID, libraryScope); err != nil {
		return fmt.Errorf("rebase character image references: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE preset_canvas_images
		SET asset_id = $1 || substring(asset_id FROM char_length($2) + 1), updated_at = now()
		WHERE user_id = $3 AND library_scope = $4
		  AND (asset_id = $2 OR left(asset_id, char_length($2) + 1) = $2 || '/')`,
		toAssetID, fromAssetID, userID, libraryScope); err != nil {
		return fmt.Errorf("rebase canvas image references: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit rebase local asset references: %w", err)
	}
	return nil
}

/* ---------- 角色关系 ---------- */

func (r *pgRepository) ListRelations(ctx context.Context, userID int64, libraryScope *string) ([]characterRelationEntity, error) {
	var scopeArg any
	if libraryScope != nil {
		scopeArg = *libraryScope
	}
	rows, err := r.pool.Query(ctx, `
		SELECT id, user_id, library_scope, a_id, b_id, label_ab, label_ba, created_at, updated_at
		FROM character_relations
		WHERE user_id = $1 AND ($2::text IS NULL OR library_scope = $2)
		ORDER BY id`, userID, scopeArg)
	if err != nil {
		return nil, fmt.Errorf("query relations: %w", err)
	}
	defer rows.Close()
	out := []characterRelationEntity{}
	for rows.Next() {
		var rel characterRelationEntity
		if err := rows.Scan(&rel.ID, &rel.UserID, &rel.LibraryScope, &rel.AID, &rel.BID, &rel.LabelAB, &rel.LabelBA, &rel.CreatedAt, &rel.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan relation: %w", err)
		}
		out = append(out, rel)
	}
	return out, rows.Err()
}

func (r *pgRepository) UpsertRelation(ctx context.Context, rel characterRelationEntity) (characterRelationEntity, error) {
	err := r.pool.QueryRow(ctx, `
		INSERT INTO character_relations (user_id, library_scope, a_id, b_id, label_ab, label_ba)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT ON CONSTRAINT character_relations_pair_unique
		DO UPDATE SET library_scope = EXCLUDED.library_scope, label_ab = EXCLUDED.label_ab, label_ba = EXCLUDED.label_ba, updated_at = now()
		RETURNING id, created_at, updated_at`,
		rel.UserID, rel.LibraryScope, rel.AID, rel.BID, rel.LabelAB, rel.LabelBA).
		Scan(&rel.ID, &rel.CreatedAt, &rel.UpdatedAt)
	if err != nil {
		return characterRelationEntity{}, fmt.Errorf("upsert relation: %w", err)
	}
	return rel, nil
}

func (r *pgRepository) DeleteRelation(ctx context.Context, userID, id int64) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM character_relations WHERE user_id = $1 AND id = $2`, userID, id)
	if err != nil {
		return fmt.Errorf("delete relation %d: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrRelationNotFound
	}
	return nil
}

// ClaimLegacyScope 使用一个事务将历史空作用域数据归入首个本地资产目录。
func (r *pgRepository) ClaimLegacyScope(ctx context.Context, userID int64, libraryScope string) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin claim legacy scope: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// 若重试前目标作用域已有同名分类，保留目标数据并去除待迁移重复项。
	if _, err := tx.Exec(ctx, `
		DELETE FROM character_categories legacy
		USING character_categories target
		WHERE legacy.user_id = $1 AND legacy.library_scope = ''
		  AND target.user_id = $1 AND target.library_scope = $2
		  AND legacy.name = target.name`, userID, libraryScope); err != nil {
		return fmt.Errorf("deduplicate legacy categories: %w", err)
	}
	statements := []string{
		`UPDATE characters SET library_scope = $1, updated_at = now() WHERE user_id = $2 AND library_scope = ''`,
		`UPDATE character_categories SET library_scope = $1, updated_at = now() WHERE user_id = $2 AND library_scope = ''`,
		`UPDATE character_relations SET library_scope = $1, updated_at = now() WHERE user_id = $2 AND library_scope = ''`,
		`UPDATE preset_canvas_images SET library_scope = $1, updated_at = now() WHERE user_id = $2 AND library_scope = ''`,
	}
	for _, statement := range statements {
		if _, err := tx.Exec(ctx, statement, libraryScope, userID); err != nil {
			return fmt.Errorf("move legacy preset data: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit claim legacy scope: %w", err)
	}
	return nil
}
