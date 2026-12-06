// Drink photo uploads from the Manager Dashboard (SCRUM-112).
// Photos are shrunk in the browser to a 512x512 JPEG (about 50 KB) before
// uploading, so a large phone photo still uploads quickly and fits the kiosk's
// square drink cards. The server checks the file again.
import { API_URL } from "./api.js";

export const PHOTO_SIZE = 512;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024; // what the browser will try to open

/** Opens an image file, using createImageBitmap when the browser has it. */
async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      // fall through to <img>, which opens a few more formats in some browsers
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Crops a photo to a centered square and shrinks it to PHOTO_SIZE.
 * @param {File} file The image the manager picked.
 * @returns {Promise<Blob>} A JPEG ready to upload.
 * @throws {Error} With a message for the manager.
 */
export async function preparePhoto(file) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Choose an image file (PNG, JPEG or WebP).");
  if (file.size > MAX_SOURCE_BYTES) throw new Error("That photo is too large. Choose one under 20 MB.");

  let image;
  try {
    image = await decode(file);
  } catch {
    throw new Error("Couldn't open that photo. Try a PNG, JPEG or WebP image.");
  }
  const width = image.width;
  const height = image.height;
  const side = Math.min(width, height);

  const canvas = document.createElement("canvas");
  canvas.width = PHOTO_SIZE;
  canvas.height = PHOTO_SIZE;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // transparent PNGs get a white background, not black
  ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  image.close?.();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("Couldn't prepare that photo. Try another one.");
  return blob;
}

async function send(path, options) {
  const response = await fetch(`${API_URL}${path}`, { credentials: "include", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

/** PUT /api/menu/:id/image -> the new photo version. Manager only. */
export async function uploadMenuPhoto(id, blob) {
  const data = await send(`/api/menu/${id}/image`, {
    method: "PUT",
    headers: { "Content-Type": blob.type || "image/jpeg" },
    body: blob,
  });
  return data.imageVersion;
}

/** DELETE /api/menu/:id/image. Manager only. */
export async function removeMenuPhoto(id) {
  await send(`/api/menu/${id}/image`, { method: "DELETE" });
}

/** PUT /api/menu/:id/built-in-image: hides (true) or brings back (false) the built-in photo. Manager only. */
export async function setBuiltInPhotoHidden(id, hidden) {
  await send(`/api/menu/${id}/built-in-image`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hidden }),
  });
}
