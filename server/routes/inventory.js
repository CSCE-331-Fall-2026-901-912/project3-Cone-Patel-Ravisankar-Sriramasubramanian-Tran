import { requireRole } from "../middleware/authorize.js";
import { Router } from "express";
import { pool } from "../db.js";

/**
 * Inventory API (`/api/inventory`), backed by the inventory table.
 * Reads are open to any employee role; creating and editing need a manager.
 * Responses use the database column names (item_name, quantity_on_hand, ...).
 */
const router = Router();

const fields = `
  inventory_id,
  item_name,
  item_type,
  quantity_on_hand,
  unit,
  minimum_quantity
`;

function validId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0;
}

/**
 * A non-negative amount with at most two decimals, given as a number or string.
 * @param {unknown} value
 * @returns {boolean}
 */
function validQuantity(value) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    value !== "" &&
    value !== null &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0 &&
    /^\d+(\.\d{1,2})?$/.test(String(value))
  );
}

/**
 * Checks a create/update body. minimum_quantity is optional (null means "no alert").
 * @param {object} body Request body with item_name, item_type, quantity_on_hand, unit, minimum_quantity.
 * @returns {boolean}
 */
function validateItem(body) {
  const { item_name, item_type, quantity_on_hand, unit, minimum_quantity } = body;

  if (
    typeof item_name !== "string" || !item_name.trim() ||
    typeof item_type !== "string" || !item_type.trim() ||
    typeof unit !== "string" || !unit.trim() ||
    !validQuantity(quantity_on_hand) ||
    (minimum_quantity != null && !validQuantity(minimum_quantity))
  ) {
    return false;
  }

  return true;
}

// GET /api/inventory -> { items }
router.get("/", requireRole("manager", "cashier", "kitchen"), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT ${fields}
      FROM inventory
      ORDER BY inventory_id
    `);

    res.json({ items: result.rows });
  } catch (error) {
    console.error("Failed to fetch inventory:", error.message);
    res.status(500).json({ error: "Unable to retrieve inventory" });
  }
});

// GET /api/inventory/low-stock -> { items } below their minimum quantity
router.get("/low-stock", requireRole("manager", "cashier", "kitchen"), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT ${fields}
      FROM inventory
      WHERE quantity_on_hand <= 0
         OR (minimum_quantity IS NOT NULL AND quantity_on_hand <= minimum_quantity)
      ORDER BY inventory_id
    `);

    res.json({ items: result.rows });
  } catch (error) {
    console.error("Failed to fetch low-stock inventory:", error.message);
    res.status(500).json({ error: "Unable to retrieve low-stock inventory" });
  }
});

// GET /api/inventory/:id -> { item }, 404 if it doesn't exist
router.get("/:id", requireRole("manager", "cashier", "kitchen"), async (req, res) => {
  if (!validId(req.params.id)) {
    return res.status(400).json({ error: "Invalid inventory ID" });
  }

  try {
    const result = await pool.query(
      `SELECT ${fields} FROM inventory WHERE inventory_id = $1`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Inventory item not found" });
    }

    res.json({ item: result.rows[0] });
  } catch (error) {
    console.error("Failed to fetch inventory item:", error.message);
    res.status(500).json({ error: "Unable to retrieve inventory item" });
  }
});

// POST /api/inventory (manager) -> 201 { item }
router.post("/", requireRole("manager"), async (req, res) => {
  if (!validateItem(req.body)) {
    return res.status(400).json({ error: "Invalid inventory item data" });
  }

  const { item_name, item_type, quantity_on_hand, unit, minimum_quantity } = req.body;

  try {
    const result = await pool.query(
      `INSERT INTO inventory
        (item_name, item_type, quantity_on_hand, unit, minimum_quantity)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${fields}`,
      [
        item_name.trim(),
        item_type.trim(),
        quantity_on_hand,
        unit.trim(),
        minimum_quantity ?? null
      ]
    );

    res.status(201).json({ item: result.rows[0] });
  } catch (error) {
    console.error("Failed to create inventory item:", error.message);
    res.status(500).json({ error: "Unable to create inventory item" });
  }
});

// PUT /api/inventory/:id (manager) replaces every field -> { item }
router.put("/:id", requireRole("manager"), async (req, res) => {
  if (!validId(req.params.id)) {
    return res.status(400).json({ error: "Invalid inventory ID" });
  }

  if (!validateItem(req.body)) {
    return res.status(400).json({ error: "Invalid inventory item data" });
  }

  const { item_name, item_type, quantity_on_hand, unit, minimum_quantity } = req.body;

  try {
    const result = await pool.query(
      `UPDATE inventory
       SET item_name = $1,
           item_type = $2,
           quantity_on_hand = $3,
           unit = $4,
           minimum_quantity = $5
       WHERE inventory_id = $6
       RETURNING ${fields}`,
      [
        item_name.trim(),
        item_type.trim(),
        quantity_on_hand,
        unit.trim(),
        minimum_quantity ?? null,
        req.params.id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Inventory item not found" });
    }

    res.json({ item: result.rows[0] });
  } catch (error) {
    console.error("Failed to update inventory item:", error.message);
    res.status(500).json({ error: "Unable to update inventory item" });
  }
});

// Update just the stock quantity, or atomically increment it for a restock.
router.patch("/:id/quantity", requireRole("manager"), async (req, res) => {
  const { quantity, amount } = req.body || {};
  const restock = amount !== undefined;
  if (!validId(req.params.id) || (restock
    ? quantity !== undefined || !Number.isSafeInteger(amount) || amount <= 0
    : !validQuantity(quantity))) {
    return res.status(400).json({ error: "Invalid inventory quantity" });
  }
  try {
    const result = await pool.query(restock
      ? `UPDATE inventory SET quantity_on_hand = quantity_on_hand + $1
         WHERE inventory_id = $2 RETURNING ${fields}, quantity_on_hand - $1 AS previous_quantity`
      : `UPDATE inventory SET quantity_on_hand = $1
         WHERE inventory_id = $2 RETURNING ${fields}`,
      [restock ? amount : quantity, req.params.id]);
    if (!result.rows.length) return res.status(404).json({ error: "Inventory item not found" });
    const { previous_quantity, ...item } = result.rows[0];
    res.json({ item, previousQuantity: previous_quantity });
  } catch (error) {
    console.error("Failed to update stock:", error.message);
    res.status(500).json({ error: "Unable to update stock" });
  }
});

// Update the reorder threshold without changing current stock.
router.patch("/:id/minimum", requireRole("manager"), async (req, res) => {
  const { minimum_quantity: minimum } = req.body || {};
  if (!validId(req.params.id) || (minimum !== null && !validQuantity(minimum))) {
    return res.status(400).json({ error: "Minimum quantity must be blank or a non-negative amount" });
  }
  try {
    const result = await pool.query(
      `UPDATE inventory SET minimum_quantity = $1
       WHERE inventory_id = $2 RETURNING ${fields}`,
      [minimum, req.params.id]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Inventory item not found" });
    res.json({ item: result.rows[0] });
  } catch (error) {
    console.error("Failed to update reorder threshold:", error.message);
    res.status(500).json({ error: "Unable to update reorder threshold" });
  }
});

export default router;
