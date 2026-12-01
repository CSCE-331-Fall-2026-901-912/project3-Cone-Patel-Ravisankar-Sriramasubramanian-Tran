// Cup / sticker designs for rewards customers (Customer Kiosk).
// A customer unlocks the designer after earning UNLOCK_POINTS in total. Points
// taken back by refunds don't count, and redeeming points for discounts doesn't
// lock it again. The server is the only place designs are checked.
import { readFileSync } from "node:fs";
import { pool } from "../db.js";
import { RewardsError } from "./rewardsMath.js";

export const UNLOCK_POINTS = 200;

// The options the designer offers. src/data/cupDesigns.js has the same lists
// for the kiosk; keep the two in sync.
export const CUP_COLORS = ["cream", "blush", "matcha", "taro", "sky", "brown", "black"];
export const LID_COLORS = ["clear", "brown", "pink", "white", "black"];
export const STRAW_COLORS = ["pink", "brown", "green", "purple", "blue", "black"];
export const PATTERNS = ["none", "dots", "stripes", "checks"];
export const TEXT_COLORS = ["brown", "white", "pink", "black"];
export const STICKERS = ["heart", "star", "pearl", "flower", "sparkle", "cat", "moon", "music", "sun", "leaf"];

export const MAX_STICKERS = 10;
export const MAX_TEXT_LENGTH = 16;
// Letters, numbers, spaces and simple punctuation; the kitchen prints this.
const TEXT_PATTERN = /^[\p{L}\p{N} !?.,'&+-]*$/u;

const createTablesSql = readFileSync(new URL("../sql/cup_designs.sql", import.meta.url), "utf8");

export const DEFAULT_DESIGN = Object.freeze({
  cupColor: "cream",
  lidColor: "clear",
  strawColor: "pink",
  pattern: "none",
  stickers: Object.freeze([]),
  text: "",
  textColor: "brown",
});

function invalid(message) {
  return new RewardsError(message, 400, "invalid_design");
}

function pick(value, allowed, field) {
  if (!allowed.includes(value)) throw invalid(`Choose a valid ${field}`);
  return value;
}

function number(value, min, max, field) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw invalid(`Invalid sticker ${field}`);
  }
  return Math.round(value * 100) / 100;
}

/**
 * Checks a design from the kiosk and returns a clean copy with only known fields.
 * @param {unknown} design
 * @returns {{ cupColor: string, lidColor: string, strawColor: string, pattern: string,
 *   stickers: { type: string, x: number, y: number, size: number, rotation: number }[],
 *   text: string, textColor: string }}
 * @throws {RewardsError} 400 invalid_design when anything is missing or not allowed.
 */
export function validateDesign(design) {
  if (!design || typeof design !== "object" || Array.isArray(design)) throw invalid("Invalid design");

  const stickers = design.stickers ?? [];
  if (!Array.isArray(stickers) || stickers.length > MAX_STICKERS) {
    throw invalid(`Use up to ${MAX_STICKERS} stickers`);
  }

  const text = typeof design.text === "string" ? design.text.trim().replace(/\s+/g, " ") : "";
  if ([...text].length > MAX_TEXT_LENGTH) throw invalid(`Keep the cup text to ${MAX_TEXT_LENGTH} characters`);
  if (!TEXT_PATTERN.test(text)) throw invalid("Use only letters, numbers and simple punctuation in the cup text");

  return {
    cupColor: pick(design.cupColor, CUP_COLORS, "cup color"),
    lidColor: pick(design.lidColor, LID_COLORS, "lid color"),
    strawColor: pick(design.strawColor, STRAW_COLORS, "straw color"),
    pattern: pick(design.pattern, PATTERNS, "pattern"),
    stickers: stickers.map((sticker) => {
      if (!sticker || typeof sticker !== "object") throw invalid("Invalid sticker");
      return {
        type: pick(sticker.type, STICKERS, "sticker"),
        // Position is a percentage of the cup's printable area.
        x: number(sticker.x, 0, 100, "position"),
        y: number(sticker.y, 0, 100, "position"),
        size: number(sticker.size, 0.5, 2, "size"),
        rotation: number(sticker.rotation, -180, 180, "rotation"),
      };
    }),
    text,
    textColor: pick(design.textColor ?? DEFAULT_DESIGN.textColor, TEXT_COLORS, "text color"),
  };
}

