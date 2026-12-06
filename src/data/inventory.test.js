import test from "node:test";
import assert from "node:assert/strict";
import { inventoryStatus, isLowStock, isOutOfStock } from "./inventory.js";

test("out-of-stock inventory is flagged even without a reorder threshold", () => {
  const item = { quantity: 0, minimum: null };
  assert.equal(isOutOfStock(item), true);
  assert.equal(isLowStock(item), true);
  assert.equal(inventoryStatus(item), "Out of Stock");
});

test("the reorder threshold is inclusive and positive stock remains low stock", () => {
  const item = { quantity: 3, minimum: 3 };
  assert.equal(isOutOfStock(item), false);
  assert.equal(isLowStock(item), true);
  assert.equal(inventoryStatus(item), "Low Stock");
});

test("inventory above its threshold, or without one, remains in stock", () => {
  assert.equal(inventoryStatus({ quantity: 4, minimum: 3 }), "In Stock");
  assert.equal(inventoryStatus({ quantity: 4, minimum: null }), "In Stock");
});
