-- 人物、场景、道具是三套独立名册：同一资产目录内允许不同类型使用同名，
-- 同一类型内仍保持名称唯一，避免导入时产生无法区分的重复资料。
ALTER TABLE characters DROP CONSTRAINT characters_user_id_name_key;
ALTER TABLE characters
    ADD CONSTRAINT characters_scope_kind_name_unique
    UNIQUE (user_id, library_scope, kind, name);

CREATE INDEX idx_characters_user_scope_kind_name
    ON characters (user_id, library_scope, kind, name);
