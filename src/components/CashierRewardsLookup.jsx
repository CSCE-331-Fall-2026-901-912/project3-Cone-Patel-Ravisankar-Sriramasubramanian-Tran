import { useEffect, useState } from "react";
import BobaCupProgress from "./BobaCupProgress.jsx";
import {
  checkVerification, isValidEmail, lookupRewardsAccount, rewardChoices, startVerification,
} from "../data/rewards.js";
import "./Rewards.css";
import "./CashierRewardsLookup.css";

/**
 * @typedef {object} CashierRewardsCustomer The rewards customer on the current order.
 * @property {object} account Points, rewards and progress for the meter.
 * @property {boolean} verified True after an email code (can redeem); false for a lookup.
 * @property {string|null} earnTicket Earn-only ticket from the lookup (unverified only).
 * @property {string|null} token Verified sign-in token (verified only).
 * @property {string|null} email Kept in memory only so an unverified customer can verify.
 * @property {number|null} expiresAt When the ticket or sign-in ends (ms since the epoch).
 * @property {boolean} [isNew] Just registered.
 */

/**
 * Rewards panel in the cashier's order sidebar.
 * - Looking up an email shows the customer's points and lets this order earn points
 *   (an earn-only ticket tied to the signed-in employee). It can't spend points.
 * - Redeeming needs the customer to read back a code emailed to them (verification).
 * - New customers can register the same way.
 * The customer's full email is never shown, and everything is cleared with the order.
 * @param {object} props
 * @param {CashierRewardsCustomer|null} props.customer
 * @param {(customer: CashierRewardsCustomer|null) => void} props.onCustomerChange null clears.
 * @param {number} props.redeemPoints 0 or the chosen reward tier.
 * @param {(points: number) => void} props.onChooseReward
 * @param {number} props.subtotal Pre-discount subtotal in dollars, for reward eligibility.
 * @param {number} [props.pendingPoints] Points this order would earn, previewed on the cup.
 * @param {boolean} [props.disabled] While the order is being charged.
 */
