// Manager menu management backed by the PostgreSQL menu table.
// All of these require a manager login (the session cookie is sent with credentials).
import { apiJson } from "./api.js";

// GET /api/menu/manage - every drink, including unavailable ones
export async function fetchManagerMenu() {
  return (await apiJson("/api/menu/manage")).items;
}

// POST /api/menu { name, category, price, available }
export async function createMenuItem({ name, category, price, available }) {
  return (await apiJson("/api/menu", {
    method: "POST",
    body: JSON.stringify({ name, category, price, available }),
  })).item;
}

// PATCH /api/menu/:id { name?, category?, price?, available? }
export async function saveMenuItem(id, changes) {
  return (await apiJson(`/api/menu/${id}`, { method: "PATCH", body: JSON.stringify(changes) })).item;
}

// DELETE /api/menu/:id - returns { deleted: true } or { deleted: false, item }
// (drinks with orders or a recipe are marked unavailable instead of deleted)
export async function removeMenuItem(id) {
  return apiJson(`/api/menu/${id}`, { method: "DELETE" });
}
