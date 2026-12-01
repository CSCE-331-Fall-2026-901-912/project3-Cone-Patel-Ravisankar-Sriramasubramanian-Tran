import { useId } from "react";
import {
  CUP_COLORS, LID_COLORS, STRAW_COLORS, TEXT_COLORS, PATTERNS, colorOf, isDarkCup, labelOf,
} from "../data/cupDesigns.js";
import "./CupArt.css";

// The area of the cup that stickers can go on, in SVG units. Sticker x/y are
// percentages of this box, so a design looks the same at any size.
export const PRINT_AREA = { x: 52, y: 84, width: 96, height: 132 };
const CUP_PATH = "M40 66 L160 66 L146 238 Q100 250 54 238 Z";

// Shrinks long text so up to 16 characters still fit across the cup.
const textSize = (text) => (text.length > 8 ? (17 * 8) / text.length : 17);

/** Converts a sticker's percentage position to SVG coordinates. */
export function stickerPoint(sticker) {
  return {
    x: PRINT_AREA.x + (sticker.x / 100) * PRINT_AREA.width,
    y: PRINT_AREA.y + (sticker.y / 100) * PRINT_AREA.height,
  };
}

/** Converts SVG coordinates to a sticker's percentage position (kept inside the cup). */
export function stickerPercent(point) {
  const clamp = (value) => Math.max(0, Math.min(100, Math.round(value * 10) / 10));
  return {
    x: clamp(((point.x - PRINT_AREA.x) / PRINT_AREA.width) * 100),
    y: clamp(((point.y - PRINT_AREA.y) / PRINT_AREA.height) * 100),
  };
}

/**
 * One sticker, drawn around (0, 0) and about 28 units across.
 * These are simple original drawings, not anyone's artwork.
 */
export function StickerShape({ type }) {
  switch (type) {
    case "heart":
      return <path d="M0 11 C-14 1 -14 -11 -6 -12 C-2 -12.5 0 -9 0 -7 C0 -9 2 -12.5 6 -12 C14 -11 14 1 0 11 Z" fill="#E8577A" stroke="#B83C5C" strokeWidth="1.5" />;
    case "star":
      return <polygon points="0,-14 4,-4.5 14,-4.5 6,2 9,12 0,6 -9,12 -6,2 -14,-4.5 -4,-4.5" fill="#F7C548" stroke="#C99418" strokeWidth="1.5" strokeLinejoin="round" />;
    case "pearl":
      return (
        <g>
          <circle r="11" fill="#3B2418" />
          <circle cx="-4" cy="-4" r="3.5" fill="#8A6A5A" />
        </g>
      );
    case "flower":
      return (
        <g>
          {[0, 72, 144, 216, 288].map((angle) => (
            <circle key={angle} cx="0" cy="-7" r="6" fill="#F6A6C1" transform={`rotate(${angle})`} />
          ))}
          <circle r="5" fill="#F7C548" />
        </g>
      );
    case "sparkle":
      return <path d="M0 -14 Q2 -2 14 0 Q2 2 0 14 Q-2 2 -14 0 Q-2 -2 0 -14 Z" fill="#FFE07A" stroke="#D9A520" strokeWidth="1.2" />;
    case "cat":
      return (
        <g>
          <polygon points="-11,-4 -9,-14 -3,-8" fill="#B9A6A0" />
          <polygon points="11,-4 9,-14 3,-8" fill="#B9A6A0" />
          <circle r="11" fill="#B9A6A0" />
          <circle cx="-4" cy="-1" r="1.8" fill="#2B2421" />
          <circle cx="4" cy="-1" r="1.8" fill="#2B2421" />
          <path d="M-2 4 Q0 6 2 4" stroke="#2B2421" strokeWidth="1.2" fill="none" strokeLinecap="round" />
        </g>
      );
    case "moon":
      return <path d="M4 -12 A12 12 0 1 0 4 12 A9 9 0 1 1 4 -12 Z" fill="#F3D36B" stroke="#C9A33C" strokeWidth="1.2" />;
    case "music":
      return (
        <g fill="#5B4BA8">
          <ellipse cx="-5" cy="8" rx="5" ry="4" />
          <rect x="-1" y="-12" width="2.6" height="20" />
          <path d="M1.6 -12 Q10 -9 9 -2 Q7 -7 1.6 -7 Z" />
        </g>
      );
    case "sun":
      return (
        <g>
          {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
            <rect key={angle} x="-1.5" y="-14" width="3" height="5" rx="1.5" fill="#F4A934" transform={`rotate(${angle})`} />
          ))}
          <circle r="7.5" fill="#F7C548" />
        </g>
      );
    case "leaf":
      return (
        <g>
          <path d="M0 -13 Q11 -4 0 13 Q-11 -4 0 -13 Z" fill="#7FB77E" stroke="#4E8A4D" strokeWidth="1.2" />
          <path d="M0 -10 L0 11" stroke="#4E8A4D" strokeWidth="1.2" />
        </g>
      );
    default:
      return null;
  }
}