export default function CashierRewardsLookup({
  customer, onCustomerChange, redeemPoints, onChooseReward, subtotal, pendingPoints = 0, disabled = false,
}) {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(null); // email with no account, offered registration
  // Email-code step: { purpose: "register" | "verify", email, maskedEmail }
  const [codeFlow, setCodeFlow] = useState(null);
  const [code, setCode] = useState("");
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  // When the order clears the customer, reset this panel too.
  useEffect(() => {
    if (customer) return;
    setCodeFlow(null);
    setCode("");
    setNotFound(null);
  }, [customer]);

  function reset() {
    setEmail("");
    setError("");
    setNotFound(null);
    setCodeFlow(null);
    setCode("");
  }

  async function lookUp(event) {
    event.preventDefault();
    if (loading) return;
    if (!isValidEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    setLoading(true);
    setError("");
    setNotFound(null);
    const address = email.trim().toLowerCase();
    try {
      const found = await lookupRewardsAccount(address);
      onCustomerChange({
        account: found.account,
        verified: false,
        earnTicket: found.earnTicket,
        token: null,
        email: address,
        expiresAt: found.expiresAt,
      });
      setEmail(""); // the full address isn't kept on screen
    } catch (err) {
      onCustomerChange(null);
      if (err.status === 404) setNotFound(address);
      else setError(err.status === 401 || err.status === 403 ? "Sign in as a cashier to look up rewards." : err.message);
    } finally {
      setLoading(false);
    }
  }

  // Emails a code for registration or to verify before redeeming.
  async function sendCode(purpose, address) {
    if (loading || resendIn > 0) return;
    setLoading(true);
    setError("");
    try {
      const sent = await startVerification(address);
      setCodeFlow({ purpose, email: address, maskedEmail: sent.maskedEmail });
      setCode("");
      setResendIn(sent.resendAfter);
      setEmail("");
    } catch (err) {
      if (err.retryAfter) setResendIn(err.retryAfter);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitCode(event) {
    event.preventDefault();
    if (loading || !/^\d{6}$/.test(code)) return;
    setLoading(true);
    setError("");
    try {
      const session = await checkVerification(codeFlow.email, code);
      onCustomerChange({
        account: session.account,
        verified: true,
        earnTicket: null,
        token: session.token,
        email: null,
        expiresAt: session.expiresAt,
        isNew: session.isNew,
      });
      setCodeFlow(null);
      setNotFound(null);
      setCode("");
    } catch (err) {
      setCode("");
      setError(err.code === "incorrect_code" && Number.isInteger(err.attemptsLeft)
        ? `${err.message} Tries left: ${err.attemptsLeft}`
        : err.message);
    } finally {
      setLoading(false);
    }
  }

  function clear() {
    onCustomerChange(null);
    reset();
  }

  const account = customer?.account;

  return (
    <section className="cashier-rewards" aria-label="Customer rewards">
      <div className="cashier-rewards-head">
        <h3>Rewards</h3>
        {(customer || codeFlow || notFound) && (
          <button type="button" className="btn-link" onClick={clear} disabled={disabled}>Clear</button>
        )}
      </div>

      {codeFlow ? (
        <form className="cashier-rewards-form" onSubmit={submitCode}>
          <label htmlFor="cashier-rewards-code" className="small">
            {codeFlow.purpose === "register" ? "Code to join rewards" : "Code to redeem points"}, emailed to{" "}
            <strong>{codeFlow.maskedEmail}</strong>
          </label>
          <div className="cashier-rewards-controls">
            <input
              id="cashier-rewards-code"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              placeholder="6-digit code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              aria-describedby={error ? "cashier-rewards-error" : undefined}
            />
            <button type="submit" className="btn btn-small btn-primary" disabled={loading || code.length !== 6}>
              {loading ? "Checking…" : "Verify"}
            </button>
          </div>
          <div className="cashier-rewards-actions">
            <button
              type="button"
              className="btn-link"
              onClick={() => sendCode(codeFlow.purpose, codeFlow.email)}
              disabled={loading || resendIn > 0}
            >
              {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
            </button>
            <button type="button" className="btn-link" onClick={() => setCodeFlow(null)} disabled={loading}>
              {customer ? "Back" : "Cancel"}
            </button>
          </div>
        </form>
      ) : account ? (
        <>
          <div className="cashier-rewards-body">
            <BobaCupProgress points={account.points} progress={account.progress} size={64} pendingPoints={pendingPoints} />
            <div>
              <p className="cashier-rewards-points"><strong>{account.points}</strong> points</p>
              <p className="muted small">
                {account.maskedEmail} · {customer.verified ? (customer.isNew ? "new member" : "verified") : "earn only"}
              </p>
              {pendingPoints > 0 && <p className="rewards-pending small">+{pendingPoints} points with this order</p>}
            </div>
          </div>

          {customer.verified ? (
            <fieldset className="cashier-rewards-choice" disabled={disabled}>
              <legend className="small">Reward</legend>
              <label className="rewards-option">
                <input type="radio" name="cashier-reward" checked={redeemPoints === 0} onChange={() => onChooseReward(0)} />
                No reward
              </label>
              {rewardChoices(account.points, subtotal).map((choice) => {
                const usable = choice.enoughPoints && choice.fitsOrder;
                return (
                  <label key={choice.points} className={`rewards-option ${usable ? "" : "rewards-option-disabled"}`}>
                    <input
                      type="radio"
                      name="cashier-reward"
                      checked={redeemPoints === choice.points}
                      onChange={() => onChooseReward(choice.points)}
                      disabled={!usable}
                    />
                    <span>
                      ${choice.discount} off · {choice.points} pts
                      {!choice.enoughPoints && <span className="small muted"> · not enough points</span>}
                      {choice.enoughPoints && !choice.fitsOrder && <span className="small muted"> · order too small</span>}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ) : (
            <>
              <ul className="rewards-tier-list">
                {account.rewards.map((reward) => (
                  <li key={reward.points} className={reward.available ? "rewards-tier-ready" : "muted"}>
                    ${reward.discount} off · {reward.points} pts
                    {reward.available && <span aria-hidden="true"> ✓</span>}
                    {reward.available && <span className="rewards-sr-only"> (available)</span>}
                  </li>
                ))}
              </ul>
              {!customer.earnTicket && (
                <p className="muted small">Points can't be earned right now.</p>
              )}
              <div className="cashier-rewards-actions">
                <span className="muted small">To redeem, the customer verifies with an emailed code.</span>
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => sendCode("verify", customer.email)}
                  disabled={disabled || loading || resendIn > 0 || !customer.email}
                >
                  {loading ? "Sending…" : resendIn > 0 ? `Wait ${resendIn}s` : "Verify to redeem"}
                </button>
              </div>
            </>
          )}
        </>
      ) : (
        <form className="cashier-rewards-form" onSubmit={lookUp}>
          <label htmlFor="cashier-rewards-email" className="small">Customer email</label>
          <div className="cashier-rewards-controls">
            <input
              id="cashier-rewards-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setNotFound(null);
              }}
              aria-describedby={error ? "cashier-rewards-error" : undefined}
            />
            <button type="submit" className="btn btn-small" disabled={loading || disabled || !email.trim()}>
              {loading ? "Looking…" : "Look up"}
            </button>
          </div>
          {notFound && (
            <div className="cashier-rewards-actions">
              <span className="muted small">No rewards account for that email.</span>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => sendCode("register", notFound)}
                disabled={loading || disabled || resendIn > 0}
              >
                {resendIn > 0 ? `Wait ${resendIn}s` : "Register with email code"}
              </button>
            </div>
          )}
        </form>
      )}

      {error && <p id="cashier-rewards-error" className="rewards-error" role="alert">{error}</p>}
    </section>
  );
}
