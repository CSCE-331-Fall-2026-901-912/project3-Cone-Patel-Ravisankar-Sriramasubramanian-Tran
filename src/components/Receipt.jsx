import { itemSummary } from "./CustomizeDialog.jsx";
import { groupToppings, itemPrice, TAX_RATE } from "../data/orders.js";
import { money } from "../data/store.js";
import { useRef } from "react";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import CupArt, { describeDesign } from "./CupArt.jsx";
import "./Receipt.css";

/**
 * Small popup receipt shown after checkout (Kiosk and Cashier).
 * @param {{ order: object, onClose: () => void }} props `order` is the checkout
 *   result plus the cart items, payment and time; discount and rewards rows only
 *   show for signed-in rewards orders.
 */
export default function Receipt({ order, onClose }) {
  useEscapeKey(onClose);
  const dialogRef = useRef(null);
  useDialogFocus(dialogRef);

  return (
    <div ref={dialogRef} className="overlay" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
      <div className="dialog receipt">
        <h2 id="receipt-title">Receipt</h2>
        <p className="receipt-meta">
          Order #{order.number} · {new Date(order.placedAt).toLocaleString()}
        </p>
        {order.customerName && <p className="receipt-meta">Customer: {order.customerName}</p>}

        <ul className="receipt-items">
          {order.items.map((item) => (
            <li key={item.cartId}>
              <div className="receipt-row">
                <strong>{item.quantity} × {item.name}</strong>
                <span>{money(itemPrice(item))}</span>
              </div>
              <div className="receipt-row muted small">
                <span>Base drink (each)</span><span>{money(item.basePrice)}</span>
              </div>
              {item.size.extra > 0 && (
                <div className="receipt-row muted small">
                  <span>{item.size.label} size (each)</span><span>+{money(item.size.extra)}</span>
                </div>
              )}
              {groupToppings(item.toppings).map((t) => (
                <div key={t.name} className="receipt-row muted small">
                  <span>{t.name}{t.count > 1 ? ` ×${t.count}` : ""} (each)</span><span>+{money(t.price * t.count)}</span>
                </div>
              ))}
              <div className="muted small">{itemSummary(item)}</div>
            </li>
          ))}
        </ul>

        <div className="receipt-row"><span>Subtotal</span><span>{money(order.subtotal)}</span></div>
        {order.discount > 0 && (
          <div className="receipt-row">
            <span>Reward ({order.rewards?.pointsRedeemed} pts)</span><span>−{money(order.discount)}</span>
          </div>
        )}
        <div className="receipt-row">
          <span>Tax ({(TAX_RATE * 100).toFixed(2)}%)</span><span>{money(order.tax)}</span>
        </div>
        <div className="receipt-row receipt-total"><span>Total</span><span>{money(order.total)}</span></div>
        <p className="muted small">
          {order.payAtCounter ? `Pay ${money(order.total)} in cash at the counter` : `Paid by ${order.payment}`}
        </p>
        {order.rewards && (
          <div className="receipt-rewards muted small">
            <div className="receipt-row"><span>Rewards member</span><span>{order.rewards.maskedEmail}</span></div>
            <div className="receipt-row"><span>Points earned</span><span>+{order.rewards.pointsEarned}</span></div>
            {order.rewards.pointsRedeemed > 0 && (
              <div className="receipt-row"><span>Points redeemed</span><span>−{order.rewards.pointsRedeemed}</span></div>
            )}
            <div className="receipt-row"><span>Points balance</span><span>{order.rewards.balance}</span></div>
          </div>
        )}
        {order.cupDesign && (
          <div className="receipt-cup">
            <CupArt design={order.cupDesign} width={40} />
            <span className="small">
              <strong>Custom cup</strong> (all drinks): {describeDesign(order.cupDesign)}
            </span>
          </div>
        )}

        <div className="dialog-actions">
          <button className="btn" onClick={() => window.print()}>Print</button>
          <button className="btn btn-primary" autoFocus onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}