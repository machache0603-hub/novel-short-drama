DROP INDEX IF EXISTS idx_preset_canvas_images_user_scope;
DROP INDEX IF EXISTS idx_character_relations_user_scope;
DROP INDEX IF EXISTS idx_character_categories_user_scope_created;
DROP INDEX IF EXISTS idx_characters_user_scope_order;

ALTER TABLE character_categories DROP CONSTRAINT character_categories_scope_name_unique;
-- 回滚到全局分类时，同名分类只保留最早一条。
DELETE FROM character_categories newer
USING character_categories older
WHERE newer.user_id = older.user_id
  AND newer.name = older.name
  AND newer.id > older.id;
ALTER TABLE character_categories
    ADD CONSTRAINT character_categories_user_id_name_key UNIQUE (user_id, name);

ALTER TABLE preset_canvas_images DROP COLUMN library_scope;
ALTER TABLE character_relations DROP COLUMN library_scope;
ALTER TABLE character_categories DROP COLUMN library_scope;
ALTER TABLE characters DROP COLUMN library_scope;
