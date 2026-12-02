// Customer Kiosk rewards (server/routes/rewards.js). The sign-in token lives only
// in React state, never in localStorage, and is separate from employee sign-in.
// The server decides points and discounts; the numbers here are only previews.
import { API_URL } from "./api.js";
import { itemPrice, TAX_RATE } from "./orders.js";

import { POINTS_PER_DOLLAR, REWARD_TIERS as SHARED_TIERS } from "../../config/rewards.js";
export { POINTS_PER_DOLLAR, MAX_REWARD_DISCOUNT } from "../../config/rewards.js";
export const REWARD_TIERS = SHARED_TIERS.map(({ points, discountCents }) => ({
  points, discount: discountCents / 100,
}));

/**
 * Request to /api/rewards with an optional rewards bearer token (never cookies).
 * @returns {Promise<any>}
 * @throws {Error} With the server's message plus `status`, `code`, `retryAfter`
 *   (seconds) and `attemptsLeft` when present; `code` is "network" when offline.
 */
export async function request(path, { method = "GET", body, token, keepalive } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(`${API_URL}/api/rewards${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      keepalive,
    });
  } catch {
    const error = new Error("Can't reach the server. Check the connection and try again.");
    error.code = "network";
    throw error;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong. Please try again.");
    error.status = response.status;
    error.code = data.code;
    error.retryAfter = data.retryAfter;
    error.attemptsLeft = data.attemptsLeft;
    throw error;
  }
  return data;
}

// GET /api/rewards/status -> { rewardsAvailable, emailAvailable, ... }
export function fetchRewardsStatus() {
  return request("/status");
}

/**
 * @typedef {object} EarnOnlyCheckIn A returning customer who entered their email
 *   but hasn't verified it this visit: can earn points on one order, can't redeem.
 * @property {object} account Points, rewards and progress (`verified: false`, no history).
 * @property {string} earnTicket Signed, single-order ticket for placeOrder.
 * @property {number} expiresAt Milliseconds since the epoch.
 */

/**
 * Kiosk check-in for a returning customer, no code needed: POST /api/rewards/identify.
 * @param {string} email
 * @returns {Promise<EarnOnlyCheckIn>}
 * @throws {Error} With `status` 404 and `code` "no_account" when the email isn't
 *   enrolled (offer registration), or the server's message otherwise.
 */
export function checkInRewards(email) {
  return request("/identify", { method: "POST", body: { email: email.trim() } });
}

// POST /api/rewards/verify/start { email } -> { maskedEmail, resendAfter, expiresInMinutes }
export function startVerification(email) {
  return request("/verify/start", { method: "POST", body: { email } });
}

// POST /api/rewards/verify/check { email, code, firstName? } -> { token, expiresAt, isNew, account }
// firstName is sent when a new member joins (saved on their account for receipts).
export function checkVerification(email, code, firstName = undefined) {
  return request("/verify/check", { method: "POST", body: { email, code, ...(firstName && { firstName }) } });
}

// GET /api/rewards/account -> { account, expiresAt }
export function fetchRewardsAccount(token) {
  return request("/account", { token });
}

// POST /api/rewards/sign-out. keepalive lets it finish while the page closes.
export function signOutRewards(token) {
  return request("/sign-out", { method: "POST", token, keepalive: true }).catch(() => {});
}

/** Quick check of a first name before sending (letters, spaces, ' . -; up to 30). */
export function isValidFirstName(name) {
  const value = String(name ?? "").trim().replace(/\s+/g, " ");
  return value.length >= 1 && value.length <= 30 && /^\p{L}[\p{L}\p{M} .'-]*$/u.test(value);
}

// Quick check before sending; the server does the full validation.
export function isValidEmail(email) {
  const value = email.trim();
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

export function pointsForAmount(dollars) {
  return Math.floor((Math.round(dollars * 100) * POINTS_PER_DOLLAR) / 100);
}

// Preview of the order with a reward applied (tax is charged after the discount).
export function rewardsEstimate(cart, redeemPoints = 0) {
  const subtotal = cart.reduce((sum, item) => sum + itemPrice(item), 0);
  const discount = REWARD_TIERS.find((tier) => tier.points === redeemPoints)?.discount ?? 0;
  const taxable = Math.max(0, subtotal - discount);
  const tax = taxable * TAX_RATE;
  return { subtotal, discount, tax, total: taxable + tax, pointsEarned: pointsForAmount(taxable) };
}

// A reward fits when the customer has the points and it's less than the subtotal.
export function rewardChoices(points, subtotal) {
  return REWARD_TIERS.map((tier) => ({
    ...tier,
    enoughPoints: points >= tier.points,
    fitsOrder: tier.discount < subtotal - 0.0001,
  }));
}

/**
 * Cashier-only lookup: GET /api/rewards/lookup?email= (employee session cookie).
 * Resolves to the earn-only view plus a ticket tied to the signed-in employee
 * (earnTicket is null when earning isn't configured). Rejects with the server's
 * message (`status` 404 when the email isn't enrolled).
 * @param {string} email
 * @returns {Promise<{ account: { maskedEmail: string, points: number, progress: object,
 *   rewards: { points: number, discount: number, available: boolean }[], verified: false },
 *   earnTicket: string|null, expiresAt: number|null }>}
 */
export async function lookupRewardsAccount(email) {
  let response;
  try {
    response = await fetch(`${API_URL}/api/rewards/lookup?email=${encodeURIComponent(email.trim())}`, {
      credentials: "include",
    });
  } catch {
    throw new Error("Can't reach the server. Check the connection and try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong. Please try again.");
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}