/**
 * A boba cup drawn from a saved design. Used by the designer, the order review,
 * the kitchen ticket and the receipt.
 * @param {object} props
 * @param {object} props.design See DEFAULT_DESIGN in src/data/cupDesigns.js.
 * @param {number} [props.width] Pixels.
 * @param {string} [props.label] Accessible description; omit to hide it from screen readers.
 * @param {number|null} [props.selected] Index of the sticker to outline (designer only).
 * @param {(index: number) => object} [props.stickerProps] Extra props for each sticker
 *   (designer only: drag and keyboard handlers).
 * @param {import("react").Ref<SVGSVGElement>} [props.svgRef]
 */
export default function CupArt({ design, width = 120, label, selected = null, stickerProps, svgRef }) {
  const id = useId().replace(/:/g, "");
  const dark = isDarkCup(design.cupColor);
  const patternInk = dark ? "rgba(255,255,255,0.22)" : "rgba(88,57,47,0.14)";
  const outline = "#7A4E3A";
  const lidColor = colorOf(LID_COLORS, design.lidColor);

  return (
    <svg
      ref={svgRef}
      className="cup-art"
      viewBox="0 0 200 260"
      width={width}
      height={width * 1.3}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <defs>
        <clipPath id={`${id}-cup`}>
          <path d={CUP_PATH} />
        </clipPath>
        <pattern id={`${id}-dots`} width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="3" fill={patternInk} />
        </pattern>
        <pattern id={`${id}-stripes`} width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <rect width="8" height="18" fill={patternInk} />
        </pattern>
        <pattern id={`${id}-checks`} width="20" height="20" patternUnits="userSpaceOnUse">
          <rect width="10" height="10" fill={patternInk} />
          <rect x="10" y="10" width="10" height="10" fill={patternInk} />
        </pattern>
      </defs>

      {/* straw */}
      <rect x="104" y="4" width="14" height="74" rx="5" transform="rotate(10 111 40)"
        fill={colorOf(STRAW_COLORS, design.strawColor)} stroke={outline} strokeWidth="2" />

      {/* cup body, pattern, stickers and text, all kept inside the cup */}
      <path d={CUP_PATH} fill={colorOf(CUP_COLORS, design.cupColor)} />
      <g clipPath={`url(#${id}-cup)`}>
        {design.pattern !== "none" && <rect x="0" y="60" width="200" height="200" fill={`url(#${id}-${design.pattern})`} />}
        {design.text && (
          <text x="100" y="226" textAnchor="middle" fontSize={textSize(design.text)} fontWeight="700"
            fontFamily="'DM Sans', Arial, sans-serif" fill={colorOf(TEXT_COLORS, design.textColor)}>
            {design.text}
          </text>
        )}
        {design.stickers.map((sticker, index) => {
          const point = stickerPoint(sticker);
          return (
            <g
              key={index}
              transform={`translate(${point.x} ${point.y}) rotate(${sticker.rotation}) scale(${sticker.size})`}
              {...(stickerProps ? stickerProps(index) : {})}
            >
              {selected === index && (
                <circle r="19" fill="none" stroke="#1D4ED8" strokeWidth={2.5 / sticker.size} strokeDasharray="4 3" />
              )}
              <StickerShape type={sticker.type} />
            </g>
          );
        })}
      </g>
      <path d={CUP_PATH} fill="none" stroke={outline} strokeWidth="3" strokeLinejoin="round" />

      {/* lid */}
      <path d="M34 66 Q36 42 100 40 Q164 42 166 66 Z" fill={lidColor}
        fillOpacity={design.lidColor === "clear" ? 0.55 : 1} stroke={outline} strokeWidth="3" strokeLinejoin="round" />
      <rect x="30" y="62" width="140" height="10" rx="5" fill={lidColor}
        fillOpacity={design.lidColor === "clear" ? 0.55 : 1} stroke={outline} strokeWidth="2.5" />
    </svg>
  );
}

/** Short text description of a design, for screen readers and kitchen tickets. */
export function describeDesign(design, t = (text) => text) {
  const parts = [
    `${t(labelOf(CUP_COLORS, design.cupColor))} ${t("cup")}`,
  ];
  if (design.pattern !== "none") parts.push(t(labelOf(PATTERNS, design.pattern)));
  if (design.stickers.length) {
    parts.push(`${design.stickers.length} ${t(design.stickers.length === 1 ? "sticker" : "stickers")}`);
  }
  if (design.text) parts.push(`"${design.text}"`);
  return parts.join(", ");
}
