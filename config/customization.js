// Store customization price configuration (USD). Both the POS frontend and
// server import this file. Update prices here, then rebuild/redeploy both.
// Older orders were saved with the size "Regular" (no extra charge), so keep
// Large at the same price it had then: past order totals are re-priced from here.
export const SIZES = [
  { label: "Small", extra: 0 },
  { label: "Medium", extra: 0.5 },
  { label: "Large", extra: 0.75 },
];

export const SUGAR_LEVELS = ["0%", "25%", "50%", "75%", "100%", "125%"];
export const ICE_LEVELS = ["Hot", "No Ice", "Less Ice", "Regular Ice", "Extra Ice"];

// Sections of the add-on list in the customize dialog, in order.
export const TOPPING_GROUPS = ["Toppings", "Cream", "Flavors"];

// Shown in this order within each group. coldOnly add-ons can't go in a hot
// drink (ice level "Hot"); only the flavors and whipped cream can.
export const TOPPINGS = [
  { name: "Tapioca Boba", price: 0.75, group: "Toppings", coldOnly: true },
  { name: "Crystal Boba", price: 0.75, group: "Toppings", coldOnly: true },
  { name: "Red Bean", price: 0.75, group: "Toppings", coldOnly: true },
  { name: "Lychee Jelly", price: 0.75, group: "Toppings", coldOnly: true },
  { name: "Pudding", price: 0.75, group: "Toppings", coldOnly: true },
  { name: "Whipped Cream", price: 0.25, group: "Cream" },
  { name: "Cheese Foam", price: 1.0, group: "Cream", coldOnly: true },
  { name: "Salted Cheese Foam", price: 1.0, group: "Cream", coldOnly: true },
  { name: "Brown Sugar Syrup", price: 0.5, group: "Flavors" },
  { name: "Cinnamon Powder", price: 0.15, group: "Flavors" },
];

// Toppings that were renamed. Older orders keep the old name; this finds its price.
export const RENAMED_TOPPINGS = { Boba: "Tapioca Boba" };

// Most toppings in one drink, counting every portion across all groups (two
// Tapioca Boba and a Pudding is 3). The customize dialog stops at this number
// and the server refuses an order that goes over it.
export const MAX_TOTAL_TOPPINGS = 5;

// Most portions of one topping in a drink. An order lists a topping once per
// portion, so a double Tapioca Boba is ["Tapioca Boba", "Tapioca Boba"].
export const MAX_TOPPING_PORTIONS = 3;
