DROP INDEX IF EXISTS idx_characters_user_scope_kind_name;
ALTER TABLE characters DROP CONSTRAINT characters_scope_kind_name_unique;

-- 回滚旧约束时保留全部资料；跨类型同名项追加稳定后缀，避免删除用户数据。
WITH duplicated AS (
    SELECT id,
           row_number() OVER (PARTITION BY user_id, name ORDER BY id) AS duplicate_no
    FROM characters
)
UPDATE characters AS c
SET name = c.name || ' (' || c.kind || '-' || c.id || ')',
    updated_at = now()
FROM duplicated AS d
WHERE c.id = d.id AND d.duplicate_no > 1;

ALTER TABLE characters
    ADD CONSTRAINT characters_user_id_name_key UNIQUE (user_id, name);
