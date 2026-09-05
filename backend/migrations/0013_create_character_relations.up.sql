-- 角色关系:两个角色之间双向各自称谓(可只填一边);characters 增加关系图画布坐标
ALTER TABLE characters ADD COLUMN rel_x INTEGER, ADD COLUMN rel_y INTEGER;

CREATE TABLE character_relations (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    a_id BIGINT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    b_id BIGINT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    label_ab TEXT NOT NULL DEFAULT '',
    label_ba TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT character_relations_pair_unique UNIQUE (user_id, a_id, b_id)
);
CREATE INDEX idx_character_relations_user ON character_relations (user_id);
