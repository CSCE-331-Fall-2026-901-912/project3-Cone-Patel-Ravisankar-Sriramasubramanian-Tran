import { useEffect, useRef, useState } from "react";
import BobaCupProgress from "./BobaCupProgress.jsx";
import {
  REWARD_TIERS, checkVerification, isValidEmail, isValidFirstName, lookupRewardsAccount, startVerification,
} from "../data/rewards.js";
import { money } from "../data/store.js";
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
 * Checks the points the cashier typed against the reward tiers (100/300/500), the
 * customer's balance and the order. A reward must be smaller than the subtotal.
 * @param {string} input What's in the redeem box ("" means no reward).
 * @param {number} balance The customer's points.
 * @param {number} subtotal Pre-discount subtotal in dollars.
 * @returns {{ points: number, discount: number, error: string }} points/discount are 0
 *   unless the amount is valid; error explains why it isn't.
 */
export function checkRedemption(input, balance, subtotal) {
  const none = { points: 0, discount: 0, error: "" };
  const text = String(input ?? "").trim();
  if (text === "" || text === "0") return none;
  const points = Number(text);
  const tier = REWARD_TIERS.find((t) => t.points === points);
  if (!tier) return { ...none, error: `Use ${REWARD_TIERS.map((t) => t.points).join(", ")} pts` };
  if (points > balance) return { ...none, error: `Only ${balance} pts available` };
  if (tier.discount >= subtotal - 0.0001) return { ...none, error: `Order must be over ${money(tier.discount)}` };
  return { points, discount: tier.discount, error: "" };
}

/**
 * Compact rewards panel in the cashier's order sidebar: small cup meter, points,
 * masked email, points this order earns, and how many points to redeem. Looking a
 * customer up lets the order earn points; redeeming is verified at payment (see
 * RedeemVerification). New customers can register with a first name and an email code.
 * @param {object} props
 * @param {CashierRewardsCustomer|null} props.customer
 * @param {(customer: CashierRewardsCustomer|null) => void} props.onCustomerChange null clears.
 * @param {string} props.redeemInput Points typed in the redeem box.
 * @param {(value: string) => void} props.onRedeemInputChange
 * @param {{ points: number, discount: number, error: string }} props.redemption From checkRedemption.
 * @param {number} [props.pendingPoints] Points this order would earn.
 * @param {boolean} [props.disabled] While the order is being charged.
 */
