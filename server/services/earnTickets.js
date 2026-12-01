// Earn-only tickets for returning rewards customers who haven't verified their
// email this visit. A ticket lets one order earn points for one account. It can't
// redeem points, read the account or change the saved cup design; those still
// need a verified sign-in (see verifyCodeAndSignIn in rewards.js).
//
// Tickets are signed (HMAC-SHA256) with REWARDS_CODE_SECRET rather than stored,
// so no table is needed. Each one carries its own checkout key: the order it pays
// for uses that key, so reusing the ticket only replays the same order and never
// awards points twice.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { RewardsError } from "./rewardsMath.js";

export const EARN_TICKET_MINUTES = 15;
const SIGNING_LABEL = "rewards-earn-ticket\n"; // keeps these signatures distinct from code hashes

/**
 * @typedef {object} EarnTicket
 * @property {number} customerId
 * @property {"Kiosk"|"Cashier"} channel Where it can be used.
 * @property {number|null} employeeId For "Cashier": the employee who looked the customer up.
 * @property {string} requestKey One-time checkout key (UUID).
 * @property {number} expiresAt Milliseconds since the epoch.
 */

function secret() {
  return process.env.REWARDS_CODE_SECRET || "";
}

/** Earn-only tickets are only offered when the rewards secret is set (16+ characters). */
export function earnTicketsAvailable() {
  return secret().length >= 16;
}

function sign(body) {
  return createHmac("sha256", secret()).update(SIGNING_LABEL + body).digest("base64url");
}

function invalidTicket() {
  return new RewardsError(
    "Your rewards check-in has ended. Enter your email again or check out as a guest.",
    401,
    "earn_ticket_invalid"
  );
}

/**
 * Issues a ticket after a returning customer is found by email.
 * @param {{ customerId: number, channel: "Kiosk"|"Cashier", employeeId?: number|null, now?: number }} options
 * @returns {{ ticket: string, expiresAt: number }}
 * @throws {Error} If the rewards secret isn't configured.
 */
export function issueEarnTicket({ customerId, channel, employeeId = null, now = Date.now() }) {
  if (!earnTicketsAvailable()) throw new Error("REWARDS_CODE_SECRET is not configured");
  const expiresAt = now + EARN_TICKET_MINUTES * 60 * 1000;
  const body = Buffer.from(JSON.stringify({
    v: 1, c: customerId, ch: channel, e: employeeId, k: randomUUID(), x: expiresAt,
  })).toString("base64url");
  return { ticket: `${body}.${sign(body)}`, expiresAt };
}

/**
 * Checks a ticket's signature, expiry and where it's being used.
 * @param {unknown} ticket
 * @param {{ channel: "Kiosk"|"Cashier", employeeId?: number|null, now?: number }} use
 * @returns {EarnTicket}
 * @throws {RewardsError} 401 earn_ticket_invalid when it's malformed, forged,
 *   expired, or used at another channel or by another employee.
 */
export function readEarnTicket(ticket, { channel, employeeId = null, now = Date.now() }) {
  if (!earnTicketsAvailable() || typeof ticket !== "string" || ticket.length > 1000) throw invalidTicket();
  const [body, signature, extra] = ticket.split(".");
  if (!body || !signature || extra !== undefined) throw invalidTicket();

  const expected = Buffer.from(sign(body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw invalidTicket();

  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw invalidTicket();
  }
  if (payload?.v !== 1 || !Number.isSafeInteger(payload.c) || typeof payload.k !== "string" ||
      !Number.isFinite(payload.x) || now >= payload.x) {
    throw invalidTicket();
  }
  if (payload.ch !== channel) throw invalidTicket();
  if (channel === "Cashier" && (employeeId == null || payload.e !== employeeId)) throw invalidTicket();

  return {
    customerId: payload.c,
    channel: payload.ch,
    employeeId: payload.e,
    requestKey: payload.k,
    expiresAt: payload.x,
  };
}
