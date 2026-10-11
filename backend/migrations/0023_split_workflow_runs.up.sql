-- 定义与运行正文分开，自动保存不再重写最近十次运行的全部产物。
CREATE TABLE workflow_runs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workflow_id BIGINT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL,
    data JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workflow_id, run_id)
);
INSERT INTO workflow_runs (workflow_id, run_id, data)
SELECT DISTINCT ON (w.id, r->>'id') w.id, r->>'id', r
FROM workflows w CROSS JOIN LATERAL jsonb_array_elements(
    COALESCE(NULLIF(w.data->'runs', 'null'::jsonb), '[]'::jsonb) ||
    CASE WHEN w.data->'lastRun'->>'id' IS NOT NULL THEN jsonb_build_array(w.data->'lastRun') ELSE '[]'::jsonb END
) r
WHERE r->>'id' IS NOT NULL;
UPDATE workflows SET data = (data - 'runs' - 'lastRun') ||
    CASE WHEN data->'lastRun'->>'id' IS NOT NULL THEN jsonb_build_object('lastRunId', data->'lastRun'->>'id') ELSE '{}'::jsonb END;
