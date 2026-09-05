-- 角色卡作品分类:分类本身可在没有角色时独立存在;角色名仍保持用户全库唯一,避免工作流引用歧义。
CREATE TABLE character_categories (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, name)
);

ALTER TABLE characters ADD COLUMN collection TEXT NOT NULL DEFAULT '';

CREATE INDEX idx_character_categories_user_created ON character_categories (user_id, created_at, id);
CREATE INDEX idx_characters_user_collection_kind ON characters (user_id, collection, kind);
