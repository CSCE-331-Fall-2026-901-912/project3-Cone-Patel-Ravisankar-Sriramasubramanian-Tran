import { useEffect, useRef } from "react";
import { itemPrice, orderTotals } from "../data/orders.js";
import { money } from "../data/store.js";
import { itemSummary } from "./CustomizeDialog.jsx";
import { rewardChoices, rewardsEstimate } from "../data/rewards.js";
import CupArt, { describeDesign } from "./CupArt.jsx";
import "./OrderReview.css";

/**
 * Full-screen review step the kiosk shows between "Review Order" and placing it.
 * Customers can change quantities, remove drinks, go back to add more, or confirm.
 * @param {object} props
 * @param {import("../data/orders.js").CartItem[]} props.cart
 * @param {(cartId: string, quantity: number) => void} props.onChangeQuantity
 * @param {(cartId: string) => void} props.onRemove
 * @param {() => void} props.onBack
 * @param {() => void} props.onConfirm Opens the payment step (card or cash).
 * @param {boolean} [props.submitting]
 * @param {string} [props.submitError]
 * @param {{ account: object|null, verified?: boolean, onVerify?: (() => void)|null,
 *   redeemPoints: number, onChooseReward: (points: number) => void,
 *   onSignIn: (() => void)|null, cupDesign?: object|null, useCupDesign?: boolean,
 *   onToggleCupDesign?: (use: boolean) => void } | null} [props.rewards] Signed-in rewards
 *   customer, reward choice and (once unlocked and saved) their custom cup. An
 *   unverified (earn-only) customer sees the rewards but must verify to choose one.
 *   Totals are previews; the server decides the final discount.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function OrderReview({
  cart,
  onChangeQuantity,
  onRemove,
  onBack,
  onConfirm,
  submitting = false,
  submitError = "",
  // Optional customer rewards: { account, redeemPoints, onChooseReward, onSignIn }
  rewards = null,
  t = (text) => text,
}) {
  const headingRef = useRef(null);
  const account = rewards?.account ?? null;
  const redeemPoints = account ? rewards.redeemPoints : 0;
  const { subtotal, tax, total } = account ? rewardsEstimate(cart, redeemPoints) : orderTotals(cart);
  const { discount, pointsEarned } = rewardsEstimate(cart, redeemPoints);
  const drinkCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  // Move keyboard and screen-reader focus to the heading when this step opens.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <main className="kiosk review">
      <header className="kiosk-header">
        <h1 ref={headingRef} tabIndex={-1}>
          {t("Review Your Order")}
        </h1>
        <p>{t("Check your drinks before you place your order.")}</p>
      </header>

      <div className="review-body">
        {cart.length === 0 ? (
          <section className="review-empty" aria-live="polite">
            <p>{t("Your order is empty.")}</p>
            <button className="btn btn-primary btn-lg" onClick={onBack}>
              {t("Back to Menu")}
            </button>
          </section>
        ) : (
          <>
            <section className="review-items" aria-label={t("Drinks in your order")}>
              <ul>
                {cart.map((item) => (
                  <li key={item.cartId} className="review-item">
                    <div className="review-item-info">
                      <h2>{t(item.name)}</h2>
                      <p className="review-item-details">{itemSummary(item, t)}</p>
                      <p className="review-item-each">{money(itemPrice({ ...item, quantity: 1 }))} {t("each")}</p>
                    </div>

                    <div className="review-qty" role="group" aria-label={t(`Quantity of ${item.name}`)}>
                      <button
                        className="btn review-qty-btn"
                        onClick={() => onChangeQuantity(item.cartId, item.quantity - 1)}
                        disabled={item.quantity <= 1}
                        aria-label={t(`Decrease quantity of ${item.name}`)}
                      >
                        −
                      </button>
                      <span className="review-qty-value" aria-live="polite">
                        {item.quantity}
                      </span>
                      <button
                        className="btn review-qty-btn"
                        onClick={() => onChangeQuantity(item.cartId, item.quantity + 1)}
                        aria-label={t(`Increase quantity of ${item.name}`)}
                      >
                        +
                      </button>
                    </div>

                    <div className="review-item-right">
                      <span className="review-item-price">{money(itemPrice(item))}</span>
                      <button className="btn-link" onClick={() => onRemove(item.cartId)} aria-label={t(`Remove ${item.name}`)}>
                        {t("Remove")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <aside className="review-summary" aria-label={t("Order total")}>
              <h2>{t("Summary")}</h2>
              <p className="review-count">
                {drinkCount} {t(drinkCount === 1 ? "drink" : "drinks")}
              </p>
              {account && (
                <fieldset className="rewards-choice">
                  <legend>
                    {t("Use a reward")} · {account.points} {t("points")}
                  </legend>
                  <label className="rewards-option">
                    <input
                      type="radio"
                      name="reward"
                      checked={redeemPoints === 0}
                      onChange={() => rewards.onChooseReward(0)}
                      disabled={submitting}
                    />
                    {t("No reward this time")}
                  </label>
                  {rewardChoices(account.points, subtotal).map((choice) => {
                    const usable = choice.enoughPoints && choice.fitsOrder && rewards.verified;
                    return (
                      <label key={choice.points} className={`rewards-option ${usable ? "" : "rewards-option-disabled"}`}>
                        <input
                          type="radio"
                          name="reward"
                          checked={redeemPoints === choice.points}
                          onChange={() => rewards.onChooseReward(choice.points)}
                          disabled={!usable || submitting}
                        />
                        <span>
                          ${choice.discount} {t("off")} ({choice.points} {t("points")})
                          {!choice.enoughPoints && <span className="small"> · {t("Not enough points")}</span>}
                          {choice.enoughPoints && !choice.fitsOrder && (
                            <span className="small"> · {t("Order subtotal must be more than the reward")}</span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                  {!rewards.verified && (
                    <p className="small rewards-verify-note">
                      {t("Verify your email to use a reward.")}
                      {rewards.onVerify && (
                        <> <button type="button" className="btn btn-small" onClick={rewards.onVerify} disabled={submitting}>
                          {t("Verify to redeem")}
                        </button></>
                      )}
                    </p>
                  )}
                </fieldset>
              )}
              {account && rewards.cupDesign && (
                <label className="rewards-cup-choice">
                  <input
                    type="checkbox"
                    checked={Boolean(rewards.useCupDesign)}
                    onChange={(event) => rewards.onToggleCupDesign(event.target.checked)}
                    disabled={submitting}
                  />
                  <CupArt design={rewards.cupDesign} width={44} label={describeDesign(rewards.cupDesign, t)} />
                  <span>
                    <strong>{t("Use my cup design")}</strong>
                    <span className="muted small"> · {t("on every drink in this order")}</span>
                  </span>
                </label>
              )}
              {!account && rewards?.onSignIn && (
                <button type="button" className="btn" onClick={rewards.onSignIn} disabled={submitting}>
                  {t("Sign in for rewards")}
                </button>
              )}
              <div className="cart-lines">
                <div>
                  <span>{t("Subtotal")}</span>
                  <span>{money(subtotal)}</span>
                </div>
                {discount > 0 && (
                  <div className="rewards-line-discount">
                    <span>{t("Reward")} ({redeemPoints} {t("points")})</span>
                    <span>−{money(discount)}</span>
                  </div>
                )}
                <div>
                  <span>{t("Tax")}</span>
                  <span>{money(tax)}</span>
                </div>
              </div>
              <div className="cart-total" aria-live="polite">
                <span>{t("Total")}</span>
                <span>{money(total)}</span>
              </div>
              {account && (
                <p className="muted small" aria-live="polite">
                  {t("You'll earn about")} {pointsEarned} {t("points on this order.")}
                </p>
              )}
              {submitError && <p role="alert">{submitError}</p>}
              <button className="btn btn-primary btn-lg" onClick={onConfirm} disabled={submitting || cart.length === 0}>
                {submitting ? t("Submitting…") : t("Continue to Payment")}
              </button>
              <button className="btn btn-lg review-back" onClick={onBack}>
                {t("Back to Menu")}
              </button>
            </aside>
          </>
        )}
      </div>
    </main>
  );
}
