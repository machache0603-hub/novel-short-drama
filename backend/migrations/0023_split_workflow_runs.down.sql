-- 回滚时完整还原旧 JSON，不丢弃历史正文。
UPDATE workflows w SET data = (w.data - 'lastRunId') || jsonb_build_object(
    'runs', COALESCE((SELECT jsonb_agg(r.data ORDER BY r.data->>'startedAt' DESC, r.id DESC) FROM workflow_runs r WHERE r.workflow_id = w.id), '[]'::jsonb)
) || COALESCE((SELECT jsonb_build_object('lastRun', r.data) FROM workflow_runs r WHERE r.workflow_id = w.id AND r.run_id = w.data->>'lastRunId'), '{}'::jsonb);
DROP TABLE workflow_runs;
