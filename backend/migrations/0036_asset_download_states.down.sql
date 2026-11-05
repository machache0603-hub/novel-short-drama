ALTER TABLE assets DROP CONSTRAINT asset_download_timestamp,
 DROP COLUMN download_at, DROP COLUMN download_status, DROP COLUMN content_revision;
