// One-time sign-in codes for rewards, sent by email.
// Codes are random, 6 digits, expire after 5 minutes, work once and allow 5
// tries. Only an HMAC-SHA256 of (email, code) keyed with a server secret is
// stored, so a copy of the table can't be used to recover codes.
// Never log email addresses or codes.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { pool } from "../db.js";
import { RewardsError } from "./rewardsMath.js";

export const CODE_RULES = Object.freeze({
  expiresMinutes: 5,
  maxAttempts: 5,
  resendCooldownSeconds: 30,
  sendsPerEmailPerHour: 5,
});

// Dedicated secret: independent of the employee session secret.
function secret() {
  return process.env.REWARDS_CODE_SECRET || "";
}

/** Email sign-in is only offered when the code secret is set (16+ characters). */
export function codeSecretConfigured() {
  return secret().length >= 16;
}

/** @returns {string} A random 6-digit code from a cryptographic RNG. */
export function generateCode() {
  return String(randomInt(0, 1000000)).padStart(6, "0");
}

/**
 * HMAC of the email and code. Keyed with a server secret because 6-digit codes
 * are too few to protect with a plain hash; binding the email means a code only
 * works for the address it was sent to.
 * @param {string} email Normalized email.
 * @param {string} code
 * @param {string} [key]
 * @returns {string} Hex digest.
 */
export function hashCode(email, code, key = secret()) {
  return createHmac("sha256", key).update(`${email}\n${code}`).digest("hex");
}

function sameHash(a, b) {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function tooSoon(seconds, message) {
  const error = new RewardsError(message, 429, "rate_limited");
  error.retryAfter = Math.max(1, Math.ceil(seconds));
  return error;
}

/**
 * Emails a new code, replacing any earlier one. The email is sent inside the
 * transaction, so if it can't be sent nothing is saved and the attempt doesn't
 * count against the customer's limits.
 * @param {string} email Normalized email.
 * @param {{ sendCode: (email: string, code: string, minutes: number) => Promise<void> }} sender
 * @throws {RewardsError} 429 with `retryAfter` (seconds) during the resend
 *   cooldown or after the hourly limit.
 * @throws {import("./codeEmail.js").EmailError} When the email can't be sent.
 */
export async function sendEmailCode(email, sender) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // One request per address at a time.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards-code:${email}`]);

    const recent = await client.query(
      `SELECT COUNT(*)::int AS sent,
              EXTRACT(EPOCH FROM CURRENT_TIMESTAMP - MAX(created_at))::float AS since_last,
              EXTRACT(EPOCH FROM MIN(created_at) + INTERVAL '1 hour' - CURRENT_TIMESTAMP)::float AS hour_resets_in
       FROM rewards_email_code
       WHERE email = $1 AND created_at > CURRENT_TIMESTAMP - INTERVAL '1 hour'`,
      [email]
    );
    const { sent, since_last: sinceLast, hour_resets_in: hourResetsIn } = recent.rows[0];
    if (sinceLast !== null && sinceLast < CODE_RULES.resendCooldownSeconds) {
      throw tooSoon(CODE_RULES.resendCooldownSeconds - sinceLast, "Please wait before requesting another code.");
    }
    if (sent >= CODE_RULES.sendsPerEmailPerHour) {
      throw tooSoon(hourResetsIn, "Too many codes were requested for this email. Try again later.");
    }

    await client.query(
      "UPDATE rewards_email_code SET used_at = CURRENT_TIMESTAMP WHERE email = $1 AND used_at IS NULL",
      [email]
    );
    const code = generateCode();
    await client.query(
      `INSERT INTO rewards_email_code (email, code_hash, expires_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP + make_interval(mins => $3))`,
      [email, hashCode(email, code), CODE_RULES.expiresMinutes]
    );
    // Housekeeping: codes older than a day are no longer needed for limits.
    await client.query("DELETE FROM rewards_email_code WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '1 day'");

    await sender.sendCode(email, code, CODE_RULES.expiresMinutes);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Checks a code inside the caller's transaction (the caller must commit, even
 * when the code is wrong, so the attempt is saved). The row lock means two
 * requests can't both use the same code.
 * @param {import("pg").PoolClient} client
 * @param {string} email Normalized email.
 * @param {string} code
 * @returns {Promise<{ result: "approved"|"incorrect"|"expired"|"too_many", attemptsLeft?: number }>}
 *   "expired" also covers used, replaced and never-requested codes.
 */
export async function checkEmailCode(client, email, code) {
  const found = await client.query(
    `SELECT code_id, code_hash, attempts, expires_at <= CURRENT_TIMESTAMP AS expired
     FROM rewards_email_code
     WHERE email = $1 AND used_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE`,
    [email]
  );
  if (!found.rowCount) return { result: "expired" };
  const row = found.rows[0];
  const finish = () => client.query(
    "UPDATE rewards_email_code SET used_at = CURRENT_TIMESTAMP WHERE code_id = $1",
    [row.code_id]
  );

  if (row.expired) {
    await finish();
    return { result: "expired" };
  }
  if (sameHash(row.code_hash, hashCode(email, code))) {
    await finish();
    return { result: "approved" };
  }

  const attempts = row.attempts + 1;
  await client.query(
    `UPDATE rewards_email_code
     SET attempts = $2::int, used_at = CASE WHEN $2::int >= $3::int THEN CURRENT_TIMESTAMP ELSE used_at END
     WHERE code_id = $1`,
    [row.code_id, attempts, CODE_RULES.maxAttempts]
  );
  if (attempts >= CODE_RULES.maxAttempts) return { result: "too_many", attemptsLeft: 0 };
  return { result: "incorrect", attemptsLeft: CODE_RULES.maxAttempts - attempts };
}