export default function CashierRewardsLookup({
  customer, onCustomerChange, redeemInput, onRedeemInputChange, redemption, pendingPoints = 0, disabled = false,
}) {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(null); // email with no account
  const [registering, setRegistering] = useState(null); // email being registered with a code
  const [firstName, setFirstName] = useState("");
  const [nameDone, setNameDone] = useState(false); // first name entered; code sent

  // When the order clears the customer, reset this panel too.
  useEffect(() => {
    if (customer) return;
    setRegistering(null);
    setFirstName("");
    setNameDone(false);
  }, [customer]);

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

  function clear() {
    onCustomerChange(null);
    setEmail("");
    setError("");
    setNotFound(null);
    setRegistering(null);
    setFirstName("");
    setNameDone(false);
  }

  const account = customer?.account;

  return (
    <section className="cashier-rewards" aria-label="Customer rewards">
      {account ? (
        <>
          <div className="cashier-rewards-summary">
            <BobaCupProgress points={account.points} progress={account.progress} size={36} pendingPoints={pendingPoints} />
            <div className="cashier-rewards-info">
              <p><strong className="cashier-rewards-balance">{account.points}</strong> pts</p>
              <p className="muted small">{account.maskedEmail}</p>
              {pendingPoints > 0 && <p className="rewards-pending small">+{pendingPoints} pts this order</p>}
            </div>
            <button type="button" className="btn-link" onClick={clear} disabled={disabled}>Clear</button>
          </div>
          <div className="cashier-redeem">
            <label htmlFor="cashier-redeem-points">Redeem</label>
            <input
              id="cashier-redeem-points"
              type="number"
              inputMode="numeric"
              min={0}
              step={100}
              placeholder="0"
              value={redeemInput}
              onChange={(e) => onRedeemInputChange(e.target.value.replace(/[^\d]/g, ""))}
              disabled={disabled}
              aria-describedby="cashier-redeem-status"
              aria-invalid={Boolean(redemption.error)}
            />
            <span>pts</span>
            <span id="cashier-redeem-status" className={redemption.error ? "cashier-redeem-error" : "cashier-redeem-ok"} aria-live="polite">
              {redemption.error || (redemption.discount > 0 ? `−${money(redemption.discount)}` : "")}
            </span>
          </div>
        </>
      ) : registering ? (
        <>
          <div className="cashier-rewards-head">
            <span className="small"><strong>Join rewards</strong></span>
            <button type="button" className="btn-link" onClick={clear}>Clear</button>
          </div>
          {!nameDone ? (
            <form
              className="cashier-rewards-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (isValidFirstName(firstName)) setNameDone(true);
              }}
            >
              <div className="cashier-rewards-controls">
                <input
                  type="text"
                  autoComplete="off"
                  maxLength={30}
                  placeholder="First name"
                  aria-label="Customer first name"
                  autoFocus
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                />
                <button type="submit" className="btn btn-small btn-primary" disabled={!isValidFirstName(firstName)}>
                  Send code
                </button>
              </div>
            </form>
          ) : (
            <EmailCodeForm
              email={registering}
              firstName={firstName.trim().replace(/\s+/g, " ")}
              label="Code to join"
              submitLabel="Join"
              onVerified={(session) => {
                onCustomerChange({
                  account: session.account,
                  verified: true,
                  earnTicket: null,
                  token: session.token,
                  email: null,
                  expiresAt: session.expiresAt,
                  isNew: session.isNew,
                });
                setRegistering(null);
                setNotFound(null);
                setFirstName("");
                setNameDone(false);
              }}
            />
          )}
        </>
      ) : (
        <form className="cashier-rewards-form" onSubmit={lookUp}>
          <div className="cashier-rewards-controls">
            <input
              id="cashier-rewards-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="Rewards email"
              aria-label="Customer rewards email"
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
            <div className="cashier-rewards-head">
              <span className="muted small">No account for that email.</span>
              <button type="button" className="btn btn-small" onClick={() => setRegistering(notFound)} disabled={disabled}>
                Register
              </button>
            </div>
          )}
        </form>
      )}

      {error && <p id="cashier-rewards-error" className="rewards-error" role="alert">{error}</p>}
    </section>
  );
}

/**
 * Verifies a looked-up customer before their points are redeemed: emails them a
 * code (once, on open) and checks the code they read back.
 * @param {object} props
 * @param {string} props.email The customer's email, kept in memory from the lookup.
 * @param {(session: { token: string, expiresAt: number, account: object }) => void} props.onVerified
 */
export function RedeemVerification({ email, onVerified }) {
  return <EmailCodeForm email={email} label="Code from the customer's email" submitLabel="Verify" autoFocus onVerified={onVerified} />;
}

/**
 * Sends a sign-in code to `email` once, then checks the 6-digit code the customer
 * reads back. `firstName` is sent along when a new member registers.
 */
function EmailCodeForm({ email, firstName = undefined, label, submitLabel, autoFocus = false, onVerified }) {
  const [maskedEmail, setMaskedEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const sentRef = useRef(false);

  async function send() {
    if (busy || resendIn > 0) return;
    setBusy(true);
    setError("");
    try {
      const sent = await startVerification(email);
      setMaskedEmail(sent.maskedEmail);
      setResendIn(sent.resendAfter);
    } catch (err) {
      if (err.retryAfter) setResendIn(err.retryAfter);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Send once when opened (React may run mount effects twice in development).
  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;
    send();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError("");
    try {
      onVerified(await checkVerification(email, code, firstName));
    } catch (err) {
      setCode("");
      setError(err.code === "incorrect_code" && Number.isInteger(err.attemptsLeft)
        ? `${err.message} Tries left: ${err.attemptsLeft}`
        : err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="cashier-rewards-form" onSubmit={submit}>
      <label htmlFor="cashier-rewards-code" className="small">
        {label}
        {maskedEmail && <> ({maskedEmail})</>}
      </label>
      <div className="cashier-rewards-controls">
        <input
          id="cashier-rewards-code"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          placeholder="6-digit code"
          autoFocus={autoFocus}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
        <button type="submit" className="btn btn-small btn-primary" disabled={busy || code.length !== 6}>
          {busy ? "…" : submitLabel}
        </button>
      </div>
      <button type="button" className="btn-link cashier-rewards-resend" onClick={send} disabled={busy || resendIn > 0}>
        {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
      </button>
      {error && <p className="rewards-error" role="alert">{error}</p>}
    </form>
  );
}
