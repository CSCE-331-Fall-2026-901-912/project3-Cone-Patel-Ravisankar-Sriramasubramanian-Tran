// Drink photos for the kiosk (SCRUM-112).
// A photo a manager uploads (Manager Dashboard -> Menu) comes first, then the
// built-in photo for that drink name below (files in public/images), then the
// kiosk shows a placeholder.
import { API_URL } from "./api.js";

/** Built-in photos, matched by drink name (capitalization and extra spaces don't matter). */
export const DRINK_IMAGES = {
  "Classic Black Tea": "/images/classic-black-tea.png",
  "Classic Green Tea": "/images/classic-green-tea.png",
  "Classic Milk Tea": "/images/classic-milk-tea.png",
  "Classic Pearl Milk Tea": "/images/classic-pearl-milk-tea.png",
  "Coffee Milk Tea": "/images/coffee-milk-tea.png",
  "Cupid's Kiss": "/images/cupids-kiss.png",
  "Gingerbread Milk Tea": "/images/gingerbread-milk-tea.png",
  "Honey Milk Tea": "/images/honey-milk-tea.png",
  "Lemon Green Tea": "/images/lemon-green-tea.png",
  "Lotus Pond": "/images/lotus-pond.png",
  "Mango Green Tea": "/images/mango-green-tea.png",
  "Mango Ice Blended": "/images/mango-ice-blended.png",
  "Matcha Milk Tea": "/images/matcha-milk-tea.png",
  "Matcha Red Bean Ice Blended": "/images/matcha-red-bean-ice-blended.png",
  "Oolong Tea": "/images/oolong-tea.png",
  "Oreo Ice Blended": "/images/oreo-ice-blended.png",
  "Passion Fruit Green Tea": "/images/passion-fruit-green-tea.png",
  "Peach Green Tea": "/images/peach-green-tea.png",
  "Peppermint Mocha Milk Tea": "/images/peppermint-mocha-milk-tea.png",
  "Pumpkin Coffee": "/images/pumpkin-coffee.png",
  "Pumpkin Spice Milk Tea": "/images/pumpkin-spice-milk-tea.png",
  "Strawberry Green Tea": "/images/strawberry-green-tea.png",
  "Taro Ice Blended": "/images/taro-ice-blended.png",
  "Taro Pearl Milk Tea": "/images/taro-pearl-milk-tea.png",
  "Thai Pearl Milk Tea": "/images/thai-pearl-milk-tea.png",
  "Thai Tea": "/images/thai-tea.png",
  "Tropical Paradise": "/images/tropical-paradise.png",
  "Vietnamese Coffee": "/images/vietnamese-coffee.png",
  "Wintermelon Tea": "/images/wintermelon-tea.png",};

function normalizeDrinkName(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

const DRINK_IMAGES_BY_NAME = Object.fromEntries(
  Object.entries(DRINK_IMAGES).map(([name, image]) => [normalizeDrinkName(name), image])
);

/** The built-in photo for a drink name, or null. */
export function builtInDrinkImage(name) {
  return DRINK_IMAGES_BY_NAME[normalizeDrinkName(name)] ?? null;
}

/** Link to a drink's uploaded photo. The version changes with the photo. */
export function uploadedImageUrl(id, imageVersion) {
  return `${API_URL}/api/menu/${id}/image?v=${imageVersion}`;
}

/**
 * The photo to show for a drink: uploaded, then built-in (unless the manager
 * removed it), then null (placeholder).
 * @param {{ id: number, name: string, imageVersion?: number|null, imageHidden?: boolean }} drink
 * @returns {string|null}
 */
export function drinkImageUrl(drink) {
  if (drink?.imageVersion) return uploadedImageUrl(drink.id, drink.imageVersion);
  if (drink?.imageHidden) return null; // the manager removed the built-in photo
  return builtInDrinkImage(drink?.name);
}
