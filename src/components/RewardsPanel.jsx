import BobaCupProgress from "./BobaCupProgress.jsx";
import { POINTS_PER_DOLLAR } from "../data/rewards.js";
import "./Rewards.css";

/**
 * Rewards box in the kiosk's order sidebar: a sign-in prompt for guests, or the
 * signed-in customer's points and rewards. Hidden when rewards aren't set up.
 * @param {object} props
 * @param {{ rewardsAvailable: boolean, emailAvailable: boolean } | null} props.status
 *   null while loading.
 * @param {object|null} props.account Signed-in customer's account, or null.
 * @param {() => void} props.onSignIn
 * @param {() => void} props.onSignOut
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function RewardsPanel({ status, account, onSignIn, onSignOut, t = (text) => text }) {
  if (account) {
    return (
      <section className="rewards-panel" aria-label={t("Your rewards")}>
        <div className="rewards-panel-head">
          <div>
            <h3>{t("Your rewards")}</h3>
            <p className="muted small">{account.maskedEmail}</p>
          </div>
          <button type="button" className="btn btn-small" onClick={onSignOut}>
            {t("Sign out")}
          </button>
        </div>
        <div className="rewards-panel-body">
          <BobaCupProgress points={account.points} progress={account.progress} size={64} t={t} />
          <div>
            <p className="rewards-points">
              <strong>{account.points}</strong> {t("points")}
            </p>
            <ul className="rewards-tier-list">
              {account.rewards.map((reward) => (
                <li key={reward.points} className={reward.available ? "rewards-tier-ready" : "muted"}>
                  ${reward.discount} {t("off")} · {reward.points} {t("pts")}
                  {reward.available && <span className="rewards-sr-only"> ({t("available")})</span>}
                  {reward.available && <span aria-hidden="true"> ✓</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="muted small">{t("Choose a reward when you review your order.")}</p>
      </section>
    );
  }

  if (!status?.rewardsAvailable) return null;

  return (
    <section className="rewards-panel" aria-label={t("Boba Bliss Rewards")}>
      <h3>{t("Boba Bliss Rewards")}</h3>
      <p className="muted small">
        {t("Earn")} {POINTS_PER_DOLLAR} {t("points per $1 and get up to $5 off.")}
      </p>
      {status.emailAvailable ? (
        <button type="button" className="btn btn-primary" onClick={onSignIn}>
          {t("Sign in with email")}
        </button>
      ) : (
        <p className="muted small" role="status">
          {t("Rewards sign-in is unavailable right now. You can still order as a guest.")}
        </p>
      )}
    </section>
  );
}
