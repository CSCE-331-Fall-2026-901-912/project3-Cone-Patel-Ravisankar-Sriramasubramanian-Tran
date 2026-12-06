// Store customization price configuration (USD). Both the POS frontend and
// server import this file. Update prices here, then rebuild/redeploy both.
// Older orders were saved with the size "Regular" (no extra charge), so keep
// Large at the same price it had then: past order totals are re-priced from here.
export const SIZES = [
  { label: "Small", extra: 0 },
  { label: "Medium", extra: 0.5 },
  { label: "Large", extra: 0.75 },
];

// Shown in this order: toppings for hot or cold drinks first, then coldOnly
// ones, which can't go in a hot drink (ice level "Hot").
export const TOPPINGS = [
  { name: "Boba", price: 0.75 },
  { name: "Red Bean", price: 0.75 },
  { name: "Whipped Cream", price: 0.25 },
  { name: "Cinnamon Powder", price: 0.15 },
  { name: "Lychee Jelly", price: 0.75, coldOnly: true },
  { name: "Pudding", price: 0.75, coldOnly: true },
  { name: "Cheese Foam", price: 1.0, coldOnly: true },
];

// Most portions of one topping in a drink. An order lists a topping once per
// portion, so a double Boba is ["Boba", "Boba"].
export const MAX_TOPPING_PORTIONS = 3;
