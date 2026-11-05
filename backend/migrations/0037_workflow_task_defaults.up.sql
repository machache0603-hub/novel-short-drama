CREATE TABLE workflow_task_defaults (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision BIGINT NOT NULL CHECK (revision > 0),
    items JSONB NOT NULL CHECK (jsonb_typeof(items) = 'object'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
