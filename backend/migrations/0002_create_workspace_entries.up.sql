-- workspace 模块的持久化:目录与文件都是一行,path 为规范化相对路径,目录 content 恒为空
CREATE TABLE workspace_entries (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    is_dir BOOLEAN NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
