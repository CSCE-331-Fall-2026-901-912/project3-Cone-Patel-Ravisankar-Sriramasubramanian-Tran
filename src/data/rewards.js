// Customer Kiosk rewards (server/routes/rewards.js). The sign-in token lives only
// in React state, never in localStorage, and is separate from employee sign-in.
// The server decides points and discounts; the numbers here are only previews.
import { API_URL } from "./api.js";
import { itemPrice, TAX_RATE } from "./orders.js";

export const POINTS_PER_DOLLAR = 10;
export const REWARD_TIERS = [
  { points: 100, discount: 1 },
  { points: 300, discount: 3 },
  { points: 500, discount: 5 },
];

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

// POST /api/rewards/verify/start { email } -> { maskedEmail, resendAfter, expiresInMinutes }
export function startVerification(email) {
  return request("/verify/start", { method: "POST", body: { email } });
}

// POST /api/rewards/verify/check { email, code } -> { token, expiresAt, isNew, account }
export function checkVerification(email, code) {
  return request("/verify/check", { method: "POST", body: { email, code } });
}

// GET /api/rewards/account -> { account, expiresAt }
export function fetchRewardsAccount(token) {
  return request("/account", { token });
}

// POST /api/rewards/sign-out. keepalive lets it finish while the page closes.
export function signOutRewards(token) {
  return request("/sign-out", { method: "POST", token, keepalive: true }).catch(() => {});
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
 * Cashier-only, read-only points lookup: GET /api/rewards/lookup?email= (employee
 * session cookie). Resolves to the customer's account; rejects with the server's
 * message (`status` 404 when they haven't joined rewards at a kiosk).
 * @param {string} email
 * @returns {Promise<{ maskedEmail: string, points: number, progress: object,
 *   rewards: { points: number, discount: number, available: boolean }[] }>}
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
  return data.account;
}