/** Creates the cup design tables if they don't exist (run on server startup). */
export async function ensureCupDesignTables(client = pool) {
  await client.query(createTablesSql);
}

/**
 * Total points the customer has earned, minus points taken back by refunds.
 * Redeeming points for discounts doesn't lower it.
 * @returns {Promise<number>}
 */
export async function lifetimePoints(client, customerId) {
  const result = await client.query(
    `SELECT COALESCE(SUM(points), 0) AS total
     FROM rewards_transaction
     WHERE customer_id = $1 AND type IN ('earn', 'earn_reversal')`,
    [customerId]
  );
  return Math.max(0, Number(result.rows[0].total));
}

/**
 * Unlock progress plus the customer's saved design (null if they haven't saved one).
 * @returns {Promise<{ unlocked: boolean, lifetimePoints: number, unlockPoints: number,
 *   pointsToUnlock: number, design: object|null }>}
 */
export async function loadCupDesign(client, customerId) {
  const earned = await lifetimePoints(client, customerId);
  const saved = await client.query(
    "SELECT design FROM rewards_cup_design WHERE customer_id = $1",
    [customerId]
  );
  return {
    unlocked: earned >= UNLOCK_POINTS,
    lifetimePoints: earned,
    unlockPoints: UNLOCK_POINTS,
    pointsToUnlock: Math.max(0, UNLOCK_POINTS - earned),
    design: saved.rows[0]?.design ?? null,
  };
}

/**
 * Saves the customer's design.
 * @returns {Promise<object>} The cleaned design that was saved.
 * @throws {RewardsError} 403 cup_design_locked before the customer reaches UNLOCK_POINTS,
 *   or 400 invalid_design.
 */
export async function saveCupDesign(client, customerId, design) {
  const clean = validateDesign(design);
  if ((await lifetimePoints(client, customerId)) < UNLOCK_POINTS) {
    throw new RewardsError(
      `Earn ${UNLOCK_POINTS} points to unlock cup designs`, 403, "cup_design_locked"
    );
  }
  await client.query(
    `INSERT INTO rewards_cup_design (customer_id, design, updated_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP)
     ON CONFLICT (customer_id) DO UPDATE SET design = EXCLUDED.design, updated_at = EXCLUDED.updated_at`,
    [customerId, JSON.stringify(clean)]
  );
  return clean;
}

/* ---------- Orders (called from routes/pos.js) ---------- */

/**
 * Puts a copy of the customer's saved design on each line of a new kiosk order,
 * so the kitchen ticket and receipt keep showing it even if the customer later
 * changes their design. Runs inside the checkout transaction behind a savepoint:
 * if anything here fails the order still goes through, just without the cup.
 * @param {import("pg").PoolClient} client In the checkout transaction.
 * @param {number} customerId
 * @param {number[]} orderIds The new orders (one per cart line).
 * @returns {Promise<object|null>} The design used, or null when the customer
 *   hasn't unlocked or saved one (or it couldn't be stored).
 */
export async function attachCupDesignToOrders(client, customerId, orderIds) {
  if (orderIds.length === 0) return null;
  await client.query("SAVEPOINT cup_design");
  try {
    const { unlocked, design } = await loadCupDesign(client, customerId);
    if (!unlocked || !design) {
      await client.query("RELEASE SAVEPOINT cup_design");
      return null;
    }
    await client.query(
      `INSERT INTO rewards_order_cup_design (order_id, customer_id, design)
       SELECT order_id, $2, $3::jsonb FROM unnest($1::int[]) AS order_id`,
      [orderIds, customerId, JSON.stringify(design)]
    );
    await client.query("RELEASE SAVEPOINT cup_design");
    return design;
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT cup_design");
    console.error("Could not add the cup design to the order:", error.message);
    return null;
  }
}

/**
 * Cup designs on the given orders, for the order feed (kitchen tickets).
 * @param {number[]} orderIds
 * @returns {Promise<Map<number, object>>} order_id -> design
 */
export async function getCupDesignsForOrders(orderIds) {
  if (orderIds.length === 0) return new Map();
  const result = await pool.query(
    "SELECT order_id, design FROM rewards_order_cup_design WHERE order_id = ANY($1::int[])",
    [orderIds]
  );
  return new Map(result.rows.map((row) => [Number(row.order_id), row.design]));
}
