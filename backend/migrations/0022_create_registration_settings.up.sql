-- 邀请码注册默认关闭，仅保存加盐哈希；单个邀请码可重复使用。
CREATE TABLE registration_settings (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    settings_key TEXT NOT NULL UNIQUE CHECK (settings_key = 'default'),
    invite_enabled BOOLEAN NOT NULL DEFAULT false,
    invite_hash TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (NOT invite_enabled OR invite_hash <> '')
);
