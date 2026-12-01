import express, { Router } from "express";
import { pool } from "../db.js";
import { requireRole } from "../middleware/authorize.js";
import {
  IMAGE_TYPES, MAX_IMAGE_BYTES, deleteMenuImage, loadMenuImage, saveMenuImage, withImageVersions,
} from "../services/menuImages.js";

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
const MENU_CATEGORIES = ["Brewed Tea", "Fruit Tea", "Ice Blended", "Milk Tea", "Caffeinated", "Seasonal"];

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
  return toMenuItem(row);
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
  // 23503 = foreign key violation (an order or recipe now references the drink)
  if (error.code === "23503") {
    return res.status(409).json({
      error: "This drink is used by orders or a recipe, so it can't be deleted. Mark it unavailable instead.",
    });
  }
  console.error(fallback, error.message);
  res.status(500).json({ error: fallback });
}

// GET /api/menu/manage - every drink, including unavailable ones, with usage counts
router.get("/manage", requireRole("manager"), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ${fields}
       FROM menu m
       ${joins}
       ORDER BY m.category, m.item_name`
    );
    res.json({ items: (await withImageVersions(result.rows)).map(toMenuItem) });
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

// POST /api/menu { name, category, price, available? }
router.post("/", requireRole("manager"), async (req, res) => {
  let client;
  try {
    const { name, category, price, available = true } = readFields(req.body, { partial: false });
    client = await pool.connect();
    await client.query("BEGIN");
    await ensureUniqueName(client, name);
    const inserted = await client.query(
      `INSERT INTO menu (item_name, category, price, availability)
       VALUES ($1, $2, $3, $4)
       RETURNING menu_id`,
      [name, category, price, available]
    );
    const item = await findMenuItem(client, inserted.rows[0].menu_id);
    await client.query("COMMIT");
    res.status(201).json({ item });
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
    if (changes.name) await ensureUniqueName(client, changes.name, id);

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

    if (used.rows[0].in_use) {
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
