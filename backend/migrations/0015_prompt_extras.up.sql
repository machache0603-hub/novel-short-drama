-- 预设提示词的附加提示词升级为结构化列表:每条独立(名称 + 用途描述 + 内容)。
-- 旧的单段 extra 文本迁移为一条附加提示词,随后删除旧列。
ALTER TABLE prompt_presets ADD COLUMN extras JSONB NOT NULL DEFAULT '[]';
UPDATE prompt_presets
SET extras = jsonb_build_array(jsonb_build_object('title', '替换词表', 'note', '', 'body', extra))
WHERE extra <> '';
ALTER TABLE prompt_presets DROP COLUMN extra;
