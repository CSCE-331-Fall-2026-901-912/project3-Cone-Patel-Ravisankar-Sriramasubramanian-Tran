import { API_URL } from "./api.js";
// Database-backed orders shared by the Kiosk, Cashier, Kitchen, and Manager.
// The backend is the source of truth; the latest GET /api/pos/orders response
// is cached in localStorage (see store.js) so every screen reads the same list.
import { load, save } from "./store.js";
import { TAX_RATE } from "../../config/tax.js";
import { choicesFor } from "../../config/customization.js";

/**
 * @typedef {object} CartItem One line of a cart; also the shape of order.items.
 * @property {string} [cartId] Client-side key (carts only).
 * @property {number} drinkId menu_id
 * @property {string} name
 * @property {number} basePrice Dollars, for one drink.
 * @property {{ label: string, extra: number }} size
 * @property {string} sugar e.g. "50%".
 * @property {string} ice e.g. "Less Ice".
 * @property {{ name: string, price: number }[]} toppings One entry per portion
 *   (a double Boba is listed twice); see groupToppings.
 * @property {number} quantity
 */

const KEY = "pos_db_orders";
export const ORDER_KEYS = [KEY];
export { TAX_RATE };

function readAll() {
  return load(KEY, []);
}

/**
 * Pre-tax price of a cart line, including size and toppings.
 * @param {CartItem} item
 * @returns {number} Dollars.
 */
export function itemPrice(item) {
  const toppings = item.toppings.reduce((sum, t) => sum + t.price, 0);
  return (item.basePrice + item.size.extra + toppings) * item.quantity;
}

/**
 * Size, sugar and ice of an order line, leaving out choices its category
 * doesn't offer (water shows only its ice; a snack shows nothing).
 * @param {{ category?: string, size: { label: string }, sugar: string, ice: string }} item
 * @param {(text: string) => string} [t] Kiosk translator.
 * @returns {string[]} e.g. ["Medium", "50% sugar", "Less Ice"]
 */
export function choiceLabels(item, t = (text) => text) {
  const choices = choicesFor(item.category);
  return [
    choices.sizes.length && t(item.size.label),
    choices.sugar.length && `${item.sugar} ${t("sugar")}`,
    choices.ice.length && t(item.ice),
  ].filter(Boolean);
}

/**
 * Toppings with each name once and how many portions of it, in first-seen order.
 * @param {{ name: string, price: number }[]} toppings One entry per portion.
 * @returns {{ name: string, price: number, count: number }[]} price is per portion.
 */
export function groupToppings(toppings) {
  const groups = new Map();
  for (const topping of toppings) {
    const group = groups.get(topping.name);
    if (group) group.count += 1;
    else groups.set(topping.name, { name: topping.name, price: topping.price, count: 1 });
  }
  return [...groups.values()];
}

/**
 * Estimated totals for the cart. The server rounds tax per line, so its total
 * can differ by a cent; receipts use the server's numbers.
 * @param {CartItem[]} items
 * @returns {{ subtotal: number, tax: number, total: number }}
 */
export function orderTotals(items) {
  const subtotal = items.reduce((sum, i) => sum + itemPrice(i), 0);
  const tax = subtotal * TAX_RATE;
  return { subtotal, tax, total: subtotal + tax };
}

// Backend is authoritative. An unsuccessful submission never clears the cart or
// creates a fake local order. Local storage is only a view cache for other tabs.

/**
 * Fetches recent orders and updates the cache (App.jsx calls this every 5 s).
 * @returns {Promise<object[]>}
 * @throws {Error} When the request fails.
 */
