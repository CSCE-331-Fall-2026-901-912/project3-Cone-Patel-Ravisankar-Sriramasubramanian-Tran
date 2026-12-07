// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { choicesFor, iceLevelsForCategory, sortCategories, standardCategory } from "./menu.js";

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

test("hot drinks only come hot, without cold-only toppings", () => {
  const hot = choicesFor("Hot");
  assert.deepEqual(hot.ice, ["Hot"]);
  assert.deepEqual(hot.toppings, ["Whipped Cream", "Brown Sugar Syrup", "Cinnamon Powder"]);
  assert.equal(hot.sizes.length, 3);
});

test("Others offers only ice, and snacks offer no choices or cup", () => {
  const others = choicesFor("Others");
  assert.deepEqual([others.sizes, others.sugar, others.toppings], [[], [], []]);
  assert.deepEqual(others.ice, ["No Ice", "Less Ice", "Regular Ice", "Extra Ice"]);
  const snack = choicesFor("Snack");
  assert.deepEqual([snack.sizes, snack.sugar, snack.ice, snack.toppings], [[], [], [], []]);
  assert.equal(snack.cupAndStraw, false);
  assert.deepEqual(snack.recipeSizes, ["Small"]);
});

test("a typed category matches the standard spelling", () => {
  assert.equal(standardCategory(" snack "), "Snack");
  assert.equal(standardCategory("Specialty"), "Specialty");
});
