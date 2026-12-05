-- Kitchen status for each order (new / in-progress / ready), saved in the
-- database so it survives server restarts and redeploys. Before this table the
-- status was kept only in server memory, so every restart put the last 14 days
-- of orders back in the kitchen queue as "new".
--
-- New table only; orders and sale are not changed. An order with no row here is
-- "new". A cancelled order still shows as cancelled (from order_refund).
--
-- First run only: orders placed more than an hour earlier (within the last 30
-- days, the most the kitchen ever shows) are marked "ready", since they were
-- already served. Their completed time is left empty because it isn't known.
--
-- This file is NOT run automatically. Apply it once, after review:
--   psql "<connection string>" -v ON_ERROR_STOP=1 -f server/sql/order_kitchen_status.sql
-- Running it again changes nothing.

DO $$
BEGIN
  IF to_regclass('public.order_kitchen_status') IS NULL THEN
    CREATE TABLE order_kitchen_status (
      order_id      INTEGER PRIMARY KEY REFERENCES orders(order_id),
      status        TEXT NOT NULL CHECK (status IN ('new', 'in-progress', 'ready')),
      started_at    TIMESTAMPTZ,   -- first moved past "new"
      completed_at  TIMESTAMPTZ,   -- marked "ready"
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    INSERT INTO order_kitchen_status (order_id, status)
    SELECT DISTINCT s.order_id, 'ready'
    FROM sale s
    JOIN orders o ON o.order_id = s.order_id
    WHERE s.sale_time < LOCALTIMESTAMP - INTERVAL '1 hour'
      AND s.sale_time >= LOCALTIMESTAMP - INTERVAL '30 days';
  END IF;
END $$;
