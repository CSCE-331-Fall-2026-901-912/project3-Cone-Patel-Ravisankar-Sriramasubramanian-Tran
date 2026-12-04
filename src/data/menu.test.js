// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { iceLevelsForCategory, sortCategories } from "./menu.js";

test("puts Caffeinated and Seasonal right after Milk Tea", () => {
  assert.deepEqual(
    sortCategories(["Seasonal", "Milk Tea", "Caffeinated", "Brewed Tea", "Ice Blended", "Fruit Tea"]),
    ["Brewed Tea", "Fruit Tea", "Ice Blended", "Milk Tea", "Caffeinated", "Seasonal"]
  );
});

test("puts categories that aren't in the list last, A to Z", () => {
  assert.deepEqual(sortCategories(new Set(["Specialty", "Milk Tea", "Coffee"])), ["Milk Tea", "Coffee", "Specialty"]);
});

test("ice blended drinks don't offer Hot while other drinks retain it", () => {
  assert.deepEqual(iceLevelsForCategory("Ice Blended"), ["No Ice", "Less Ice", "Regular Ice", "Extra Ice"]);
  assert.deepEqual(iceLevelsForCategory("Milk Tea"), ["Hot", "No Ice", "Less Ice", "Regular Ice", "Extra Ice"]);
});
