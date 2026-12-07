import { useCallback, useRef, useState } from "react";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import { money } from "../data/store.js";
import "./KioskPayment.css";

const CARD_PROCESSING_MS = 1200; // short pause so "Processing…" reads like a real card reader

/**
 * Kiosk payment step, shown after the customer reviews their order.
 * Card: a card-reader screen; the order is placed once the payment goes through.
 * Cash: the order is placed now and the customer pays at the counter.
 * @param {object} props
 * @param {number} props.total Order total shown to the customer.
 * @param {boolean} props.submitting True while the order is being placed.
 * @param {string} [props.error] Why the last attempt failed.
 * @param {(payment: "Card"|"Cash") => void} props.onPay Places the order.
 * @param {() => void} props.onClose Back to the order review.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function KioskPayment({ total, submitting, error, onPay, onClose, t = (text) => text }) {
  const dialogRef = useRef(null);
  const [method, setMethod] = useState(null); // null = choosing, "Card" or "Cash"
  const [processing, setProcessing] = useState(false);
  const busy = submitting || processing;

  useDialogFocus(dialogRef);
  useEscapeKey(useCallback(() => {
    if (busy) return;
    if (method) setMethod(null);
    else onClose();
  }, [busy, method, onClose]));

  function payByCard() {
    setProcessing(true);
    setTimeout(() => {
      setProcessing(false);
      onPay("Card");
    }, CARD_PROCESSING_MS);
  }

  return (
    <div className="overlay" role="presentation">
      <div className="dialog kiosk-payment" role="dialog" aria-modal="true" aria-labelledby="kiosk-payment-title" ref={dialogRef}>
        {!method && (
          <>
            <h2 id="kiosk-payment-title">{t("How would you like to pay?")}</h2>
            <p className="kiosk-payment-total">
              {t("Total")}: <strong>{money(total)}</strong>
            </p>
            <div className="kiosk-payment-options">
              <button type="button" className="kiosk-payment-option" onClick={() => setMethod("Card")} autoFocus>
                <span className="kiosk-payment-icon" aria-hidden="true">💳</span>
                <span className="kiosk-payment-name">{t("Card")}</span>
                <span className="muted small">{t("Credit or debit card, paid here")}</span>
              </button>
              <button type="button" className="kiosk-payment-option" onClick={() => setMethod("Cash")}>
                <span className="kiosk-payment-icon" aria-hidden="true">💵</span>
                <span className="kiosk-payment-name">{t("Cash")}</span>
                <span className="muted small">{t("Pay at the counter")}</span>
              </button>
            </div>
            <button type="button" className="btn btn-lg" onClick={onClose}>
              {t("Back to order review")}
            </button>
          </>
        )}

        {method === "Card" && (
          <>
            <h2 id="kiosk-payment-title">{t("Pay with card")}</h2>
            <div className={`kiosk-card-reader${busy ? " kiosk-card-reader-busy" : ""}`} aria-hidden="true">
              <span className="kiosk-card-reader-screen">{busy ? "…" : money(total)}</span>
              <span className="kiosk-card-reader-slot" />
            </div>
            <p aria-live="polite">
              {busy ? t("Processing payment…") : t("Tap, insert or swipe your card on the card reader.")}
            </p>
            {error && <p className="kiosk-payment-error" role="alert">{error}</p>}
            <button type="button" className="btn btn-primary btn-lg" onClick={payByCard} disabled={busy} autoFocus>
              {busy ? t("Processing payment…") : `${t("Pay")} ${money(total)} ${t("by card")}`}
            </button>
            <button type="button" className="btn" onClick={() => setMethod(null)} disabled={busy}>
              {t("Choose a different way to pay")}
            </button>
            <p className="muted small">{t("Demo kiosk: no real card is charged.")}</p>
          </>
        )}

        {method === "Cash" && (
          <>
            <h2 id="kiosk-payment-title">{t("Pay with cash")}</h2>
            <p>
              {t("Place your order now, then pay")} <strong>{money(total)}</strong> {t("in cash at the counter.")}{" "}
              {t("Show the cashier your order number.")}
            </p>
            {error && <p className="kiosk-payment-error" role="alert">{error}</p>}
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onPay("Cash")} disabled={busy} autoFocus>
              {submitting ? t("Submitting…") : t("Place order")}
            </button>
            <button type="button" className="btn" onClick={() => setMethod(null)} disabled={busy}>
              {t("Choose a different way to pay")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
