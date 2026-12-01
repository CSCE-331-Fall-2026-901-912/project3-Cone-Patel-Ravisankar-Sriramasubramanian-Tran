// Curated kiosk front page (SCRUM-104): "Staff Picks" are chosen by the shop and
// listed here by drink name (the menu table has no featured flag), and "Customer
// Favorites" are the best sellers from GET /api/menu/popular. Both only ever show
// drinks that are on the live menu, so an unavailable drink never appears.

/** Kiosk tab that shows the staff picks and customer favorites. It comes first. */
export const FEATURED_TAB = "Featured";

/** Staff picks in display order. `blurb` is shown under the drink name. */
export const STAFF_PICKS = [
  { name: "Classic Pearl Milk Tea", blurb: "The one that started it all." },
  { name: "Taro Pearl Milk Tea", blurb: "Creamy, nutty and a little purple." },
  { name: "Mango Green Tea", blurb: "Bright, fruity and refreshing." },
  { name: "Matcha Milk Tea", blurb: "Earthy and smooth." },
];

export const MAX_FAVORITES = 4;

function normalizeName(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Works out what the front page shows.
 * @param {import("./api.js").MenuItem[]} menu Live menu (available drinks).
 * @param {{ id: number, sold: number }[]} [popular] Best sellers, best first.
 * @returns {{ staffPicks: { drink: object, blurb: string }[],
 *   favorites: { drink: object, rank: number }[] }}
 *   Favorites skip drinks that are already staff picks so the two rows don't repeat.
 */
export function buildFeaturedSections(menu, popular = []) {
  const available = menu.filter((drink) => drink.active !== false);
  const byName = new Map(available.map((drink) => [normalizeName(drink.name), drink]));
  const byId = new Map(available.map((drink) => [Number(drink.id), drink]));

  const staffPicks = STAFF_PICKS
    .map((pick) => ({ drink: byName.get(normalizeName(pick.name)), blurb: pick.blurb }))
    .filter((pick) => pick.drink);

  const pickedIds = new Set(staffPicks.map((pick) => Number(pick.drink.id)));
  const favorites = [];
  popular.forEach((entry) => {
    const drink = byId.get(Number(entry.id));
    if (!drink || pickedIds.has(Number(drink.id)) || favorites.some((f) => f.drink.id === drink.id)) return;
    favorites.push({ drink, rank: popular.indexOf(entry) + 1 });
  });

  return { staffPicks, favorites: favorites.slice(0, MAX_FAVORITES) };
}