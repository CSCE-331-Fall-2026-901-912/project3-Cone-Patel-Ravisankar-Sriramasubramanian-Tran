// Customer rewards data (server/sql/customer_rewards.sql).
// Loyalty sign-in is separate from employee Google sign-in. Two levels of access:
// - Verified (email code): a random bearer token, kept only in memory by the
//   kiosk or cashier screen, that can earn, redeem and use the cup designer. The
//   database stores only the token's SHA-256 hash.
// - Earn-only (returning customer who just entered their email): a signed ticket
//   (earnTickets.js) that can earn points on one order and nothing else.
import { createHash, randomBytes } from "node:crypto";
import { pool } from "../db.js";
import { maskEmail } from "./email.js";
import { checkEmailCode } from "./emailCodes.js";
import { readEarnTicket } from "./earnTickets.js";
import {
  POINTS_PER_DOLLAR, REWARD_TIERS, RewardsError, findTier, planRewards,
  refundAdjustment, rewardOptions, rewardProgress,
} from "./rewardsMath.js";

export const SESSION_MINUTES = 15;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TABLES = [
  "rewards_customer", "rewards_email_code", "rewards_session", "rewards_checkout",
  "rewards_order_line", "rewards_transaction",
];

// Until the migration is applied, rewards are reported as unavailable and
// guest ordering works exactly as before.
let tablesReady = false;
let lastTableCheck = 0;
/**
 * Whether the rewards migration has been applied. A "yes" is cached for good;
 * a "no" is rechecked at most every 30 seconds.
 * @param {import("pg").Pool|import("pg").PoolClient} [client]
 * @returns {Promise<boolean>}
 */
export async function rewardsTablesReady(client = pool) {
  if (tablesReady) return true;
  if (Date.now() - lastTableCheck < 30000 && lastTableCheck !== 0) return false;
  const result = await client.query(
    "SELECT bool_and(to_regclass('public.' || name) IS NOT NULL) AS ready FROM unnest($1::text[]) AS name",
    [TABLES]
  );
  lastTableCheck = Date.now();
  tablesReady = result.rows[0].ready === true;
  return tablesReady;
}

// rewards_customer.first_name comes from a later migration
// (server/sql/rewards_customer_name.sql). Until it's applied, names aren't saved.
let nameColumnReady = false;
let lastNameColumnCheck = 0;

/**
 * Whether rewards_customer has the first_name column (checked at most every 30 s
 * until it appears).
 * @param {import("pg").Pool|import("pg").PoolClient} [client]
 * @returns {Promise<boolean>}
 */
