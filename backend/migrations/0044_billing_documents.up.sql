CREATE TABLE IF NOT EXISTS billing_documents (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_key TEXT NOT NULL UNIQUE,
    revision BIGINT NOT NULL DEFAULT 1,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_documents_key_prefix ON billing_documents (document_key text_pattern_ops);
CREATE INDEX IF NOT EXISTS billing_documents_pending ON billing_documents (document_key) WHERE data->>'hasPendingActions'='true';
