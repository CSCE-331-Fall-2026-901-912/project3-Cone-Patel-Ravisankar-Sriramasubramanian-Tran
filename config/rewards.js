// Shared rewards policy. Discounts are stored in integer cents.
export const POINTS_PER_DOLLAR = 10;
export const REWARD_TIERS = Object.freeze([
  Object.freeze({ points: 100, discountCents: 100 }),
  Object.freeze({ points: 300, discountCents: 300 }),
  Object.freeze({ points: 500, discountCents: 500 }),
]);
export const MAX_REWARD_DISCOUNT = Math.max(...REWARD_TIERS.map(tier => tier.discountCents)) / 100;

// Shared cup designer eligibility and validation limits.
export const UNLOCK_POINTS = 200;
export const MAX_STICKERS = 10;
export const MAX_TEXT_LENGTH = 16;
export const TEXT_PATTERN = /^[\p{L}\p{N} !?.,'&+-]*$/u;