export async function firstNameColumnReady(client = pool) {
  if (nameColumnReady) return true;
  if (Date.now() - lastNameColumnCheck < 30000 && lastNameColumnCheck !== 0) return false;
  const result = await client.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'rewards_customer' AND column_name = 'first_name'`
  );
  lastNameColumnCheck = Date.now();
  nameColumnReady = result.rowCount > 0;
  return nameColumnReady;
}

/** SQL for the first_name column, or NULL when the migration isn't applied yet. */
async function firstNameSql(client) {
  return (await firstNameColumnReady(client)) ? "first_name" : "NULL::text AS first_name";
}

const FIRST_NAME_PATTERN = /^\p{L}[\p{L}\p{M} .'-]*$/u;

/**
 * Tidies a first name typed at signup: trims and collapses spaces.
 * @param {unknown} value
 * @returns {string|null} null when it's missing, too long (over 30 characters) or
 *   has characters other than letters, spaces, apostrophes, periods and hyphens.
 */
export function normalizeFirstName(value) {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  return name.length >= 1 && name.length <= 30 && FIRST_NAME_PATTERN.test(name) ? name : null;
}

// For tests that create the tables mid-run.
export function resetRewardsTablesCheck() {
  tablesReady = false;
  lastTableCheck = 0;
  nameColumnReady = false;
  lastNameColumnCheck = 0;
}

export function unavailableError() {
  return new RewardsError("Rewards are unavailable right now. You can still order as a guest.", 503, "rewards_unavailable");
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

// "Authorization: Bearer <token>" -> token, or null.
export function readBearerToken(req) {
  const match = /^Bearer (\S+)$/.exec(req.get("Authorization") || "");
  return match && TOKEN_PATTERN.test(match[1]) ? match[1] : null;
}

function sessionEnded() {
  return new RewardsError(
    "Your rewards sign-in has ended. Sign in again or check out as a guest.",
    401,
    "rewards_session_ended"
  );
}

/**
 * Checks an emailed code and, if it's right, signs in to (or creates) the
 * account for that email, all in one transaction.
 * @param {string} email Normalized email.
 * @param {string} code
 * @returns {Promise<{ result: string, attemptsLeft?: number, token?: string,
 *   expiresAt?: number, isNew?: boolean, account?: RewardsAccount }>} token,
 *   expiresAt, isNew and account are only present when result is "approved".
 */
export async function verifyCodeAndSignIn(email, code, firstName = null) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const check = await checkEmailCode(client, email, code);
    if (check.result !== "approved") {
      // Save the used-up attempt (or expired code) before answering.
      await client.query("COMMIT");
      return check;
    }

    // A first name is saved when the account is created, or added to an account
    // that doesn't have one yet; an existing name is never replaced here.
    const saveName = firstName != null && (await firstNameColumnReady(client));
    const customer = await client.query(
      saveName
        ? `INSERT INTO rewards_customer (email, first_name)
           VALUES ($1, $2)
           ON CONFLICT (email) DO UPDATE SET last_verified_at = CURRENT_TIMESTAMP,
             first_name = COALESCE(rewards_customer.first_name, EXCLUDED.first_name)
           RETURNING customer_id, (xmax = 0) AS is_new`
        : `INSERT INTO rewards_customer (email)
           VALUES ($1)
           ON CONFLICT (email) DO UPDATE SET last_verified_at = CURRENT_TIMESTAMP
           RETURNING customer_id, (xmax = 0) AS is_new`,
      saveName ? [email, firstName] : [email]
    );
    const { customer_id: customerId, is_new: isNew } = customer.rows[0];

    const token = randomBytes(32).toString("base64url");
    const session = await client.query(
      `INSERT INTO rewards_session (customer_id, token_hash, expires_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP + make_interval(mins => $3))
       RETURNING expires_at`,
      [customerId, hashToken(token), SESSION_MINUTES]
    );
    // Housekeeping: forget sessions that ended over a day ago.
    await client.query(
      "DELETE FROM rewards_session WHERE expires_at < CURRENT_TIMESTAMP - INTERVAL '1 day'"
    );
    const account = await loadAccount(client, customerId);
    await client.query("COMMIT");
    return { result: "approved", token, expiresAt: new Date(session.rows[0].expires_at).getTime(), isNew, account };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * @param {string|null} token Bearer token from the kiosk.
 * @param {import("pg").Pool|import("pg").PoolClient} [client]
 * @returns {Promise<{ customerId: number, expiresAt: number }>}
 * @throws {RewardsError} 401 when the token is missing, revoked or expired.
 */
export async function findActiveCustomer(token, client = pool) {
  if (!token) throw sessionEnded();
  const result = await client.query(
    `SELECT customer_id, expires_at
     FROM rewards_session
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
    [hashToken(token)]
  );
  if (!result.rowCount) throw sessionEnded();
  return { customerId: result.rows[0].customer_id, expiresAt: new Date(result.rows[0].expires_at).getTime() };
}

export async function revokeSession(token) {
  if (!token) return;
  await pool.query(
    "UPDATE rewards_session SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = $1 AND revoked_at IS NULL",
    [hashToken(token)]
  );
}

