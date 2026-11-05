CREATE TABLE IF NOT EXISTS video_api_state (
    id smallint PRIMARY KEY CHECK (id = 1),
    data jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
