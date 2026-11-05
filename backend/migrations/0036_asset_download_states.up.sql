ALTER TABLE assets
 ADD COLUMN content_revision BIGINT NOT NULL DEFAULT 0 CHECK (content_revision >= 0),
 ADD COLUMN download_status TEXT NOT NULL DEFAULT '' CHECK (download_status IN ('', 'browser', 'saved')),
 ADD COLUMN download_at TIMESTAMPTZ,
 ADD CONSTRAINT asset_download_timestamp CHECK ((download_status = '') = (download_at IS NULL));
