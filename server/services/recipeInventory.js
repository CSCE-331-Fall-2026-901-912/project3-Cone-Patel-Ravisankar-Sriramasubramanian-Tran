import { ICE_LEVELS, SIZES, SUGAR_LEVELS, TOPPINGS, choicesFor } from "../../config/customization.js";

export const RECIPE_SIZES = SIZES.map(({ label }) => label);

const CUSTOMIZATION_OPTIONS = {
  sugar: SUGAR_LEVELS,
  ice: ICE_LEVELS,
  topping: TOPPINGS.map(({ name }) => name),
};

function invalid(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function positiveQuantity(value, label) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0 ||
      Math.abs(Math.round(quantity * 100) - quantity * 100) > 1e-6) {
    throw invalid(`${label} quantity must be greater than zero and have at most two decimals`);
  }
  return quantity;
}

function readInventoryId(value, allowEmpty) {
  if (allowEmpty && (value === null || value === "")) return null;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw invalid("Select a valid inventory ingredient");
  return id;
}

/**
 * Normalizes manager-edited recipe entries without deriving values from legacy
 * recipes. Legacy menu_inventory rows are intentionally read-only here.
 */
export function normalizeRecipe(input) {
  if (!input || !Array.isArray(input.sizes) || !Array.isArray(input.customizations)) {
    throw invalid("Provide recipe quantities for each drink size");
  }

  const seenSizes = new Set();
  const sizes = input.sizes.map((entry) => {
    const size = entry?.size;
    if (!RECIPE_SIZES.includes(size) || seenSizes.has(size)) {
      throw invalid("Recipe sizes must be Small, Medium, and Large");
    }
    seenSizes.add(size);
    if (!Array.isArray(entry.ingredients)) throw invalid(`Ingredients for ${size} must be a list`);
    const seenIngredients = new Set();
    const ingredients = entry.ingredients.map((ingredient) => {
      const inventoryId = readInventoryId(ingredient?.inventoryId, false);
      if (seenIngredients.has(inventoryId)) throw invalid(`Duplicate ingredient in ${size} recipe`);
      seenIngredients.add(inventoryId);
      const componentType = ingredient.componentType ?? "ingredient";
      if (!["ingredient", "cup", "straw"].includes(componentType)) {
        throw invalid("Recipe components must be an ingredient, cup, or straw");
      }
      return {
        inventoryId,
        quantity: positiveQuantity(ingredient.quantity, size),
        componentType,
      };
    });
    return { size, ingredients };
  });
  if (seenSizes.size !== RECIPE_SIZES.length) throw invalid("Provide Small, Medium, and Large recipes");

  const seenMappings = new Set();
  const customizations = input.customizations.map((entry) => {
    const { size, type, value } = entry || {};
    if (!RECIPE_SIZES.includes(size) || !Object.hasOwn(CUSTOMIZATION_OPTIONS, type) ||
        !CUSTOMIZATION_OPTIONS[type].includes(value)) {
      throw invalid("Choose a supported size and customization");
    }
    const key = `${size}\u0000${type}\u0000${value}`;
    if (seenMappings.has(key)) throw invalid(`Duplicate ${type} mapping for ${size} ${value}`);
    seenMappings.add(key);
    if (!Array.isArray(entry.ingredients) || entry.ingredients.length === 0) {
      throw invalid(`Add an ingredient or an explicit zero-consumption mapping for ${size} ${value}`);
    }
    const seenIngredients = new Set();
    const ingredients = entry.ingredients.map((ingredient) => {
      const inventoryId = readInventoryId(ingredient?.inventoryId, true);
      if (type === "topping" && inventoryId === null) {
        throw invalid("Every topping must map to an inventory item");
      }
      const quantity = inventoryId === null
        ? Number(ingredient?.quantity)
        : positiveQuantity(ingredient?.quantity, value);
      if (inventoryId === null && quantity !== 0) {
        throw invalid("A no-consumption mapping must have a quantity of zero");
      }
      if (inventoryId !== null && seenIngredients.has(inventoryId)) {
        throw invalid(`Duplicate inventory ingredient in ${value} mapping`);
      }
      if (inventoryId !== null) seenIngredients.add(inventoryId);
      return { inventoryId, quantity };
    });
    if (ingredients.some((ingredient) => ingredient.inventoryId === null) && ingredients.length !== 1) {
      throw invalid("A zero-consumption mapping cannot include other ingredients");
    }
    return { size, type, value, ingredients };
  });

  return {
    sizes: RECIPE_SIZES.map((size) => sizes.find((entry) => entry.size === size)),
    customizations,
  };
}

/**
 * What a recipe still needs before it can be verified: for each size the item
 * comes in, a main ingredient (plus a cup and a straw for drinks), and a
 * mapping for every sugar, ice and topping choice its category offers.
 * @param {ReturnType<typeof normalizeRecipe>} recipe
 * @param {string} [category] The item's menu category (see choicesFor).
 * @returns {string[]} Readable missing parts, e.g. "Small cup"; empty when complete.
 */
