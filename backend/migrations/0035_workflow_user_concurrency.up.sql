CREATE TABLE workflow_user_concurrency (
    user_id BIGINT PRIMARY KEY CHECK (user_id > 0),
    concurrency_limit INTEGER NOT NULL CHECK (concurrency_limit BETWEEN 0 AND 64),
    revision BIGINT NOT NULL CHECK (revision > 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
