ALTER TABLE prompt_presets ADD COLUMN extra TEXT NOT NULL DEFAULT '';
UPDATE prompt_presets SET extra = COALESCE(extras->0->>'body', '') WHERE jsonb_array_length(extras) > 0;
ALTER TABLE prompt_presets DROP COLUMN extras;
