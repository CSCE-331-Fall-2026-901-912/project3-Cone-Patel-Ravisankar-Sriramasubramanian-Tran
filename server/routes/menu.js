import express, { Router } from "express";
import { pool } from "../db.js";
import { requireRole } from "../middleware/authorize.js";
import {
  IMAGE_TYPES, MAX_IMAGE_BYTES, deleteMenuImage, loadMenuImage, saveMenuImage, setBuiltInImageHidden,
  withImageVersions,
} from "../services/menuImages.js";
import { choicesFor } from "../../config/customization.js";
import {
  isCompleteRecipe, missingRecipeParts, normalizeRecipe, RECIPE_SIZES,
} from "../services/recipeInventory.js";

// Manager menu management backed by the menu table.
// Past orders (orders.menu_id) and recipes (menu_inventory.menu_id) reference
// menu rows, so a drink with either is never deleted: removing it sets
// availability = false instead, which hides it from the kiosk and cashier and
// keeps order history, sales reports and recipes intact.
// The public GET /api/menu (kiosk and cashier) lives in server/index.js.
const router = Router();

// menu.price is NUMERIC(5,2).
const MAX_PRICE = 999.99;
const MAX_NAME_LENGTH = 100;
const MAX_CATEGORY_LENGTH = 50;
// Same list as MENU_CATEGORIES in src/data/menu.js. A category typed in any
// capitalization ("seasonal") is saved with this spelling ("Seasonal"), so the
// drink shows up under the right tab instead of a new one.
const MENU_CATEGORIES = ["Brewed Tea", "Fruit Tea", "Ice Blended", "Milk Tea", "Caffeinated", "Seasonal", "Hot", "Snack", "Others"];

/** Matches a typed category to a standard one, ignoring case. */
export function standardCategory(category) {
  return MENU_CATEGORIES.find((name) => name.toLowerCase() === category.toLowerCase()) ?? category;
}

const fields = `
  m.menu_id, m.item_name, m.category, m.price, m.availability,
  COALESCE(o.order_count, 0) AS order_count,
  COALESCE(r.recipe_count, 0) AS recipe_count
`;

const joins = `
  LEFT JOIN (
    SELECT menu_id, COUNT(*) AS order_count FROM orders GROUP BY menu_id
  ) o ON o.menu_id = m.menu_id
  LEFT JOIN (
    SELECT menu_id, COUNT(*) AS recipe_count FROM menu_inventory GROUP BY menu_id
  ) r ON r.menu_id = m.menu_id
`;

function toMenuItem(row) {
  return {
    id: Number(row.menu_id),
    name: row.item_name,
    category: row.category,
    price: Number(row.price),
    available: row.availability === true,
    orderCount: Number(row.order_count),
    recipeCount: Number(row.recipe_count),
    // Uploaded photo version (null when the drink has no uploaded photo).
    imageVersion: row.image_version ?? null,
    // The manager removed the drink's built-in photo (server/sql/menu_image_hidden.sql).
    imageHidden: row.image_hidden === true,
  };
}

function invalid(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function readText(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim()) throw invalid(`Enter a ${label}`);
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length > maxLength) throw invalid(`Keep the ${label} under ${maxLength} characters`);
  return text;
}

/**
 * Validates name/category/price/available. Missing fields are allowed when
 * `partial` (edits). Text is trimmed and inner whitespace collapsed; price is
 * returned as a "12.34" string for the NUMERIC column.
 * @param {object} body
 * @param {{ partial: boolean }} options
 * @returns {{ name?: string, category?: string, price?: string, available?: boolean }}
 * @throws {Error} With status 400 and a message for the manager.
 */
function readFields(body, { partial }) {
  const result = {};
  const { name, category, price, available } = body || {};

  if (name !== undefined || !partial) {
    result.name = readText(name, "drink name", MAX_NAME_LENGTH);
  }
  if (category !== undefined || !partial) {
    result.category = standardCategory(readText(category, "category", MAX_CATEGORY_LENGTH));
  }
  if (price !== undefined || !partial) {
    const number = typeof price === "string" && price.trim() ? Number(price) : price;
    if (typeof number !== "number" || !Number.isFinite(number) || number <= 0 || number > MAX_PRICE) {
      throw invalid(`Enter a price between $0.01 and $${MAX_PRICE}`);
    }
    if (Math.abs(Math.round(number * 100) - number * 100) > 1e-6) {
      throw invalid("Prices can have at most two decimal places");
    }
    result.price = (Math.round(number * 100) / 100).toFixed(2);
  }
  if (available !== undefined) {
    if (typeof available !== "boolean") throw invalid("Availability must be true or false");
    result.available = available;
  }
  return result;
}

