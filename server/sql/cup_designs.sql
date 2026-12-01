-- Cup / sticker designs for Boba Bliss Rewards customers.
--
-- A rewards customer unlocks the cup designer at the kiosk once they have earned
-- 200 points in total (refunded points don't count). They can save one design
-- to their account and put it on the drinks in an order; the kitchen sees it on
-- the ticket so staff can make the cup sticker.
--
-- New tables only. Requires the rewards tables (server/sql/customer_rewards.sql).
-- The server creates these on startup; running this file again is harmless.

-- The customer's saved design (one per customer).
CREATE TABLE IF NOT EXISTS rewards_cup_design (
  customer_id  INTEGER PRIMARY KEY REFERENCES rewards_customer(customer_id),
  design       JSONB NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- A copy of the design as it was when an order was placed, so editing the
-- saved design later doesn't change cups that were already ordered.
CREATE TABLE IF NOT EXISTS rewards_order_cup_design (
  order_id     INTEGER PRIMARY KEY REFERENCES orders(order_id),
  customer_id  INTEGER NOT NULL REFERENCES rewards_customer(customer_id),
  design       JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
