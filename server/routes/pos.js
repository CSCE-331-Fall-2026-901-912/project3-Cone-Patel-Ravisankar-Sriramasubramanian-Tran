import { TAX_RATE } from "../../config/tax.js";
import {
  MAX_TOPPING_PORTIONS, MAX_TOTAL_TOPPINGS, NOT_OFFERED, RENAMED_TOPPINGS, SIZES, TOPPINGS, choicesFor,
} from "../../config/customization.js";
import { Router } from 'express';
import { pool } from '../db.js';
import { requireRole } from '../middleware/authorize.js';
import { getRefundsForOrders } from './refunds.js';
import {
  readRewardsCheckout, beginRewardsCheckout, planCheckout, finishRewardsCheckout, getDiscountsForOrders,
} from '../services/rewards.js';
import { attachCupDesignToOrders, getCupDesignsForOrders } from '../services/cupDesigns.js';
import { getPaymentsForOrders, recordOrderPayment } from '../services/orderPayments.js';
import {
  calculateLineConsumption, deductInventoryForOrders, loadRecipeForCheckout, recipeInventoryEnabled,
} from '../services/recipeInventory.js';
import {
  beginIdempotentCheckout, checkoutRequestHash, saveIdempotentCheckout, UUID_PATTERN,
} from '../services/checkoutIdempotency.js';

// This adapter uses the team's EXISTING menu, orders and sale tables.
// Database limitations: every cart line becomes its own orders/sale pair;
// source, payment method and checkout group have no columns. Kitchen status
// lives in its own table, order_kitchen_status.
const router = Router();

// SCRUM-40: Kiosk orders need no login. Cashier orders need a cashier or
// manager login, and kitchen status changes need kitchen or manager.
const requireCashier = requireRole('cashier', 'manager');
const requireKitchen = requireRole('kitchen', 'manager');
/** Cashier orders need a cashier/manager login; kiosk orders pass straight through. */
function requireCashierForCashierOrders(req, res, next) {
  if (req.body?.source === 'Cashier') return requireCashier(req, res, next);
  next();
}
// Money is handled in integer cents; EPSILON keeps values like 1.005 from rounding down.
const cents = (value) => Math.round((Number(value) + Number.EPSILON) * 100);
const dollars = (value) => (value / 100).toFixed(2);
// Convert the shared customization configuration into integer cents for checkout.
const TOPPING_PRICES = new Map(TOPPINGS.map(({ name, price }) => [name, cents(price)]));
/** Price in dollars of a topping in a saved order, including renamed ones (0 if unknown). */
const savedToppingPrice = (name) => (TOPPING_PRICES.get(RENAMED_TOPPINGS[name] ?? name) ?? 0) / 100;
const SIZE_PRICES = new Map(SIZES.map(({ label, extra }) => [label, cents(extra)]));
const COLD_ONLY_TOPPINGS = new Set(TOPPINGS.filter((t) => t.coldOnly).map((t) => t.name));

async function checkoutRequestTableReady(client) {
  const result = await client.query(
    "SELECT to_regclass('public.pos_checkout_request') IS NOT NULL AS ready"
  );
  return result.rows[0].ready === true;
}

// Kitchen status is saved in order_kitchen_status (server/sql/order_kitchen_status.sql).
// Until that table exists, it falls back to this in-memory map, which resets
// whenever the server restarts.
const temporaryStatuses = new Map();
let kitchenTableReady = false;
let lastKitchenTableCheck = 0;

/**
 * Whether order_kitchen_status exists (checked at most every 30 s until it does).
 * @returns {Promise<boolean>}
 */
async function kitchenStatusTableReady() {
  if (kitchenTableReady) return true;
  if (lastKitchenTableCheck !== 0 && Date.now() - lastKitchenTableCheck < 30000) return false;
  const result = await pool.query("SELECT to_regclass('public.order_kitchen_status') IS NOT NULL AS ready");
  lastKitchenTableCheck = Date.now();
  kitchenTableReady = result.rows[0].ready === true;
  return kitchenTableReady;
}

