-- Customer rewards (loyalty) program for the Customer Kiosk.
--
-- Customers sign in with their email address and a 6-digit code we email them
-- (no password or name). Points: 10 per $1 spent before tax and after discounts.
-- Rewards: 100 points = $1 off, 300 = $3 off, 500 = $5 off (1 point = 1 cent).
--
-- New tables only: the existing menu, orders, sale and order_refund rows are never
-- edited, so reports and history keep working. The legacy "customers" table is
-- not used. Requires order_refund (server/sql/order_refund.sql), which the server
-- creates on startup.
--
-- This file is NOT run automatically. Apply it once, after review:
--   psql "<connection string>" -v ON_ERROR_STOP=1 -f server/sql/customer_rewards.sql
-- Everything uses IF NOT EXISTS, so running it again is harmless.

BEGIN;

-- One account per verified email address (stored trimmed and lowercase).
CREATE TABLE IF NOT EXISTS rewards_customer (
  customer_id       SERIAL PRIMARY KEY,
  email             TEXT NOT NULL UNIQUE
                    CHECK (email = lower(btrim(email)) AND length(email) <= 254 AND email LIKE '_%@_%._%'),
  points_balance    INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_verified_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Email sign-in codes. Only an HMAC-SHA256 of the code (keyed with a server
-- secret) is stored. A code expires after 5 minutes, works once, allows 5 tries,
-- and is replaced when a new one is sent.
CREATE TABLE IF NOT EXISTS rewards_email_code (
  code_id      SERIAL PRIMARY KEY,
  email        TEXT NOT NULL,
  code_hash    TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   TIMESTAMPTZ NOT NULL,
  used_at      TIMESTAMPTZ  -- set when verified, replaced, or out of tries
);
CREATE INDEX IF NOT EXISTS rewards_email_code_email_idx ON rewards_email_code (email, created_at DESC);

-- Short-lived kiosk sign-ins. Only a SHA-256 hash of the token is stored.
-- A session ends when it expires, the customer signs out, or an order is placed.
CREATE TABLE IF NOT EXISTS rewards_session (
  session_id   SERIAL PRIMARY KEY,
  customer_id  INTEGER NOT NULL REFERENCES rewards_customer(customer_id),
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS rewards_session_expires_idx ON rewards_session (expires_at);

-- One row per kiosk checkout made while signed in. request_key comes from the
-- kiosk and makes retries of the same checkout return the original result
-- instead of placing (and awarding) the order twice.
CREATE TABLE IF NOT EXISTS rewards_checkout (
  checkout_id      SERIAL PRIMARY KEY,
  customer_id      INTEGER NOT NULL REFERENCES rewards_customer(customer_id),
  request_key      UUID NOT NULL UNIQUE,
  subtotal_cents   INTEGER NOT NULL CHECK (subtotal_cents > 0),
  discount_cents   INTEGER NOT NULL CHECK (discount_cents >= 0 AND discount_cents < subtotal_cents),
  points_earned    INTEGER NOT NULL CHECK (points_earned >= 0),
  points_redeemed  INTEGER NOT NULL CHECK (points_redeemed >= 0),
  response_json    JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rewards_checkout_customer_idx ON rewards_checkout (customer_id);

-- How each cart line (one orders/sale row) shares the checkout's discount and
-- points, so a cancellation or refund of one line reverses only its share.
CREATE TABLE IF NOT EXISTS rewards_order_line (
  order_id         INTEGER PRIMARY KEY REFERENCES orders(order_id),
  checkout_id      INTEGER NOT NULL REFERENCES rewards_checkout(checkout_id),
  subtotal_cents   INTEGER NOT NULL CHECK (subtotal_cents > 0),
  discount_cents   INTEGER NOT NULL CHECK (discount_cents >= 0 AND discount_cents < subtotal_cents),
  points_earned    INTEGER NOT NULL CHECK (points_earned >= 0),
  points_redeemed  INTEGER NOT NULL CHECK (points_redeemed >= 0)
);
CREATE INDEX IF NOT EXISTS rewards_order_line_checkout_idx ON rewards_order_line (checkout_id);

-- Points history. points is the signed change to the balance.
CREATE TABLE IF NOT EXISTS rewards_transaction (
  transaction_id  SERIAL PRIMARY KEY,
  customer_id     INTEGER NOT NULL REFERENCES rewards_customer(customer_id),
  type            TEXT NOT NULL
                  CHECK (type IN ('earn', 'redeem', 'earn_reversal', 'redeem_restore')),
  points          INTEGER NOT NULL CHECK (points <> 0),
  balance_after   INTEGER NOT NULL CHECK (balance_after >= 0),
  checkout_id     INTEGER REFERENCES rewards_checkout(checkout_id),
  refund_id       INTEGER REFERENCES order_refund(refund_id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rewards_transaction_customer_idx
  ON rewards_transaction (customer_id, created_at DESC);
-- A checkout earns/redeems once, and a refund adjusts points once.
CREATE UNIQUE INDEX IF NOT EXISTS rewards_transaction_checkout_once
  ON rewards_transaction (checkout_id, type) WHERE refund_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rewards_transaction_refund_once
  ON rewards_transaction (refund_id, type) WHERE refund_id IS NOT NULL;

COMMIT;

-- To remove the feature's tables (deletes all rewards data):
-- BEGIN;
-- DROP TABLE IF EXISTS rewards_transaction, rewards_order_line, rewards_checkout,
--   rewards_session, rewards_email_code, rewards_customer;
-- COMMIT;
