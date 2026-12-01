// Cup / sticker designer options for rewards customers (Customer Kiosk).
// server/services/cupDesigns.js checks designs against the same lists; keep
// the two in sync. The server decides whether the designer is unlocked.

import { request } from "./rewards.js";

export const UNLOCK_POINTS = 200;
export const MAX_STICKERS = 10;
export const MAX_TEXT_LENGTH = 16;
// Letters, numbers, spaces and simple punctuation (same rule as the server).
export const TEXT_PATTERN = /^[\p{L}\p{N} !?.,'&+-]*$/u;

export const CUP_COLORS = [
  { value: "cream", label: "Cream", hex: "#FFF8EE" },
  { value: "blush", label: "Blush", hex: "#F8D7DA" },
  { value: "matcha", label: "Matcha", hex: "#CFE3B8" },
  { value: "taro", label: "Taro", hex: "#D9C6EA" },
  { value: "sky", label: "Sky", hex: "#CFE6F5" },
  { value: "brown", label: "Brown sugar", hex: "#C89F7A" },
  { value: "black", label: "Black", hex: "#3A2E2A" },
];

export const LID_COLORS = [
  { value: "clear", label: "Clear", hex: "#FFFFFF" },
  { value: "brown", label: "Brown", hex: "#98634B" },
  { value: "pink", label: "Pink", hex: "#F2A7B5" },
  { value: "white", label: "White", hex: "#FAFAFA" },
  { value: "black", label: "Black", hex: "#2B2421" },
];

export const STRAW_COLORS = [
  { value: "pink", label: "Pink", hex: "#F48FB1" },
  { value: "brown", label: "Brown", hex: "#8B5A3C" },
  { value: "green", label: "Green", hex: "#7FB77E" },
  { value: "purple", label: "Purple", hex: "#9C7BD1" },
  { value: "blue", label: "Blue", hex: "#6FA8DC" },
  { value: "black", label: "Black", hex: "#2B2421" },
];

export const PATTERNS = [
  { value: "none", label: "Plain" },
  { value: "dots", label: "Dots" },
  { value: "stripes", label: "Stripes" },
  { value: "checks", label: "Checks" },
];

export const TEXT_COLORS = [
  { value: "brown", label: "Brown", hex: "#58392F" },
  { value: "white", label: "White", hex: "#FFFFFF" },
  { value: "pink", label: "Pink", hex: "#D6587A" },
  { value: "black", label: "Black", hex: "#222222" },
];

export const STICKERS = [
  { value: "heart", label: "Heart" },
  { value: "star", label: "Star" },
  { value: "pearl", label: "Boba pearl" },
  { value: "flower", label: "Flower" },
  { value: "sparkle", label: "Sparkle" },
  { value: "cat", label: "Cat" },
  { value: "moon", label: "Moon" },
  { value: "music", label: "Music note" },
  { value: "sun", label: "Sun" },
  { value: "leaf", label: "Leaf" },
];

export const DEFAULT_DESIGN = {
  cupColor: "cream",
  lidColor: "clear",
  strawColor: "pink",
  pattern: "none",
  stickers: [],
  text: "",
  textColor: "brown",
};

/** Hex color for a value from one of the lists above (first entry if unknown). */
export function colorOf(list, value) {
  return (list.find((option) => option.value === value) ?? list[0]).hex;
}

/** Label for a value from one of the lists above. */
export function labelOf(list, value) {
  return list.find((option) => option.value === value)?.label ?? value;
}

/** True for dark cup colors, where patterns and outlines should be light. */
export function isDarkCup(cupColor) {
  return cupColor === "black" || cupColor === "brown";
}

// GET /api/rewards/cup-design (rewards bearer token)
//   -> { unlocked, lifetimePoints, unlockPoints, pointsToUnlock, design | null }
export function fetchCupDesign(token) {
  return request("/cup-design", { token });
}

// PUT /api/rewards/cup-design { design } -> { design } (the cleaned design the server saved)
export function saveCupDesign(token, design) {
  return request("/cup-design", { method: "PUT", body: { design }, token });
}