function toAccount(row, history) {
  const points = Number(row.points_balance);
  return {
    maskedEmail: maskEmail(row.email),
    firstName: row.first_name ?? null,
    points,
    pointsPerDollar: POINTS_PER_DOLLAR,
    rewards: rewardOptions(points).map(({ points: cost, discount, enoughPoints }) => ({
      points: cost, discount, available: enoughPoints,
    })),
    progress: rewardProgress(points),
    history: history.map((entry) => ({
      type: entry.type,
      points: Number(entry.points),
      createdAt: new Date(entry.created_at).getTime(),
    })),
  };
}

/**
 * @typedef {object} RewardsAccount
 * @property {string} maskedEmail
 * @property {string|null} firstName Given at signup; null for older accounts.
 * @property {number} points
 * @property {number} pointsPerDollar
 * @property {{ points: number, discount: number, available: boolean }[]} rewards
 * @property {import("./rewardsMath.js").RewardProgress} progress
 * @property {{ type: string, points: number, createdAt: number }[]} history Latest 5 entries.
 */

/**
 * @param {import("pg").Pool|import("pg").PoolClient} client
 * @param {number} customerId
 * @returns {Promise<RewardsAccount>}
 */
/**
 * What an unverified (earn-only) customer may see: points, rewards and progress,
 * but no name, history or other account details.
 * @param {{ email: string, points_balance: number|string }} row
 * @returns {{ maskedEmail: string, points: number, pointsPerDollar: number,
 *   rewards: { points: number, discount: number, available: boolean }[],
 *   progress: import("./rewardsMath.js").RewardProgress, verified: false }}
 */
function toEarnOnlyAccount(row) {
  const { history, firstName, ...view } = toAccount(row, []);
  return { ...view, verified: false };
}

export async function loadAccount(client, customerId) {
  const customer = await client.query(
    `SELECT email, points_balance, ${await firstNameSql(client)} FROM rewards_customer WHERE customer_id = $1`,
    [customerId]
  );
  if (!customer.rowCount) throw sessionEnded();
  const history = await client.query(
    `SELECT type, points, created_at FROM rewards_transaction
     WHERE customer_id = $1 ORDER BY created_at DESC, transaction_id DESC LIMIT 5`,
    [customerId]
  );
  return toAccount(customer.rows[0], history.rows);
}

/**
 * Finds a returning customer by email, for an earn-only check-in at the kiosk or
 * a cashier lookup. Read-only: never creates an account, sends a code or signs
 * anyone in.
 * @param {string} email Normalized email.
 * @param {import("pg").Pool|import("pg").PoolClient} [client]
 * @returns {Promise<{ customerId: number, account: ReturnType<typeof toEarnOnlyAccount> } | null>}
 *   null when nobody has enrolled with that email. customerId is for issuing a
 *   ticket and must not be sent to the client.
 */
export async function lookupAccountByEmail(email, client = pool) {
  const customer = await client.query(
    "SELECT customer_id, email, points_balance FROM rewards_customer WHERE email = $1",
    [email]
  );
  if (!customer.rowCount) return null;
  return { customerId: customer.rows[0].customer_id, account: toEarnOnlyAccount(customer.rows[0]) };
}

/* ---------- Checkout (called inside routes/pos.js's order transaction) ---------- */

/**
 * Reads the rewards part of a kiosk or cashier checkout request. Either:
 * - { earnTicket } from an earn-only check-in: earns points, can't redeem; or
 * - { requestKey, redeemPoints } with a verified bearer token: earns and redeems.
 *   requestKey is a UUID the screen keeps for retries.
 * For cashier orders `req.employee` (set by requireRole) must be the employee
 * the ticket was issued to.
 * @param {import("express").Request} req
 * @param {string} source "Kiosk" or "Cashier".
 * @returns {{ mode: "earn", customerId: number, requestKey: string, redeemPoints: 0 }
 *   | { mode: "session", token: string, requestKey: string, redeemPoints: number }}
 * @throws {RewardsError} 400 for bad input, 403 verification_required for a
 *   redemption without verification, 401 for an ended sign-in or invalid ticket.
 */
