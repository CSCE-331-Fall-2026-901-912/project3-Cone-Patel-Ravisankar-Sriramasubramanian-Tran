import { useState } from "react";
import BobaCupProgress from "./BobaCupProgress.jsx";
import { isValidEmail, lookupRewardsAccount } from "../data/rewards.js";
import "./Rewards.css";
import "./CashierRewardsLookup.css";

/**
 * Rewards points meter in the cashier's order sidebar. The cashier types the
 * customer's email and sees their points on the boba cup. It is read-only: points
 * are still earned and spent at the kiosk, and the customer's full email is never shown.
 * @param {object} props
 * @param {object|null} props.account From lookupRewardsAccount, or null when nothing is looked up.
 * @param {(account: object|null) => void} props.onAccountChange Called with the account found, or null to clear.
 */
export default function CashierRewardsLookup({ account, onAccountChange }) {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function lookUp(event) {
    event.preventDefault();
    if (loading) return;
    if (!isValidEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      onAccountChange(await lookupRewardsAccount(email));
      setEmail(""); // the full address isn't kept on screen
    } catch (err) {
      onAccountChange(null);
      setError(err.status === 401 || err.status === 403
        ? "Sign in as a cashier to look up rewards."
        : err.message);
    } finally {
      setLoading(false);
    }
  }

  function clear() {
    onAccountChange(null);
    setEmail("");
    setError("");
  }

  return (
    <section className="cashier-rewards" aria-label="Customer rewards">
      <div className="cashier-rewards-head">
        <h3>Rewards</h3>
        {account && (
          <button type="button" className="btn-link" onClick={clear}>Clear</button>
        )}
      </div>

      {account ? (
        <div className="cashier-rewards-body">
          <BobaCupProgress points={account.points} progress={account.progress} size={64} />
          <div>
            <p className="cashier-rewards-points"><strong>{account.points}</strong> points</p>
            <p className="muted small">{account.maskedEmail}</p>
            <ul className="rewards-tier-list">
              {account.rewards.map((reward) => (
                <li key={reward.points} className={reward.available ? "rewards-tier-ready" : "muted"}>
                  ${reward.discount} off · {reward.points} pts
                  {reward.available && <span aria-hidden="true"> ✓</span>}
                  {reward.available && <span className="rewards-sr-only"> (available)</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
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
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={error ? "cashier-rewards-error" : undefined}
            />
            <button type="submit" className="btn btn-small" disabled={loading || !email.trim()}>
              {loading ? "Looking…" : "Look up"}
            </button>
          </div>
        </form>
      )}

      {error && <p id="cashier-rewards-error" className="rewards-error" role="alert">{error}</p>}
      {account && (
        <p className="muted small">Points are earned and redeemed when the customer orders at the kiosk.</p>
      )}
    </section>
  );
}
