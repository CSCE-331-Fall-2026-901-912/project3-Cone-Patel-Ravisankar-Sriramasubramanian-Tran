-- Built-in drink photos a manager has removed (Manager Dashboard -> Menu -> ✕).
--
-- Built-in photos are files in public/images, matched by drink name, so they
-- can't be deleted from the database. A row here hides that drink's built-in
-- photo: the kiosk shows its uploaded photo if it has one, or the placeholder.
-- Deleting the row (the ↺ button) brings the built-in photo back.
--
-- New table only; nothing else changes. Safe to run twice. Deleting a drink
-- from the menu deletes its row too.

CREATE TABLE IF NOT EXISTS menu_image_hidden (
  menu_id    INTEGER PRIMARY KEY REFERENCES menu(menu_id) ON DELETE CASCADE,
  hidden_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
