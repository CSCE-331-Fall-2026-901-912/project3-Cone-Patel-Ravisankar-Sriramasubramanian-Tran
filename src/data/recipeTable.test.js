import test from "node:test";
import assert from "node:assert/strict";
import { NONE, emptyRecipe, toRecipe, toTable } from "./recipeTable.js";

const SUGAR = 48;
const ICE = 18;
const BOBA = 19;

// A Classic Pearl Milk Tea-style recipe with every sugar, ice and topping choice mapped.
function sampleRecipe() {
  const base = (tea, milk, cup) => [
    { inventoryId: 1, quantity: tea, componentType: "ingredient" },
    { inventoryId: 4, quantity: milk, componentType: "ingredient" },
    { inventoryId: cup, quantity: 1, componentType: "cup" },
    { inventoryId: 24, quantity: 1, componentType: "straw" },
  ];
  const sizes = [
    { size: "Small", ingredients: base(6, 4.5, 22) },
    { size: "Medium", ingredients: base(8, 6, 22) },
    { size: "Large", ingredients: base(10, 7.5, 23) },
  ];
  const scale = { Small: 0.75, Medium: 1, Large: 1.25 };
  const customizations = [];
  for (const size of ["Small", "Medium", "Large"]) {
    for (const [value, amount] of [["0%", 0], ["25%", 0.25], ["50%", 0.5], ["75%", 0.75], ["100%", 1], ["125%", 1.25]]) {
      customizations.push({
        size, type: "sugar", value,
        ingredients: [amount ? { inventoryId: SUGAR, quantity: amount * scale[size] } : { inventoryId: null, quantity: 0 }],
      });
    }
    for (const [value, amount] of [["Hot", 0], ["No Ice", 0], ["Less Ice", 3], ["Regular Ice", 6], ["Extra Ice", 9]]) {
      customizations.push({
        size, type: "ice", value,
        ingredients: [amount ? { inventoryId: ICE, quantity: amount * scale[size] } : { inventoryId: null, quantity: 0 }],
      });
    }
    customizations.push({ size, type: "topping", value: "Tapioca Boba", ingredients: [{ inventoryId: BOBA, quantity: scale[size] }] });
  }
  return { sizes, customizations };
}

// Same content regardless of order, with amounts compared as numbers.
function canonical(recipe) {
  const ingredient = ({ inventoryId, quantity, componentType }) =>
    `${inventoryId}:${Number(quantity)}${componentType ? `:${componentType}` : ""}`;
  return {
    sizes: recipe.sizes.map(({ size, ingredients }) => `${size}=${ingredients.map(ingredient).sort().join(",")}`),
    customizations: recipe.customizations
      .map(({ size, type, value, ingredients }) => `${size}|${type}|${value}=${ingredients.map(ingredient).sort().join(",")}`)
      .sort(),
  };
}

test("a saved recipe survives the table unchanged", () => {
  const recipe = sampleRecipe();
  assert.deepEqual(canonical(toRecipe(toTable(recipe))), canonical(recipe));
});

test("the table has one row per item, with the amount for each size", () => {
  const { base, choices } = toTable(sampleRecipe());
  assert.equal(base.length, 5); // tea, milk, regular cup, large cup, straw
  assert.deepEqual(base.find((row) => row.inventoryId === 22).amounts, { Small: "1", Medium: "1", Large: "" });
  assert.deepEqual(base.find((row) => row.inventoryId === 23).amounts, { Small: "", Medium: "", Large: "1" });
  assert.equal(choices["sugar:0%"][0].inventoryId, NONE);
  assert.deepEqual(choices["ice:Regular Ice"][0].amounts, { Small: "4.5", Medium: "6", Large: "7.5" });
  assert.equal(choices["topping:Pudding"][0].inventoryId, ""); // never mapped: not set
});

test("unset choices and rows without an item are left out, not saved as zero", () => {
  const table = toTable(emptyRecipe());
  table.base.push({ inventoryId: "", componentType: "ingredient", amounts: { Small: "2", Medium: "", Large: "" } });
  table.choices["sugar:50%"] = [{ inventoryId: SUGAR, amounts: { Small: "", Medium: "0.5", Large: "" } }];
  table.choices["ice:Hot"] = [{ inventoryId: NONE, amounts: { Small: "", Medium: "", Large: "" } }];
  const recipe = toRecipe(table);
  assert.deepEqual(recipe.sizes.map((entry) => entry.ingredients.length), [0, 0, 0]);
  assert.deepEqual(canonical(recipe).customizations, [
    "Large|ice|Hot=null:0",
    "Medium|ice|Hot=null:0",
    "Medium|sugar|50%=48:0.5",
    "Small|ice|Hot=null:0",
  ]);
});