function readId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw invalid("Invalid menu item ID");
  return id;
}

async function findMenuItem(client, id) {
  const result = await client.query(
    `SELECT ${fields}
     FROM menu m
     ${joins}
     WHERE m.menu_id = $1`,
    [id]
  );
  if (!result.rows[0]) return null;
  // Photo versions are read outside the transaction, so a missing photo table can't abort it.
  const [row] = await withImageVersions(result.rows);
  return (await withSizeRecipeCounts([toMenuItem(row)], client))[0];
}

/**
 * menu.item_name has no unique constraint, so duplicates (ignoring case) are
 * checked here instead.
 * @throws {Error} With status 409 when another drink has the name.
 */
async function ensureUniqueName(client, name, exceptId = null) {
  const result = await client.query(
    `SELECT 1 FROM menu
     WHERE LOWER(item_name) = LOWER($1)
       AND ($2::int IS NULL OR menu_id <> $2)`,
    [name, exceptId]
  );
  if (result.rowCount) {
    const err = new Error("Another drink already has that name");
    err.status = 409;
    throw err;
  }
}

function sendError(res, error, fallback) {
  if (error.status) return res.status(error.status).json({ error: error.message });
  if (error.code === "23505") {
    return res.status(409).json({ error: "That recipe ingredient or customization is already saved" });
  }
  if (error.code === "23503") {
    return res.status(409).json({
      error: "This drink is used by orders or a recipe, so it can't be deleted. Mark it unavailable instead.",
    });
  }
  console.error(fallback, error.message);
  res.status(500).json({ error: fallback });
}

async function recipeSchemaReady(client) {
  const result = await client.query(`
    SELECT to_regclass('public.menu_inventory_size') IS NOT NULL
       AND to_regclass('public.menu_customization_inventory') IS NOT NULL
       AND to_regclass('public.menu_recipe_status') IS NOT NULL
       AND to_regclass('public.recipe_inventory_config') IS NOT NULL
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
       ) AS ready
  `);
  return result.rows[0].ready === true;
}

async function withSizeRecipeCounts(items, client) {
  if (!items.length || !await recipeSchemaReady(client)) return items;
  const counts = await client.query(`
    SELECT m.menu_id,
           COUNT(mi.inventory_id)::int AS size_count,
           BOOL_OR(status.menu_id IS NOT NULL) AS has_size_recipe
    FROM menu m
    LEFT JOIN menu_inventory_size mi ON mi.menu_id = m.menu_id
    LEFT JOIN menu_recipe_status status ON status.menu_id = m.menu_id
    WHERE m.menu_id = ANY($1::int[])
    GROUP BY m.menu_id
  `, [items.map((item) => item.id)]);
  const byId = new Map(counts.rows.map((row) => [Number(row.menu_id), row]));
  return items.map((item) => {
    const row = byId.get(item.id);
    if (!row) return item;
    return {
      ...item,
      recipeCount: item.recipeCount + Number(row.size_count) +
        (row.has_size_recipe && Number(row.size_count) === 0 ? 1 : 0),
    };
  });
}

async function readRecipe(client, id, schemaReady) {
  const legacy = await client.query(
    `SELECT mi.inventory_id, i.item_name, i.unit, mi.quantity_used
     FROM menu_inventory mi
     JOIN inventory i ON i.inventory_id = mi.inventory_id
     WHERE mi.menu_id = $1
     ORDER BY mi.inventory_id`,
    [id]
  );
  if (!schemaReady) {
    return {
      configured: false,
      verified: false,
      legacyIngredients: legacy.rows.map((row) => ({
        inventoryId: Number(row.inventory_id), name: row.item_name,
        unit: row.unit, quantity: Number(row.quantity_used),
      })),
      sizes: RECIPE_SIZES.map((size) => ({ size, ingredients: [] })),
      customizations: [],
    };
  }

  const recipe = (await readRecipes(client, [id])).get(id);
  return {
    ...recipe,
    legacyIngredients: legacy.rows.map((row) => ({
      inventoryId: Number(row.inventory_id), name: row.item_name,
      unit: row.unit, quantity: Number(row.quantity_used),
    })),
  };
}

/**
 * Reads the size recipes, sugar/ice/topping mappings and review status of
 * several drinks in three queries in total, instead of three per drink (the
 * Inventory tab checks every drink, and each query is a trip to the database).
 * Needs the recipe migration. Legacy menu_inventory rows aren't included.
 * @param {import("pg").PoolClient | import("pg").Pool} client
 * @param {number[]} ids menu_id values
 * @returns {Promise<Map<number, object>>} menu_id -> { configured, verified,
 *   estimated, estimateNote, sizes, customizations }
 */
