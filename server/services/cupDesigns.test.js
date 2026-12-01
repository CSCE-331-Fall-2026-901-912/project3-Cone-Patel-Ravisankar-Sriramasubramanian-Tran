// Unit tests for cup design validation and putting designs on orders.
// No database needed (orders use a fake client).
// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_DESIGN, MAX_STICKERS, attachCupDesignToOrders, validateDesign } from "./cupDesigns.js";

const sticker = (overrides = {}) => ({ type: "heart", x: 50, y: 40, size: 1, rotation: 0, ...overrides });
const design = (overrides = {}) => ({ ...DEFAULT_DESIGN, stickers: [sticker()], ...overrides });

test("accepts a valid design and keeps only known fields", () => {
  const clean = validateDesign({ ...design({ text: "  Riya's   tea ", pattern: "dots" }), extra: "<script>" });
  assert.equal(clean.text, "Riya's tea");
  assert.equal(clean.pattern, "dots");
  assert.equal("extra" in clean, false);
  assert.deepEqual(clean.stickers, [sticker()]);
});

test("the default design is valid", () => {
  assert.deepEqual(validateDesign({ ...DEFAULT_DESIGN }), { ...DEFAULT_DESIGN, stickers: [] });
});

test("rounds sticker numbers to two decimals", () => {
  const clean = validateDesign(design({ stickers: [sticker({ x: 12.3456, size: 1.234 })] }));
  assert.equal(clean.stickers[0].x, 12.35);
  assert.equal(clean.stickers[0].size, 1.23);
});

test("rejects unknown colors, patterns and stickers", () => {
  assert.throws(() => validateDesign(design({ cupColor: "neon" })), { code: "invalid_design" });
  assert.throws(() => validateDesign(design({ pattern: "plaid" })), { code: "invalid_design" });
  assert.throws(() => validateDesign(design({ stickers: [sticker({ type: "logo" })] })), { code: "invalid_design" });
});

test("rejects stickers outside the cup or with bad sizes", () => {
  assert.throws(() => validateDesign(design({ stickers: [sticker({ x: 101 })] })));
  assert.throws(() => validateDesign(design({ stickers: [sticker({ y: -1 })] })));
  assert.throws(() => validateDesign(design({ stickers: [sticker({ size: 3 })] })));
  assert.throws(() => validateDesign(design({ stickers: [sticker({ rotation: "90" })] })));
  assert.throws(() => validateDesign(design({ stickers: [sticker({ x: Number.NaN })] })));
});

test("limits the number of stickers", () => {
  const many = Array.from({ length: MAX_STICKERS }, () => sticker());
  assert.equal(validateDesign(design({ stickers: many })).stickers.length, MAX_STICKERS);
  assert.throws(() => validateDesign(design({ stickers: [...many, sticker()] })));
});

test("limits cup text length and characters", () => {
  assert.equal(validateDesign(design({ text: "Happy Birthday!!" })).text, "Happy Birthday!!");
  assert.equal(validateDesign(design({ text: "Café Niño" })).text, "Café Niño");
  assert.throws(() => validateDesign(design({ text: "This is far too long" })));
  assert.throws(() => validateDesign(design({ text: "<b>hi</b>" })));
});

test("rejects things that aren't designs", () => {
  for (const value of [null, undefined, "design", 42, []]) {
    assert.throws(() => validateDesign(value), { code: "invalid_design" });
  }
});

/**
 * Fake pg client for attachCupDesignToOrders: answers the lifetime-points and
 * saved-design lookups and records every query.
 */
function fakeClient({ points = 250, saved = design(), failInsert = false } = {}) {
  const queries = [];
  return {
    queries,
    async query(sql, params) {
      queries.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
      if (sql.includes("FROM rewards_transaction")) return { rows: [{ total: points }] };
      if (sql.includes("FROM rewards_cup_design")) return { rows: saved ? [{ design: saved }] : [] };
      if (sql.includes("INSERT INTO rewards_order_cup_design")) {
        if (failInsert) throw new Error('relation "rewards_order_cup_design" does not exist');
        return { rowCount: params[0].length };
      }
      return { rows: [] };
    },
  };
}

test("puts the saved design on every line of an unlocked customer's order", async () => {
  const client = fakeClient();
  const used = await attachCupDesignToOrders(client, 7, [101, 102]);
  assert.deepEqual(used, design());
  assert.ok(client.queries.includes("INSERT INTO rewards_order_cup_design"));
  assert.equal(client.queries.at(-1), "RELEASE SAVEPOINT cup_design");
});

test("skips the cup when the customer is locked or has no saved design", async () => {
  for (const options of [{ points: 199 }, { saved: null }]) {
    const client = fakeClient(options);
    assert.equal(await attachCupDesignToOrders(client, 7, [101]), null);
    assert.ok(!client.queries.includes("INSERT INTO rewards_order_cup_design"));
  }
});

test("a failed insert rolls back to the savepoint so the order can still commit", async (t) => {
  t.mock.method(console, "error", () => {});
  const client = fakeClient({ failInsert: true });
  assert.equal(await attachCupDesignToOrders(client, 7, [101]), null);
  assert.equal(client.queries[0], "SAVEPOINT cup_design");
  assert.equal(client.queries.at(-1), "ROLLBACK TO SAVEPOINT");
});

test("does nothing for an order with no lines", async () => {
  const client = fakeClient();
  assert.equal(await attachCupDesignToOrders(client, 7, []), null);
  assert.equal(client.queries.length, 0);
});
