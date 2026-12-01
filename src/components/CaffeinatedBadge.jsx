// "Caffeinated" label for drinks in the Caffeinated menu category.
// Shown on kiosk drink cards, cashier buttons and the customize dialog.

export const CAFFEINATED_CATEGORY = "Caffeinated";

/** True when the drink is in the Caffeinated category. */
export function isCaffeinated(drink) {
  return drink?.category === CAFFEINATED_CATEGORY;
}

/**
 * @param {object} props
 * @param {object} props.drink Menu drink ({ category, ... }).
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function CaffeinatedBadge({ drink, t = (text) => text }) {
  if (!isCaffeinated(drink)) return null;
  return (
    <span className="caffeinated-badge">
      <span aria-hidden="true">☕</span> {t("Caffeinated")}
    </span>
  );
}
