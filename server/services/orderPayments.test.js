// Unit tests for saving payment methods. No database needed (fake client).
// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { getPaymentsForOrders, recordOrderPayment } from "./orderPayments.js";

function fakeClient({ failInsert = false } = {}) {
  const queries = [];
  return {
    queries,
    async query(sql, params) {
      queries.push({ sql: sql.trim().split(/\s+/).slice(0, 3).join(" "), params });
      if (sql.includes("INSERT INTO order_payment") && failInsert) {
        throw new Error('relation "order_payment" does not exist');
      }
      if (sql.includes("FROM order_payment")) {
        return { rows: [{ order_id: 7, payment: "Cash" }, { order_id: 8, payment: "Card" }] };
      }
      return { rows: [] };
    },
  };
}

test("saves the payment method for every line of the order", async () => {
  const client = fakeClient();
  assert.equal(await recordOrderPayment(client, [7, 8], "Cash"), true);
  const insert = client.queries.find((q) => q.sql.startsWith("INSERT INTO"));
  assert.deepEqual(insert.params, [[7, 8], "Cash"]);
  assert.equal(client.queries.at(-1).sql, "RELEASE SAVEPOINT order_payment");
});

test("a failed save rolls back to the savepoint so the order can still commit", async (t) => {
  t.mock.method(console, "error", () => {});
  const client = fakeClient({ failInsert: true });
  assert.equal(await recordOrderPayment(client, [7], "Card"), false);
  assert.equal(client.queries.at(-1).sql, "ROLLBACK TO SAVEPOINT");
});

test("ignores unknown payment methods and empty orders", async () => {
  const client = fakeClient();
  assert.equal(await recordOrderPayment(client, [7], "Bitcoin"), false);
  assert.equal(await recordOrderPayment(client, [], "Card"), false);
  assert.equal(client.queries.length, 0);
});

test("looks up saved payment methods by order", async () => {
  const payments = await getPaymentsForOrders([7, 8], fakeClient());
  assert.equal(payments.get(7), "Cash");
  assert.equal(payments.get(8), "Card");
  assert.equal((await getPaymentsForOrders([], fakeClient())).size, 0);
});
