import { useRef, useState } from "react";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import { NOT_OFFERED, SIZES, TOPPINGS, TOPPING_GROUPS, choicesFor } from "../data/menu.js";
import { MAX_TOPPING_PORTIONS, MAX_TOTAL_TOPPINGS } from "../../config/customization.js";
import { choiceLabels, groupToppings, itemPrice } from "../data/orders.js";
import { money } from "../data/store.js";
import { drinkImageUrl } from "../data/drinkImages.js";

/**
 * Size / sugar / ice / toppings / quantity picker, shared by the Kiosk and Cashier.
 * @param {object} props
 * @param {import("../data/api.js").MenuItem} props.drink
 * @param {(item: import("../data/orders.js").CartItem) => void} props.onAdd Called
 *   with the customized line (without cartId).
 * @param {() => void} props.onCancel
 * @param {boolean} [props.compact] Smaller layout for the Cashier screen.
 * @param {boolean} [props.showPhoto] Small photo of the drink under its name (Cashier).
 * @param {(text: string) => string} [props.t] Kiosk translator.
 * @param {string} [props.initialSugar] Preselected sugar level (from the quiz).
 * @param {string[]} [props.initialToppings] Preselected topping names (from the quiz).
 * @param {(message: string) => void} [props.onVoiceAnnounce] Kiosk voice feedback.
 * A drink can have at most MAX_TOTAL_TOPPINGS toppings in total; at the limit the
 * toppings that aren't chosen are greyed out and can't be added.
 * @param {import("../data/orders.js").CartItem} [props.editItem] Order line being
 *   edited (Cashier): its choices are preselected and the button saves instead of adds.
 */
