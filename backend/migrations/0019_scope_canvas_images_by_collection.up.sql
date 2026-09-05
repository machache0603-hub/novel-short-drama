-- 关系画布参考图随角色卡作品分类隔离；旧数据归入「未分类」。
ALTER TABLE preset_canvas_images ADD COLUMN collection TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_preset_canvas_images_user_collection ON preset_canvas_images (user_id, collection, id);
