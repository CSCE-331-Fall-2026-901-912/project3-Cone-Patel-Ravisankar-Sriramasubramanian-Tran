import { useRef, useState } from "react";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import { SIZES, SUGAR_LEVELS, iceLevelsForCategory, TOPPINGS } from "../data/menu.js";
import { MAX_TOPPING_PORTIONS } from "../../config/customization.js";
import { groupToppings, itemPrice } from "../data/orders.js";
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
  // Portions of each topping by name (0 or missing = not chosen).
  const [toppingCounts, setToppingCounts] = useState(() =>
    Object.fromEntries(initialToppings.map((name) => [name, 1]))
  );
  const [quantity, setQuantity] = useState(1);
  const dialogRef = useRef(null);

  useDialogFocus(dialogRef);
  useEscapeKey(onCancel);

  const iceLevels = iceLevelsForCategory(drink.category);
  // One entry per portion, in menu order (a double Boba is listed twice).
  const toppings = TOPPINGS.flatMap((topping) =>
    Array.from({ length: toppingCounts[topping.name] ?? 0 }, () => topping)
  );
  const item = { drinkId: drink.id, name: drink.name, basePrice: drink.price, size, sugar, ice, toppings, quantity };

  function setToppingCount(topping, count) {
    setToppingCounts((counts) => ({ ...counts, [topping.name]: count }));
    if (count > 0) onVoiceAnnounce(`${t(topping.name)}: ${count}.`);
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
          {TOPPINGS.map((topping) => {
            const count = toppingCounts[topping.name] ?? 0;
            const name = t(topping.name);
            return (
              <span key={topping.name} className={`topping-choice ${count ? "topping-choice-selected" : ""}`}>
                <Choice selected={count > 0} onClick={() => setToppingCount(topping, count ? 0 : 1)}>
                  {name} (+{money(topping.price)})
                </Choice>
                {count > 0 && (
                  <span className="topping-stepper">
                    <button
                      type="button"
                      className="topping-step"
                      aria-label={`${t("Remove one")} ${name}`}
                      disabled={count <= 1}
                      onClick={() => setToppingCount(topping, count - 1)}
                    >
                      −
                    </button>
                    <span className="topping-count" aria-live="polite" aria-label={`${name}: ${count}`}>
                      {count}
                    </span>
                    <button
                      type="button"
                      className="topping-step"
                      aria-label={`${t("Add another")} ${name}`}
                      disabled={count >= MAX_TOPPING_PORTIONS}
                      onClick={() => setToppingCount(topping, count + 1)}
                    >
                      +
                    </button>
                  </span>
                )}
              </span>
            );
          })}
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
    ...groupToppings(item.toppings).map(({ name, count }) => `${t(name)}${count > 1 ? ` ×${count}` : ""}`),
  ];

  return parts.join(" · ");
}
