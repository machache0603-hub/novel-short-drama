DROP INDEX IF EXISTS idx_characters_user_collection_kind;
ALTER TABLE characters DROP COLUMN collection;

DROP TABLE character_categories;
