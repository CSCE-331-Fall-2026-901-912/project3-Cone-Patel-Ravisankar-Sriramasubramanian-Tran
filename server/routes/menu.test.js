// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { standardCategory } from "./menu.js";

test("saves standard categories with their usual spelling", () => {
  assert.equal(standardCategory("seasonal"), "Seasonal");
  assert.equal(standardCategory("CAFFEINATED"), "Caffeinated");
  assert.equal(standardCategory("milk tea"), "Milk Tea");
});

test("keeps other categories as typed", () => {
  assert.equal(standardCategory("Specialty"), "Specialty");
});
