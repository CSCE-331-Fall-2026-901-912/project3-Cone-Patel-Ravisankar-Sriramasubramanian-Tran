// Shared helpers for talking to the Express backend.
import { byName } from "./menu.js";

export const API_URL = import.meta.env?.VITE_API_URL || "http://localhost:3001";

/**
 * JSON request to the backend with the session cookie included.
 * Passing `options.headers` replaces the default JSON Content-Type header.
 * @param {string} path e.g. "/api/menu".
 * @param {RequestInit} [options]
 * @returns {Promise<any>} The parsed JSON body.
 * @throws {Error} With the server's `error` message on a non-2xx response.
 */
export async function apiJson(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

/**
 * @typedef {object} MenuItem
 * @property {number} id menu_id
 * @property {string} name
 * @property {string} category
 * @property {number} price Base price in dollars.
 * @property {boolean} active Available to order.
 * @property {number|null} imageVersion Set when a manager uploaded a photo.
 * @property {boolean} imageHidden The manager removed the built-in photo.
 */

/**
 * GET /api/menu, available drinks only, in the shape the UI uses, A to Z by name.
 * @param {AbortSignal} [signal]
 * @returns {Promise<MenuItem[]>}
 */
export async function fetchMenu(signal) {
  const data = await apiJson("/api/menu", { signal });
  return data.items
    .filter((item) => item.availability)
    .map((item) => ({
      id: item.menu_id,
      name: item.item_name,
      category: item.category,
      price: Number(item.price),
      active: item.availability,
      imageVersion: item.image_version ?? null,
      imageHidden: item.image_hidden === true,
    }))
    .sort(byName);
}

/**
 * GET /api/shifts/employees (every employee, including inactive ones).
 * @returns {Promise<{ id: number, name: string, role: string }[]>}
 */
export async function fetchEmployees() {
  const data = await apiJson("/api/shifts/employees");
  return data.employees.map((e) => ({ id: e.employee_id, name: e.employee_name, role: e.role }));
}

/**
 * GET /api/menu/popular, the best-selling drinks for the kiosk front page.
 * Failing quietly is fine: the front page just shows staff picks without it.
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ id: number, sold: number }[]>}
 */
export async function fetchPopularDrinks(signal) {
  const data = await apiJson("/api/menu/popular", { signal });
  return Array.isArray(data.items) ? data.items : [];
}
