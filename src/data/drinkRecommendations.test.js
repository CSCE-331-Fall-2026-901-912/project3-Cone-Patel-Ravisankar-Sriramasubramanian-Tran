import assert from "node:assert/strict";
import test from "node:test";
import { getAvailableFlavorPreferences, rankDrinks } from "./drinkRecommendations.js";

const menu = [
  { id: 8, name: "Mango Green Tea", category: "Fruit Tea", active: true },
  { id: 2, name: "Classic Milk Tea", category: "Milk Tea", active: true },
  { id: 5, name: "Matcha Red Bean Ice Blended", category: "Specialty", active: true },
  { id: 1, name: "Lotus Pond", category: "Specialty", active: true },
  { id: 3, name: "Unavailable Mango Tea", category: "Fruit Tea", active: false },
];

test("scores category and verified flavor matches with the specified weights", () => {
  const [categoryMatch] = rankDrinks(menu, { category: "Fruit Tea" });
  const [flavorMatch] = rankDrinks(menu, { flavor: "fruit" });
  const [combinedMatch] = rankDrinks(menu, {
    category: "Fruit Tea",
    flavor: "fruit",
  });

  assert.equal(categoryMatch.score, 5);
  assert.equal(flavorMatch.score, 4);
  assert.equal(combinedMatch.drink.name, "Mango Green Tea");
  assert.equal(combinedMatch.score, 9);
  assert.equal(combinedMatch.matchedCategory, true);
  assert.equal(combinedMatch.matchedFlavor, true);
});

test("does not use sweetness or toppings to influence ranking", () => {
  const baseline = rankDrinks(menu, {});
  const withCustomizationChoices = rankDrinks(menu, {
    sweetness: "25%",
    toppings: ["Red Bean"],
  });

  assert.deepEqual(
    withCustomizationChoices.map(({ drink, score }) => [drink.id, score]),
    baseline.map(({ drink, score }) => [drink.id, score])
  );
});

test("excludes unavailable items and leaves unknown names without flavor tags", () => {
  const availableFlavors = getAvailableFlavorPreferences(menu);
  const results = rankDrinks(menu, { flavor: "fruit" });

  assert.equal(availableFlavors.some((preference) => preference.id === "fruit"), true);
  assert.equal(results.some(({ drink }) => drink.active === false), false);
  assert.equal(results.find(({ drink }) => drink.name === "Lotus Pond").matchedFlavor, false);
});

test("uses menu IDs for stable ties and does not rank by sweetness", () => {
  const noPreferenceResults = rankDrinks(menu, {});
  const sweetnessResults = rankDrinks(menu, { sweetness: "25%" });

  assert.deepEqual(
    noPreferenceResults.map(({ drink }) => drink.id),
    [1, 2, 5]
  );
  assert.deepEqual(
    sweetnessResults.map(({ drink }) => drink.id),
    noPreferenceResults.map(({ drink }) => drink.id)
  );
});


test("new database drinks match without a drink-name mapping", () => {
  const newMenu = [
    { id: 90, name: "Blueberry Green Tea", category: "Fruit Tea", active: true },
    { id: 91, name: "Honey Matcha Latte", category: "Specialty", active: true },
    { id: 92, name: "Pumpkin Coffee", category: "Seasonal", active: false },
  ];
  const flavors = getAvailableFlavorPreferences(newMenu).map(({ id }) => id);
  assert.ok(flavors.includes("fruit"));
  assert.ok(flavors.includes("matcha"));
  assert.ok(!flavors.includes("pumpkin"));
  assert.equal(rankDrinks(newMenu, { flavor: "fruit" })[0].drink.id, 90);
  assert.equal(rankDrinks(newMenu, { flavor: "honey" })[0].drink.id, 91);
});

test("matches whole words rather than accidental substrings", () => {
  const newMenu = [{ id: 1, name: "Steamed Milk", active: true }];
  assert.deepEqual(getAvailableFlavorPreferences(newMenu), []);
});
