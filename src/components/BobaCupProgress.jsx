import { useId } from "react";

/**
 * Boba cup that fills with milk tea as the customer nears their next reward.
 * @param {object} props
 * @param {number} props.points Current balance.
 * @param {{ nextPoints: number|null, nextDiscount: number|null, pointsToNext: number,
 *   fraction: number }} props.progress From the server (rewardProgress).
 * @param {number} [props.size] Width in pixels.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function BobaCupProgress({ points, progress, size = 96, t = (text) => text }) {
  const clipId = useId();
  const fraction = Math.max(0, Math.min(1, progress?.fraction ?? 0));
  const top = 30;
  const bottom = 122;
  const fillTop = bottom - (bottom - top) * fraction;

  const label = progress?.nextPoints
    ? `${points} ${t("points")}. ${progress.pointsToNext} ${t("more points to")} $${progress.nextDiscount} ${t("off")}.`
    : `${points} ${t("points")}. ${t("You can use the biggest reward!")}`;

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
    </div>
  );
}
