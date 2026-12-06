// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { builtInDrinkImage, drinkImageUrl } from "./drinkImages.js";

test("an uploaded photo wins over the built-in one", () => {
  const url = drinkImageUrl({ id: 7, name: "Thai Tea", imageVersion: 1764500000000 });
  assert.match(url, /\/api\/menu\/7\/image\?v=1764500000000$/);
});

test("falls back to the built-in photo by name, then null", () => {
  assert.equal(drinkImageUrl({ id: 7, name: "  thai   TEA ", imageVersion: null }), "/images/thai-tea.png");
  assert.equal(drinkImageUrl({ id: 8, name: "Brand New Drink" }), null);
  assert.equal(builtInDrinkImage("Classic Pearl Milk Tea"), "/images/classic-pearl-milk-tea.png");
});

test("a removed built-in photo isn't shown, but an uploaded one still is", () => {
  assert.equal(drinkImageUrl({ id: 7, name: "Thai Tea", imageVersion: null, imageHidden: true }), null);
  assert.match(
    drinkImageUrl({ id: 7, name: "Thai Tea", imageVersion: 1764500000000, imageHidden: true }),
    /\/api\/menu\/7\/image\?v=1764500000000$/
  );
});
