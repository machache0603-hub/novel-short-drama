CREATE TABLE workflow_concurrency_settings (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    singleton BOOLEAN NOT NULL DEFAULT TRUE UNIQUE CHECK (singleton),
    per_user INTEGER NOT NULL CHECK (per_user BETWEEN 1 AND 64),
    per_provider INTEGER NOT NULL CHECK (per_provider BETWEEN 1 AND 64),
    revision BIGINT NOT NULL CHECK (revision > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
