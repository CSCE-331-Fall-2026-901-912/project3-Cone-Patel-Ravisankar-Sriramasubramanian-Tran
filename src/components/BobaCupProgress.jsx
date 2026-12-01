import { useId } from "react";

/**
 * Boba cup that fills with milk tea as the customer nears their next reward.
 * @param {object} props
 * @param {number} props.points Current balance.
 * @param {{ nextPoints: number|null, nextDiscount: number|null, pointsToNext: number,
 *   fraction: number }} props.progress From the server (rewardProgress).
 * @param {number} [props.size] Width in pixels.
 * @param {number} [props.pendingPoints] Points the current order would add. Shown as a
 *   lighter "incoming" level above the solid one, capped at the next reward.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function BobaCupProgress({ points, progress, size = 96, pendingPoints = 0, t = (text) => text }) {
  const clipId = useId();
  const fraction = Math.max(0, Math.min(1, progress?.fraction ?? 0));
  const top = 30;
  const bottom = 122;
  const fillTop = bottom - (bottom - top) * fraction;

  // Preview of this order's points: only while a next reward exists to fill toward.
  const pending = progress?.nextPoints ? Math.max(0, Math.floor(pendingPoints)) : 0;
  const pendingFraction = progress?.nextPoints
    ? Math.min(1, (points + pending) / progress.nextPoints)
    : fraction;
  const pendingTop = bottom - (bottom - top) * pendingFraction;
  const unlocksReward = pending > 0 && progress?.nextPoints && points + pending >= progress.nextPoints;

  const label = (progress?.nextPoints
    ? `${points} ${t("points")}. ${progress.pointsToNext} ${t("more points to")} $${progress.nextDiscount} ${t("off")}.`
    : `${points} ${t("points")}. ${t("You can use the biggest reward!")}`)
    + (pending > 0 ? ` +${pending} ${t("points with this order")}.` : "");

  return (
    <div className="boba-cup">
      <svg
        className="boba-cup-svg"
        viewBox="0 0 100 130"
        width={size}
        height={size * 1.3}
        role="img"
        aria-label={label}
      >
        <defs>
          <clipPath id={clipId}>
            <path d="M20 28 L80 28 L72 122 Q50 128 28 122 Z" />
          </clipPath>
        </defs>
        {/* straw */}
        <rect x="56" y="2" width="9" height="60" rx="3" transform="rotate(12 60 30)" fill="#F6D3D1" stroke="#98634B" strokeWidth="2" />
        {/* tea level */}
        <g clipPath={`url(#${clipId})`}>
          <rect x="0" y="0" width="100" height="130" fill="#FFFDF9" />
          {pending > 0 && (
            <rect className="boba-cup-pending" x="0" y={pendingTop} width="100" height={130 - pendingTop} fill="#EBC9A4" opacity="0.55" />
          )}
          <rect className="boba-cup-fill" x="0" y={fillTop} width="100" height={130 - fillTop} fill="#E3B98F" />
          {[28, 40, 52, 64, 34, 46, 58, 70].map((x, i) => (
            <circle key={i} cx={x} cy={i < 4 ? 115 : 106} r="5" fill="#58392F" opacity={fraction > 0 ? 1 : 0.25} />
          ))}
        </g>
        {/* cup and lid */}
        <path d="M20 28 L80 28 L72 122 Q50 128 28 122 Z" fill="none" stroke="#98634B" strokeWidth="3" strokeLinejoin="round" />
        <rect x="14" y="22" width="72" height="8" rx="4" fill="#98634B" />
      </svg>
      <p className="boba-cup-text" aria-hidden="true">
        {progress?.nextPoints ? (
          <>
            <strong>{progress.pointsToNext}</strong> {t("more points to")} ${progress.nextDiscount} {t("off")}
          </>
        ) : (
          t("You can use the biggest reward!")
        )}
      </p>
      {pending > 0 && (
        <p className="boba-cup-pending-text small" aria-live="polite">
          +{pending} {t("points with this order")}
          {unlocksReward && <> · <strong>{t("Reward unlocked!")}</strong></>}
        </p>
      )}
    </div>
  );
}
