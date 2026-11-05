-- 独立审计记录不随用户或画布删除级联清除。
CREATE TABLE workflow_usage_records (
    id TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    search_text TEXT NOT NULL,
    summary JSONB NOT NULL,
    data JSONB NOT NULL
);
CREATE INDEX workflow_usage_created ON workflow_usage_records(created_at DESC, id DESC);
CREATE INDEX workflow_usage_user ON workflow_usage_records(user_id, created_at DESC, id DESC);
CREATE INDEX workflow_usage_status ON workflow_usage_records(status, created_at DESC, id DESC);
CREATE INDEX workflow_usage_kind ON workflow_usage_records(kind, created_at DESC, id DESC);
