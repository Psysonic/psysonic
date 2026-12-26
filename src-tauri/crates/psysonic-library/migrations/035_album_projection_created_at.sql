-- When the album arrived on the server: the earliest `server_created_at` of its
-- live tracks, so one late or re-tagged track does not move the whole release.
-- Sort key for browsing albums by date added.
ALTER TABLE album_browse_projection ADD COLUMN created_at INTEGER;

UPDATE album_browse_projection AS ap SET created_at = (
  SELECT MIN(t.server_created_at) FROM track t
  WHERE t.server_id = ap.server_id AND t.album_id = ap.album_id
    AND COALESCE(t.library_id, '') = ap.library_id AND t.deleted = 0
);
