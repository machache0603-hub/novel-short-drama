DROP INDEX IF EXISTS idx_assets_user_path;
DROP INDEX IF EXISTS idx_workflows_user_updated;

ALTER TABLE assets DROP CONSTRAINT assets_user_path_unique;
ALTER TABLE assets DROP CONSTRAINT assets_user_asset_unique;
ALTER TABLE workspace_entries DROP CONSTRAINT workspace_entries_user_path_unique;
ALTER TABLE user_models DROP CONSTRAINT user_models_user_model_unique;
ALTER TABLE workflow_templates DROP CONSTRAINT workflow_templates_user_tpl_unique;
ALTER TABLE workflows DROP CONSTRAINT workflows_user_wf_unique;

ALTER TABLE assets ADD CONSTRAINT assets_asset_id_key UNIQUE (asset_id);
ALTER TABLE assets ADD CONSTRAINT assets_path_key UNIQUE (path);
ALTER TABLE workspace_entries ADD CONSTRAINT workspace_entries_path_key UNIQUE (path);
ALTER TABLE user_models ADD CONSTRAINT user_models_model_id_key UNIQUE (model_id);
ALTER TABLE workflow_templates ADD CONSTRAINT workflow_templates_tpl_id_key UNIQUE (tpl_id);
ALTER TABLE workflows ADD CONSTRAINT workflows_wf_id_key UNIQUE (wf_id);

ALTER TABLE assets DROP COLUMN user_id;
ALTER TABLE workspace_entries DROP COLUMN user_id;
ALTER TABLE user_models DROP COLUMN user_id;
ALTER TABLE workflow_templates DROP COLUMN user_id;
ALTER TABLE workflows DROP COLUMN user_id;
