import BobaCupProgress from "./BobaCupProgress.jsx";
import CupArt, { describeDesign } from "./CupArt.jsx";
import { POINTS_PER_DOLLAR, MAX_REWARD_DISCOUNT } from "../data/rewards.js";
import "./Rewards.css";
import "./CupDesigner.css";

/**
 * Rewards box in the kiosk's order sidebar: a sign-in prompt for guests, or the
 * signed-in customer's points and rewards. Hidden when rewards aren't set up.
 * @param {object} props
 * @param {{ rewardsAvailable: boolean, emailAvailable: boolean } | null} props.status
 *   null while loading.
 * @param {object|null} props.account Signed-in or checked-in customer's account, or null.
 * @param {boolean} [props.verified] False for an earn-only check-in (can't redeem yet).
 * @param {(() => void)|null} [props.onVerify] Starts email verification for an earn-only customer.
 * @param {() => void} props.onSignIn
 * @param {() => void} props.onSignOut
 * @param {object|null} [props.cupDesign] From GET /api/rewards/cup-design, or null while loading.
 * @param {() => void} [props.onDesignCup] Opens the cup designer (only offered once unlocked).
 * @param {number} [props.pendingPoints] Points the current cart would earn, previewed on the cup.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function RewardsPanel({
  status, account, verified = true, onVerify = null, onSignIn, onSignOut, cupDesign = null, onDesignCup,
  pendingPoints = 0, t = (text) => text,
}) {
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
          <BobaCupProgress points={account.points} progress={account.progress} size={64} pendingPoints={pendingPoints} t={t} />
          <div>
            <p className="rewards-points">
              <strong>{account.points}</strong> {t("points")}
            </p>
            {pendingPoints > 0 && (
              <p className="rewards-pending small">+{pendingPoints} {t("points with this order")}</p>
            )}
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
        {verified ? (
          <p className="muted small">{t("Choose a reward when you review your order.")}</p>
        ) : (
          <div className="rewards-verify-note small">
            <span className="muted">{t("You're earning points on this order. Verify your email to use a reward.")}</span>
            {onVerify && (
              <button type="button" className="btn btn-small" onClick={onVerify}>
                {t("Verify to redeem")}
              </button>
            )}
          </div>
        )}
        {verified && cupDesign && <CupDesignTeaser info={cupDesign} onDesignCup={onDesignCup} t={t} />}
      </section>
    );
  }

  if (!status?.rewardsAvailable) return null;

  return (
    <section className="rewards-panel" aria-label={t("Boba Bliss Rewards")}>
      <h3>{t("Boba Bliss Rewards")}</h3>
      <p className="muted small">
        {t("Earn")} {POINTS_PER_DOLLAR} {t("points per $1 and get up to")} ${MAX_REWARD_DISCOUNT} {t("off")}.
      </p>
      {status.emailAvailable || status.checkInAvailable ? (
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

/** Cup designer entry: progress toward unlocking it, or a preview and an edit button. */
function CupDesignTeaser({ info, onDesignCup, t }) {
  if (!info.unlocked) {
    const percent = Math.min(100, Math.round((info.lifetimePoints / info.unlockPoints) * 100));
    return (
      <div className="rewards-cup">
        <span className="rewards-cup-locked" aria-hidden="true">🔒</span>
        <div style={{ flex: 1 }}>
          <p className="small">
            <strong>{t("Cup designs")}</strong>: {t("earn")} {info.pointsToUnlock} {t("more points to unlock your own cup and stickers.")}
          </p>
          <div
            className="rewards-cup-progress"
            role="progressbar"
            aria-label={t("Progress to cup designs")}
            aria-valuemin={0}
            aria-valuemax={info.unlockPoints}
            aria-valuenow={Math.min(info.lifetimePoints, info.unlockPoints)}
          >
            <span style={{ width: `${percent}%` }} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rewards-cup">
      {info.design && <CupArt design={info.design} width={48} label={describeDesign(info.design, t)} />}
      <div>
        <p className="small">
          <strong>{t("Cup designs unlocked!")}</strong>
          {!info.design && <> {t("Make a cup that's all yours.")}</>}
        </p>
        <button type="button" className="btn btn-small btn-primary" onClick={onDesignCup}>
          {info.design ? t("Edit your cup") : t("Design your cup")}
        </button>
      </div>
    </div>
  );
}
