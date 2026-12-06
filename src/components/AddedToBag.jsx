/** How long the "Added to bag" screen shows (matches its CSS animation). */
export const ADDED_TO_BAG_MS = 1400;

/**
 * Full-screen "Added to bag!" confirmation with a paper bag icon, shown for a
 * moment after a drink is added (Kiosk and Cashier). It fades away on its own
 * and doesn't block taps. Hidden from screen readers; the screens announce
 * the add themselves.
 * @param {{ text?: string }} props Already-translated label.
 */
export default function AddedToBag({ text = "Added to bag!" }) {
  return (
    <div className="added-toast" aria-hidden="true">
      <svg className="added-bag" viewBox="0 0 96 96" focusable="false">
        {/* Handle */}
        <path className="added-bag-handle" d="M35 34v-7a13 13 0 0 1 26 0v7" />
        {/* Bag */}
        <path className="added-bag-body" d="M19 32h58l-4 50a7 7 0 0 1-7 6H30a7 7 0 0 1-7-6Z" />
        {/* Folded top edge */}
        <path className="added-bag-fold" d="M21 41h54" />
        {/* Check mark on the bag */}
        <path className="added-bag-check" d="M37 63l8 8 15-17" />
      </svg>
      <strong>{text}</strong>
    </div>
  );
}