async function readRecipes(client, ids) {
  const sizesResult = await client.query(
    `SELECT mi.menu_id, mi.size_label, mi.inventory_id, i.item_name, i.unit, mi.quantity_used, mi.component_type
     FROM menu_inventory_size mi
     JOIN inventory i ON i.inventory_id = mi.inventory_id
     WHERE mi.menu_id = ANY($1::int[])
     ORDER BY mi.menu_id, mi.size_label, mi.inventory_id`,
    [ids]
  );
  const customizationResult = await client.query(
    `SELECT mci.menu_id, mci.size_label, mci.customization_type, mci.customization_value,
            mci.inventory_id, i.item_name, i.unit, mci.quantity_used
     FROM menu_customization_inventory mci
     LEFT JOIN inventory i ON i.inventory_id = mci.inventory_id
     WHERE mci.menu_id = ANY($1::int[])
     ORDER BY mci.menu_id, mci.size_label, mci.customization_type, mci.customization_value, mci.mapping_id`,
    [ids]
  );
  const statusResult = await client.query(
    `SELECT menu_id, verified, estimated, estimate_note
     FROM menu_recipe_status
     WHERE menu_id = ANY($1::int[])`,
    [ids]
  );

  const recipes = new Map(ids.map((id) => [id, {
    configured: true,
    verified: false,
    estimated: false,
    estimateNote: null,
    sizes: RECIPE_SIZES.map((size) => ({ size, ingredients: [] })),
    customizations: new Map(), // "size, type, value" -> mapping; made a list below
  }]));
  for (const row of sizesResult.rows) {
    recipes.get(Number(row.menu_id))?.sizes.find((entry) => entry.size === row.size_label)?.ingredients.push({
      inventoryId: Number(row.inventory_id), name: row.item_name,
      unit: row.unit, quantity: Number(row.quantity_used), componentType: row.component_type,
    });
  }
  for (const row of customizationResult.rows) {
    const grouped = recipes.get(Number(row.menu_id))?.customizations;
    if (!grouped) continue;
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
      name: row.item_name ?? null,
      unit: row.unit ?? null,
      quantity: Number(row.quantity_used),
    });
  }
  for (const row of statusResult.rows) {
    const recipe = recipes.get(Number(row.menu_id));
    if (!recipe) continue;
    recipe.verified = row.verified === true;
    recipe.estimated = row.estimated === true;
    recipe.estimateNote = row.estimate_note ?? null;
  }
  for (const recipe of recipes.values()) recipe.customizations = [...recipe.customizations.values()];
  return recipes;
}

/**
 * A short readable list of missing recipe parts (first six, then "and N more").
 * @param {string[]} missing From missingRecipeParts.
 */
function listMissing(missing) {
  const more = missing.length > 6 ? ` and ${missing.length - 6} more` : "";
  return `${missing.slice(0, 6).join(", ")}${more}`;
}

/**
 * Replaces a drink's recipe and mappings. A complete recipe entered by the
 * manager counts as verified (it can be sold right away); an incomplete one is
 * saved as a draft that still needs finishing.
 * @param {string} category The item's menu category (decides what it needs).
 * @returns {Promise<string[]>} What the recipe is still missing (empty = verified).
 */
