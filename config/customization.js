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
  { name: "Red Bean", price: 0.75 },
  { name: "Whipped Cream", price: 0.25 },
  { name: "Cinnamon Powder", price: 0.15 },
  { name: "Brown Sugar Syrup", price: 0.5 },
  { name: "Tapioca Boba", price: 0.75, coldOnly: true },
  { name: "Crystal Boba", price: 0.75, coldOnly: true },
  { name: "Lychee Jelly", price: 0.75, coldOnly: true },
  { name: "Pudding", price: 0.75, coldOnly: true },
  { name: "Cheese Foam", price: 1.0, coldOnly: true },
  { name: "Salted Cheese Foam", price: 1.0, coldOnly: true },
];

// Toppings that were renamed. Older orders keep the old name; this finds its price.
export const RENAMED_TOPPINGS = { Boba: "Tapioca Boba" };

// Most portions of one topping in a drink. An order lists a topping once per
// portion, so a double Tapioca Boba is ["Tapioca Boba", "Tapioca Boba"].
export const MAX_TOPPING_PORTIONS = 3;
