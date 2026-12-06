import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateLineConsumption, deductInventoryForOrders, isCompleteRecipe, normalizeRecipe, RECIPE_SIZES,
} from "./recipeInventory.js";
import { ICE_LEVELS, SUGAR_LEVELS, TOPPINGS } from "../../config/customization.js";

function fullRecipe() {
  return normalizeRecipe({
    sizes: RECIPE_SIZES.map((size) => ({
      size,
      ingredients: [
        { inventoryId: 1, quantity: size === "Small" ? 1 : size === "Medium" ? 2 : 3 },
        { inventoryId: size === "Large" ? 5 : 4, quantity: 1, componentType: "cup" },
        { inventoryId: 6, quantity: 1, componentType: "straw" },
      ],
    })),
    customizations: RECIPE_SIZES.flatMap((size) => [
      ...SUGAR_LEVELS.map((value) => ({
        size, type: "sugar", value,
        ingredients: value === "0%" ? [{ inventoryId: null, quantity: 0 }] : [{ inventoryId: 2, quantity: 0.5 }],
      })),
      ...ICE_LEVELS.map((value) => ({
        size, type: "ice", value,
        ingredients: [{ inventoryId: null, quantity: 0 }],
      })),
      ...TOPPINGS.map(({ name }) => ({
        size, type: "topping", value: name, ingredients: [{ inventoryId: 3, quantity: 0.25 }],
      })),
    ]),
  });
}

test("recipe completeness requires every size and supported customization mapping", () => {
  const recipe = fullRecipe();
  assert.equal(isCompleteRecipe(recipe), true);
  recipe.customizations.pop();
  assert.equal(isCompleteRecipe(recipe), false);
});

test("recipe validation rejects duplicate ingredients", () => {
  assert.throws(() => normalizeRecipe({
    sizes: RECIPE_SIZES.map((size) => ({
      size, ingredients: [
        { inventoryId: 1, quantity: 1 },
        { inventoryId: 1, quantity: 2 },
      ],
    })),
    customizations: [],
  }), /Duplicate ingredient/);
});

test("recipe completeness requires drink ingredients, cups, and straws for every size", () => {
  const recipe = fullRecipe();
  for (const componentType of ["ingredient", "cup", "straw"]) {
    const size = recipe.sizes[0];
    const index = size.ingredients.findIndex((ingredient) => ingredient.componentType === componentType);
    const removed = size.ingredients.splice(index, 1)[0];
    assert.equal(isCompleteRecipe(recipe), false);
    size.ingredients.push(removed);
  }
  assert.equal(isCompleteRecipe(recipe), true);
});

test("topping mappings cannot silently skip inventory consumption", () => {
  const input = {
    sizes: RECIPE_SIZES.map((size) => ({
      size,
      ingredients: [
        { inventoryId: 1, quantity: 1 },
        { inventoryId: 2, quantity: 1, componentType: "cup" },
        { inventoryId: 3, quantity: 1, componentType: "straw" },
      ],
    })),
    customizations: [{
      size: "Small", type: "topping", value: TOPPINGS[0].name,
      ingredients: [{ inventoryId: null, quantity: 0 }],
    }],
  };
  assert.throws(() => normalizeRecipe(input), /Every topping must map to an inventory item/);
});

test("size, sugar, ice, topping portions, and drink quantity aggregate by inventory ID", () => {
  const recipe = fullRecipe();
  const result = calculateLineConsumption(recipe, {
    size: "Large", sugar: "50%", ice: "Regular Ice",
    toppings: ["Tapioca Boba", "Tapioca Boba"], quantity: 2,
  });
  assert.deepEqual([...result.entries()].sort((a, b) => a[0] - b[0]), [
    [1, 6],
    [2, 1],
    [3, 1],
    [5, 2],
    [6, 2],
  ]);
});

test("incomplete selected customization fails closed", () => {
  const recipe = normalizeRecipe({
    sizes: RECIPE_SIZES.map((size) => ({ size, ingredients: [{ inventoryId: 1, quantity: 1 }] })),
    customizations: [],
  });
  assert.throws(
    () => calculateLineConsumption(recipe, {
      size: "Small", sugar: "0%", ice: "Hot", toppings: [], quantity: 1,
    }),
    (error) => error.code === "recipe_incomplete"
  );
});

test("inventory stock is aggregated across orders, locked in ID order, and recorded per order", async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes("SELECT inventory_id, item_name")) {
        return {
          rows: [
            { inventory_id: 1, item_name: "Base", unit: "oz", quantity_on_hand: "10.00" },
            { inventory_id: 2, item_name: "Topping", unit: "oz", quantity_on_hand: "10.00" },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  await deductInventoryForOrders(client, [
    { orderId: 10, consumption: new Map([[2, 1], [1, 2]]) },
    { orderId: 11, consumption: new Map([[1, 3]]) },
  ]);
  const lock = calls.find((call) => call.sql.includes("SELECT inventory_id, item_name"));
  assert.deepEqual(lock.values[0], [1, 2]);
  assert.equal(calls.filter((call) => call.sql.includes("UPDATE inventory")).length, 2);
  assert.equal(calls.filter((call) => call.sql.includes("INSERT INTO inventory_consumption")).length, 3);
  assert.deepEqual(
    calls.filter((call) => call.sql.includes("UPDATE inventory")).map((call) => call.values),
    [["5.00", 1], ["1.00", 2]]
  );
});

test("insufficient inventory is rejected before any stock updates or consumption records", async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes("SELECT inventory_id, item_name")) {
        return { rows: [{ inventory_id: 1, item_name: "Base", unit: "oz", quantity_on_hand: "1.00" }] };
      }
      return { rowCount: 1, rows: [] };
    },
  };
  await assert.rejects(
    deductInventoryForOrders(client, [{ orderId: 10, consumption: new Map([[1, 2]]) }]),
    (error) => error.code === "insufficient_inventory" && error.status === 409
  );
  assert.equal(calls.some((sql) => sql.includes("UPDATE inventory")), false);
  assert.equal(calls.some((sql) => sql.includes("INSERT INTO inventory_consumption")), false);
});
