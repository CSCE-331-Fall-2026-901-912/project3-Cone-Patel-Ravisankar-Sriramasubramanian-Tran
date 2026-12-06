import assert from "node:assert/strict";
import test from "node:test";
import { groupToppings, itemPrice } from "./orders.js";

const boba = { name: "Tapioca Boba", price: 0.75 };
const foam = { name: "Cheese Foam", price: 1 };

test("groupToppings counts portions of each topping in first-seen order", () => {
  assert.deepEqual(groupToppings([boba, foam, boba]), [
    { name: "Tapioca Boba", price: 0.75, count: 2 },
    { name: "Cheese Foam", price: 1, count: 1 },
  ]);
  assert.deepEqual(groupToppings([]), []);
});

test("itemPrice charges each topping portion", () => {
  const item = { basePrice: 5, size: { label: "Medium", extra: 0.5 }, toppings: [boba, boba, foam], quantity: 2 };
  assert.equal(itemPrice(item), (5 + 0.5 + 0.75 * 2 + 1) * 2);
});
