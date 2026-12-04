import { useEffect, useRef, useState } from "react";
import { SIZES, SUGAR_LEVELS, iceLevelsForCategory, TOPPINGS } from "../data/menu.js";
import { itemPrice } from "../data/orders.js";
import { money } from "../data/store.js";

/**
 * Size / sugar / ice / toppings / quantity picker, shared by the Kiosk and Cashier.
 * @param {object} props
 * @param {import("../data/api.js").MenuItem} props.drink
 * @param {(item: import("../data/orders.js").CartItem) => void} props.onAdd Called
 *   with the customized line (without cartId).
 * @param {() => void} props.onCancel
 * @param {boolean} [props.compact] Smaller layout for the Cashier screen.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 * @param {string} [props.initialSugar] Preselected sugar level (from the quiz).
 * @param {string[]} [props.initialToppings] Preselected topping names (from the quiz).
 * @param {(message: string) => void} [props.onVoiceAnnounce] Kiosk voice feedback.
 */
export default function CustomizeDialog({
  drink,
  onAdd,
  onCancel,
  compact = false,
  t = (text) => text,
  initialSugar = "100%",
  initialToppings = [],
  onVoiceAnnounce = () => {},
}) {
  const [size, setSize] = useState(SIZES[0]);
  const [sugar, setSugar] = useState(initialSugar);
  const [ice, setIce] = useState("Regular Ice");
  const [toppings, setToppings] = useState(() =>
    TOPPINGS.filter((topping) => initialToppings.includes(topping.name))
  );
  const [quantity, setQuantity] = useState(1);
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    function getFocusableElements() {
      return [...dialog.querySelectorAll(
        'a[href], area[href], button, input:not([type="hidden"]), select, textarea, [tabindex]'
      )].filter((element) =>
        !element.matches(":disabled")
        && element.tabIndex >= 0
        && element.getClientRects().length > 0
        && !element.closest('[aria-hidden="true"]')
      );
    }

    function keepFocusInDialog(event) {
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;

      const focusableElements = getFocusableElements();
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;

      if (!first) {
        event.preventDefault();
        dialog.focus();
      } else if (event.shiftKey && (activeElement === first || !dialog.contains(activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (activeElement === last || !dialog.contains(activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", keepFocusInDialog, true);
    getFocusableElements()[0]?.focus();

    return () => {
      document.removeEventListener("keydown", keepFocusInDialog, true);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  const iceLevels = iceLevelsForCategory(drink.category);
  const item = { drinkId: drink.id, name: drink.name, basePrice: drink.price, size, sugar, ice, toppings, quantity };

  function toggleTopping(topping) {
    const selected = !toppings.some((x) => x.name === topping.name);
    setToppings(selected ? [...toppings, topping] : toppings.filter((x) => x.name !== topping.name));
  }

  function updateQuantity(nextQuantity) {
    if (nextQuantity === quantity) return;
    setQuantity(nextQuantity);
    onVoiceAnnounce(`${t("Quantity updated to")} ${nextQuantity}.`);
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="customize-title">
      <div ref={dialogRef} className={`dialog ${compact ? "dialog-compact" : ""}`}>
        <h2 id="customize-title">{t(drink.name)}</h2>

        <OptionGroup label={t("Size")}>
          {SIZES.map((s) => (
            <Choice key={s.label} selected={size.label === s.label} onClick={() => setSize(s)}>
              {t(s.label)}
              {s.extra > 0 && ` (+${money(s.extra)})`}
            </Choice>
          ))}
        </OptionGroup>

        <OptionGroup label={t("Sugar")}>
          {SUGAR_LEVELS.map((s) => (
            <Choice key={s} selected={sugar === s} onClick={() => setSugar(s)}>
              {t(s)}
            </Choice>
          ))}
        </OptionGroup>

        <OptionGroup label={t("Ice")}>
          {iceLevels.map((i) => (
            <Choice key={i} selected={ice === i} onClick={() => setIce(i)}>
              {t(i)}
            </Choice>
          ))}
        </OptionGroup>

        <OptionGroup label={t("Toppings (choose any)")}>
          {TOPPINGS.map((topping) => (
            <Choice
              key={topping.name}
              selected={toppings.some((x) => x.name === topping.name)}
              onClick={() => toggleTopping(topping)}
            >
              {t(topping.name)} (+{money(topping.price)})
            </Choice>
          ))}
        </OptionGroup>

        <div className="qty-row">
          <span className="option-label">{t("Quantity")}</span>
          <button className="btn qty-btn" aria-label={t("Decrease quantity")} onClick={() => updateQuantity(Math.max(1, quantity - 1))}>
            −
          </button>
          <span className="qty" aria-live="polite">
            {quantity}
          </span>
          <button className="btn qty-btn" aria-label={t("Increase quantity")} onClick={() => updateQuantity(quantity + 1)}>
            +
          </button>
        </div>

        <div className="dialog-actions">
          <button className="btn" onClick={onCancel}>
            {t("Cancel")}
          </button>
          <button className="btn btn-primary" onClick={() => onAdd(item)}>
            {t("Add to Order")} · {money(itemPrice(item))}
          </button>
        </div>
      </div>
    </div>
  );
}

function OptionGroup({ label, children }) {
  return (
    <fieldset className="option-group">
      <legend className="option-label">{label}</legend>
      <div className="choices">{children}</div>
    </fieldset>
  );
}

function Choice({ selected, onClick, children }) {
  return (
    <button type="button" className={`choice ${selected ? "choice-selected" : ""}`} aria-pressed={selected} onClick={onClick}>
      {children}
    </button>
  );
}

// One line per cart item, shared by the Kiosk and Cashier order panels.
export function itemSummary(item, t = (text) => text) {
  const parts = [
    t(item.size.label),
    `${item.sugar} ${t("sugar")}`,
    t(item.ice),
    ...item.toppings.map((topping) => t(topping.name)),
  ];

  return parts.join(" · ");
}
