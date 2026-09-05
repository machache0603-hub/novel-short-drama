-- 角色卡分类:人物 / 场景 / 道具,便于名册按类查看。存英文代码,默认 character。
ALTER TABLE characters ADD COLUMN kind TEXT NOT NULL DEFAULT 'character';
CREATE INDEX idx_characters_user_kind ON characters (user_id, kind);