export async function refreshOrders() {
  const response = await fetch(`${API_URL}/api/pos/orders`, { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Unable to load orders");
  save(KEY, data.orders);
  return data.orders;
}

/**
 * POST /api/pos/orders, then refreshes the shared order list.
 * @param {CartItem[]} items
 * @param {object} options
 * @param {"Kiosk"|"Cashier"} options.source
 * @param {string} [options.idempotencyKey] Reused for retries of one unchanged cart.
 * @param {string|null} [options.employee]
 * @param {"Card"|"Cash"} [options.payment]
 * @param {{ token: string, requestKey: string, redeemPoints: number, useCupDesign?: boolean }
 *   | { earnTicket: string } | null} [options.rewards] Kiosk or cashier rewards customer:
 *   a verified sign-in (token; can redeem and use the saved cup design) or an earn-only
 *   check-in (earnTicket; earns points only). The server decides the discount and points.
 * @returns {Promise<object>} { number, orderIds, subtotal, discount, tax, total, rewards?, cupDesign? }
 * @throws {Error} With `status` and `code` from the server when the order is refused.
 */
export async function placeOrder(items, {
  source, employee = null, payment = "Card", rewards = null, idempotencyKey = null,
}) {
  const headers = { "Content-Type": "application/json" };
  if (rewards?.token) headers.Authorization = `Bearer ${rewards.token}`;
  const response = await fetch(`${API_URL}/api/pos/orders`, {
    method: "POST",
    credentials: "include", // cashier orders are tied to the logged-in employee
    headers,
    body: JSON.stringify({
      items, source, employee, payment, idempotencyKey,
      ...(rewards && {
        rewards: rewards.earnTicket
          ? { earnTicket: rewards.earnTicket }
          : {
            requestKey: rewards.requestKey,
            redeemPoints: rewards.redeemPoints,
            useCupDesign: Boolean(rewards.useCupDesign),
          },
      }),
    }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || "Unable to submit order");
    error.status = response.status;
    error.code = result.code;
    throw error;
  }
  await refreshOrders().catch((error) => console.warn("Order saved; list refresh failed:", error));
  return result;
}

// Cached view of GET /api/pos/orders
export function getAllOrders() {
  return readAll();
}

// Cached view of GET /api/pos/orders?status=new,in-progress
// Cancelled orders never reach the kitchen queue.
export function getActiveOrders() {
  return readAll().filter((o) => o.status !== "ready" && o.status !== "cancelled");
}

// Cached view of GET /api/pos/orders?status=ready&limit=n
export function getRecentlyReady(limit = 5) {
  return readAll()
    .filter((o) => o.status === "ready")
    .slice(-limit)
    .reverse();
}

// Cached view of GET /api/pos/orders?status=ready (newest completed first)
export function getCompletedOrders() {
  return readAll()
    .filter((o) => o.status === "ready")
    .sort((a, b) => (b.completedAt ?? b.placedAt) - (a.completedAt ?? a.placedAt));
}

/**
 * Saves a kitchen status change on the server (in the database once
 * order_kitchen_status exists) and refreshes the list. Shows an alert instead of throwing.
 * @param {number} number Order number.
 * @param {"new"|"in-progress"|"ready"} status
 */
export async function updateStatus(number, status) {
  try {
  const response = await fetch(`${API_URL}/api/pos/orders/${number}/status`, {
    method: "PATCH", credentials: "include", // kitchen or manager login required
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Unable to update order status");
  await refreshOrders();
  } catch (error) {
    console.error("Could not update order status:", error);
    window.alert(`Could not save kitchen status: ${error.message}`);
  }
}

// What the shop actually kept for an order after any cancellation or refund.
export function netTotal(order) {
  return Math.max(0, (Number(order.total) || 0) - (order.refund?.amount || 0));
}

/**
 * SCRUM-41: Manager cancels an order (full refund) or refunds part/all of it.
 * POST /api/refunds (manager login required), then refreshes the order list.
 * @param {{ orderId: number, type: "cancellation"|"refund", amount?: number, reason: string }} refund
 * @returns {Promise<object>} The saved refund.
 * @throws {Error} With the server's message.
 */
export async function refundOrder({ orderId, type, amount, reason }) {
  const response = await fetch(`${API_URL}/api/refunds`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId, type, amount, reason }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Unable to process the refund");
  await refreshOrders().catch((error) => console.warn("Refund saved; list refresh failed:", error));
  return data.refund;
}
