-- 预设提示词新增「可替换提示词」附表(如时间/天气替换段);默认复制仍只复制主提示词
ALTER TABLE prompt_presets ADD COLUMN extra TEXT NOT NULL DEFAULT '';