export function missingRecipeParts(recipe, category) {
  const choices = choicesFor(category);
  const parts = choices.cupAndStraw ? ["ingredient", "cup", "straw"] : ["ingredient"];
  const offered = { sugar: choices.sugar, ice: choices.ice, topping: choices.toppings };
  const missing = [];
  for (const entry of recipe.sizes.filter(({ size }) => choices.recipeSizes.includes(size))) {
    for (const part of parts) {
      if (!entry.ingredients.some((ingredient) => ingredient.componentType === part)) {
        missing.push(`${entry.size} ${part}`);
      }
    }
  }
  for (const size of choices.recipeSizes) {
    for (const [type, values] of Object.entries(offered)) {
      for (const value of values) {
        if (!recipe.customizations.some((entry) =>
          entry.size === size && entry.type === type && entry.value === value
        )) missing.push(`${size} ${value} ${type}`);
      }
    }
  }
  return missing;
}

export function isCompleteRecipe(recipe, category) {
  return missingRecipeParts(recipe, category).length === 0;
}

/**
 * Computes per-inventory-unit requirements for one cart line. Base and sugar/
 * ice mappings are per drink; topping mappings are per portion. Sugar or ice
 * the item's category doesn't offer (recipe.category) uses nothing.
 */
export function calculateLineConsumption(recipe, line) {
  const sizeRecipe = recipe.sizes.find((entry) => entry.size === line.size);
  if (!sizeRecipe || sizeRecipe.ingredients.length === 0) {
    const error = new Error(`The ${line.size} recipe is not configured`);
    error.status = 409;
    error.code = "recipe_incomplete";
    throw error;
  }

  const required = new Map();
  const add = (ingredient, multiplier) => {
    if (ingredient.inventoryId === null) return;
    required.set(
      ingredient.inventoryId,
      (required.get(ingredient.inventoryId) || 0) + ingredient.quantity * multiplier
    );
  };
  sizeRecipe.ingredients.forEach((ingredient) => add(ingredient, line.quantity));

  const choices = choicesFor(recipe.category);
  for (const [type, value] of [["sugar", line.sugar], ["ice", line.ice]]) {
    if (!choices[type].length) continue;
    const mapping = recipe.customizations.find((entry) =>
      entry.size === line.size && entry.type === type && entry.value === value
    );
    if (!mapping) {
      const error = new Error(`The ${value} ${type} mapping is not configured`);
      error.status = 409;
      error.code = "recipe_incomplete";
      throw error;
    }
    mapping.ingredients.forEach((ingredient) => add(ingredient, line.quantity));
  }

  const toppingCounts = new Map();
  for (const name of line.toppings) toppingCounts.set(name, (toppingCounts.get(name) || 0) + 1);
  for (const [name, portions] of toppingCounts) {
    const mapping = recipe.customizations.find((entry) =>
      entry.size === line.size && entry.type === "topping" && entry.value === name
    );
    if (!mapping) {
      const error = new Error(`The ${name} topping mapping is not configured`);
      error.status = 409;
      error.code = "recipe_incomplete";
      throw error;
    }
    mapping.ingredients.forEach((ingredient) => add(ingredient, line.quantity * portions));
  }

  return required;
}

export async function recipeInventoryEnabled(client) {
  const ready = await client.query(`
    SELECT to_regclass('public.recipe_inventory_config') IS NOT NULL AS config_ready,
           to_regclass('public.menu_inventory_size') IS NOT NULL
             AND to_regclass('public.menu_customization_inventory') IS NOT NULL
             AND to_regclass('public.menu_recipe_status') IS NOT NULL
             AND to_regclass('public.inventory_consumption') IS NOT NULL
               AND to_regclass('public.pos_checkout_request') IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'menu_inventory_size'
                   AND column_name = 'component_type'
               )
               AND EXISTS (
                 SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'menu_inventory_size'
                   AND column_name = 'is_estimate'
               )
               AND EXISTS (
                 SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'menu_customization_inventory'
                   AND column_name = 'is_estimate'
               )
               AND EXISTS (
                 SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'menu_recipe_status'
                   AND column_name = 'estimated'
               ) AS schema_ready
  `);
  if (!ready.rows[0].config_ready) return false;
  if (!ready.rows[0].schema_ready) {
    const error = new Error("Recipe inventory migration is incomplete");
    error.status = 503;
    error.code = "recipe_schema_missing";
    throw error;
  }
  const result = await client.query(
    "SELECT deductions_enabled FROM recipe_inventory_config WHERE singleton = TRUE FOR SHARE"
  );
  if (!result.rowCount) {
    const error = new Error("Recipe inventory settings are unavailable");
    error.status = 503;
    error.code = "recipe_schema_missing";
    throw error;
  }
  return result.rows[0]?.deductions_enabled === true;
}

