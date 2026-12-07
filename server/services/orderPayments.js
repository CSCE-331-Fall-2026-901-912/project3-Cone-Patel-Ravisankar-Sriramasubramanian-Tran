// Saves how each order was paid (Card or Cash) so the manager's Orders table
// shows the real payment method. See server/sql/order_payment.sql.
import { readFileSync } from "node:fs";
import { pool } from "../db.js";

export const PAYMENT_METHODS = ["Card", "Cash"];

const createTableSql = readFileSync(new URL("../sql/order_payment.sql", import.meta.url), "utf8");

/** Creates the order_payment table if it doesn't exist. */
export async function ensureOrderPaymentTable(client = pool) {
  await client.query(createTableSql);
}

/**
 * Records the payment method for every line of a new order. Runs inside the
 * checkout transaction behind a savepoint: if it fails (for example, the table
 * hasn't been created yet), the order still goes through.
 * @param {import("pg").PoolClient} client In the checkout transaction.
 * @param {number[]} orderIds The new orders (one per cart line).
 * @param {"Card"|"Cash"} payment
 * @returns {Promise<boolean>} Whether the payment method was saved.
 */
export async function recordOrderPayment(client, orderIds, payment) {
  if (orderIds.length === 0 || !PAYMENT_METHODS.includes(payment)) return false;
  await client.query("SAVEPOINT order_payment");
  try {
    await client.query(
      `INSERT INTO order_payment (order_id, payment)
       SELECT order_id, $2 FROM unnest($1::int[]) AS order_id
       ON CONFLICT (order_id) DO NOTHING`,
      [orderIds, payment]
    );
    await client.query("RELEASE SAVEPOINT order_payment");
    return true;
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT order_payment");
    console.error("Could not save the order's payment method:", error.message);
    return false;
  }
}

/**
 * Payment methods saved for the given orders.
 * @param {number[]} orderIds
 * @returns {Promise<Map<number, string>>} order_id -> "Card" | "Cash"
 */
export async function getPaymentsForOrders(orderIds, client = pool) {
  if (orderIds.length === 0) return new Map();
  const result = await client.query(
    "SELECT order_id, payment FROM order_payment WHERE order_id = ANY($1::int[])",
    [orderIds]
  );
  return new Map(result.rows.map((row) => [Number(row.order_id), row.payment]));
}
