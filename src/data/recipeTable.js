import { ICE_LEVELS, SIZES, SUGAR_LEVELS, TOPPINGS } from "../../config/customization.js";

// Converts recipes between the shape the server saves (one ingredient list per
// size, one mapping per size and choice) and the manager's recipe table (one
// row per inventory item, with an amount for each size).

export const SIZE_LABELS = SIZES.map(({ label }) => label);
export const CHOICE_GROUPS = [
  { type: "sugar", title: "Sugar", values: SUGAR_LEVELS },
  { type: "ice", title: "Ice", values: ICE_LEVELS },
  { type: "topping", title: "Toppings", values: TOPPINGS.map(({ name }) => name) },
];
export const NONE = "none"; // a sugar or ice choice that uses no stock (0% sugar, Hot)

export function emptyRecipe() {
  return {
    sizes: SIZE_LABELS.map((size) => ({ size, ingredients: [] })),
    customizations: [],
  };
}

export function blankAmounts() {
  return Object.fromEntries(SIZE_LABELS.map((size) => [size, ""]));
}

export const filled = (amount) => amount !== "" && amount != null;

/** Cups and straws are checked separately by the server; anything else is an ingredient. */
export function componentTypeFor(item) {
  if (/\bcup\b/i.test(item?.name ?? "")) return "cup";
  if (/\bstraw\b/i.test(item?.name ?? "")) return "straw";
  return "ingredient";
}

/**
 * Fills in one cup and one straw for every size that doesn't have them yet:
 * Large Cup for Large, Regular Cup for the other sizes, and Straw. Sizes that
 * already have a cup or straw are left alone.
 * @param {{ base: object[], choices: object }} table Recipe table (see toTable).
 * @param {{ id: number, name: string }[]} inventory
 * @returns {object} A new table, or the same one when nothing was missing.
 */
export function addCupsAndStraws(table, inventory) {
  const cups = inventory.filter((item) => componentTypeFor(item) === "cup");
  const regularCup = cups.find((item) => !/\blarge\b/i.test(item.name)) ?? cups[0];
  const largeCup = cups.find((item) => /\blarge\b/i.test(item.name)) ?? regularCup;
  const straw = inventory.find((item) => componentTypeFor(item) === "straw");

  let base = table.base;
  const fill = (item, type, size) => {
    if (!item || base.some((row) => row.componentType === type && filled(row.amounts[size]))) return;
    const index = base.findIndex((row) => Number(row.inventoryId) === item.id);
    const row = index >= 0 ? base[index] : { inventoryId: item.id, componentType: type, amounts: blankAmounts() };
    const updated = { ...row, componentType: type, amounts: { ...row.amounts, [size]: "1" } };
    base = index >= 0 ? base.map((r, i) => (i === index ? updated : r)) : [...base, updated];
  };
  for (const size of SIZE_LABELS) {
    fill(size === "Large" ? largeCup : regularCup, "cup", size);
    fill(straw, "straw", size);
  }
  if (base === table.base) return table;
  return { ...table, base: [...base].sort((a, b) => (ROW_ORDER[a.componentType] ?? 0) - (ROW_ORDER[b.componentType] ?? 0)) };
}

// Drink ingredients first, then cups, then the straw.
const ROW_ORDER = { ingredient: 0, cup: 1, straw: 2 };

/**
 * Turns the saved recipe (one list per size, one mapping per size and choice)
 * into table rows: one row per inventory item, with an amount for each size.
 */
export function toTable(recipe) {
  const base = [];
  for (const { size, ingredients } of recipe.sizes) {
    for (const ingredient of ingredients) {
      let row = ingredient.inventoryId != null && base.find((r) => r.inventoryId === ingredient.inventoryId);
      if (!row) {
        row = {
          inventoryId: ingredient.inventoryId ?? "",
          componentType: ingredient.componentType ?? "ingredient",
          amounts: blankAmounts(),
        };
        base.push(row);
      }
      row.amounts[size] = String(ingredient.quantity ?? "");
    }
  }
  // Drink ingredients first, then cups, then the straw (sort keeps their order otherwise).
  const order = { ingredient: 0, cup: 1, straw: 2 };
  base.sort((a, b) => (order[a.componentType] ?? 0) - (order[b.componentType] ?? 0));

  const choices = {};
  for (const { type, values } of CHOICE_GROUPS) {
    for (const value of values) {
      const mappings = recipe.customizations.filter((m) => m.type === type && m.value === value);
      const rows = [];
      for (const mapping of mappings) {
        for (const ingredient of mapping.ingredients) {
          if (ingredient.inventoryId == null) continue;
          let row = rows.find((r) => r.inventoryId === ingredient.inventoryId);
          if (!row) {
            row = { inventoryId: ingredient.inventoryId, amounts: blankAmounts() };
            rows.push(row);
          }
          row.amounts[mapping.size] = String(ingredient.quantity);
        }
      }
      // Mapped but with no stock = "uses nothing"; not mapped at all = not set yet.
      if (!rows.length) rows.push({ inventoryId: mappings.length ? NONE : "", amounts: blankAmounts() });
      choices[`${type}:${value}`] = rows;
    }
  }
  return { base, choices };
}

/** The reverse of toTable: the shape the server saves. A blank amount means "not used in that size". */
export function toRecipe({ base, choices }) {
  return {
    sizes: SIZE_LABELS.map((size) => ({
      size,
      ingredients: base
        .filter((row) => row.inventoryId !== "" && filled(row.amounts[size]))
        .map((row) => ({
          inventoryId: row.inventoryId,
          quantity: row.amounts[size],
          componentType: row.componentType,
        })),
    })),
    customizations: CHOICE_GROUPS.flatMap(({ type, values }) => values.flatMap((value) =>
      SIZE_LABELS.flatMap((size) => {
        const rows = choices[`${type}:${value}`];
        if (rows.some((row) => row.inventoryId === NONE)) {
          return [{ size, type, value, ingredients: [{ inventoryId: null, quantity: 0 }] }];
        }
        const ingredients = rows
          .filter((row) => row.inventoryId !== "" && filled(row.amounts[size]))
          .map((row) => ({ inventoryId: row.inventoryId, quantity: row.amounts[size] }));
        return ingredients.length ? [{ size, type, value, ingredients }] : [];
      })
    )),
  };
}
