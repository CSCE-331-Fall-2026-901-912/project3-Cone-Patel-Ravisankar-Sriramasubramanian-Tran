// Shared menu constants. Drinks themselves come from the PostgreSQL menu table
// (see api.js and menuApi.js).

export const SHOP_NAME = "Boba Bliss";

export { SIZES, TOPPINGS, TOPPING_GROUPS } from "../../config/customization.js";

// Menu categories in the order their tabs appear (kiosk, cashier, quiz).
// A category a manager types that isn't listed here goes after these, A to Z.
// server/routes/menu.js keeps the same list so "seasonal" is saved as "Seasonal".
export const MENU_CATEGORIES = ["Brewed Tea", "Fruit Tea", "Ice Blended", "Milk Tea", "Caffeinated", "Seasonal"];

/**
 * A to Z by name, ignoring case and accents ("Mango" next to "matcha"), with
 * numbers in natural order ("Cup 2" before "Cup 10"). For sort().
 * @param {{ name: string }} a
 * @param {{ name: string }} b
 */
export function byName(a, b) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
}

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

export function iceLevelsForCategory(category) {
  return category === "Ice Blended"
    ? ICE_LEVELS.filter((level) => level !== "Hot")
    : ICE_LEVELS;
}
