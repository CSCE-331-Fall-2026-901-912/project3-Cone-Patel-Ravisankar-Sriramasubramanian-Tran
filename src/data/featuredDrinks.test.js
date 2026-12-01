import assert from "node:assert/strict";
import test from "node:test";
import { buildFeaturedSections } from "./featuredDrinks.js";

const drink = (id, name, active = true) => ({ id, name, category: "Milk Tea", price: 5, active });

const menu = [
  drink(1, "Classic Pearl Milk Tea"),
  drink(2, "Taro Pearl Milk Tea"),
  drink(3, "Mango Green Tea", false),
  drink(4, "Oolong Tea"),
  drink(5, "Thai Pearl Milk Tea"),
  drink(6, "Wintermelon Tea"),
];

test("staff picks keep their order and skip drinks that aren't on the menu", () => {
  const { staffPicks } = buildFeaturedSections(menu);
  assert.deepEqual(staffPicks.map((pick) => pick.drink.name), ["Classic Pearl Milk Tea", "Taro Pearl Milk Tea"]);
});

test("name matching ignores case and extra spaces", () => {
  const { staffPicks } = buildFeaturedSections([drink(9, "  classic   PEARL milk tea ")]);
  assert.equal(staffPicks.length, 1);
});

test("favorites follow sales order, keep their rank, and skip staff picks and missing drinks", () => {
  const popular = [{ id: 1, sold: 90 }, { id: 4, sold: 80 }, { id: 99, sold: 70 }, { id: 3, sold: 60 }, { id: 5, sold: 50 }];
  const { favorites } = buildFeaturedSections(menu, popular);
  assert.deepEqual(favorites.map((f) => [f.drink.id, f.rank]), [[4, 2], [5, 5]]);
});

test("favorites are capped and an empty popular list gives none", () => {
  const popular = [4, 5, 6, 1, 2].map((id, i) => ({ id, sold: 10 - i }));
  assert.equal(buildFeaturedSections(menu, popular).favorites.length, 3);
  assert.deepEqual(buildFeaturedSections(menu).favorites, []);
});