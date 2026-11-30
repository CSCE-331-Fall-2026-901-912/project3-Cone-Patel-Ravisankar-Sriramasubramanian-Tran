// Customer rewards math. Amounts are integer cents; 1 reward point = 1 cent off.
// The server is the only place points and discounts are decided.

export const POINTS_PER_DOLLAR = 10;

export const REWARD_TIERS = Object.freeze([
  Object.freeze({ points: 100, discountCents: 100 }),
  Object.freeze({ points: 300, discountCents: 300 }),
  Object.freeze({ points: 500, discountCents: 500 }),
]);

/** An error with the HTTP status and machine-readable code the API should send. */
export class RewardsError extends Error {
  constructor(message, status = 400, code = "rewards_error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * @param {number} points
 * @returns {{ points: number, discountCents: number } | null} null if it isn't a reward tier.
 */
export function findTier(points) {
  return REWARD_TIERS.find((tier) => tier.points === points) ?? null;
}

/**
 * 10 points per dollar, rounded down to whole points: $6.75 -> 67 points.
 * @param {number} cents
 * @returns {number}
 */
export function pointsForCents(cents) {
  return Math.floor((cents * POINTS_PER_DOLLAR) / 100);
}

/**
 * Splits a whole number across weights in proportion (largest remainder), so
 * the parts always add up exactly to `total`.
 * @param {number} total Whole number to split (e.g. cents or points).
 * @param {number[]} weights
 * @param {number[]} [caps] Maximum for each entry.
 * @returns {number[]} One whole number per weight.
 * @throws {Error} If the caps leave no room for the total.
 */
export function allocate(total, weights, caps = weights.map(() => Infinity)) {
  const result = weights.map(() => 0);
  let remaining = total;

  while (remaining > 0) {
    const open = weights
      .map((weight, i) => i)
      .filter((i) => weights[i] > 0 && result[i] < caps[i]);
    if (open.length === 0) throw new Error("Unable to allocate amount");

    const weightSum = open.reduce((sum, i) => sum + weights[i], 0);
    const fractions = [];
    let given = 0;
    for (const i of open) {
      const exact = (remaining * weights[i]) / weightSum;
      const share = Math.min(Math.floor(exact), caps[i] - result[i]);
      result[i] += share;
      given += share;
      fractions.push({ i, fraction: exact - Math.floor(exact) });
    }
    remaining -= given;

    fractions.sort((a, b) => b.fraction - a.fraction || a.i - b.i);
    for (const { i } of fractions) {
      if (remaining === 0) break;
      if (result[i] < caps[i]) {
        result[i] += 1;
        remaining -= 1;
        given += 1;
      }
    }
    if (given === 0) throw new Error("Unable to allocate amount");
  }
  return result;
}

/**
 * Which rewards a customer could use on an order with this subtotal. A reward
 * must be smaller than the subtotal, so every order still costs something.
 * @param {number} balance Points.
 * @param {number} [subtotalCents]
 * @returns {{ points: number, discount: number, enoughPoints: boolean, fitsOrder: boolean }[]}
 */
export function rewardOptions(balance, subtotalCents = Infinity) {
  return REWARD_TIERS.map((tier) => ({
    points: tier.points,
    discount: tier.discountCents / 100,
    enoughPoints: balance >= tier.points,
    fitsOrder: tier.discountCents < subtotalCents,
  }));
}

/**
 * @typedef {object} RewardProgress
 * @property {number|null} nextPoints Next tier, or null once every tier is reachable.
 * @property {number|null} nextDiscount Dollars.
 * @property {number} pointsToNext
 * @property {number} fraction 0..1, how full the boba cup is.
 * @property {number} bestDiscount Largest reward (dollars) the balance already covers.
 */

/**
 * Progress toward the next reward, for the boba cup.
 * @param {number} balance
 * @returns {RewardProgress}
 */
export function rewardProgress(balance) {
  const next = REWARD_TIERS.find((tier) => tier.points > balance) ?? null;
  if (!next) {
    const top = REWARD_TIERS[REWARD_TIERS.length - 1];
    return { nextPoints: null, nextDiscount: null, pointsToNext: 0, fraction: 1, bestDiscount: top.discountCents / 100 };
  }
  const best = [...REWARD_TIERS].reverse().find((tier) => tier.points <= balance) ?? null;
  return {
    nextPoints: next.points,
    nextDiscount: next.discountCents / 100,
    pointsToNext: next.points - balance,
    fraction: Math.max(0, Math.min(1, balance / next.points)),
    bestDiscount: best ? best.discountCents / 100 : 0,
  };
}

/**
 * @typedef {object} RewardsPlan
 * @property {number} subtotalCents
 * @property {number} discountCents
 * @property {number} pointsEarned
 * @property {number} pointsRedeemed
 * @property {{ subtotalCents: number, discountCents: number, pointsEarned: number,
 *   pointsRedeemed: number }[]} lines Per cart line, in cart order.
 */

/**
 * Decides the discount and points for a signed-in checkout. Each cart line is
 * stored as its own order row, so the discount and points are split across
 * lines; that lets a refund of one line reverse exactly its share.
 * @param {number[]} lineSubtotals Each cart line's pre-tax price in cents.
 * @param {number} redeemPoints 0 or a reward tier.
 * @param {number} balance The customer's current points.
 * @returns {RewardsPlan}
 * @throws {RewardsError} Invalid tier, not enough points, or a reward that isn't
 *   smaller than the subtotal.
 */
export function planRewards(lineSubtotals, redeemPoints, balance) {
  if (!Array.isArray(lineSubtotals) || lineSubtotals.length === 0 ||
      lineSubtotals.some((cents) => !Number.isSafeInteger(cents) || cents <= 0)) {
    throw new RewardsError("Invalid order lines");
  }
  const subtotalCents = lineSubtotals.reduce((sum, cents) => sum + cents, 0);

  let discountCents = 0;
  if (redeemPoints !== 0) {
    const tier = findTier(redeemPoints);
    if (!tier) throw new RewardsError("Choose a valid reward");
    if (balance < tier.points) {
      throw new RewardsError("You don't have enough points for that reward", 400, "insufficient_points");
    }
    if (tier.discountCents >= subtotalCents) {
      throw new RewardsError("This reward is more than your order subtotal", 400, "reward_exceeds_subtotal");
    }
    discountCents = tier.discountCents;
  }

  // Each line keeps at least 1 cent so it can still be refunded later.
  const lineDiscounts = allocate(discountCents, lineSubtotals, lineSubtotals.map((cents) => cents - 1));
  const discounted = lineSubtotals.map((cents, i) => cents - lineDiscounts[i]);
  const pointsEarned = pointsForCents(subtotalCents - discountCents);
  const lineEarned = allocate(pointsEarned, discounted);
  const lineRedeemed = allocate(redeemPoints, lineDiscounts);

  return {
    subtotalCents,
    discountCents,
    pointsEarned,
    pointsRedeemed: redeemPoints,
    lines: lineSubtotals.map((cents, i) => ({
      subtotalCents: cents,
      discountCents: lineDiscounts[i],
      pointsEarned: lineEarned[i],
      pointsRedeemed: lineRedeemed[i],
    })),
  };
}

/**
 * Points to take back (earned) and give back (redeemed) when one line is
 * cancelled or refunded. A partial refund adjusts the same share of points.
 * @param {{ pointsEarned: number, pointsRedeemed: number, refundCents: number,
 *   paidCents: number, type: "cancellation"|"refund" }} refund
 * @returns {{ reversePoints: number, restorePoints: number }}
 */
export function refundAdjustment({ pointsEarned, pointsRedeemed, refundCents, paidCents, type }) {
  const full = type === "cancellation" || paidCents <= 0 || refundCents >= paidCents;
  const share = full ? 1 : refundCents / paidCents;
  return {
    reversePoints: Math.min(pointsEarned, Math.round(pointsEarned * share)),
    restorePoints: Math.min(pointsRedeemed, Math.round(pointsRedeemed * share)),
  };
}
