import { ICE_LEVELS, SIZES, SUGAR_LEVELS, TOPPINGS, choicesFor } from "../../config/customization.js";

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

/**
 * The parts of the recipe table an item in this category uses: its sizes, the
 * sugar/ice/topping choices it offers, and whether it needs a cup and straw.
 * @param {string} [category]
 * @returns {{ sizes: string[], groups: { type: string, title: string, values: string[] }[], cupAndStraw: boolean }}
 */
export function recipeLayout(category) {
  const choices = choicesFor(category);
  const offered = { sugar: choices.sugar, ice: choices.ice, topping: choices.toppings };
  return {
    sizes: choices.recipeSizes,
    groups: CHOICE_GROUPS
      .map((group) => ({ ...group, values: group.values.filter((value) => offered[group.type].includes(value)) }))
      .filter((group) => group.values.length),
    cupAndStraw: choices.cupAndStraw,
  };
}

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
 * Small Cup for Small, Regular Cup for Medium, Large Cup for Large (Regular Cup
 * stands in for a size whose cup isn't in inventory), and Straw. Sizes that
 * already have a cup or straw are left alone.
 * @param {{ base: object[], choices: object }} table Recipe table (see toTable).
 * @param {{ id: number, name: string }[]} inventory
 * @returns {object} A new table, or the same one when nothing was missing.
 */
export function addCupsAndStraws(table, inventory) {
  const cups = inventory.filter((item) => componentTypeFor(item) === "cup");
  const regularCup = cups.find((item) => !/\b(small|large)\b/i.test(item.name)) ?? cups[0];
  const cupFor = {
    Small: cups.find((item) => /\bsmall\b/i.test(item.name)) ?? regularCup,
    Medium: regularCup,
    Large: cups.find((item) => /\blarge\b/i.test(item.name)) ?? regularCup,
  };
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
    fill(cupFor[size] ?? regularCup, "cup", size);
    fill(straw, "straw", size);
  }
  if (base === table.base) return table;
  return { ...table, base: [...base].sort((a, b) => (ROW_ORDER[a.componentType] ?? 0) - (ROW_ORDER[b.componentType] ?? 0)) };
}

// Drink ingredients first, then cups, then the straw.
const ROW_ORDER = { ingredient: 0, cup: 1, straw: 2 };

/**
 * Sizes whose base recipe has no main ingredient with an amount yet (cups and
 * straws don't count). Every size needs one before the drink can be sold.
 * @param {{ sizes: { size: string, ingredients: object[] }[] } | null} recipe Saved-shape recipe.
 * @param {string} [category] Only the sizes this category comes in are checked.
 * @returns {string[]} e.g. ["Large"]; empty when every size has one.
 */
export function sizesMissingMain(recipe, category) {
  return recipeLayout(category).sizes.filter((size) => {
    const entry = recipe?.sizes?.find((s) => s.size === size);
    return !entry?.ingredients.some((ingredient) =>
      (ingredient.componentType ?? "ingredient") === "ingredient" &&
      ingredient.inventoryId != null && ingredient.inventoryId !== "" && Number(ingredient.quantity) > 0
    );
  });
}

/**
 * "* Missing a main ingredient", naming the sizes when only some are missing.
 * @param {string[]} sizes From sizesMissingMain.
 */
export function missingMainText(sizes) {
  if (!sizes.length) return "";
  return sizes.length === SIZE_LABELS.length || sizes.length === 1 && sizes[0] === SIZE_LABELS[0]
    ? "* Missing a main ingredient"
    : `* Missing a main ingredient for ${sizes.join(" and ")}`;
}

/** Copies a choice's rows so edits never change the defaults. */
const copyRows = (rows) => rows.map((row) => ({ ...row, amounts: { ...row.amounts } }));

/** Whether a choice row list says anything yet (an item or "Nothing"). */
export const choiceIsSet = (rows) => rows.some((row) => row.inventoryId !== "");

/**
 * Fills every sugar, ice and topping choice that isn't set yet with the
 * shop's default for it. Choices the manager has already set are kept.
 * @param {{ base: object[], choices: object }} table Recipe table (see toTable).
 * @param {{ choices: object } | null} defaultTable toTable of the default mappings.
 * @returns {object} A new table, or the same one when nothing was filled.
 */
export function fillChoiceDefaults(table, defaultTable) {
  if (!defaultTable) return table;
  let choices = table.choices;
  for (const [key, rows] of Object.entries(table.choices)) {
    const defaults = defaultTable.choices[key];
    if (!choiceIsSet(rows) && defaults && choiceIsSet(defaults)) {
      choices = { ...choices, [key]: copyRows(defaults) };
    }
  }
  return choices === table.choices ? table : { ...table, choices };
}

/**
 * Whether a choice uses exactly the default items and amounts (row order and
 * "1" vs "1.00" don't matter).
 * @param {object[]} rows The choice's rows in the recipe table.
 * @param {object[]} defaults The same choice's rows in the default table.
 */
export function matchesDefault(rows, defaults) {
  const key = (list) => list
    .filter((row) => row.inventoryId !== "")
    .map((row) => row.inventoryId === NONE ? NONE : `${Number(row.inventoryId)}:${SIZE_LABELS
      .map((size) => (filled(row.amounts[size]) ? Number(row.amounts[size]) : "")).join(",")}`)
    .sort()
    .join("|");
  return key(rows) === key(defaults);
}

/** A fresh copy of a choice's default rows (for Reset). */
export const defaultRows = (defaultTable, key) => copyRows(defaultTable.choices[key]);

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

/**
 * The reverse of toTable: the shape the server saves. A blank amount means
 * "not used in that size". Sizes, choices, cups and straws the category
 * doesn't use are left out (the table keeps them in case the category changes).
 * @param {{ base: object[], choices: object }} table
 * @param {string} [category]
 */
export function toRecipe({ base, choices }, category) {
  const layout = recipeLayout(category);
  const used = (row) => layout.cupAndStraw || row.componentType === "ingredient";
  return {
    sizes: SIZE_LABELS.map((size) => ({
      size,
      ingredients: base
        .filter((row) => layout.sizes.includes(size) && used(row))
        .filter((row) => row.inventoryId !== "" && filled(row.amounts[size]))
        .map((row) => ({
          inventoryId: row.inventoryId,
          quantity: row.amounts[size],
          componentType: row.componentType,
        })),
    })),
    customizations: layout.groups.flatMap(({ type, values }) => values.flatMap((value) =>
      layout.sizes.flatMap((size) => {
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
