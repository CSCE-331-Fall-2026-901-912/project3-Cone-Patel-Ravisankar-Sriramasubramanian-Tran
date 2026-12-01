// Shared menu constants. Drinks themselves come from the PostgreSQL menu table
// (see api.js and menuApi.js).

export const SHOP_NAME = "Boba Bliss";

// Customization options and prices (dollars). The server prices orders itself,
// so these must match server/routes/pos.js.
export const SIZES = [
  { label: "Regular", extra: 0 },
  { label: "Large", extra: 0.75 },
];

// Menu categories in the order their tabs appear (kiosk, cashier, quiz).
// A category a manager types that isn't listed here goes after these, A to Z.
// server/routes/menu.js keeps the same list so "seasonal" is saved as "Seasonal".
export const MENU_CATEGORIES = ["Brewed Tea", "Fruit Tea", "Ice Blended", "Milk Tea", "Caffeinated", "Seasonal"];

/** Sorts category names into MENU_CATEGORIES order, then any others A to Z. */
export function sortCategories(categories) {
  const rank = (category) => {
    const index = MENU_CATEGORIES.indexOf(category);
    return index === -1 ? MENU_CATEGORIES.length : index;
  };
  return [...categories].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export const SUGAR_LEVELS = ["0%", "25%", "50%", "75%", "100%", "125%"];
export const ICE_LEVELS = ["Hot", "No Ice", "Less Ice", "Regular Ice", "Extra Ice"];

export const TOPPINGS = [
  { name: "Boba", price: 0.75 },
  { name: "Lychee Jelly", price: 0.75 },
  { name: "Pudding", price: 0.75 },
  { name: "Cheese Foam", price: 1.0 },
  { name: "Red Bean", price: 0.75 },
];
