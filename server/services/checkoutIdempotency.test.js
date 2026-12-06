import test from "node:test";
import assert from "node:assert/strict";
import {
  beginIdempotentCheckout, checkoutRequestHash, saveIdempotentCheckout, UUID_PATTERN,
} from "./checkoutIdempotency.js";

test("checkout hashes are stable for the same request and differ when the cart changes", () => {
  const body = { items: [{ drinkId: 1, quantity: 2 }], source: "Kiosk", payment: "Card" };
  assert.equal(checkoutRequestHash(body), checkoutRequestHash({ ...body }));
  assert.notEqual(
    checkoutRequestHash(body),
    checkoutRequestHash({ ...body, items: [{ drinkId: 1, quantity: 1 }] })
  );
  assert.equal(UUID_PATTERN.test("eebcb50a-6914-4c8f-b704-4be958ec942f"), true);
  assert.equal(UUID_PATTERN.test("not-a-uuid"), false);
});

test("checkout replay returns the stored result and rejects a reused key with changed contents", async () => {
  const request = { key: "eebcb50a-6914-4c8f-b704-4be958ec942f", hash: "hash" };
  const stored = { status: 201, body: { number: 44 } };
  const client = {
    async query(sql, values) {
      if (sql.includes("INSERT INTO pos_checkout_request")) return { rowCount: 0, rows: [] };
      if (sql.includes("SELECT request_hash")) {
        return { rowCount: 1, rows: [{
          request_hash: request.hash,
          response_status: stored.status,
          response_body: stored.body,
        }] };
      }
      if (sql.includes("UPDATE pos_checkout_request")) return { rowCount: 1, rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  assert.deepEqual(await beginIdempotentCheckout(client, request.key, request.hash), stored);
  await assert.rejects(
    beginIdempotentCheckout(client, request.key, "different"),
    (error) => error.code === "idempotency_conflict"
  );
  await saveIdempotentCheckout(client, request.key, 201, stored.body);
});

test("new checkout key claims a request before any order writes", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      return { rowCount: 1, rows: [{ request_key: values[0] }] };
    },
  };
  const replay = await beginIdempotentCheckout(
    client,
    "eebcb50a-6914-4c8f-b704-4be958ec942f",
    "request-hash"
  );
  assert.equal(replay, null);
  assert.match(calls[0].sql, /ON CONFLICT \(request_key\) DO NOTHING/);
});
