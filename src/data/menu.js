// Shared menu constants. Drinks themselves come from the PostgreSQL menu table
// (see api.js and menuApi.js).

export const SHOP_NAME = "Boba Bliss";

// Customization options and prices (dollars). The server prices orders itself,
// so these must match server/routes/pos.js.
export const SIZES = [
  { label: "Regular", extra: 0 },
  { label: "Large", extra: 0.75 },
];

export const SUGAR_LEVELS = ["0%", "25%", "50%", "75%", "100%", "125%"];
export const ICE_LEVELS = ["Hot", "No Ice", "Less Ice", "Regular Ice", "Extra Ice"];

export const TOPPINGS = [
  { name: "Boba", price: 0.75 },
  { name: "Lychee Jelly", price: 0.75 },
  { name: "Pudding", price: 0.75 },
  { name: "Cheese Foam", price: 1.0 },
  { name: "Red Bean", price: 0.75 },
];