/** For tests that create the table mid-run. */
export function resetKitchenStatusCheck() {
  kitchenTableReady = false;
  lastKitchenTableCheck = 0;
  temporaryStatuses.clear();
}

const toMillis = (value) => (value ? new Date(value).getTime() : undefined);

function invalid(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/**
 * Reads orders.toppings, which is a JSON list in new rows and plain text
 * ("Boba, Pudding") in older ones.
 * @param {string|null} value
 * @returns {{ name: string, price: number }[]} Prices in dollars.
 */
function parseToppings(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map((entry) =>
      typeof entry === 'string'
        ? { name: entry, price: savedToppingPrice(entry) }
        : { name: entry.name, price: Number(entry.price || 0) }
    );
  } catch { /* Legacy records may store a plain-text topping list. */ }
  return String(value).split(',').map((name) => name.trim()).filter(Boolean)
    .map((name) => ({ name, price: savedToppingPrice(name) }));
}

/**
 * Turns one orders/sale row into the order shape the POS screens use. Every
 * database row is one cart line, so each "order" here has exactly one item.
 * @param {object} row Joined orders/menu/sale/employee row.
 * @param {Map<number, object>} [refunds] order_id -> refund (see refunds.js).
 * @param {Map<number, number>} [discounts] order_id -> rewards discount in cents.
 * @param {Map<number, object>} [cupDesigns] order_id -> the customer's cup design.
 * @returns {object} { number, status, refund, subtotal, discount, tax, total, items, cupDesign, ... }
 */
function mapOrder(row, refunds = new Map(), discounts = new Map(), cupDesigns = new Map(), payments = new Map()) {
  // Saved status when the table exists (columns present, null = no row yet);
  // otherwise the in-memory fallback.
  const statusInfo = row.kitchen_status !== undefined
    ? { status: row.kitchen_status, startedAt: toMillis(row.kitchen_started_at), completedAt: toMillis(row.kitchen_completed_at) }
    : temporaryStatuses.get(Number(row.order_id)) || {};
  const refund = refunds.get(Number(row.order_id)) || null;
  const basePrice = Number(row.price);
  const size = row.size || 'Regular'; // older orders were saved as 'Regular' (no extra)
  const extra = (SIZE_PRICES.get(size) ?? 0) / 100;
  const toppings = parseToppings(row.toppings);
  const qty = Number(row.quantity);
  const subtotal = (basePrice + extra + toppings.reduce((sum, t) => sum + Number(t.price), 0)) * qty;
  // Customer rewards discount on this line (before tax), if any.
  const discount = (discounts.get(Number(row.order_id)) || 0) / 100;
  // sale.total_amount is authoritative; old rows may not include calculated tax.
  const total = row.total_amount == null ? subtotal - discount : Number(row.total_amount);
  const placedAt = row.sale_time ? new Date(row.sale_time).getTime() : 0;
  // Source isn't stored, but cashier orders always record the cashier's
  // employee_id and kiosk orders never do. The payment method is saved in
  // order_payment; older orders without a row were kiosk card orders or
  // cashier orders whose payment wasn't recorded.
  const fromCashier = row.employee_id != null;
  return {
    number: Number(row.order_id), source: fromCashier ? 'Cashier' : 'Kiosk', employee: row.employee_name || null,
    payment: payments.get(Number(row.order_id)) || (fromCashier ? 'Unknown' : 'Card'),
    // A cancelled order leaves the kitchen queue (SCRUM-41).
    status: refund?.type === 'cancellation' ? 'cancelled' : (statusInfo.status || 'new'),
    refund,
    subtotal, discount, tax: Math.max(0, total - (subtotal - discount)), total, placedAt,
    startedAt: statusInfo.startedAt,
    completedAt: statusInfo.completedAt,
    // Rewards customer's custom cup for this drink (null for a regular cup).
    cupDesign: cupDesigns.get(Number(row.order_id)) || null,
    items: [{
      drinkId: Number(row.menu_id), name: row.item_name, category: row.category ?? null, basePrice,
      size: { label: size, extra }, sugar: row.sugar_level || '100%',
      ice: row.ice_level || 'Regular Ice', toppings, quantity: qty,
    }],
  };
}