export function readRewardsCheckout(req, source) {
  const { requestKey, redeemPoints = 0, earnTicket } = req.body.rewards || {};
  if (source !== "Kiosk" && source !== "Cashier") throw new RewardsError("Invalid checkout request");
  if (redeemPoints !== 0 && !findTier(redeemPoints)) throw new RewardsError("Choose a valid reward");

  if (earnTicket !== undefined) {
    // Looking an account up proves nothing about who's ordering, so it can only add points.
    if (redeemPoints !== 0) {
      throw new RewardsError("Verify your email to redeem points.", 403, "verification_required");
    }
    const ticket = readEarnTicket(earnTicket, { channel: source, employeeId: req.employee?.employee_id ?? null });
    return { mode: "earn", customerId: ticket.customerId, requestKey: ticket.requestKey.toLowerCase(), redeemPoints: 0 };
  }

  if (typeof requestKey !== "string" || !UUID_PATTERN.test(requestKey)) {
    throw new RewardsError("Invalid checkout request");
  }
  const token = readBearerToken(req);
  if (!token) throw sessionEnded();
  return { mode: "session", token, requestKey: requestKey.toLowerCase(), redeemPoints };
}

/**
 * Starts the rewards part of a checkout inside the order transaction. A verified
 * checkout locks the session row, then the customer row (always in that order);
 * an earn-only one locks just the customer row. Either way concurrent checkouts
 * can't spend or earn the same points twice.
 * @param {import("pg").PoolClient} client In a transaction.
 * @param {ReturnType<typeof readRewardsCheckout>} request
 * @returns {Promise<{ replay: object } | { sessionId: number|null, customerId: number,
 *   requestKey: string, redeemPoints: number, balance: number, email: string }>}
 *   `replay` is the original response when this requestKey was already placed.
 *   sessionId is null for an earn-only checkout.
 * @throws {RewardsError} 401 when the sign-in has ended, 503 before the migration.
 */
export async function beginRewardsCheckout(client, request) {
  if (!(await rewardsTablesReady(client))) throw unavailableError();
  if (request.mode === "earn") return beginEarnOnlyCheckout(client, request);
  const { token, requestKey, redeemPoints } = request;

  const session = await client.query(
    `SELECT session_id, customer_id,
            (revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP) AS active
     FROM rewards_session WHERE token_hash = $1 FOR UPDATE`,
    [hashToken(token)]
  );
  if (!session.rowCount) throw sessionEnded();
  const { session_id: sessionId, customer_id: customerId, active } = session.rows[0];

  // Same checkout sent again (double tap, retry after a lost response).
  const previous = await client.query(
    "SELECT customer_id, response_json FROM rewards_checkout WHERE request_key = $1",
    [requestKey]
  );
  if (previous.rowCount) {
    if (previous.rows[0].customer_id !== customerId) {
      throw new RewardsError("Invalid checkout request", 409, "duplicate_checkout");
    }
    return { replay: { ...previous.rows[0].response_json, duplicate: true } };
  }
  if (!active) throw sessionEnded();

  const customer = await client.query(
    `SELECT email, points_balance, ${await firstNameSql(client)}
     FROM rewards_customer WHERE customer_id = $1 FOR UPDATE`,
    [customerId]
  );
  if (!customer.rowCount) throw sessionEnded();

  return {
    sessionId,
    customerId,
    requestKey,
    redeemPoints,
    balance: Number(customer.rows[0].points_balance),
    email: customer.rows[0].email,
    firstName: customer.rows[0].first_name ?? null,
  };
}

