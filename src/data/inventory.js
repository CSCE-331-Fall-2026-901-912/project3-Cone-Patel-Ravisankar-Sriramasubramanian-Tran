// Inventory quantities come from PostgreSQL; restock history remains browser-local.
import { apiJson } from "./api.js";
import { byName } from "./menu.js";
import { load, save } from "./store.js";

const HISTORY_KEY = "pos_inventory_db_restock_history";
export const RESTOCK_HISTORY_KEYS = [HISTORY_KEY];

function mapItem(item) {
  return {
    id: Number(item.inventory_id), name: item.item_name, type: item.item_type,
    unit: item.unit, quantity: Number(item.quantity_on_hand),
    minimum: item.minimum_quantity == null ? null : Number(item.minimum_quantity),
  };
}

export async function getInventory(signal) {
  const data = await apiJson("/api/inventory", { signal });
  return data.items.map(mapItem).sort(byName); // A to Z (tables and ingredient dropdowns)
}

export function isLowStock(item) {
  return isOutOfStock(item) || (item.minimum != null && item.quantity <= item.minimum);
}

export function isOutOfStock(item) {
  return item.quantity <= 0;
}

export function inventoryStatus(item) {
  if (isOutOfStock(item)) return "Out of Stock";
  if (isLowStock(item)) return "Low Stock";
  return "In Stock";
}

export async function addInventoryItem({ name, type, unit, quantity, minimum }) {
  const data = await apiJson("/api/inventory", {
    method: "POST",
    body: JSON.stringify({ item_name: name, item_type: type, unit,
      quantity_on_hand: quantity, minimum_quantity: minimum }),
  });
  return mapItem(data.item);
}

export async function updateInventoryItem(id, quantity) {
  const data = await apiJson(`/api/inventory/${id}/quantity`, {
    method: "PATCH", body: JSON.stringify({ quantity }),
  });
  return mapItem(data.item);
}

export async function updateInventoryMinimum(id, minimum) {
  const data = await apiJson(`/api/inventory/${id}/minimum`, {
    method: "PATCH",
    body: JSON.stringify({ minimum_quantity: minimum }),
  });
  return mapItem(data.item);
}

export function getRestockHistory() {
  const history = load(HISTORY_KEY, []);
  return Array.isArray(history) ? history : [];
}

export async function restockInventoryItem(itemId, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("Restock quantity must be a positive whole number.");
  }
  const data = await apiJson(`/api/inventory/${itemId}/quantity`, {
    method: "PATCH", body: JSON.stringify({ amount }),
  });
  const item = mapItem(data.item);
  const entry = {
    id: typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    itemId: item.id, itemName: item.name, unit: item.unit, amount,
    previousQuantity: Number(data.previousQuantity), newQuantity: item.quantity,
    restockedAt: new Date().toISOString(),
  };
  let warning = "";
  try {
    save(HISTORY_KEY, [entry, ...getRestockHistory()]);
  } catch {
    warning = "Stock was updated, but browser restock history could not be saved.";
  }
  return { item, warning };
}