export default function CustomizeDialog({
  drink,
  onAdd,
  onCancel,
  compact = false,
  showPhoto = false,
  t = (text) => text,
  initialSugar = "100%",
  initialToppings = [],
  onVoiceAnnounce = () => {},
  editItem = null,
}) {
  // Only the choices this item's category offers (water: ice only; snacks:
  // none; hot drinks: Hot only). Choices it doesn't offer are saved as NOT_OFFERED.
  const choices = choicesFor(drink.category);
  const sizes = SIZES.filter((s) => choices.sizes.includes(s.label));
  const [size, setSize] = useState(() =>
    sizes.find((s) => s.label === editItem?.size.label) ?? sizes[0] ??
      SIZES.find((s) => s.label === NOT_OFFERED.size)
  );
  const [sugar, setSugar] = useState(() => {
    const wanted = editItem?.sugar ?? initialSugar;
    return choices.sugar.includes(wanted) ? wanted : choices.sugar.length ? "100%" : NOT_OFFERED.sugar;
  });
  const [ice, setIce] = useState(() => {
    const wanted = editItem?.ice ?? "Regular Ice";
    return choices.ice.includes(wanted) ? wanted : choices.ice[0] ?? NOT_OFFERED.ice;
  });
  // Portions of each topping by name (0 or missing = not chosen).
  const [toppingCounts, setToppingCounts] = useState(() =>
    editItem
      ? Object.fromEntries(groupToppings(editItem.toppings).map(({ name, count }) => [name, count]))
      // The drink quiz can suggest more than the limit, so only the first few are kept.
      : Object.fromEntries(initialToppings.slice(0, MAX_TOTAL_TOPPINGS).map((name) => [name, 1]))
  );
  // Toppings taken out when Hot was chosen, shown in a note until the ice changes.
  const [removedForHot, setRemovedForHot] = useState([]);
  const [quantity, setQuantity] = useState(editItem?.quantity ?? 1);
  const dialogRef = useRef(null);
  const pressedOutside = useRef(false);
  const addButtons = useRef({}); // topping name -> its + button

  useDialogFocus(dialogRef);
  useEscapeKey(onCancel);

  const image = drinkImageUrl(drink);
  const hot = ice === "Hot";
  const offeredToppings = TOPPINGS.filter((topping) => choices.toppings.includes(topping.name));
  // One entry per portion, in menu order (a double Boba is listed twice).
  // Cold-only toppings are left out of a hot drink.
  const toppings = offeredToppings.filter((topping) => !(hot && topping.coldOnly)).flatMap((topping) =>
    Array.from({ length: toppingCounts[topping.name] ?? 0 }, () => topping)
  );
  const item = {
    drinkId: drink.id, name: drink.name, category: drink.category, basePrice: drink.price,
    size, sugar, ice, toppings, quantity,
  };

  // Portions chosen across every topping. At MAX_TOTAL_TOPPINGS nothing more can be added.
  const toppingTotal = toppings.length;
  const atToppingLimit = toppingTotal >= MAX_TOTAL_TOPPINGS;

  function setToppingCount(topping, count) {
    // Hard limit: never more than MAX_TOTAL_TOPPINGS portions in the drink.
    const others = toppingTotal - (toppingCounts[topping.name] ?? 0);
    if (count > MAX_TOTAL_TOPPINGS - others) {
      onVoiceAnnounce(`${t("Topping limit reached")}: ${MAX_TOTAL_TOPPINGS}.`);
      return;
    }
    setToppingCounts((counts) => ({ ...counts, [topping.name]: count }));
    onVoiceAnnounce(count > 0 ? `${t(topping.name)}: ${count}.` : `${t("Removed")} ${t(topping.name)}.`);
  }

  /** − button: one fewer portion. At zero its − disappears, so focus moves to +. */
  function removePortion(topping, count) {
    setToppingCount(topping, count - 1);
    if (count === 1) addButtons.current[topping.name]?.focus();
  }

  function chooseIce(level) {
    if (level === ice) return;
    setIce(level);
    setRemovedForHot([]);
    if (level !== "Hot") return;
    // Hot drink: take out cold-only toppings and say which ones.
    const removed = TOPPINGS.filter((topping) => topping.coldOnly && toppingCounts[topping.name]);
    if (!removed.length) return;
    setToppingCounts((counts) => ({ ...counts, ...Object.fromEntries(removed.map((topping) => [topping.name, 0])) }));
    const names = removed.map((topping) => t(topping.name));
    setRemovedForHot(names);
    onVoiceAnnounce(`${t("Removed")} ${names.join(", ")}: ${t("Cold drinks only")}.`);
  }

  function updateQuantity(nextQuantity) {
    if (nextQuantity === quantity) return;
    setQuantity(nextQuantity);
    onVoiceAnnounce(`${t("Quantity updated to")} ${nextQuantity}.`);
  }

  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customize-title"
      // Tapping the dimmed area outside the popup closes it, like Cancel.
      // (Only a press that starts and ends outside, so dragging out of the popup doesn't.)
      onPointerDown={(event) => { pressedOutside.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (pressedOutside.current && event.target === event.currentTarget) onCancel();
        pressedOutside.current = false;
      }}
    >
      <div ref={dialogRef} className={`dialog ${compact ? "dialog-compact" : ""}`}>
        <h2 id="customize-title">{t(drink.name)}</h2>
        {/* Cashier: a small photo under the name so the right drink is easy to confirm. */}
        {showPhoto && image && <img className="customize-thumb" src={image} alt="" />}

        {sizes.length > 0 && <OptionGroup label={t("Size")}>
          {sizes.map((s) => (
            <Choice key={s.label} selected={size.label === s.label} onClick={() => setSize(s)}>
              {t(s.label)}
              {s.extra > 0 && ` (+${money(s.extra)})`}
            </Choice>
          ))}
        </OptionGroup>}

        {choices.sugar.length > 0 && <OptionGroup label={t("Sugar")}>
          {choices.sugar.map((s) => (
            <Choice key={s} selected={sugar === s} onClick={() => setSugar(s)}>
              {t(s)}
            </Choice>
          ))}
        </OptionGroup>}

        {/* Only when there's a real choice: Ice Blended is always Regular Ice and Hot drinks are always Hot. */}
        {choices.ice.length > 1 && <OptionGroup label={t("Ice")}>
          {choices.ice.map((i) => (
            <Choice key={i} selected={ice === i} onClick={() => chooseIce(i)}>
              {t(i)}
            </Choice>
          ))}
        </OptionGroup>}

        {TOPPING_GROUPS.filter((group) => offeredToppings.some((topping) => topping.group === group)).map((group) => (
          <fieldset key={group} className="option-group">
            <legend className="option-label">{t(group)}</legend>
            <ul className="topping-list">
              {offeredToppings.filter((topping) => topping.group === group).map((topping) => {
                const unavailable = hot && topping.coldOnly;
                const count = unavailable ? 0 : toppingCounts[topping.name] ?? 0;
                const name = t(topping.name);
                return (
                  <li
                    key={topping.name}
                    className={`topping-row${count ? " topping-row-selected" : ""}${unavailable ? " topping-row-off" : ""}${atToppingLimit && !count && !unavailable ? " topping-row-blocked" : ""}`}
                  >
                    {/* Tapping the name adds the topping, or takes it out completely. */}
                    <button
                      type="button"
                      className="topping-row-name"
                      aria-pressed={count > 0}
                      disabled={unavailable || (count === 0 && atToppingLimit)}
                      onClick={() => setToppingCount(topping, count ? 0 : 1)}
                    >
                      <span className="topping-name">{name}</span>
                      <span className="topping-price">
                        {unavailable ? t("Cold drinks only") : `+${money(topping.price)}`}
                      </span>
                    </button>
                    {!unavailable && (
                      <span className="topping-stepper">
                        {count > 0 && (
                          <>
                            <button
                              type="button"
                              className="topping-step"
                              aria-label={`${t("Remove one")} ${name}`}
                              onClick={() => removePortion(topping, count)}
                            >
                              −
                            </button>
                            <span className="topping-count" aria-live="polite" aria-label={`${name}: ${count}`}>
                              {count}
                            </span>
                          </>
                        )}
                        <button
                          type="button"
                          ref={(element) => { addButtons.current[topping.name] = element; }}
                          className="topping-step"
                          aria-label={`${t(count ? "Add another" : "Add")} ${name}`}
                          disabled={count >= MAX_TOPPING_PORTIONS || atToppingLimit}
                          onClick={() => setToppingCount(topping, count + 1)}
                        >
                          +
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
        {/* Only says something when there's news: the limit was reached, or Hot took toppings out. */}
        {offeredToppings.length > 0 && <p className="topping-note" role="status">
          {[
            atToppingLimit && `${t("Topping limit reached")} (${MAX_TOTAL_TOPPINGS})`,
            removedForHot.length > 0 && `${t("Removed")} ${removedForHot.join(", ")} · ${t("Cold drinks only")}`,
          ].filter(Boolean).join(" · ")}
        </p>}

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
            {t(editItem ? "Save Changes" : "Add to Order")} · {money(itemPrice(item))}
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

/**
 * One line per cart item, shared by the Kiosk and Cashier order panels. Only
 * the choices the item's category offers are listed (a snack lists none).
 */
export function itemSummary(item, t = (text) => text) {
  const parts = [
    ...choiceLabels(item, t),
    ...groupToppings(item.toppings).map(({ name, count }) => `${t(name)}${count > 1 ? ` ×${count}` : ""}`),
  ];

  return parts.join(" · ");
}
