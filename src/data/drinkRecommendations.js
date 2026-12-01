// Drink recommendations for the kiosk's preference quiz (PreferenceQuiz.jsx).
// Infer flavors from current database menu names; the menu has no flavor column.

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

// Match flavor words, not individual menu records. These are classification
// rules, not a list of drinks; new menu names work without adding entries.
const FLAVOR_PATTERNS = {
  fruit: /\b(fruit|mango|lemon|peach|strawberry|passion fruit|pineapple|lychee|apple|orange|grape|watermelon|blueberry|raspberry|kiwi|guava|berry)\b/i,
  tea: /\btea\b/i,
  coffee: /\b(coffee|espresso|latte|mocha)\b/i,
  honey: /\bhoney\b/i,
  matcha: /\bmatcha\b/i,
  oreo: /\boreo\b/i,
  pumpkin: /\bpumpkin\b/i,
  "red-bean": /\bred[ -]bean\b/i,
  taro: /\btaro\b/i,
  tropical: /\btropical\b/i,
  wintermelon: /\bwinter[ -]?melon\b/i,
};

function getFlavorTags(drink) {
  const name = normalizeName(drink.name);
  return Object.entries(FLAVOR_PATTERNS)
    .filter(([, pattern]) => pattern.test(name))
    .map(([tag]) => tag);
}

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
      .flatMap((drink) => getFlavorTags(drink))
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
      const flavorTags = getFlavorTags(drink);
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
