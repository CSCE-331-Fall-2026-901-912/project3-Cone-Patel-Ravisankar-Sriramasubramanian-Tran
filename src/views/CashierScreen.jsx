import { useEffect, useRef, useState } from "react";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { fetchMenu, fetchEmployees } from "../data/api.js";
import { placeOrder, itemPrice, orderTotals, getActiveOrders, ORDER_KEYS } from "../data/orders.js";
import { useLive, money } from "../data/store.js";
import CustomizeDialog, { itemSummary } from "../components/CustomizeDialog.jsx";
import Receipt from "../components/Receipt.jsx";
import AddedToBag, { ADDED_TO_BAG_MS } from "../components/AddedToBag.jsx";
import ClockInOut from "../components/ClockInOut.jsx";
import CashierRewardsLookup, { checkRedemption, RedeemVerification } from "../components/CashierRewardsLookup.jsx";
import { sortCategories } from "../data/menu.js";
import { rewardsEstimate, signOutRewards } from "../data/rewards.js";

// A looked-up rewards customer is cleared after this long without any activity
// at the register, so the next customer can't use their account.
const REWARDS_IDLE_MS = 2 * 60 * 1000;

/**
 * Cashier register, built for speed: every drink on one screen, grouped by
 * category, with the current order always visible on the right. Orders are
 * tied to the signed-in employee on the server.
 */
