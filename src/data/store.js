// Tiny localStorage store with change notifications, shared by every view.
// orders.js uses it as a cache of the database orders feed so all screens in
// this browser update together; inventory.js still keeps its data only here.
import { useEffect, useState } from "react";

/**
 * @param {string} key localStorage key.
 * @param {*} fallback Returned when the key is missing or unreadable.
 */
export function load(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

/** Saves JSON and notifies useLive subscribers in this tab and other tabs. */
export function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
  // Tell views in this tab; other tabs get the browser's "storage" event.
  window.dispatchEvent(new CustomEvent("store-changed", { detail: key }));
}

/**
 * React state that re-runs `getter` whenever any of the given storage keys
 * change, in this tab or another one.
 * @template T
 * @param {() => T} getter
 * @param {string[]} keys Keys to watch; read once on mount.
 * @returns {T}
 */
export function useLive(getter, keys) {
  const [value, setValue] = useState(getter);
  useEffect(() => {
    const refresh = () => setValue(getter());
    const onLocal = (e) => keys.includes(e.detail) && refresh();
    const onOtherTab = (e) => keys.includes(e.key) && refresh();
    window.addEventListener("store-changed", onLocal);
    window.addEventListener("storage", onOtherTab);
    return () => {
      window.removeEventListener("store-changed", onLocal);
      window.removeEventListener("storage", onOtherTab);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return value;
}

/** Formats dollars, e.g. 5.5 -> "$5.50". */
export const money = (n) => `$${n.toFixed(2)}`;