// GET /api/pos/orders - orders from the last 14 days (max 500), oldest first,
// with refunds and rewards discounts attached. Public: the kiosk, cashier,
// kitchen and manager screens all poll it.
router.get('/', async (_req, res) => {
  try {
    const persistent = await kitchenStatusTableReady();
    // Only recent sales belong in the live queue; the original database has
    // a large historical data set. Return a bounded recent window.
    const result = await pool.query({
      text: `
        SELECT o.order_id, o.employee_id, o.menu_id, o.quantity, o.size, o.sugar_level,
               o.ice_level, o.toppings, m.item_name, m.price, m.category,
               s.sale_time::timestamptz AS sale_time, s.total_amount, e.employee_name
               ${persistent ? ', k.status AS kitchen_status, k.started_at AS kitchen_started_at, k.completed_at AS kitchen_completed_at' : ''}
        FROM (
          SELECT DISTINCT ON (order_id) order_id, sale_time, total_amount
          FROM sale
          WHERE sale_time >= CURRENT_TIMESTAMP - INTERVAL '14 days'
            AND order_id IS NOT NULL
          ORDER BY order_id, sale_time DESC NULLS LAST, sale_id DESC
        ) s
        JOIN orders o ON o.order_id = s.order_id
        JOIN menu m ON m.menu_id = o.menu_id
        LEFT JOIN employee e ON e.employee_id = o.employee_id
        ${persistent ? 'LEFT JOIN order_kitchen_status k ON k.order_id = o.order_id' : ''}
        ORDER BY s.sale_time DESC, o.order_id DESC LIMIT 500`,
      query_timeout: 10000,
    });
    // Attach cancellations/refunds. If that lookup fails, still return the orders.
    const orderIds = result.rows.map((row) => Number(row.order_id));
    const refunds = await getRefundsForOrders(orderIds)
      .catch((error) => {
        console.error('Refund lookup failed:', error.message);
        return new Map();
      });
    const discounts = await getDiscountsForOrders(orderIds)
      .catch((error) => {
        console.error('Rewards discount lookup failed:', error.message);
        return new Map();
      });
    const cupDesigns = await getCupDesignsForOrders(orderIds)
      .catch((error) => {
        console.error('Cup design lookup failed:', error.message);
        return new Map();
      });
    const payments = await getPaymentsForOrders(orderIds)
      .catch((error) => {
        console.error('Payment method lookup failed:', error.message);
        return new Map();
      });
    res.json({ orders: result.rows.reverse().map((row) => mapOrder(row, refunds, discounts, cupDesigns, payments)), limitations: {
      groupedCheckouts: false, persistentKitchenStatus: persistent,
      sourceAndPaymentStored: false,
    }});
  } catch (error) {
    console.error('Existing-orders retrieval failed:', error);
    res.status(500).json({ error: 'Unable to retrieve orders' });
  }
});

