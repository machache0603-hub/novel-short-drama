-- 每个本地资产根目录拥有独立的角色卡库。空作用域保留旧数据，由前端首次升级时归入当前目录。
ALTER TABLE characters ADD COLUMN library_scope TEXT NOT NULL DEFAULT '';
ALTER TABLE character_categories ADD COLUMN library_scope TEXT NOT NULL DEFAULT '';
ALTER TABLE character_relations ADD COLUMN library_scope TEXT NOT NULL DEFAULT '';
ALTER TABLE preset_canvas_images ADD COLUMN library_scope TEXT NOT NULL DEFAULT '';

ALTER TABLE character_categories DROP CONSTRAINT character_categories_user_id_name_key;
ALTER TABLE character_categories
    ADD CONSTRAINT character_categories_scope_name_unique UNIQUE (user_id, library_scope, name);

CREATE INDEX idx_characters_user_scope_order ON characters (user_id, library_scope, sort_order, id);
CREATE INDEX idx_character_categories_user_scope_created ON character_categories (user_id, library_scope, created_at, id);
CREATE INDEX idx_character_relations_user_scope ON character_relations (user_id, library_scope, id);
CREATE INDEX idx_preset_canvas_images_user_scope ON preset_canvas_images (user_id, library_scope, id);
