-- How each order was paid: Card or Cash (kiosk and cashier).
--
-- New table only. The server creates it on startup; running this file again is
-- harmless. Orders placed before this table existed have no row here, and the
-- order feed falls back to Card for kiosk orders and Unknown for cashier orders.

CREATE TABLE IF NOT EXISTS order_payment (
  order_id    INTEGER PRIMARY KEY REFERENCES orders(order_id) ON DELETE CASCADE,
  payment     TEXT NOT NULL CHECK (payment IN ('Card', 'Cash')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