// POST /api/pos/orders { items, source: "Kiosk" | "Cashier", payment, rewards? }
//   -> 201 { number, orderIds, subtotal, discount, tax, total, rewards?, cupDesign? }
// idempotencyKey is reused only for retries of the same checkout payload.
// rewards is either { earnTicket } (earn-only check-in: earns points, can't redeem)
// or { requestKey, redeemPoints, useCupDesign? } with a verified bearer token.
// rewards.useCupDesign: true puts the customer's saved cup design on every drink
// (verified sign-ins only).
// Prices come from the database, never the request. Everything (orders, sales,
// rewards points, and configured ingredient deductions) are saved in one
// transaction, so a failed order changes nothing.
// A retried rewards checkout (same requestKey) returns the original result with 200.
router.post('/', requireCashierForCashierOrders, async (req, res) => {
  const { items, source, payment = 'Card', rewards } = req.body || {};
  const idempotencyKey = req.body?.idempotencyKey ?? rewards?.requestKey ?? null;
  // Kiosk customers pay by card at the kiosk or with cash at the counter.
  if (!['Cashier', 'Kiosk'].includes(source) || !['Cash', 'Card'].includes(payment) ||
      !Array.isArray(items) ||
      items.length < 1 || items.length > 100) {
    return res.status(400).json({ error: 'Invalid order details' });
  }
  if (idempotencyKey !== null && (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey))) {
    return res.status(400).json({ error: 'Invalid checkout request key' });
  }
  // Optional customer rewards at the kiosk or cashier (see readRewardsCheckout).
  // Without it this is a normal guest order.
  let rewardsRequest = null;
  try {
    if (rewards != null) rewardsRequest = readRewardsCheckout(req, source);
  } catch (error) {
    return res.status(error.status || 400).json({ error: error.message, code: error.code });
  }
  let client;
  let idempotencyEnabled = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const deductionsEnabled = await recipeInventoryEnabled(client);
    const requestTableReady = await checkoutRequestTableReady(client);
    if (deductionsEnabled && (!requestTableReady || !idempotencyKey)) {
      const error = invalid('This checkout requires an idempotency key before inventory deduction can run');
      error.code = 'idempotency_required';
      throw error;
    }
    idempotencyEnabled = requestTableReady && Boolean(idempotencyKey);
    if (idempotencyEnabled) {
      const replay = await beginIdempotentCheckout(
        client,
        idempotencyKey,
        checkoutRequestHash({ items, source, payment, rewards })
      );
      if (replay) {
        await client.query('ROLLBACK');
        return res.status(replay.status).json(replay.body);
      }
    }

    let rewardsContext = null;
    if (rewardsRequest) {
      rewardsContext = await beginRewardsCheckout(client, rewardsRequest);
      if (rewardsContext.replay) {
        // This checkout was already placed: retain the new generic idempotency response too.
        if (idempotencyEnabled) {
          await saveIdempotentCheckout(client, idempotencyKey, 200, rewardsContext.replay);
        }
        await client.query('COMMIT');
        return res.status(200).json(rewardsContext.replay);
      }
    }

    // Price every line first so a rewards discount can be shared across them.
    const lines = [];
    for (const item of items) {
      const menuId = Number(item.drinkId);
      const quantity = Number(item.quantity);
      const size = item.size?.label;
      const sugar = item.sugar;
      const ice = item.ice;
      const toppings = item.toppings;
      if (!Number.isSafeInteger(menuId) || menuId < 1 ||
          !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100 ||
          !SIZE_PRICES.has(size) ||
          !['0%', '25%', '50%', '75%', '100%', '125%'].includes(sugar) ||
          !['Hot', 'No Ice', 'Less Ice', 'Regular Ice', 'Extra Ice'].includes(ice) ||
          !Array.isArray(toppings) || toppings.length > TOPPINGS.length * MAX_TOPPING_PORTIONS ||
          toppings.some((t) => typeof t?.name !== 'string')) {
        throw invalid('Invalid order item customization');
      }

      const menuResult = await client.query(
        'SELECT menu_id, price, category FROM menu WHERE menu_id = $1 AND availability = true',
        [menuId]
      );
      if (!menuResult.rowCount) throw invalid('A menu item is no longer available');
      // Only choices the item's category offers (water: ice only; snacks: none).
      const choices = choicesFor(menuResult.rows[0].category);
      const allowed = (offered, fixed) => (offered.length ? offered : [fixed]);
      if (!allowed(choices.sizes, NOT_OFFERED.size).includes(size) ||
          !allowed(choices.sugar, NOT_OFFERED.sugar).includes(sugar) ||
          !allowed(choices.ice, NOT_OFFERED.ice).includes(ice)) {
        throw invalid('That choice isn\'t offered for this item');
      }
      const names = toppings.map((t) => t.name);
      if (names.some((n) => TOPPING_PRICES.has(n) && !choices.toppings.includes(n))) {
        throw invalid('That topping isn\'t offered for this item');
      }
      // At most 5 toppings in one drink, counting every portion.
      if (names.length > MAX_TOTAL_TOPPINGS) {
        throw invalid(`A drink can have at most ${MAX_TOTAL_TOPPINGS} toppings`);
      }
      // A topping is listed once per portion (two "Red Bean" entries is a double).
      const portions = new Map();
      for (const name of names) portions.set(name, (portions.get(name) || 0) + 1);
      if (names.some((n) => !TOPPING_PRICES.has(n)) ||
          [...portions.values()].some((count) => count > MAX_TOPPING_PORTIONS)) {
        throw invalid('Invalid toppings');
      }
      if (ice === 'Hot' && names.some((n) => COLD_ONLY_TOPPINGS.has(n))) {
        throw invalid('That topping is only for cold drinks');
      }
      const base = cents(menuResult.rows[0].price);
      const extras = SIZE_PRICES.get(size) +
        names.reduce((sum, name) => sum + TOPPING_PRICES.get(name), 0);
      lines.push({ menuId, quantity, size, sugar, ice, names, lineSubtotal: (base + extras) * quantity });
    }

    if (deductionsEnabled) {
      for (const line of lines) {
        const recipe = await loadRecipeForCheckout(client, line.menuId);
        line.consumption = calculateLineConsumption(recipe, {
          size: line.size,
          sugar: line.sugar,
          ice: line.ice,
          toppings: line.names,
          quantity: line.quantity,
        });
      }
    }

    // Discount and points are decided here on the server, never by the kiosk.
    const plan = rewardsContext ? planCheckout(rewardsContext, lines.map((line) => line.lineSubtotal)) : null;

    const newOrderIds = [];
    const inventoryEntries = [];
    let subtotalCents = 0;
    let discountCents = 0;
    let taxCents = 0;

    for (const [index, line] of lines.entries()) {
      const { menuId, quantity, size, sugar, ice, names, lineSubtotal } = line;
      const lineDiscount = plan ? plan.lines[index].discountCents : 0;
      // Tax applies after the rewards discount.
      const lineTax = Math.round((lineSubtotal - lineDiscount) * TAX_RATE);
      const lineTotal = lineSubtotal - lineDiscount + lineTax;
      // sale.total_amount is NUMERIC(8,2).
      if (lineTotal > 99999999) throw invalid('Order amount exceeds database limit');
      subtotalCents += lineSubtotal;
      discountCents += lineDiscount;
      taxCents += lineTax;

      // employee_id comes from the verified login (set by requireRole), never
      // from the request body. Kiosk orders have no employee, so it stays NULL.
      const employeeId = source === 'Cashier' ? (req.employee?.employee_id ?? null) : null;
      const savedOrder = await client.query(
        `INSERT INTO orders (employee_id, menu_id, quantity, size,
                             sugar_level, ice_level, toppings)
         VALUES ($7, $1, $2, $3, $4, $5, $6) RETURNING order_id`,
        [menuId, quantity, size, sugar, ice,
          JSON.stringify(names.map((name) => ({ name, price: TOPPING_PRICES.get(name) / 100 }))),
          employeeId]
      );
      const id = Number(savedOrder.rows[0].order_id);
      await client.query(
        `INSERT INTO sale (order_id, employee_id, sale_time, total_amount)
         VALUES ($1, $3, CURRENT_TIMESTAMP, $2)`,
        [id, dollars(lineTotal), employeeId]
      );
      newOrderIds.push(id);
      if (line.consumption) {
        inventoryEntries.push({
          orderId: id,
          menuId,
          size,
          sugar,
          ice,
          toppings: names,
          drinkQuantity: quantity,
          consumption: line.consumption,
        });
      }
    }

    if (deductionsEnabled) await deductInventoryForOrders(client, inventoryEntries);

    const totalCents = subtotalCents - discountCents + taxCents;
    let result = {
      number: newOrderIds[0], orderIds: newOrderIds,
      subtotal: subtotalCents / 100, discount: discountCents / 100, tax: taxCents / 100,
      total: totalCents / 100,
      payment,
      note: 'Each cart line is saved as a separate database order; the source is not stored.',
    };
    await recordOrderPayment(client, newOrderIds, payment);
    // Before finishRewardsCheckout, so a retried checkout returns the same cup.
    // Earn-only check-ins (no session) can't use the saved design.
    if (rewardsContext && rewardsContext.sessionId != null && rewards.useCupDesign === true) {
      result.cupDesign = await attachCupDesignToOrders(client, rewardsContext.customerId, newOrderIds);
    }
    if (plan) result = await finishRewardsCheckout(client, rewardsContext, plan, newOrderIds, result);

    if (idempotencyEnabled) await saveIdempotentCheckout(client, idempotencyKey, 201, result);
    await client.query('COMMIT');
    res.status(201).json(result);
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    // 23505: the same rewards checkout was placed at the same moment.
    if (error.code === '23505') {
      return res.status(409).json({ error: 'This order was already placed', code: 'duplicate_checkout' });
    }
    if (!error.status) console.error('Existing-schema checkout failed:', error);
    res.status(error.status || 500).json({
      error: error.status ? error.message : 'Unable to save order',
      ...(typeof error.code === 'string' && error.status ? { code: error.code } : {}),
    });
  } finally {
    if (client) client.release();
  }
});