/** Earn-only part of beginRewardsCheckout: no session, never redeems. */
async function beginEarnOnlyCheckout(client, { customerId, requestKey }) {
  const customer = await client.query(
    "SELECT email, points_balance FROM rewards_customer WHERE customer_id = $1 FOR UPDATE",
    [customerId]
  );
  if (!customer.rowCount) {
    throw new RewardsError("Your rewards check-in has ended. Enter your email again or check out as a guest.", 401, "earn_ticket_invalid");
  }

  // The ticket's checkout key was already used: replay that order, never award twice.
  const previous = await client.query(
    "SELECT customer_id, response_json FROM rewards_checkout WHERE request_key = $1",
    [requestKey]
  );
  if (previous.rowCount) {
    if (previous.rows[0].customer_id !== customerId) {
      throw new RewardsError("Invalid checkout request", 409, "duplicate_checkout");
    }
    return { replay: { ...previous.rows[0].response_json, duplicate: true } };
  }

  return {
    sessionId: null,
    customerId,
    requestKey,
    redeemPoints: 0,
    balance: Number(customer.rows[0].points_balance),
    email: customer.rows[0].email,
  };
}

export function planCheckout(context, lineSubtotals) {
  return planRewards(lineSubtotals, context.redeemPoints, context.balance);
}

/**
 * Saves the points for a checkout whose orders/sale rows were just inserted, and
 * ends the kiosk sign-in so the next customer can't use it. The full response is
 * stored for replays of the same requestKey.
 * @param {import("pg").PoolClient} client In the order transaction.
 * @param {object} context From beginRewardsCheckout.
 * @param {import("./rewardsMath.js").RewardsPlan} plan
 * @param {number[]} orderIds In the same order as plan.lines.
 * @param {object} response The checkout result without rewards.
 * @returns {Promise<object>} response plus `rewards` (points earned/redeemed, balance, progress).
 */
export async function finishRewardsCheckout(client, context, plan, orderIds, response) {
  const balanceAfterRedeem = context.balance - plan.pointsRedeemed;
  const balance = balanceAfterRedeem + plan.pointsEarned;
  const rewards = {
    maskedEmail: maskEmail(context.email),
    // Only a verified sign-in shows the member's name (an earn-only check-in has none).
    firstName: context.sessionId != null ? (context.firstName ?? null) : null,
    pointsEarned: plan.pointsEarned,
    pointsRedeemed: plan.pointsRedeemed,
    discount: plan.discountCents / 100,
    previousBalance: context.balance,
    balance,
    progress: rewardProgress(balance),
  };
  const fullResponse = { ...response, rewards };

  const checkout = await client.query(
    `INSERT INTO rewards_checkout
       (customer_id, request_key, subtotal_cents, discount_cents, points_earned, points_redeemed, response_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING checkout_id`,
    [context.customerId, context.requestKey, plan.subtotalCents, plan.discountCents,
      plan.pointsEarned, plan.pointsRedeemed, JSON.stringify(fullResponse)]
  );
  const checkoutId = checkout.rows[0].checkout_id;

  await client.query(
    `INSERT INTO rewards_order_line
       (order_id, checkout_id, subtotal_cents, discount_cents, points_earned, points_redeemed)
     SELECT * FROM unnest($1::int[], $2::int[], $3::int[], $4::int[], $5::int[], $6::int[])`,
    [orderIds, orderIds.map(() => checkoutId), ...["subtotalCents", "discountCents", "pointsEarned", "pointsRedeemed"]
      .map((field) => plan.lines.map((line) => line[field]))]
  );

  if (plan.pointsRedeemed > 0) {
    await client.query(
      `INSERT INTO rewards_transaction (customer_id, type, points, balance_after, checkout_id)
       VALUES ($1, 'redeem', $2, $3, $4)`,
      [context.customerId, -plan.pointsRedeemed, balanceAfterRedeem, checkoutId]
    );
  }
  if (plan.pointsEarned > 0) {
    await client.query(
      `INSERT INTO rewards_transaction (customer_id, type, points, balance_after, checkout_id)
       VALUES ($1, 'earn', $2, $3, $4)`,
      [context.customerId, plan.pointsEarned, balance, checkoutId]
    );
  }
  await client.query(
    "UPDATE rewards_customer SET points_balance = $1 WHERE customer_id = $2",
    [balance, context.customerId]
  );
  // Completing an order ends a verified sign-in so the next customer can't use it.
  // (An earn-only ticket can't pay for another order: its checkout key is now used.)
  if (context.sessionId != null) {
    await client.query(
      "UPDATE rewards_session SET revoked_at = CURRENT_TIMESTAMP WHERE session_id = $1",
      [context.sessionId]
    );
  }
  return fullResponse;
}

