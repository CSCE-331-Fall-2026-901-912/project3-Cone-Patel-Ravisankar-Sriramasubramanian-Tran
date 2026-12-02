-- First name for rewards members, shown on their receipts.
--
-- New members give a first name when they join (kiosk or cashier). It is only
-- shown after the customer verifies their email with a code, never to someone who
-- just types an email in. Existing members keep a NULL name, and their receipts
-- show no name.
--
-- Adds one optional column; existing rows and other tables are not changed.
-- The server works with or without it (no names are saved until it exists).
-- This file is NOT run automatically. Apply it once, after review:
--   psql "<connection string>" -v ON_ERROR_STOP=1 -f server/sql/rewards_customer_name.sql
-- Running it again is harmless.

ALTER TABLE rewards_customer
  ADD COLUMN IF NOT EXISTS first_name TEXT
  CHECK (first_name IS NULL OR (first_name = btrim(first_name) AND length(first_name) BETWEEN 1 AND 30));