// PATCH /api/pos/orders/:number/status { status: "new" | "in-progress" | "ready" }
// Kitchen/manager only. Saved in order_kitchen_status, or in server memory until
// that table exists (see temporaryStatuses).
router.patch('/:number/status', requireKitchen, async (req, res) => {
  const number = Number(req.params.number);
  const { status } = req.body || {};
  if (!Number.isSafeInteger(number) || number <= 0 ||
      !['new', 'in-progress', 'ready'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status update' });
  }
  try {
    const exists = await pool.query('SELECT 1 FROM orders WHERE order_id = $1', [number]);
    if (!exists.rowCount) return res.status(404).json({ error: 'Order not found' });
    const cancelled = await getRefundsForOrders([number]).catch(() => new Map());
    if (cancelled.get(number)?.type === 'cancellation') {
      return res.status(409).json({ error: 'This order was cancelled' });
    }
    if (await kitchenStatusTableReady()) {
      // Started time is kept from the first move past "new"; "new" clears both times.
      await pool.query(
        `INSERT INTO order_kitchen_status (order_id, status, started_at, completed_at)
         VALUES ($1, $2::text,
                 CASE WHEN $2::text = 'new' THEN NULL ELSE CURRENT_TIMESTAMP END,
                 CASE WHEN $2::text = 'ready' THEN CURRENT_TIMESTAMP END)
         ON CONFLICT (order_id) DO UPDATE SET
           status = EXCLUDED.status,
           started_at = CASE WHEN EXCLUDED.status = 'new' THEN NULL
                             ELSE COALESCE(order_kitchen_status.started_at, EXCLUDED.started_at) END,
           completed_at = EXCLUDED.completed_at,
           updated_at = CURRENT_TIMESTAMP`,
        [number, status]
      );
      return res.json({ success: true, persistent: true });
    }
    const previous = temporaryStatuses.get(number) || {};
    temporaryStatuses.set(number, {
      status,
      startedAt: status === 'new' ? undefined : (previous.startedAt || Date.now()),
      completedAt: status === 'ready' ? Date.now() : undefined,
    });
    // Do not claim this is persisted to the database.
    res.json({ success: true, persistent: false, message: 'Status saved in server memory only' });
  } catch (error) {
    console.error('Kitchen status update failed:', error);
    res.status(500).json({ error: 'Unable to update kitchen status' });
  }
});

export default router;
