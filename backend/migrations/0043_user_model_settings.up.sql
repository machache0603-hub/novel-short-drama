-- 用户自建文本模型：所属连接（同一地址与 Key 下的多个模型）、连接名称，以及模型系列/接口协议/网关/能力/思考参数。
-- 均有默认值：旧记录保持原有调用方式；旧后端按列读写时忽略这些列。
ALTER TABLE user_models ADD COLUMN IF NOT EXISTS connection_id TEXT NOT NULL DEFAULT '';
ALTER TABLE user_models ADD COLUMN IF NOT EXISTS connection_name TEXT NOT NULL DEFAULT '';
ALTER TABLE user_models ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb;