export default function CashierScreen() {
  const [menu, setMenu] = useState([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState("");

  // Load the live menu from the backend.
  useEffect(() => {
    const controller = new AbortController();
    fetchMenu(controller.signal)
      .then(setMenu)
      .catch((err) => err.name !== "AbortError" && setMenuError(err.message))
      .finally(() => setMenuLoading(false));
    return () => controller.abort();
  }, []);

  const categories = sortCategories(new Set(menu.map((d) => d.category)));
  const [employees, setEmployees] = useState([]);
  const [employeeError, setEmployeeError] = useState("");

  // Load the real employees from the database for the cashier dropdown.
  useEffect(() => {
    fetchEmployees()
      .then((list) => {
        setEmployees(list);
      })
      .catch((err) => setEmployeeError(err.message));
  }, []);

  const openOrders = useLive(getActiveOrders, ORDER_KEYS);

  const [employeeId, setEmployeeId] = useState("");
  const [customizing, setCustomizing] = useState(null);
  // Order line being edited in the customize dialog (null when adding a new drink).
  const [editingLine, setEditingLine] = useState(null);
  // Brief full-screen "Added to bag" after a drink is added (a key that restarts it).
  const [addedToast, setAddedToast] = useState(null);
  const addedToastTimer = useRef(null);
  useEffect(() => () => clearTimeout(addedToastTimer.current), []);
  const [cart, setCart] = useState([]);
  const [search, setSearch] = useState("");
  const [pendingPayment, setPendingPayment] = useState(null);
  const confirmRef = useRef(null);
  useDialogFocus(confirmRef, Boolean(pendingPayment));
  const [receipt, setReceipt] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [orderError, setOrderError] = useState("");
  // Rewards customer on this order (see CashierRewardsLookup) and the points typed
  // to redeem. Only a valid amount (a tier the balance and order allow) is applied.
  const [rewardsCustomer, setRewardsCustomer] = useState(null);
  const [redeemInput, setRedeemInput] = useState("");
  const [rewardsNotice, setRewardsNotice] = useState("");
  const rewardsTokenRef = useRef(null);
  const checkoutKeyRef = useRef(null);
  const checkoutSignatureRef = useRef(null);

  const redemption = rewardsCustomer
    ? checkRedemption(redeemInput, rewardsCustomer.account.points, orderTotals(cart).subtotal)
    : { points: 0, discount: 0, error: "" };
  const redeemPoints = redemption.points;
  // A discount is only "authorized" once the customer has verified by email code;
  // until then it's a pending preview and payment asks for verification first.
  const redemptionAuthorized = redeemPoints > 0 && Boolean(rewardsCustomer?.verified);
  const needsVerification = redeemPoints > 0 && !rewardsCustomer?.verified;

  // With a rewards customer, totals include the reward (taken off before tax).
  const { subtotal, tax, total, discount, pointsEarned } = rewardsCustomer
    ? rewardsEstimate(cart, redeemPoints)
    : { ...orderTotals(cart), discount: 0, pointsEarned: 0 };
  // Drinks in the order, counting quantities ("Total (3 items)").
  const drinkCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const canEarn = Boolean(rewardsCustomer?.verified || rewardsCustomer?.earnTicket);
  const pendingPoints = canEarn && cart.length > 0 ? pointsEarned : 0;
  const employee = employees.find((e) => e.id === Number(employeeId));
  // Close the payment confirmation with the Escape key.
  useEffect(() => {
    if (!pendingPayment) return undefined;
    const onKey = (e) => e.key === "Escape" && setPendingPayment(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingPayment]);

  useEffect(() => {
    rewardsTokenRef.current = rewardsCustomer?.token ?? null;
  }, [rewardsCustomer]);

  /** Forgets the rewards customer and ends a verified sign-in on the server. */
  function clearRewardsCustomer({ endOnServer = true, notice = "" } = {}) {
    if (endOnServer && rewardsTokenRef.current) signOutRewards(rewardsTokenRef.current);
    rewardsTokenRef.current = null;
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setRewardsCustomer(null);
    setRedeemInput("");
    setRewardsNotice(notice);
  }

  function changeRewardsCustomer(next) {
    if (!next) {
      clearRewardsCustomer();
      return;
    }
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setRewardsCustomer(next);
    setRedeemInput("");
    setRewardsNotice("");
  }

  /**
   * The customer verified at payment: upgrade them to a verified sign-in (keeping
   * the typed redemption) and charge right away.
   */
  function verifiedAtPayment(session) {
    const verified = {
      ...rewardsCustomer,
      account: session.account,
      verified: true,
      earnTicket: null,
      token: session.token,
      email: null,
      expiresAt: session.expiresAt,
    };
    rewardsTokenRef.current = session.token;
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setRewardsCustomer(verified);
    charge(pendingPayment, verified);
  }

  // Clear the customer when their check-in or sign-in ends, or after inactivity.
  useEffect(() => {
    if (!rewardsCustomer) return undefined;
    const expire = window.setTimeout(
      () => clearRewardsCustomer({ endOnServer: false, notice: "The customer's rewards check-in ended." }),
      Math.max(0, (rewardsCustomer.expiresAt ?? Date.now() + REWARDS_IDLE_MS) - Date.now())
    );
    let idle;
    const restart = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(
        () => clearRewardsCustomer({ notice: "Customer rewards were cleared after inactivity." }),
        REWARDS_IDLE_MS
      );
    };
    const events = ["pointerdown", "keydown", "touchstart"];
    events.forEach((name) => window.addEventListener(name, restart, { passive: true }));
    restart();
    return () => {
      window.clearTimeout(expire);
      window.clearTimeout(idle);
      events.forEach((name) => window.removeEventListener(name, restart));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rewardsCustomer]);

  // Leaving the register or closing the page ends a verified sign-in too.
  useEffect(() => {
    const end = () => rewardsTokenRef.current && signOutRewards(rewardsTokenRef.current);
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      end();
    };
  }, []);

  /** Starts a new order: empties the cart and forgets the rewards customer. */
  function resetOrder() {
    setCart([]);
    clearRewardsCustomer();
  }

const query = search.trim().toLowerCase();
const visibleMenu = query ? menu.filter((d) => d.name.toLowerCase().includes(query)) : menu;

  // Category bar: jumps to a section of the full menu (it doesn't filter).
  const shownCategories = categories.filter((c) => visibleMenu.some((d) => d.category === c));
  const categoryHeadings = useRef({}); // category -> its <h2>
  const [currentCategory, setCurrentCategory] = useState("");
  const jumpingUntil = useRef(0); // while a jump scrolls, keep its category highlighted

  /** Scrolls the menu to a category and moves focus to its heading. */
  function jumpToCategory(category) {
    const heading = categoryHeadings.current[category];
    if (!heading) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    heading.focus({ preventScroll: true });
    jumpingUntil.current = Date.now() + 1000;
    setCurrentCategory(category);
  }

  // Highlights the category whose section is at the top of the menu while scrolling.
  const shownKey = shownCategories.join("|");
  useEffect(() => {
    const sections = Object.values(categoryHeadings.current)
      .filter((heading) => heading?.isConnected)
      .map((heading) => heading.closest(".cashier-category"));
    if (!sections.length || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < jumpingUntil.current) return;
        const top = entries.filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setCurrentCategory(top.target.dataset.category);
      },
      { rootMargin: "0px 0px -70% 0px" }
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [shownKey]);

  function addToCart(item) {
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    if (editingLine) {
      // Editing: replace that line in place, keeping its spot in the order.
      setCart(cart.map((line) => (line.cartId === editingLine.cartId ? { ...item, cartId: line.cartId } : line)));
    } else {
      setCart([...cart, { ...item, cartId: crypto.randomUUID() }]);
      clearTimeout(addedToastTimer.current);
      setAddedToast(Date.now());
      addedToastTimer.current = setTimeout(() => setAddedToast(null), ADDED_TO_BAG_MS);
    }
    closeCustomize();
  }

  function closeCustomize() {
    setCustomizing(null);
    setEditingLine(null);
  }

  /** Reopens the customize dialog for an order line, with its choices selected. */
  function editLine(line) {
    const drink = menu.find((d) => d.id === line.drinkId)
      ?? { id: line.drinkId, name: line.name, price: line.basePrice, category: "" };
    setEditingLine(line);
    setCustomizing(drink);
  }

  function changeQuantity(cartId, amount) {
    checkoutKeyRef.current = null;
    checkoutSignatureRef.current = null;
    setCart((current) => current
      .map((item) => item.cartId === cartId
        ? { ...item, quantity: item.quantity + amount }
        : item)
      .filter((item) => item.quantity > 0));
  }

  /**
   * Places the order. A verified customer earns and redeems; a looked-up one only
   * earns (the payment dialog verifies first whenever points are being redeemed).
   * @param {"Cash"|"Card"} payment
   * @param {object|null} [customer] Defaults to the current rewards customer.
   */
  async function charge(payment, customer = rewardsCustomer) {
    if (submitting || cart.length === 0) return;
    setPendingPayment(null);
    setSubmitting(true);
    setOrderError("");
    const signature = JSON.stringify({
      cart, payment,
      rewards: customer?.verified
        ? { token: customer.token, redeemPoints }
        : customer?.earnTicket ? { earnTicket: customer.earnTicket } : null,
    });
    if (checkoutSignatureRef.current !== signature) {
      checkoutSignatureRef.current = signature;
      checkoutKeyRef.current = crypto.randomUUID();
    }
    let rewards = null;
    if (customer?.verified) {
      // The same key is reused if this charge is retried, so it can't count twice.
      rewards = { token: customer.token, requestKey: checkoutKeyRef.current, redeemPoints };
    } else if (customer?.earnTicket) {
      rewards = { earnTicket: customer.earnTicket }; // earn only; the ticket has its own key
    }
    try {
      const result = await placeOrder(cart, {
        source: "Cashier", employee: employee?.name ?? null, payment, rewards,
        idempotencyKey: checkoutKeyRef.current,
      });
      // Guest orders say "Guest"; rewards orders show the member's first name, or
      // their masked email when there's no name to show.
      const customerName = result.rewards ? (result.rewards.firstName ?? result.rewards.maskedEmail) : "Guest";
      setReceipt({ ...result, items: cart, payment, customerName, placedAt: Date.now() });
      setCart([]);
      // Next customer. The server already ended a verified sign-in with this order.
      clearRewardsCustomer({ endOnServer: false });
    } catch (error) {
      if (rewards && error.status === 401) {
        clearRewardsCustomer({ endOnServer: false });
        setOrderError("Order not submitted: the customer's rewards check-in ended. Look them up again or charge as a guest.");
      } else {
        setOrderError(`Order not submitted: ${error.message}`);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cashier">
      <header className="cashier-header">
        <h1>Cashier</h1>
        <div className="cashier-header-right">
          <span className="muted-light">{openOrders.length} orders in kitchen</span>
          <label className="employee-select">
            Employee
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              {/* Nobody is picked until they choose their name; the shift starts at Clock in. */}
              <option value="">Select your name</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <ClockInOut employee={employee} />
        </div>
      </header>

      <div className="cashier-body">
        <section className="cashier-menu" aria-label="Menu">
          {/* One compact row that stays at the top: search, then the category bar. */}
          <div className="cashier-toolbar">
            <div className="cashier-search">
              <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
              <label htmlFor="cashier-search-input" className="visually-hidden">Search drinks</label>
              <input
                id="cashier-search-input"
                type="search"
                placeholder="Search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setSearch("")}>
                  <span aria-hidden="true">✕</span>
                </button>
              )}
            </div>
            {shownCategories.length > 1 && (
              <nav className="cashier-jump" aria-label="Jump to category">
                {shownCategories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`cashier-jump-btn${c === currentCategory ? " cashier-jump-current" : ""}`}
                    aria-current={c === currentCategory ? "location" : undefined}
                    onClick={() => jumpToCategory(c)}
                  >
                    {c}
                  </button>
                ))}
              </nav>
            )}
          </div>
          <p className="muted" role="status">
            {query && visibleMenu.length === 0 ? `No drinks match "${search.trim()}".` : ""}
          </p>
          {menuLoading && <p className="muted" role="status">Loading menu...</p>}
          {menuError && <p className="muted" role="alert">{menuError}</p>}
          {shownCategories.map((c) => (
            <div key={c} className="cashier-category" data-category={c}>
              <h2 ref={(element) => { categoryHeadings.current[c] = element; }} tabIndex={-1}>{c}</h2>
              <div className="cashier-grid">
                {visibleMenu
                  .filter((d) => d.category === c)
                  .map((drink) => (
                    <button key={drink.id} className="cashier-item" onClick={() => setCustomizing(drink)}>
                      <span>{drink.name}</span>
                      <span className="cashier-item-price">{money(drink.price)}</span>
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </section>

        <aside className="cashier-order" aria-label="Current order">
          <div className="cashier-order-head">
            <h2>Current Order</h2>
            <button className="btn-link" disabled={cart.length === 0 && !rewardsCustomer} onClick={resetOrder}>
              Clear
            </button>
          </div>

          {cart.length === 0 ? (
            <p className="muted cashier-order-empty">Select a drink to start an order.</p>
          ) : (
            <ul className="cart-list">
              {cart.map((item) => (
                <li key={item.cartId} className="cart-item">
                  <div className="cart-item-heading">
                    <strong className="cart-item-name">{item.quantity} × {item.name}</strong>
                    <span className="cart-item-price">{money(itemPrice(item))}</span>
                  </div>
                  <div className="cart-item-details muted small">{itemSummary(item)}</div>
                  <div className="cart-item-actions">
                    <div className="cart-quantity-controls" role="group" aria-label={`Quantity for ${item.name}`}>
                      <button type="button" className="btn qty-btn" onClick={() => changeQuantity(item.cartId, -1)} aria-label={`Decrease ${item.name} quantity`}>−</button>
                      <span className="qty" aria-live="polite">{item.quantity}</span>
                      <button type="button" className="btn qty-btn" onClick={() => changeQuantity(item.cartId, 1)} aria-label={`Increase ${item.name} quantity`}>+</button>
                    </div>
                    <button
                      type="button"
                      className="btn-link cart-item-edit"
                      onClick={() => editLine(item)}
                      aria-label={`Edit ${item.name}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn-link cart-item-remove"
                      onClick={() => {
                        checkoutKeyRef.current = null;
                        checkoutSignatureRef.current = null;
                        setCart(cart.filter((i) => i.cartId !== item.cartId));
                      }}
                      aria-label={`Remove ${item.name}`}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <CashierRewardsLookup
            customer={rewardsCustomer}
            onCustomerChange={changeRewardsCustomer}
            redeemInput={redeemInput}
            onRedeemInputChange={setRedeemInput}
            redemption={redemption}
            pendingPoints={pendingPoints}
            disabled={submitting}
          />
          {rewardsNotice && <p className="muted small" role="status">{rewardsNotice}</p>}

          <div className="cart-lines">
            <div><span>Subtotal</span><span>{money(subtotal)}</span></div>
            {discount > 0 && (
              <div className={`cashier-reward-line ${redemptionAuthorized ? "" : "cashier-reward-pending"}`}>
                <span>Reward ({redeemPoints} pts) · {redemptionAuthorized ? "verified" : "needs verification"}</span>
                <span>−{money(discount)}</span>
              </div>
            )}
            <div><span>Tax</span><span>{money(tax)}</span></div>
          </div>
          <div className="cart-total">
            <span>
              Total
              {drinkCount > 0 && (
                <span className="cart-total-count"> ({drinkCount} {drinkCount === 1 ? "item" : "items"})</span>
              )}
            </span>
            <span>{money(total)}</span>
          </div>
          {orderError && <p className="muted" role="alert">{orderError}</p>}
          <div className="pay-buttons">
            <button className="btn btn-primary btn-lg" disabled={cart.length === 0 || submitting} onClick={() => setPendingPayment("Cash")}>
              Cash
            </button>
            <button className="btn btn-primary btn-lg" disabled={cart.length === 0 || submitting} onClick={() => setPendingPayment("Card")}>
              Card
            </button>
          </div>
        </aside>
      </div>
      {pendingPayment && (
        <div ref={confirmRef} className="overlay" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          {needsVerification ? (
            <div className="dialog dialog-compact">
              <h2 id="confirm-title">Verify to redeem {redeemPoints} points</h2>
              <p>
                Redeeming takes {money(discount)} off. We emailed the customer a code; enter it to
                charge <strong>{money(total)}</strong> by {pendingPayment.toLowerCase()}.
              </p>
              <RedeemVerification email={rewardsCustomer.email} onVerified={verifiedAtPayment} />
              <div className="dialog-actions">
                <button className="btn" onClick={() => setPendingPayment(null)}>Cancel</button>
                <button className="btn" onClick={() => setRedeemInput("")}>Charge without reward</button>
              </div>
            </div>
          ) : (
            <div className="dialog dialog-compact">
              <h2 id="confirm-title">Confirm {pendingPayment} payment</h2>
              <p>
                {cart.reduce((n, i) => n + i.quantity, 0)} item(s) · <strong>{money(total)}</strong> by {pendingPayment.toLowerCase()}
                {discount > 0 && <> (includes {money(discount)} verified reward)</>}. Send this order to the kitchen?
              </p>
              <div className="dialog-actions">
                <button className="btn" autoFocus onClick={() => setPendingPayment(null)}>Cancel</button>
                <button className="btn btn-primary" onClick={() => charge(pendingPayment)}>Confirm {pendingPayment}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {addedToast && <AddedToBag key={addedToast} />}
      {customizing && (
        <CustomizeDialog
          key={editingLine?.cartId ?? customizing.id}
          drink={customizing}
          showPhoto
          editItem={editingLine}
          onAdd={addToCart}
          onCancel={closeCustomize}
        />
      )}
      {receipt && <Receipt order={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}
