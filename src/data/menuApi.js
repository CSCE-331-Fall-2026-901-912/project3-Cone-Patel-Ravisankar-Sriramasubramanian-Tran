// Manager menu management backed by the PostgreSQL menu table.
// All of these require a manager login (the session cookie is sent with credentials).
import { apiJson } from "./api.js";

// GET /api/menu/manage - every drink, including unavailable ones
export async function fetchManagerMenu() {
  return (await apiJson("/api/menu/manage")).items;
}

// POST /api/menu { name, category, price, available }
/**
 * POST /api/menu. A complete recipe is saved as verified, so the drink can be
 * sold right away.
 * @returns {Promise<{ item: object, missing: string[] }>} The new drink, and
 *   what its recipe still needs (empty when complete).
 */
export async function createMenuItem({ name, category, price, available, recipe }) {
  const { item, missing = [] } = await apiJson("/api/menu", {
    method: "POST",
    body: JSON.stringify({ name, category, price, available, ...(recipe && { recipe }) }),
  });
  return { item, missing };
}

// GET /api/menu/:id/recipe - includes the untouched legacy recipe and editable
// size/customization entries when the recipe migration has been applied.
export async function fetchMenuRecipe(id) {
  return apiJson(`/api/menu/${id}/recipe`);
}

/**
 * GET /api/menu/recipe-defaults - the shop's standard sugar, ice and topping
 * amounts (empty when no drink has a complete, verified recipe yet).
 * @returns {Promise<object[]>} Customization mappings, as in a saved recipe.
 */
export async function fetchRecipeDefaults() {
  return (await apiJson("/api/menu/recipe-defaults")).customizations ?? [];
}

/**
 * PUT /api/menu/:id/recipe - explicit manager edits; legacy menu_inventory rows
 * remain unchanged. A complete recipe is saved as verified.
 * @returns {Promise<{ recipe: object, missing: string[] }>} The saved recipe,
 *   and what it still needs (empty when complete).
 */
export async function saveMenuRecipe(id, recipe) {
  const { recipe: saved, missing = [] } = await apiJson(`/api/menu/${id}/recipe`, {
    method: "PUT",
    body: JSON.stringify({ recipe }),
  });
  return { recipe: saved, missing };
}

export async function verifyMenuRecipe(id) {
  return (await apiJson(`/api/menu/${id}/recipe/verify`, { method: "POST" })).recipe;
}

export async function verifyAllMenuRecipes(confirmed) {
  return apiJson("/api/menu/recipes/verify-all", {
    method: "POST",
    body: JSON.stringify({ confirmed }),
  });
}

export async function fetchInventoryDeductionSettings() {
  return apiJson("/api/menu/inventory-deduction");
}

export async function setInventoryDeductionEnabled(enabled) {
  return apiJson("/api/menu/inventory-deduction", {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
  });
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