export async function loadRecipeForCheckout(client, menuId) {
  const menu = await client.query(
    "SELECT menu_id, category FROM menu WHERE menu_id = $1 AND availability = TRUE FOR SHARE",
    [menuId]
  );
  if (!menu.rowCount) {
    const error = new Error("A menu item is no longer available");
    error.status = 409;
    error.code = "menu_unavailable";
    throw error;
  }
  const status = await client.query(
    "SELECT verified FROM menu_recipe_status WHERE menu_id = $1 FOR SHARE",
    [menuId]
  );
  if (status.rows[0]?.verified !== true) {
    const error = new Error("This drink's recipe has not been verified");
    error.status = 409;
    error.code = "recipe_incomplete";
    throw error;
  }
  const sizeResult = await client.query(
    `SELECT size_label, inventory_id, quantity_used, component_type
     FROM menu_inventory_size
     WHERE menu_id = $1
     ORDER BY size_label, inventory_id`,
    [menuId]
  );
  const customizationResult = await client.query(
    `SELECT size_label, customization_type, customization_value, inventory_id, quantity_used
     FROM menu_customization_inventory
     WHERE menu_id = $1
     ORDER BY size_label, customization_type, customization_value, mapping_id`,
    [menuId]
  );
  const sizes = RECIPE_SIZES.map((size) => ({
    size,
    ingredients: sizeResult.rows
      .filter((row) => row.size_label === size)
      .map((row) => ({
        inventoryId: Number(row.inventory_id),
        quantity: Number(row.quantity_used),
        componentType: row.component_type,
      })),
  }));
  const grouped = new Map();
  for (const row of customizationResult.rows) {
    const key = `${row.size_label}\u0000${row.customization_type}\u0000${row.customization_value}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        size: row.size_label,
        type: row.customization_type,
        value: row.customization_value,
        ingredients: [],
      });
    }
    grouped.get(key).ingredients.push({
      inventoryId: row.inventory_id == null ? null : Number(row.inventory_id),
      quantity: Number(row.quantity_used),
    });
  }
  const recipe = { sizes, customizations: [...grouped.values()], category: menu.rows[0].category };
  if (!isCompleteRecipe(recipe, recipe.category)) {
    const error = new Error("This drink's recipe or customization mappings are incomplete");
    error.status = 409;
    error.code = "recipe_incomplete";
    throw error;
  }
  return recipe;
}

export async function deductInventoryForOrders(client, orderEntries) {
  const totalByInventory = new Map();
  for (const entry of orderEntries) {
    for (const [inventoryId, quantity] of entry.consumption) {
      totalByInventory.set(
        inventoryId,
        Number(((totalByInventory.get(inventoryId) || 0) + quantity).toFixed(2))
      );
    }
  }
  if (totalByInventory.size === 0) return;

  const inventoryIds = [...totalByInventory.keys()].sort((a, b) => a - b);
  const locked = await client.query(
    `SELECT inventory_id, item_name, unit, quantity_on_hand
     FROM inventory
     WHERE inventory_id = ANY($1::int[])
     ORDER BY inventory_id
     FOR UPDATE`,
    [inventoryIds]
  );
  const stockById = new Map(locked.rows.map((row) => [Number(row.inventory_id), row]));
  for (const inventoryId of inventoryIds) {
    const item = stockById.get(inventoryId);
    const required = totalByInventory.get(inventoryId);
    if (!item || Number(item.quantity_on_hand) < required) {
      const error = new Error(
        item
          ? `This order needs ${required} ${item.unit} of ${item.item_name}, but only ${item.quantity_on_hand} ${item.unit} is available. Adjust the order or restock the item.`
          : `This order needs inventory item ${inventoryId}, but it no longer exists. Ask a manager to review the recipe.`
      );
      error.status = 409;
      error.code = "insufficient_inventory";
      throw error;
    }
  }

  for (const inventoryId of inventoryIds) {
    const quantity = totalByInventory.get(inventoryId).toFixed(2);
    const updated = await client.query(
      `UPDATE inventory
       SET quantity_on_hand = quantity_on_hand - $1::numeric
       WHERE inventory_id = $2 AND quantity_on_hand >= $1::numeric
       RETURNING quantity_on_hand`,
      [quantity, inventoryId]
    );
    if (!updated.rowCount) {
      const error = new Error("Inventory changed during checkout; please retry the order");
      error.status = 409;
      error.code = "insufficient_inventory";
      throw error;
    }
  }

  for (const entry of orderEntries) {
    for (const [inventoryId, quantity] of entry.consumption) {
      if (quantity <= 0) continue;
      const item = stockById.get(inventoryId);
      await client.query(
        `INSERT INTO inventory_consumption
          (order_id, inventory_id, quantity_used, unit_snapshot, recipe_snapshot)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          entry.orderId,
          inventoryId,
          quantity.toFixed(2),
          item.unit,
          JSON.stringify({
            menuId: entry.menuId,
            size: entry.size,
            sugar: entry.sugar,
            ice: entry.ice,
            toppings: entry.toppings,
            drinkQuantity: entry.drinkQuantity,
            inventoryName: item.item_name,
          }),
        ]
      );
    }
  }
}
