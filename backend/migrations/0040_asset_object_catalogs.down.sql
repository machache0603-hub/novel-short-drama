-- Only revert after exporting all active OSS bodies and metadata back to the legacy store.
-- Refuse a destructive rollback while an authoritative catalog exists.
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM asset_object_catalogs) THEN
        RAISE EXCEPTION 'Export OSS asset catalogs before reverting this migration';
    END IF;
END $$;
DROP TABLE asset_object_catalogs;