async function saveRecipe(client, id, recipe, category) {
  const inventoryIds = [
    ...recipe.sizes.flatMap((size) => size.ingredients.map((ingredient) => ingredient.inventoryId)),
    ...recipe.customizations.flatMap((mapping) =>
      mapping.ingredients.map((ingredient) => ingredient.inventoryId).filter((inventoryId) => inventoryId !== null)
    ),
  ];
  if (inventoryIds.length) {
    const existing = await client.query(
      "SELECT COUNT(DISTINCT inventory_id)::int AS count FROM inventory WHERE inventory_id = ANY($1::int[])",
      [[...new Set(inventoryIds)]]
    );
    if (existing.rows[0].count !== new Set(inventoryIds).size) {
      throw invalid("Choose ingredients that still exist in inventory");
    }
  }
  await client.query("DELETE FROM menu_customization_inventory WHERE menu_id = $1", [id]);
  await client.query("DELETE FROM menu_inventory_size WHERE menu_id = $1", [id]);
  for (const size of recipe.sizes) {
    for (const ingredient of size.ingredients) {
      await client.query(
        `INSERT INTO menu_inventory_size
          (menu_id, size_label, inventory_id, quantity_used, component_type)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, size.size, ingredient.inventoryId, ingredient.quantity, ingredient.componentType]
      );
    }
  }
  for (const mapping of recipe.customizations) {
    for (const ingredient of mapping.ingredients) {
      await client.query(
        `INSERT INTO menu_customization_inventory
          (menu_id, size_label, customization_type, customization_value, inventory_id, quantity_used)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, mapping.size, mapping.type, mapping.value, ingredient.inventoryId, ingredient.quantity]
      );
    }
  }
  const missing = missingRecipeParts(recipe, category);
  const verified = missing.length === 0;
  await client.query(
    `INSERT INTO menu_recipe_status (menu_id, verified, estimated, estimate_note, updated_at)
     VALUES ($1, $2, NOT $2, $3, CURRENT_TIMESTAMP)
     ON CONFLICT (menu_id) DO UPDATE
     SET verified = EXCLUDED.verified, estimated = EXCLUDED.estimated,
         estimate_note = EXCLUDED.estimate_note, updated_at = CURRENT_TIMESTAMP`,
    [id, verified, verified ? null : "Recipe draft; finish it to sell this drink."]
  );
  return missing;
}

    // GET /api/menu/recipe-defaults - the shop's standard sugar, ice and topping
    // amounts: the mappings of the first drink with a complete, verified recipe.
    // New recipes start from these, and the editor marks values that differ.
    router.get("/recipe-defaults", requireRole("manager"), async (req, res) => {
      try {
        if (!await recipeSchemaReady(pool)) return res.json({ customizations: [] });
        // Only a regular drink (every choice offered) can be the standard.
        const verified = await pool.query(
          `SELECT s.menu_id, m.category FROM menu_recipe_status s JOIN menu m USING (menu_id)
           WHERE s.verified ORDER BY s.menu_id`
        );
        const ids = verified.rows
          .filter((row) => choicesFor(row.category).allChoices)
          .map((row) => Number(row.menu_id));
        const recipes = await readRecipes(pool, ids);
        for (const id of ids) {
          let recipe;
          try {
            recipe = normalizeRecipe(recipes.get(id));
          } catch {
            continue; // a malformed saved recipe can't be the standard
          }
          if (missingRecipeParts(recipe).length === 0) {
            return res.json({ menuId: id, customizations: recipe.customizations });
          }
        }
        res.json({ customizations: [] });
      } catch (error) {
        sendError(res, error, "Unable to retrieve default recipe amounts");
      }
    });

    // GET /api/menu/:id/recipe - legacy recipe plus any configured size/customization data.
    router.get("/:id/recipe", requireRole("manager"), async (req, res) => {
      try {
        const id = readId(req.params.id);
        const drink = await findMenuItem(pool, id);
        if (!drink) return res.status(404).json({ error: "Menu item not found" });
        const ready = await recipeSchemaReady(pool);
        res.json({ drink, recipe: await readRecipe(pool, id, ready) });
      } catch (error) {
        sendError(res, error, "Unable to retrieve recipe");
      }
    });

    // PUT /api/menu/:id/recipe - saves manager-entered values without changing
    // menu_inventory legacy rows. Any edit clears the explicit verification flag.
    router.put("/:id/recipe", requireRole("manager"), async (req, res) => {
      let client;
      try {
        const id = readId(req.params.id);
        const recipe = normalizeRecipe(req.body?.recipe);
        client = await pool.connect();
        await client.query("BEGIN");
        if (!await recipeSchemaReady(client)) {
          const error = new Error("Apply the reviewed recipe inventory migration before editing recipes");
          error.status = 503;
          throw error;
        }
        const config = await client.query(
          "SELECT deductions_enabled FROM recipe_inventory_config WHERE singleton = TRUE FOR SHARE"
        );
        const exists = await client.query("SELECT category FROM menu WHERE menu_id = $1 FOR UPDATE", [id]);
        if (!exists.rowCount) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Menu item not found" });
        }
        const { category } = exists.rows[0];
        // While deductions are on, every drink needs a complete recipe, so only
        // complete edits are accepted (they're saved as verified right away).
        const missing = missingRecipeParts(recipe, category);
        if (config.rows[0]?.deductions_enabled === true && missing.length) {
          throw invalid(`Add these before saving: ${listMissing(missing)}`);
        }
        await saveRecipe(client, id, recipe, category);
        const saved = await readRecipe(client, id, true);
        await client.query("COMMIT");
        res.json({ recipe: saved, missing });
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        sendError(res, error, "Unable to save recipe");
      } finally {
        if (client) client.release();
      }
    });

    // POST /api/menu/:id/recipe/verify - only a complete, explicitly mapped recipe
    // may be marked ready for availability or inventory deduction.
    router.post("/:id/recipe/verify", requireRole("manager"), async (req, res) => {
      let client;
      try {
        const id = readId(req.params.id);
        client = await pool.connect();
        await client.query("BEGIN");
        if (!await recipeSchemaReady(client)) {
          const error = new Error("Apply the reviewed recipe inventory migration before verifying recipes");
          error.status = 503;
          throw error;
        }
        const locked = await client.query("SELECT category FROM menu WHERE menu_id = $1 FOR UPDATE", [id]);
        if (!locked.rowCount) {
          await client.query("ROLLBACK");
          return res.status(404).json({ error: "Menu item not found" });
        }
        const current = await readRecipe(client, id, true);
        const normalized = normalizeRecipe(current);
        const missing = missingRecipeParts(normalized, locked.rows[0].category);
        if (missing.length) throw invalid(`Add these before verifying: ${listMissing(missing)}`);
        await client.query(
          `INSERT INTO menu_recipe_status
            (menu_id, verified, estimated, estimate_note, updated_at)
           VALUES ($1, TRUE, FALSE, NULL, CURRENT_TIMESTAMP)
           ON CONFLICT (menu_id) DO UPDATE
           SET verified = TRUE, estimated = FALSE, estimate_note = NULL,
               updated_at = CURRENT_TIMESTAMP`,
          [id]
        );
        await client.query("COMMIT");
        res.json({ recipe: { ...current, verified: true, estimated: false, estimateNote: null } });
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        sendError(res, error, "Unable to verify recipe");
      } finally {
        if (client) client.release();
      }
    });

    // POST /api/menu/recipes/verify-all - manager-confirmed, all-or-nothing review.
    router.post("/recipes/verify-all", requireRole("manager"), async (req, res) => {
      let client;
      try {
        if (req.body?.confirmed !== true) {
          return res.status(400).json({ error: "Explicit manager confirmation is required" });
        }
        client = await pool.connect();
        await client.query("BEGIN");
        if (!await recipeSchemaReady(client)) {
          const error = new Error("Apply the reviewed recipe inventory migration before verifying recipes");
          error.status = 503;
          throw error;
        }
        const settings = await client.query(
          "SELECT deductions_enabled FROM recipe_inventory_config WHERE singleton = TRUE FOR UPDATE"
        );
        if (!settings.rowCount) {
          const error = new Error("Recipe inventory settings are unavailable");
          error.status = 503;
          throw error;
        }
        if (settings.rows[0].deductions_enabled) {
          const error = new Error("Disable automatic inventory deductions before bulk-verifying recipes");
          error.status = 409;
          throw error;
        }

        const drinks = await client.query(
          "SELECT menu_id, item_name, category FROM menu ORDER BY menu_id FOR UPDATE"
        );
        const recipes = await readRecipes(client, drinks.rows.map((drink) => Number(drink.menu_id)));
        const incomplete = [];
        for (const drink of drinks.rows) {
          const record = recipes.get(Number(drink.menu_id));
          let complete = false;
          try {
            complete = isCompleteRecipe(normalizeRecipe(record), drink.category);
          } catch (error) {
            if (error.status !== 400) throw error;
          }
          if (!complete) incomplete.push(drink.item_name);
        }
        if (incomplete.length) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            error: "No recipes were verified. Complete every drink recipe before bulk verification.",
            incomplete,
          });
        }

        const updated = await client.query(`
          INSERT INTO menu_recipe_status (menu_id, verified, estimated, estimate_note, updated_at)
          SELECT menu_id, TRUE, FALSE, NULL, CURRENT_TIMESTAMP
          FROM menu
          ON CONFLICT (menu_id) DO UPDATE
          SET verified = TRUE, estimated = FALSE, estimate_note = NULL,
              updated_at = CURRENT_TIMESTAMP
          RETURNING menu_id
        `);
        await client.query("COMMIT");
        res.json({
          verifiedCount: updated.rowCount,
          deductionsEnabled: false,
          message: `Verified ${updated.rowCount} complete recipes. Inventory deductions remain disabled.`,
        });
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        sendError(res, error, "Unable to bulk-verify recipes");
      } finally {
        if (client) client.release();
      }
    });

    async function deductionSchemaReady(client) {
      const result = await client.query(`
        SELECT to_regclass('public.recipe_inventory_config') IS NOT NULL
           AND to_regclass('public.menu_inventory_size') IS NOT NULL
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
           ) AS ready
      `);
      return result.rows[0].ready === true;
    }

    async function findIncompleteRecipes(client, lockRows = false) {
      const drinks = await client.query(
        `SELECT menu_id, item_name, category
         FROM menu
         ORDER BY menu_id
         ${lockRows ? "FOR UPDATE" : ""}`
      );
      const recipes = await readRecipes(client, drinks.rows.map((drink) => Number(drink.menu_id)));
      const incomplete = [];
      for (const drink of drinks.rows) {
        const record = recipes.get(Number(drink.menu_id));
        if (!record.verified || !isCompleteRecipe(normalizeRecipe(record), drink.category)) {
          incomplete.push(drink.item_name);
        }
      }
      return incomplete;
    }

    // GET /api/menu/inventory-deduction - explicit global feature gate.
    router.get("/inventory-deduction", requireRole("manager"), async (req, res) => {
      try {
        if (!await deductionSchemaReady(pool)) {
          const count = await pool.query("SELECT COUNT(*)::int AS total FROM menu");
          return res.json({
            configured: false, enabled: false, ready: false, incomplete: [],
            totalRecipes: count.rows[0].total, verifiedRecipes: 0,
          });
        }
        const config = await pool.query(
          "SELECT deductions_enabled FROM recipe_inventory_config WHERE singleton = TRUE"
        );
        if (!config.rowCount) throw new Error("Recipe inventory settings are unavailable");
        const incomplete = await findIncompleteRecipes(pool);
        const counts = await pool.query(`
          SELECT COUNT(m.menu_id)::int AS total,
                 (COUNT(status.menu_id) FILTER (WHERE status.verified))::int AS verified
          FROM menu m
          LEFT JOIN menu_recipe_status status ON status.menu_id = m.menu_id
        `);
        res.json({
          configured: true,
          enabled: config.rows[0]?.deductions_enabled === true,
          ready: incomplete.length === 0,
          incomplete,
          totalRecipes: counts.rows[0].total,
          verifiedRecipes: counts.rows[0].verified,
        });
      } catch (error) {
        sendError(res, error, "Unable to retrieve inventory deduction settings");
      }
    });

    // PATCH /api/menu/inventory-deduction { enabled } - only enables after every
    // menu drink has a complete, verified recipe and mapping.
    router.patch("/inventory-deduction", requireRole("manager"), async (req, res) => {
      let client;
      try {
        const { enabled } = req.body || {};
        if (typeof enabled !== "boolean") throw invalid("Enabled must be true or false");
        client = await pool.connect();
        await client.query("BEGIN");
        if (!await deductionSchemaReady(client)) {
          const error = new Error("Apply the reviewed recipe inventory migration before changing this setting");
          error.status = 503;
          throw error;
        }
        const locked = await client.query(
          "SELECT singleton FROM recipe_inventory_config WHERE singleton = TRUE FOR UPDATE"
        );
        if (!locked.rowCount) {
          const error = new Error("Recipe inventory settings are unavailable");
          error.status = 503;
          throw error;
        }
        if (enabled) {
          const incomplete = await findIncompleteRecipes(client, true);
          if (incomplete.length) {
            const error = new Error(
              `Complete and verify recipes and customization mappings before enabling deductions: ${incomplete.slice(0, 5).join(", ")}${incomplete.length > 5 ? ", and more" : ""}`
            );
            error.status = 409;
            throw error;
          }
        }
        const result = await client.query(
          `UPDATE recipe_inventory_config
           SET deductions_enabled = $1, updated_at = CURRENT_TIMESTAMP
           WHERE singleton = TRUE
           RETURNING deductions_enabled`,
          [enabled]
        );
        await client.query("COMMIT");
        res.json({ configured: true, enabled: result.rows[0]?.deductions_enabled === true });
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        sendError(res, error, "Unable to update inventory deduction settings");
      } finally {
        if (client) client.release();
      }
    });

