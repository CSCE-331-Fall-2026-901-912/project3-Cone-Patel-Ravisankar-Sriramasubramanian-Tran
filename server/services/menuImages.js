// Drink photos that managers upload for menu items (SCRUM-112).
// Photos live in the menu_image table (see server/sql/menu_images.sql). The
// kiosk loads them from GET /api/menu/:id/image?v=<version>; the version
// changes whenever the photo does, so browsers never show an old copy.
import { readFileSync } from "node:fs";
import { pool } from "../db.js";

// The Manager Dashboard shrinks photos to 512x512 before uploading (about
// 50 KB), so this only stops very large files sent some other way.
export const MAX_IMAGE_BYTES = 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

const createTableSql = readFileSync(new URL("../sql/menu_images.sql", import.meta.url), "utf8");

/** Error with an HTTP status, for the routes to send back. */
export class MenuImageError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Works out the image type from the file's first bytes, so a file can't claim
 * to be an image just by its name or Content-Type.
 * @param {Buffer} bytes
 * @returns {"image/png"|"image/jpeg"|"image/webp"|null}
 */
export function detectImageType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

/**
 * Checks an uploaded photo.
 * @param {Buffer} bytes
 * @returns {string} Its content type.
 * @throws {MenuImageError} 400 or 413 with a message for the manager.
 */
export function validateImage(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new MenuImageError(400, "Choose a photo to upload");
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new MenuImageError(413, "Photos must be under 1 MB");
  }
  const type = detectImageType(bytes);
  if (!type) throw new MenuImageError(400, "Photos must be PNG, JPEG or WebP images");
  return type;
}

/** The version number used in photo links: when it was last changed, in ms. */
export function imageVersion(updatedAt) {
  return new Date(updatedAt).getTime();
}

/** Creates the menu_image table if it doesn't exist. */
export async function ensureMenuImageTable(client = pool) {
  await client.query(createTableSql);
}

/**
 * Saves (or replaces) a drink's photo.
 * @returns {Promise<number>} The new version.
 * @throws {MenuImageError} 404 if the drink doesn't exist, or a validation error.
 */
export async function saveMenuImage(client, menuId, bytes) {
  const contentType = validateImage(bytes);
  const exists = await client.query("SELECT 1 FROM menu WHERE menu_id = $1", [menuId]);
  if (!exists.rowCount) throw new MenuImageError(404, "Menu item not found");
  const result = await client.query(
    `INSERT INTO menu_image (menu_id, image, content_type, updated_at)
     VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
     ON CONFLICT (menu_id) DO UPDATE
       SET image = EXCLUDED.image, content_type = EXCLUDED.content_type, updated_at = CURRENT_TIMESTAMP
     RETURNING updated_at`,
    [menuId, bytes, contentType]
  );
  return imageVersion(result.rows[0].updated_at);
}

/**
 * Removes a drink's photo (the kiosk goes back to the built-in photo or placeholder).
 * @returns {Promise<boolean>} Whether there was a photo to remove.
 */
export async function deleteMenuImage(client, menuId) {
  const result = await client.query("DELETE FROM menu_image WHERE menu_id = $1", [menuId]);
  return result.rowCount > 0;
}

/**
 * @returns {Promise<{ image: Buffer, contentType: string, version: number }|null>}
 */
export async function loadMenuImage(client, menuId) {
  const result = await client.query(
    "SELECT image, content_type, updated_at FROM menu_image WHERE menu_id = $1",
    [menuId]
  );
  if (!result.rowCount) return null;
  const row = result.rows[0];
  return { image: row.image, contentType: row.content_type, version: imageVersion(row.updated_at) };
}

/**
 * Photo versions for every drink that has an uploaded photo.
 * @returns {Promise<Map<number, number>>} menu_id -> version
 */
export async function getImageVersions(client = pool) {
  const result = await client.query("SELECT menu_id, updated_at FROM menu_image");
  return new Map(result.rows.map((row) => [Number(row.menu_id), imageVersion(row.updated_at)]));
}

/**
 * Adds image_version (or null) to menu rows. If the photo table can't be read,
 * the menu still loads, just without uploaded photos.
 * @param {{ menu_id: number }[]} rows
 */
export async function withImageVersions(rows, client = pool) {
  const versions = await getImageVersions(client).catch((error) => {
    console.error("Could not load menu photo versions:", error.message);
    return new Map();
  });
  return rows.map((row) => ({ ...row, image_version: versions.get(Number(row.menu_id)) ?? null }));
}
