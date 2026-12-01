-- Drink photos uploaded by managers (SCRUM-112).
--
-- The kiosk shows a drink's uploaded photo first, then the built-in photo for
-- that drink name (public/images), then a placeholder. Photos are stored here
-- rather than on disk because Render wipes uploaded files on every deploy.
--
-- New table only. The server creates it on startup; running this file again is
-- harmless. Deleting a drink from the menu deletes its photo too.

CREATE TABLE IF NOT EXISTS menu_image (
  menu_id       INTEGER PRIMARY KEY REFERENCES menu(menu_id) ON DELETE CASCADE,
  image         BYTEA NOT NULL,
  content_type  TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