// GET /api/menu/manage - every drink, including unavailable ones, with usage counts
router.get("/manage", requireRole("manager"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ${fields}
       FROM menu m
       ${joins}
       ORDER BY m.category, m.item_name`
    );
    const items = (await withImageVersions(result.rows)).map(toMenuItem);
    res.json({ items: await withSizeRecipeCounts(items, pool) });
  } catch (error) {
    sendError(res, error, "Unable to retrieve menu items");
  }
});

/* ---------- Drink photos (SCRUM-112) ---------- */

// Reads the raw photo bytes for PUT /:id/image. Errors become JSON for the dashboard.
const readPhoto = express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES });
function photoBody(req, res, next) {
  readPhoto(req, res, (error) => {
    if (!error) return next();
    res.status(error.type === "entity.too.large" ? 413 : 400).json({
      error: error.type === "entity.too.large" ? "Photos must be under 1 MB" : "Could not read the photo",
    });
  });
}

// GET /api/menu/:id/image - the drink's uploaded photo. Public (the kiosk shows it).
// Links include ?v=<version>, which changes with the photo, so browsers can keep
// a copy for a long time without ever showing an old photo.
router.get("/:id/image", async (req, res) => {
  try {
    const photo = await loadMenuImage(pool, readId(req.params.id));
    if (!photo) return res.status(404).json({ error: "This drink has no uploaded photo" });
    res.set({
      "Content-Type": photo.contentType,
      "Cache-Control": req.query.v ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(photo.image);
  } catch (error) {
    sendError(res, error, "Unable to load the photo");
  }
});

// PUT /api/menu/:id/image - body is the photo itself (Content-Type image/png,
// image/jpeg or image/webp, under 1 MB) -> { imageVersion }. Manager only.
router.put("/:id/image", requireRole("manager"), photoBody, async (req, res) => {
  try {
    const imageVersion = await saveMenuImage(pool, readId(req.params.id), req.body);
    res.json({ imageVersion });
  } catch (error) {
    sendError(res, error, "Unable to save the photo");
  }
});

// DELETE /api/menu/:id/image -> { removed }. Manager only. The kiosk goes back
// to the built-in photo for that drink name, or the placeholder.
router.delete("/:id/image", requireRole("manager"), async (req, res) => {
  try {
    res.json({ removed: await deleteMenuImage(pool, readId(req.params.id)) });
  } catch (error) {
    sendError(res, error, "Unable to remove the photo");
  }
});

// PUT /api/menu/:id/built-in-image { hidden: boolean } -> { hidden }. Manager only.
// hidden: true removes the drink's built-in photo (public/images) everywhere;
// false brings it back. Needs server/sql/menu_image_hidden.sql (503 before that).
router.put("/:id/built-in-image", requireRole("manager"), async (req, res) => {
  try {
    const { hidden } = req.body || {};
    if (typeof hidden !== "boolean") throw invalid("hidden must be true or false");
    await setBuiltInImageHidden(pool, readId(req.params.id), hidden);
    res.json({ hidden });
  } catch (error) {
    sendError(res, error, "Unable to change the built-in photo");
  }
});

// GET /api/menu/popular - best-selling available drinks for the kiosk front page.
// Public. Ranks by units sold over the last 30 days; when that window has too
// few sales (a quiet week, a fresh database) it falls back to all-time sales.
// Returns { period: "recent" | "all-time", items: [{ id, sold }] }, best first.
const POPULAR_LIMIT = 6;
const POPULAR_MIN_RECENT = 3;

function popularQuery(recentOnly) {
  return `
    SELECT m.menu_id, SUM(o.quantity)::int AS sold
    FROM orders o
    JOIN menu m ON m.menu_id = o.menu_id
    WHERE m.availability = true
      ${recentOnly
        ? `AND EXISTS (
             SELECT 1 FROM sale s
             WHERE s.order_id = o.order_id
               AND s.sale_time >= CURRENT_TIMESTAMP - INTERVAL '30 days'
           )`
        : ""}
    GROUP BY m.menu_id
    ORDER BY sold DESC, m.menu_id
    LIMIT ${POPULAR_LIMIT}`;
}

router.get("/popular", async (req, res) => {
  try {
    let period = "recent";
    let result = await pool.query({ text: popularQuery(true), query_timeout: 10000 });
    if (result.rowCount < POPULAR_MIN_RECENT) {
      period = "all-time";
      result = await pool.query({ text: popularQuery(false), query_timeout: 10000 });
    }
    res.json({
      period,
      items: result.rows.map((row) => ({ id: Number(row.menu_id), sold: Number(row.sold) })),
    });
  } catch (error) {
    sendError(res, error, "Unable to retrieve popular drinks");
  }
});

// POST /api/menu { name, category, price, available?, recipe? }. A recipe is
// saved in this same transaction; an incomplete one remains unavailable.
router.post("/", requireRole("manager"), async (req, res) => {
  let client;
  try {
    const { name, category, price, available = true } = readFields(req.body, { partial: false });
    const hasRecipe = req.body?.recipe !== undefined;
    const recipe = hasRecipe ? normalizeRecipe(req.body.recipe) : null;
    // A complete recipe is saved as verified, so the drink can go on sale right
    // away (even with deductions on); otherwise it waits, unavailable.
    const missing = recipe ? missingRecipeParts(recipe, category) : [];
    const canSell = Boolean(recipe && available && missing.length === 0);
    client = await pool.connect();
    await client.query("BEGIN");
    if (recipe && !await recipeSchemaReady(client)) {
      const error = new Error("Apply the reviewed recipe inventory migration before adding drinks with recipes");
      error.status = 503;
      throw error;
    }
    await ensureUniqueName(client, name);
    const inserted = await client.query(
      `INSERT INTO menu (item_name, category, price, availability)
       VALUES ($1, $2, $3, $4)
       RETURNING menu_id`,
      [name, category, price, canSell]
    );
    if (recipe) await saveRecipe(client, inserted.rows[0].menu_id, recipe, category);
    const item = await findMenuItem(client, inserted.rows[0].menu_id);
    await client.query("COMMIT");
    res.status(201).json({ item, missing });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    sendError(res, error, "Unable to add menu item");
  } finally {
    if (client) client.release();
  }
});

// PATCH /api/menu/:id { name?, category?, price?, available? }
router.patch("/:id", requireRole("manager"), async (req, res) => {
  let client;
  try {
    const id = readId(req.params.id);
    const changes = readFields(req.body, { partial: true });
    if (Object.keys(changes).length === 0) throw invalid("Nothing to update");

    client = await pool.connect();
    await client.query("BEGIN");
    const schemaReady = await recipeSchemaReady(client);
    let deductionsEnabled = false;
    if (changes.available === true && schemaReady) {
      const settings = await client.query(
        "SELECT deductions_enabled FROM recipe_inventory_config WHERE singleton = TRUE FOR SHARE"
      );
      deductionsEnabled = settings.rows[0]?.deductions_enabled === true;
    }
    const locked = await client.query("SELECT menu_id FROM menu WHERE menu_id = $1 FOR UPDATE", [id]);
    if (!locked.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Menu item not found" });
    }
    if (changes.name) await ensureUniqueName(client, changes.name, id);
    if (changes.available === true && schemaReady) {
      const recipeStatus = await client.query(
        "SELECT verified FROM menu_recipe_status WHERE menu_id = $1",
        [id]
      );
      if ((recipeStatus.rowCount && !recipeStatus.rows[0].verified) ||
          (deductionsEnabled && !recipeStatus.rowCount)) {
        throw invalid("Verify this drink's complete recipe before making it available");
      }
    }

    const updated = await client.query(
      `UPDATE menu
       SET item_name = COALESCE($1, item_name),
           category = COALESCE($2, category),
           price = COALESCE($3, price),
           availability = COALESCE($4, availability)
       WHERE menu_id = $5`,
      [changes.name ?? null, changes.category ?? null, changes.price ?? null, changes.available ?? null, id]
    );
    if (!updated.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Menu item not found" });
    }

    const item = await findMenuItem(client, id);
    await client.query("COMMIT");
    res.json({ item });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    sendError(res, error, "Unable to update menu item");
  } finally {
    if (client) client.release();
  }
});

// DELETE /api/menu/:id
// Deletes the drink only if no order or recipe uses it; otherwise marks it
// unavailable. The response says which happened: { deleted: true } or
// { deleted: false, item }.
router.delete("/:id", requireRole("manager"), async (req, res) => {
  let client;
  try {
    const id = readId(req.params.id);
    client = await pool.connect();
    await client.query("BEGIN");

    // Lock the row so no one edits it while we decide.
    const locked = await client.query(
      "SELECT menu_id FROM menu WHERE menu_id = $1 FOR UPDATE",
      [id]
    );
    if (!locked.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Menu item not found" });
    }

    const used = await client.query(
      `SELECT EXISTS (SELECT 1 FROM orders WHERE menu_id = $1)
           OR EXISTS (SELECT 1 FROM menu_inventory WHERE menu_id = $1) AS in_use`,
      [id]
    );

    const hasRecipe = await recipeSchemaReady(client)
      ? await client.query("SELECT EXISTS (SELECT 1 FROM menu_recipe_status WHERE menu_id = $1) AS in_use", [id])
      : { rows: [{ in_use: false }] };

    if (used.rows[0].in_use || hasRecipe.rows[0].in_use) {
      await client.query("UPDATE menu SET availability = false WHERE menu_id = $1", [id]);
      const item = await findMenuItem(client, id);
      await client.query("COMMIT");
      return res.json({ deleted: false, item });
    }

    await client.query("DELETE FROM menu WHERE menu_id = $1", [id]);
    await client.query("COMMIT");
    res.json({ deleted: true, id });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    sendError(res, error, "Unable to remove menu item");
  } finally {
    if (client) client.release();
  }
});

export default router;
