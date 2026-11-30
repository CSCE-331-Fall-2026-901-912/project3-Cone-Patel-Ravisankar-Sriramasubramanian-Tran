// Drink recommendations for the kiosk's preference quiz (PreferenceQuiz.jsx).
// Flavors are tagged by drink name because the menu table has no flavor column,
// so new drinks need an entry in FLAVOR_TAGS_BY_DRINK_NAME to match a flavor.

export const FLAVOR_PREFERENCES = [
  { id: "fruit", label: "Fruit" },
  { id: "tea", label: "Tea" },
  { id: "coffee", label: "Coffee" },
  { id: "honey", label: "Honey" },
  { id: "matcha", label: "Matcha" },
  { id: "oreo", label: "Oreo" },
  { id: "pumpkin", label: "Pumpkin" },
  { id: "red-bean", label: "Red Bean" },
  { id: "taro", label: "Taro" },
  { id: "tropical", label: "Tropical" },
  { id: "wintermelon", label: "Wintermelon" },
];

const FLAVOR_TAGS_BY_DRINK_NAME = {
  "classic black tea": ["tea"],
  "classic green tea": ["tea"],
  "classic milk tea": ["tea"],
  "classic pearl milk tea": ["tea"],
  "coffee milk tea": ["coffee", "tea"],
  "honey milk tea": ["honey", "tea"],
  "lemon green tea": ["fruit", "tea"],
  "mango green tea": ["fruit", "tea"],
  "mango ice blended": ["fruit"],
  "matcha milk tea": ["matcha", "tea"],
  "matcha red bean ice blended": ["matcha", "red-bean"],
  "oolong tea": ["tea"],
  "oreo ice blended": ["oreo"],
  "passion fruit green tea": ["fruit", "tea"],
  "peach green tea": ["fruit", "tea"],
  "pumpkin coffee": ["coffee", "pumpkin"],
  "pumpkin spice milk tea": ["pumpkin", "tea"],
  "strawberry green tea": ["fruit", "tea"],
  "taro ice blended": ["taro"],
  "taro pearl milk tea": ["taro", "tea"],
  "thai pearl milk tea": ["tea"],
  "tropical paradise": ["tropical"],
  "wintermelon tea": ["tea", "wintermelon"],
};

function normalizeName(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Flavors that at least one available drink has, so the quiz never offers a
 * flavor with no matching drink.
 * @param {import("./api.js").MenuItem[]} menu
 * @returns {{ id: string, label: string }[]}
 */
export function getAvailableFlavorPreferences(menu) {
  const availableTags = new Set(
    menu
      .filter((drink) => drink.active === true)
      .flatMap((drink) => FLAVOR_TAGS_BY_DRINK_NAME[normalizeName(drink.name)] ?? [])
  );

  return FLAVOR_PREFERENCES.filter((preference) => availableTags.has(preference.id));
}

/**
 * Top 3 available drinks for the quiz answers. A category match scores 5 and a
 * flavor match 4; sweetness and toppings don't affect ranking (they're applied
 * as customizations instead). Ties go to the lower menu id, then the name.
 * @param {import("./api.js").MenuItem[]} menu
 * @param {{ category?: string, flavor?: string }} [preferences]
 * @returns {{ drink: object, score: number, matchedCategory: boolean, matchedFlavor: boolean }[]}
 */
export function rankDrinks(menu, preferences = {}) {
  return menu
    .filter((drink) => drink.active === true)
    .map((drink) => {
      const name = normalizeName(drink.name);
      const flavorTags = FLAVOR_TAGS_BY_DRINK_NAME[name] ?? [];
      const matchedCategory = Boolean(
        preferences.category && drink.category === preferences.category
      );
      const matchedFlavor = Boolean(
        preferences.flavor && flavorTags.includes(preferences.flavor)
      );

      return {
        drink,
        score: (matchedCategory ? 5 : 0) + (matchedFlavor ? 4 : 0),
        matchedCategory,
        matchedFlavor,
      };
    })
    .sort((left, right) => {
      const scoreDifference = right.score - left.score;
      if (scoreDifference !== 0) return scoreDifference;

      const idDifference = Number(left.drink.id) - Number(right.drink.id);
      if (Number.isFinite(idDifference) && idDifference !== 0) return idDifference;

      return normalizeName(left.drink.name).localeCompare(normalizeName(right.drink.name));
    })
    .slice(0, 3);
}