/**
 * Rewards discounts for the orders feed (routes/pos.js).
 * @param {number[]} orderIds
 * @returns {Promise<Map<number, number>>} order_id -> discount in cents (only lines with one).
 */
export async function getDiscountsForOrders(orderIds) {
  if (orderIds.length === 0 || !(await rewardsTablesReady())) return new Map();
  const result = await pool.query(
    "SELECT order_id, discount_cents FROM rewards_order_line WHERE order_id = ANY($1::int[]) AND discount_cents > 0",
    [orderIds]
  );
  return new Map(result.rows.map((row) => [Number(row.order_id), Number(row.discount_cents)]));
}

/* ---------- Refunds (called inside routes/refunds.js's transaction) ---------- */

/**
 * Takes back the points a cancelled/refunded line earned and gives back the
 * points it redeemed. order_refund allows one refund per line and the unique
 * index on (refund_id, type) stops a second adjustment. The balance never goes
 * below 0 (points already spent elsewhere aren't clawed back).
 * @param {import("pg").PoolClient} client In the refund transaction.
 * @param {{ orderId: number, refundId: number, type: "cancellation"|"refund",
 *   refundCents: number, paidCents: number }} refund
 * @returns {Promise<{ pointsReversed: number, pointsRestored: number } | null>}
 *   null for guest orders, or before the migration.
 */
export async function applyRefundToRewards(client, { orderId, refundId, type, refundCents, paidCents }) {
  if (!(await rewardsTablesReady(client))) return null;
  const line = await client.query(
    `SELECT l.points_earned, l.points_redeemed, c.customer_id, c.checkout_id
     FROM rewards_order_line l
     JOIN rewards_checkout c ON c.checkout_id = l.checkout_id
     WHERE l.order_id = $1`,
    [orderId]
  );
  if (!line.rowCount) return null;
  const row = line.rows[0];
  const { reversePoints, restorePoints } = refundAdjustment({
    pointsEarned: row.points_earned, pointsRedeemed: row.points_redeemed, refundCents, paidCents, type,
  });

  const customer = await client.query(
    "SELECT points_balance FROM rewards_customer WHERE customer_id = $1 FOR UPDATE",
    [row.customer_id]
  );
  let balance = Number(customer.rows[0].points_balance);

  if (restorePoints > 0) {
    balance += restorePoints;
    await client.query(
      `INSERT INTO rewards_transaction (customer_id, type, points, balance_after, checkout_id, refund_id)
       VALUES ($1, 'redeem_restore', $2, $3, $4, $5)`,
      [row.customer_id, restorePoints, balance, row.checkout_id, refundId]
    );
  }
  const reversed = Math.min(reversePoints, balance);
  if (reversed > 0) {
    balance -= reversed;
    await client.query(
      `INSERT INTO rewards_transaction (customer_id, type, points, balance_after, checkout_id, refund_id)
       VALUES ($1, 'earn_reversal', $2, $3, $4, $5)`,
      [row.customer_id, -reversed, balance, row.checkout_id, refundId]
    );
  }
  await client.query(
    "UPDATE rewards_customer SET points_balance = $1 WHERE customer_id = $2",
    [balance, row.customer_id]
  );
  return { pointsReversed: reversed, pointsRestored: restorePoints };
}

export { REWARD_TIERS, POINTS_PER_DOLLAR };
