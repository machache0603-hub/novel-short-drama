-- 为用户创作数据增加所有权；升级旧库时统一归属给首个管理员。
ALTER TABLE workflows ADD COLUMN user_id BIGINT;
ALTER TABLE workflow_templates ADD COLUMN user_id BIGINT;
ALTER TABLE user_models ADD COLUMN user_id BIGINT;
ALTER TABLE workspace_entries ADD COLUMN user_id BIGINT;
ALTER TABLE assets ADD COLUMN user_id BIGINT;

DO $$
DECLARE
    owner_id BIGINT;
BEGIN
    SELECT id INTO owner_id FROM users ORDER BY (role = 'admin') DESC, id LIMIT 1;
    IF owner_id IS NULL AND (
        EXISTS (SELECT 1 FROM workflows) OR
        EXISTS (SELECT 1 FROM workflow_templates) OR
        EXISTS (SELECT 1 FROM user_models) OR
        EXISTS (SELECT 1 FROM workspace_entries) OR
        EXISTS (SELECT 1 FROM assets)
    ) THEN
        RAISE EXCEPTION 'cannot assign legacy resources: no user exists';
    END IF;
    UPDATE workflows SET user_id = owner_id WHERE user_id IS NULL;
    UPDATE workflow_templates SET user_id = owner_id WHERE user_id IS NULL;
    UPDATE user_models SET user_id = owner_id WHERE user_id IS NULL;
    UPDATE workspace_entries SET user_id = owner_id WHERE user_id IS NULL;
    UPDATE assets SET user_id = owner_id WHERE user_id IS NULL;
END $$;

ALTER TABLE workflows ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE workflow_templates ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE user_models ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE workspace_entries ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE assets ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE workflows ADD CONSTRAINT workflows_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE workflow_templates ADD CONSTRAINT workflow_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE user_models ADD CONSTRAINT user_models_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE workspace_entries ADD CONSTRAINT workspace_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE assets ADD CONSTRAINT assets_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE workflows DROP CONSTRAINT workflows_wf_id_key;
ALTER TABLE workflow_templates DROP CONSTRAINT workflow_templates_tpl_id_key;
ALTER TABLE user_models DROP CONSTRAINT user_models_model_id_key;
ALTER TABLE workspace_entries DROP CONSTRAINT workspace_entries_path_key;
ALTER TABLE assets DROP CONSTRAINT assets_asset_id_key;
ALTER TABLE assets DROP CONSTRAINT assets_path_key;

ALTER TABLE workflows ADD CONSTRAINT workflows_user_wf_unique UNIQUE (user_id, wf_id);
ALTER TABLE workflow_templates ADD CONSTRAINT workflow_templates_user_tpl_unique UNIQUE (user_id, tpl_id);
ALTER TABLE user_models ADD CONSTRAINT user_models_user_model_unique UNIQUE (user_id, model_id);
ALTER TABLE workspace_entries ADD CONSTRAINT workspace_entries_user_path_unique UNIQUE (user_id, path);
ALTER TABLE assets ADD CONSTRAINT assets_user_asset_unique UNIQUE (user_id, asset_id);
ALTER TABLE assets ADD CONSTRAINT assets_user_path_unique UNIQUE (user_id, path);

CREATE INDEX idx_workflows_user_updated ON workflows (user_id, updated_at DESC);
CREATE INDEX idx_assets_user_path ON assets (user_id, path);
