-- 管理后台封禁能力必须在 user 模块初始化前可用。
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'disabled'));
