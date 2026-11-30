// End-to-end rewards tests: email sign-in, checkout, refunds, against a LOCAL
// PostgreSQL database. Email delivery is mocked, so no emails are sent.
//
// This test drops and recreates tables, so it only runs when explicitly pointed
// at a local throwaway database, for example:
//   createdb rewards_test   (then load the team schema: menu, orders, sale,
//                            employee, user_accounts, order_refund)
//   REWARDS_TEST_DATABASE=1 DB_HOST=localhost DB_PORT=5432 DB_NAME=rewards_test \
//     DB_USER=$USER DB_PASSWORD= DB_SSL=false node --test server/routes/rewards.integration.test.js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "dotenv/config";

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1"];
// Local host AND a database named like "*test*", so a local copy used for
// manual testing (e.g. boba_local) is never wiped by accident.
const enabled = process.env.REWARDS_TEST_DATABASE === "1" && LOCAL_HOSTS.includes(process.env.DB_HOST) &&
  /test/i.test(process.env.DB_NAME || "");

test("rewards integration (local database only)", { skip: !enabled && "set REWARDS_TEST_DATABASE=1 with a local DB_HOST and a DB_NAME containing \"test\"" }, async (t) => {
  process.env.REWARDS_CODE_SECRET = "integration-test-secret-0123456789";
  const express = (await import("express")).default;
  const { pool } = await import("../db.js");
  const { createRewardsRouter } = await import("./rewards.js");
  const posRouter = (await import("./pos.js")).default;
  const refundsRouter = (await import("./refunds.js")).default;
  const { resetRewardsTablesCheck } = await import("../services/rewards.js");

  const migration = readFileSync(new URL("../sql/customer_rewards.sql", import.meta.url), "utf8");
  const refundSql = readFileSync(new URL("../sql/order_refund.sql", import.meta.url), "utf8");

  // Fresh data every run (local database only, see the guard above).
  await pool.query(`DROP TABLE IF EXISTS rewards_transaction, rewards_order_line, rewards_checkout,
    rewards_session, rewards_email_code, rewards_customer`);
  await pool.query(refundSql);
  await pool.query("TRUNCATE order_refund, sale, orders, menu, employee, user_accounts RESTART IDENTITY CASCADE");
  await pool.query(`INSERT INTO menu (menu_id, item_name, category, price, availability) VALUES
    (1, 'Classic Pearl Milk Tea', 'Milk Tea', 5.00, true),
    (2, 'Taro Pearl Milk Tea', 'Milk Tea', 6.75, true),
    (3, 'Retired Tea', 'Brewed Tea', 4.50, false)`);
  await pool.query(`INSERT INTO user_accounts (account_id, google_id, google_email, display_name)
    VALUES (1, 'g-manager', 'manager@example.com', 'Manager')`);
  await pool.query(`INSERT INTO employee (employee_name, role, email, account_id)
    VALUES ('Manager', 'manager', 'manager@example.com', 1)`);

  // Mock email sender: remembers the last code "emailed" to each address.
  const inbox = new Map();
  let mailerFails = false;
  const mailer = {
    configured: true,
    async sendCode(email, code, minutes) {
      if (mailerFails) {
        const { EmailError } = await import("../services/codeEmail.js");
        throw new EmailError("unavailable", 500);
      }
      assert.equal(minutes, 5);
      inbox.set(email, code);
    },
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = req.get("X-Test-Manager") ? { user: { googleId: "g-manager" } } : {};
    next();
  });
  app.use("/api/rewards", createRewardsRouter({ mailer }));
  app.use("/api/pos/orders", posRouter);
  app.use("/api/refunds", refundsRouter);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  t.after(async () => {
    server.close();
    await pool.end();
  });

  async function call(method, path, { body, token, manager } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (manager) headers["X-Test-Manager"] = "1";
    const response = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  }
  const item = (drinkId, extra = {}) => ({
    drinkId, quantity: 1, size: { label: "Regular", extra: 0 }, sugar: "100%", ice: "Regular Ice", toppings: [], ...extra,
  });
  const boba = [{ name: "Boba", price: 0.75 }];
  const EMAIL = "Jamie.Lee@Example.com";
  const STORED = "jamie.lee@example.com";
  const count = async (table) => Number((await pool.query(`SELECT COUNT(*) FROM ${table}`)).rows[0].count);
  const balanceOf = async (email = STORED) =>
    (await pool.query("SELECT points_balance FROM rewards_customer WHERE email = $1", [email])).rows[0]?.points_balance;
  // Test fixture: pretend time has passed for sign-in codes (limits use database time).
  const passTime = (interval) => pool.query(
    "UPDATE rewards_email_code SET created_at = created_at - $1::interval, expires_at = expires_at - $1::interval",
    [interval]
  );
  const wrongCode = (email) => (inbox.get(email) === "000000" ? "000001" : "000000");

  async function signIn(email = EMAIL) {
    await passTime("2 hours"); // past the resend cooldown and hourly cap
    const start = await call("POST", "/rewards/verify/start", { body: { email } });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    const check = await call("POST", "/rewards/verify/check", { body: { email, code: inbox.get(email.trim().toLowerCase()) } });
    assert.equal(check.status, 200, JSON.stringify(check.data));
    return check.data;
  }

  await t.test("before the migration: rewards unavailable, guest checkout still works", async () => {
    resetRewardsTablesCheck();
    const status = await call("GET", "/rewards/status");
    assert.equal(status.data.rewardsAvailable, false);
    const start = await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    assert.equal(start.status, 503);
    assert.equal(inbox.size, 0, "no email is sent when rewards are unavailable");
    const order = await call("POST", "/pos/orders", { body: { source: "Kiosk", payment: "Card", items: [item(1)] } });
    assert.equal(order.status, 201);
    assert.equal(order.data.discount, 0);
    assert.equal(order.data.rewards, undefined);
    const withRewards = await call("POST", "/pos/orders", {
      token: "x".repeat(43),
      body: { source: "Kiosk", items: [item(1)], rewards: { requestKey: crypto.randomUUID(), redeemPoints: 0 } },
    });
    assert.equal(withRewards.status, 503);
  });

  await t.test("migration applies cleanly and can run twice", async () => {
    await pool.query(migration);
    await pool.query(migration);
    resetRewardsTablesCheck();
    const status = await call("GET", "/rewards/status");
    assert.equal(status.data.rewardsAvailable, true);
    assert.equal(status.data.emailAvailable, true);
    assert.equal(status.data.codeExpiresMinutes, 5);
    assert.deepEqual(status.data.tiers.map((tier) => tier.points), [100, 300, 500]);
  });

  await t.test("email validation, hashed codes, resend cooldown and hourly cap", async () => {
    for (const email of ["jamie", "jamie@", "jamie@example", "a b@example.com", 42, ""]) {
      const r = await call("POST", "/rewards/verify/start", { body: { email } });
      assert.equal(r.status, 400, String(email));
    }
    const first = await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    assert.equal(first.status, 200);
    assert.equal(first.data.maskedEmail, "j•••@example.com");
    assert.equal(first.data.resendAfter, 30);
    assert.equal(first.data.expiresInMinutes, 5);
    assert.ok(!JSON.stringify(first.data).includes("jamie.lee"), "full email never returned");
    const code = inbox.get(STORED);
    assert.match(code, /^\d{6}$/);
    const row = (await pool.query(
      "SELECT code_hash, EXTRACT(EPOCH FROM expires_at - created_at)::int AS lifetime FROM rewards_email_code WHERE email = $1",
      [STORED]
    )).rows[0];
    assert.notEqual(row.code_hash, code);
    assert.ok(!row.code_hash.includes(code), "only a hash is stored");
    assert.equal(row.lifetime, 300, "expires after 5 minutes");

    const tooSoon = await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    assert.equal(tooSoon.status, 429);
    assert.ok(tooSoon.data.retryAfter > 0 && tooSoon.data.retryAfter <= 30);

    // A failed email isn't saved, so it doesn't count against the customer.
    mailerFails = true;
    await passTime("1 minute");
    const down = await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    assert.equal(down.status, 503);
    assert.equal(down.data.code, "email_unavailable");
    mailerFails = false;
    assert.equal(await count("rewards_email_code"), 1);

    const other = "other@example.com";
    for (let i = 0; i < 5; i += 1) {
      await passTime("31 seconds");
      assert.equal((await call("POST", "/rewards/verify/start", { body: { email: other } })).status, 200);
    }
    await passTime("31 seconds");
    const capped = await call("POST", "/rewards/verify/start", { body: { email: other } });
    assert.equal(capped.status, 429, "max 5 codes per email per hour");
    assert.ok(capped.data.retryAfter > 30);
  });

  await t.test("wrong, expired, replaced, reused and too many codes", async () => {
    await passTime("2 hours");
    await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    assert.equal((await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code: "12345" } })).status, 400);
    const wrong = await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code: wrongCode(STORED) } });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.data.code, "incorrect_code");
    assert.equal(wrong.data.attemptsLeft, 4);
    for (let i = 0; i < 3; i += 1) await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code: wrongCode(STORED) } });
    const fifth = await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code: wrongCode(STORED) } });
    assert.equal(fifth.status, 429, "5th wrong try uses up the code");
    const locked = await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code: inbox.get(STORED) } });
    assert.equal(locked.status, 410, "even the right code is refused after 5 tries");

    // Expired after 5 minutes.
    await passTime("2 hours");
    await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    await passTime("5 minutes 1 second");
    const expired = await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code: inbox.get(STORED) } });
    assert.equal(expired.status, 410);
    assert.equal(expired.data.code, "expired_code");

    // A new code replaces the old one.
    await passTime("2 hours");
    await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    const oldCode = inbox.get(STORED);
    await passTime("31 seconds");
    await call("POST", "/rewards/verify/start", { body: { email: EMAIL } });
    if (inbox.get(STORED) !== oldCode) {
      const replaced = await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code: oldCode } });
      assert.equal(replaced.status, 400, "the old code no longer works");
    }
    assert.equal(await count("rewards_customer"), 0, "no account without verification");

    // A code works once, even when sent twice at the same moment.
    const code = inbox.get(STORED);
    const both = await Promise.all([
      call("POST", "/rewards/verify/check", { body: { email: EMAIL, code } }),
      call("POST", "/rewards/verify/check", { body: { email: EMAIL, code } }),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 410]);
    const reuse = await call("POST", "/rewards/verify/check", { body: { email: EMAIL, code } });
    assert.equal(reuse.status, 410, "a used code can't be used again");
    await call("POST", "/rewards/sign-out", { token: both.find((r) => r.status === 200).data.token });
    await pool.query("DELETE FROM rewards_session");
    await pool.query("DELETE FROM rewards_customer");
  });

  let firstOrderNumber;
  await t.test("new customer enrolls and earns points on checkout", async () => {
    const session = await signIn(); // a new code resets the tries
    assert.equal(session.isNew, true);
    assert.equal(session.account.points, 0);
    assert.equal(session.account.maskedEmail, "j•••@example.com");
    assert.match(session.token, /^[A-Za-z0-9_-]{43}$/);
    const stored = (await pool.query("SELECT token_hash FROM rewards_session")).rows[0].token_hash;
    assert.notEqual(stored, session.token, "only a hash is stored");

    const account = await call("GET", "/rewards/account", { token: session.token });
    assert.equal(account.status, 200);
    assert.equal(account.data.account.progress.pointsToNext, 100);

    // $5.00 + ($6.75 + $0.75 boba) = $12.50 before tax -> 125 points
    const requestKey = crypto.randomUUID();
    const order = await call("POST", "/pos/orders", {
      token: session.token,
      body: { source: "Kiosk", payment: "Card", items: [item(1), item(2, { toppings: boba })], rewards: { requestKey, redeemPoints: 0 } },
    });
    assert.equal(order.status, 201, JSON.stringify(order.data));
    assert.equal(order.data.subtotal, 12.5);
    assert.equal(order.data.discount, 0);
    assert.equal(order.data.rewards.pointsEarned, 125);
    assert.equal(order.data.rewards.balance, 125);
    assert.equal(await balanceOf(), 125);
    firstOrderNumber = order.data.number;

    // The sign-in ends with the order.
    assert.equal((await call("GET", "/rewards/account", { token: session.token })).status, 401);

    // Retrying the same checkout returns the original result, no second award.
    const ordersBefore = await count("orders");
    const replay = await call("POST", "/pos/orders", {
      token: session.token,
      body: { source: "Kiosk", items: [item(1), item(2, { toppings: boba })], rewards: { requestKey, redeemPoints: 0 } },
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.duplicate, true);
    assert.equal(replay.data.number, firstOrderNumber);
    assert.equal(await count("orders"), ordersBefore);
    assert.equal(await balanceOf(), 125);

    // A new checkout with the ended sign-in is refused.
    const reuse = await call("POST", "/pos/orders", {
      token: session.token,
      body: { source: "Kiosk", items: [item(1)], rewards: { requestKey: crypto.randomUUID(), redeemPoints: 0 } },
    });
    assert.equal(reuse.status, 401);
    assert.equal(await count("orders"), ordersBefore);
  });

  await t.test("returning customer gets the same account", async () => {
    const session = await signIn("  JAMIE.LEE@example.com ");
    assert.equal(session.isNew, false);
    assert.equal(session.account.points, 125);
    assert.equal(session.account.history[0].type, "earn");
    assert.equal(await count("rewards_customer"), 1);
    await call("POST", "/rewards/sign-out", { token: session.token });
    assert.equal((await call("GET", "/rewards/account", { token: session.token })).status, 401);
  });

  await t.test("concurrent checkouts on one sign-in award points once", async () => {
    const session = await signIn();
    const ordersBefore = await count("orders");
    const send = () => call("POST", "/pos/orders", {
      token: session.token,
      body: { source: "Kiosk", items: [item(1)], rewards: { requestKey: crypto.randomUUID(), redeemPoints: 0 } },
    });
    const results = await Promise.all([send(), send(), send()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 401, 401]);
    assert.equal(await count("orders"), ordersBefore + 1);
    assert.equal(await balanceOf(), 175);
  });

  await t.test("insufficient points, oversized reward, failed checkout and cashier misuse", async () => {
    const session = await signIn();
    const ordersBefore = await count("orders");
    const attempt = (items, redeemPoints, source = "Kiosk") => call("POST", "/pos/orders", {
      token: session.token,
      body: { source, items, rewards: { requestKey: crypto.randomUUID(), redeemPoints } },
    });
    const notEnough = await attempt([item(2), item(2)], 300); // balance 175
    assert.equal(notEnough.status, 400);
    assert.equal(notEnough.data.code, "insufficient_points");
    assert.equal((await attempt([item(1)], 250)).status, 400);
    assert.equal((await attempt([item(3)], 100)).status, 400, "unavailable drink fails the order");
    assert.equal((await attempt([item(1)], 100, "Cashier")).status, 401, "cashier orders need an employee login");
    assert.equal(await count("orders"), ordersBefore);
    assert.equal(await balanceOf(), 175, "failed orders don't change the balance");

    await pool.query("UPDATE rewards_customer SET points_balance = 600"); // test fixture
    const tooBig = await attempt([item(1)], 500); // $5 off a $5.00 order
    assert.equal(tooBig.status, 400);
    assert.equal(tooBig.data.code, "reward_exceeds_subtotal");
    assert.equal(await balanceOf(), 600);
    // Sign-in is still usable after failed attempts.
    assert.equal((await call("GET", "/rewards/account", { token: session.token })).status, 200);
    await call("POST", "/rewards/sign-out", { token: session.token });
  });

  let redeemedOrderIds;
  await t.test("redeeming a reward discounts before tax and earns on the rest", async () => {
    const session = await signIn();
    assert.equal(session.account.rewards.filter((r) => r.available).length, 3);
    // $5.00 + $7.50 = $12.50, $5 off -> $7.50 -> 75 points; 600 - 500 + 75 = 175
    const order = await call("POST", "/pos/orders", {
      token: session.token,
      body: { source: "Kiosk", items: [item(1), item(2, { toppings: boba })], rewards: { requestKey: crypto.randomUUID(), redeemPoints: 500 } },
    });
    assert.equal(order.status, 201, JSON.stringify(order.data));
    assert.equal(order.data.discount, 5);
    assert.equal(order.data.rewards.pointsRedeemed, 500);
    assert.equal(order.data.rewards.pointsEarned, 75);
    assert.equal(order.data.rewards.balance, 175);
    assert.equal(order.data.tax, Math.round(order.data.tax * 100) / 100);
    assert.ok(Math.abs(order.data.total - (12.5 - 5 + order.data.tax)) < 0.001);
    const sales = await pool.query("SELECT SUM(total_amount) AS paid FROM sale WHERE order_id = ANY($1)", [order.data.orderIds]);
    assert.equal(Number(sales.rows[0].paid), order.data.total, "sale rows store the discounted totals");
    const ledger = await pool.query("SELECT type, points, balance_after FROM rewards_transaction ORDER BY transaction_id DESC LIMIT 2");
    assert.deepEqual(ledger.rows.map((r) => [r.type, r.points, r.balance_after]), [["earn", 75, 175], ["redeem", -500, 100]]);
    redeemedOrderIds = order.data.orderIds;

    const feed = await call("GET", "/pos/orders");
    const lines = feed.data.orders.filter((o) => redeemedOrderIds.includes(o.number));
    assert.ok(Math.abs(lines.reduce((s, o) => s + o.discount, 0) - 5) < 0.001, "orders feed shows the discount");
    lines.forEach((o) => assert.ok(Math.abs(o.subtotal - o.discount + o.tax - o.total) < 0.011));
  });

  await t.test("cancellations and refunds adjust points exactly once", async () => {
    const lines = (await pool.query(
      "SELECT order_id, points_earned, points_redeemed FROM rewards_order_line WHERE order_id = ANY($1) ORDER BY order_id",
      [redeemedOrderIds]
    )).rows;
    const [first, second] = lines;
    const before = await balanceOf();

    const cancel = await call("POST", "/refunds", { manager: true, body: { orderId: first.order_id, type: "cancellation", reason: "Customer request" } });
    assert.equal(cancel.status, 201, JSON.stringify(cancel.data));
    assert.deepEqual(cancel.data.rewards, { pointsReversed: first.points_earned, pointsRestored: first.points_redeemed });
    const afterCancel = await balanceOf();
    assert.equal(afterCancel, before - first.points_earned + first.points_redeemed);

    const again = await call("POST", "/refunds", { manager: true, body: { orderId: first.order_id, type: "cancellation", reason: "Again" } });
    assert.equal(again.status, 409);
    assert.equal(await balanceOf(), afterCancel, "no second adjustment");

    // Half refund of the other line adjusts half its points.
    const paid = Number((await pool.query("SELECT total_amount FROM sale WHERE order_id = $1", [second.order_id])).rows[0].total_amount);
    const half = Math.round(paid * 50) / 100;
    const partial = await call("POST", "/refunds", { manager: true, body: { orderId: second.order_id, type: "refund", amount: half, reason: "Wrong topping" } });
    assert.equal(partial.status, 201, JSON.stringify(partial.data));
    const share = Math.round(half * 100) / Math.round(paid * 100);
    assert.equal(partial.data.rewards.pointsReversed, Math.round(second.points_earned * share));
    assert.equal(partial.data.rewards.pointsRestored, Math.round(second.points_redeemed * share));

    // Guest orders have no rewards to adjust.
    const guest = await call("POST", "/refunds", { manager: true, body: { orderId: firstOrderNumber - 1, type: "cancellation", reason: "Guest" } });
    assert.equal(guest.status, 201);
    assert.equal(guest.data.rewards, null);
    const refundEntries = await pool.query("SELECT COUNT(*) FROM rewards_transaction WHERE refund_id IS NOT NULL");
    assert.equal(Number(refundEntries.rows[0].count), 4);
  });

  await t.test("balance never goes negative when spent points are reversed", async () => {
    const session = await signIn();
    const order = await call("POST", "/pos/orders", {
      token: session.token,
      body: { source: "Kiosk", items: [item(2)], rewards: { requestKey: crypto.randomUUID(), redeemPoints: 0 } },
    });
    assert.equal(order.status, 201);
    await pool.query("UPDATE rewards_customer SET points_balance = 10"); // test fixture: points spent elsewhere
    const cancel = await call("POST", "/refunds", { manager: true, body: { orderId: order.data.number, type: "cancellation", reason: "Test" } });
    assert.equal(cancel.status, 201);
    assert.equal(cancel.data.rewards.pointsReversed, 10);
    assert.equal(await balanceOf(), 0);
  });

  await t.test("expired sign-ins and bad tokens are refused", async () => {
    const session = await signIn();
    await pool.query("UPDATE rewards_session SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'");
    assert.equal((await call("GET", "/rewards/account", { token: session.token })).status, 401);
    const order = await call("POST", "/pos/orders", {
      token: session.token,
      body: { source: "Kiosk", items: [item(1)], rewards: { requestKey: crypto.randomUUID(), redeemPoints: 0 } },
    });
    assert.equal(order.status, 401);
    assert.equal((await call("GET", "/rewards/account")).status, 401);
    assert.equal((await call("GET", "/rewards/account", { token: "not-a-token" })).status, 401);
    const noToken = await call("POST", "/pos/orders", {
      body: { source: "Kiosk", items: [item(1)], rewards: { requestKey: crypto.randomUUID(), redeemPoints: 100 } },
    });
    assert.equal(noToken.status, 401);
  });
});
