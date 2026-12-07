import { useCallback, useEffect, useRef, useState } from "react";
import { SHOP_NAME, MENU_CATEGORIES, byName, sortCategories, standardCategory } from "../data/menu.js";
import {
  fetchManagerMenu, createMenuItem, saveMenuItem, removeMenuItem, fetchRecipeDefaults,
  fetchInventoryDeductionSettings, setInventoryDeductionEnabled, verifyAllMenuRecipes,
} from "../data/menuApi.js";
import { preparePhoto, uploadMenuPhoto } from "../data/menuPhotos.js";
import { builtInDrinkImage } from "../data/drinkImages.js";
import MenuPhotoCell from "../components/MenuPhotoCell.jsx";
import { getAllOrders, ORDER_KEYS, itemPrice, netTotal } from "../data/orders.js";
import RefundDialog from "../components/RefundDialog.jsx";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import {
  getInventory, updateInventoryItem, updateInventoryMinimum, addInventoryItem,
  isLowStock, inventoryStatus, getRestockHistory, restockInventoryItem,
  RESTOCK_HISTORY_KEYS,
} from "../data/inventory.js";
import EmployeesTab from "../components/EmployeesTab.jsx";
import RecipeDialog from "../components/RecipeDialog.jsx";
import RecipeIngredientsEditor, { emptyRecipe } from "../components/RecipeIngredientsEditor.jsx";
import { missingMainText, sizesMissingMain } from "../data/recipeTable.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import { useLive, money } from "../data/store.js";
import ShiftReport from "../components/ShiftReport.jsx";
import { WeatherForecast } from "../components/Weather.jsx";

const TABS = ["Overview", "Reports", "Orders", "Menu", "Inventory", "Employees", "Shifts"];

/**
 * Manager dashboard with tabs. Overview, Reports and Orders read the shared
 * order cache (the last 14 days, max 500 orders, from GET /api/pos/orders).
 * Menu, Employees and Inventory use the database. Restock history is browser-local.
 */
export default function ManagerDashboard() {
  const [tab, setTab] = useState("Overview");
  const [inventory, setInventory] = useState([]);
  const [inventoryError, setInventoryError] = useState("");
  const [inventoryLoading, setInventoryLoading] = useState(true);
  useEffect(() => {
    if (!["Overview", "Reports", "Inventory"].includes(tab)) return;
    const controller = new AbortController();
    setInventoryLoading(true);
    setInventoryError("");
    getInventory(controller.signal).then((items) => {
      if (!controller.signal.aborted) setInventory(items);
    }).catch((error) => {
      if (!controller.signal.aborted) setInventoryError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setInventoryLoading(false);
    });
    return () => controller.abort();
  }, [tab]);

  useEffect(() => {
    if (!["Overview", "Reports", "Inventory"].includes(tab)) return undefined;
    let active = true;
    const refresh = () => getInventory().then((items) => {
      if (active) {
        setInventory(items);
        setInventoryError("");
      }
    }).catch((error) => {
      if (active) setInventoryError(error.message);
    });
    const interval = window.setInterval(refresh, 15000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [tab]);

  function acceptInventoryItem(item) {
    setInventory((items) => items.some((i) => i.id === item.id)
      ? items.map((i) => i.id === item.id ? item : i) : [...items, item]);
  }
  const inventoryReady = !inventoryLoading && !inventoryError;

  return (
    <div className="manager">
      <nav className="manager-nav" aria-label="Manager sections">
        <p className="manager-brand">{SHOP_NAME}</p>
        <p className="manager-brand-sub">Manager</p>
        {TABS.map((t) => (
          <button
            key={t}
            className={`manager-tab ${t === tab ? "manager-tab-active" : ""}`}
            aria-current={t === tab ? "page" : undefined}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </nav>
      <main className="manager-main">
        <h1>{tab}</h1>
        {["Overview", "Reports", "Inventory"].includes(tab) && inventoryLoading && <p role="status">Loading inventory…</p>}
        {["Overview", "Reports", "Inventory"].includes(tab) && inventoryError && <p role="alert">Unable to load inventory: {inventoryError}. Switch tabs to retry.</p>}
        {tab === "Overview" && <Overview inventory={inventoryReady ? inventory : null} />}
        {tab === "Reports" && <Reports inventory={inventoryReady ? inventory : null} />}
        {tab === "Orders" && <Orders />}
        {tab === "Menu" && <MenuTab />}
        {tab === "Inventory" && inventoryReady && (
          <InventoryTab
            inventory={inventory}
            onSaved={acceptInventoryItem}
            onOpenMenu={() => setTab("Menu")}
          />
        )}
        {tab === "Employees" && <EmployeesTab />}
        {tab === "Shifts" && <ShiftReport />}
      </main>
    </div>
  );
}

/* ---------------- Overview ---------------- */

/** Today's revenue (after refunds), top drinks, low stock and the forecast. */
function Overview({ inventory }) {
  const orders = useLive(getAllOrders, ORDER_KEYS);

  const startOfDay = new Date().setHours(0, 0, 0, 0);
  const today = orders.filter((o) => o.placedAt >= startOfDay);
  const revenue = today.reduce((sum, o) => sum + netTotal(o), 0); // after refunds
  const lowStock = (inventory ?? []).filter(isLowStock);

  // Drinks sold today, most popular first.
  const counts = {};
  today.forEach((o) => o.items.forEach((i) => (counts[i.name] = (counts[i.name] || 0) + i.quantity)));
  const topDrinks = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const maxCount = topDrinks[0]?.[1] || 1;

  const kioskCount = today.filter((o) => o.source === "Kiosk").length;

  return (
    <>
      <div className="stat-row">
        <Stat label="Revenue today" value={money(revenue)} />
        <Stat label="Orders today" value={today.length} />
        <Stat label="Average order" value={money(today.length ? revenue / today.length : 0)} />
        <Stat label="Kiosk vs cashier" value={`${kioskCount} / ${today.length - kioskCount}`} />
      </div>

      <div className="panel-row">
        <section className="panel">
          <h2>Top drinks today</h2>
          {topDrinks.length === 0 ? (
            <p className="muted">No sales yet today.</p>
          ) : (
            <ul className="bar-list">
              {topDrinks.map(([name, count]) => (
                <li key={name}>
                  <span className="bar-label">{name}</span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(count / maxCount) * 100}%` }} />
                  </span>
                  <span className="bar-value">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2>Low and out of stock</h2>
          {!inventory ? <p className="muted">Inventory unavailable.</p> : lowStock.length === 0 ? (
            <p className="muted">Everything is above its minimum.</p>
          ) : (
            <ul className="plain-list">
              {lowStock.map((i) => (
                <li key={i.id}>
                  <strong>{i.name}</strong>: {inventoryStatus(i)} — {i.quantity} {i.unit} left
                  {i.minimum == null ? "" : ` (min ${i.minimum})`}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <WeatherForecast />
    </>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}


/* ---------------- Reports ---------------- */

function localDateKey(timestamp) {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return "";

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

/**
 * Daily sales report for a chosen date, plus a 7-day revenue trend. Built from
 * the shared order cache, so only dates within the orders feed's window
 * (last 14 days, max 500 orders) have data.
 */
function Reports({ inventory }) {
  const orders = useLive(getAllOrders, ORDER_KEYS);
  const [date, setDate] = useState(() => localDateKey(Date.now()));

  // Orders placed on the selected date
  const dailyOrders = orders.filter(
    (o) => localDateKey(o.placedAt) === date
  );

  // Daily sales calculations
  const revenue = dailyOrders.reduce(
    (sum, o) => sum + netTotal(o), 0 // after refunds
  );

  const subtotal = dailyOrders.reduce(
    (sum, o) => sum + (Number(o.subtotal) || 0), 0
  );

  const tax = dailyOrders.reduce(
    (sum, o) => sum + (Number(o.tax) || 0), 0
  );

  // Customer rewards discounts (taken off before tax).
  const discounts = dailyOrders.reduce(
    (sum, o) => sum + (Number(o.discount) || 0), 0
  );

  const itemsSold = dailyOrders.reduce(
    (sum, o) =>
      sum + o.items.reduce(
        (n, i) => n + (Number(i.quantity) || 0), 0
      ),
    0
  );

  const kioskOrders = dailyOrders.filter(
    (o) => o.source === "Kiosk"
  );

  const cashierOrders = dailyOrders.filter(
    (o) => o.source === "Cashier"
  );

  // Product sales calculations
  const products = new Map();

  dailyOrders.forEach((order) => {
    order.items.forEach((item) => {
      const key = item.name;

      const previous = products.get(key) || {
        name: key,
        quantity: 0,
        revenue: 0,
      };

      previous.quantity += Number(item.quantity) || 0;
      previous.revenue += itemPrice(item);

      products.set(key, previous);
    });
  });

  const productRows = [...products.values()].sort(
    (a, b) =>
      b.quantity - a.quantity ||
      a.name.localeCompare(b.name)
  );

  const maxQuantity = Math.max(
    1,
    ...productRows.map((p) => p.quantity)
  );

  const lowStock = (inventory ?? []).filter(isLowStock);

  // Aggregate orders by local calendar date for the selected seven-day period.
  const revenueTrend = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(`${date}T12:00:00`);
    day.setDate(day.getDate() - (6 - index));
    const key = localDateKey(day.getTime());
    const dayOrders = orders.filter((order) => localDateKey(order.placedAt) === key);
    return {
      date: key,
      label: day.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      revenue: dayOrders.reduce((sum, order) => sum + netTotal(order), 0),
    };
  });

  return (
    <>
      {/* Date selector */}
      <div className="order-filters">
        <label>
          Report date
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>

        <button
          type="button"
          className="btn"
          onClick={() => setDate(localDateKey(Date.now()))}
        >
          Today
        </button>
      </div>

      {/* Daily sales report */}
      <section aria-label="Daily sales report">
        <h2>Daily sales report</h2>

        <div className="stat-row">
          <Stat
            label="Revenue (including tax)"
            value={money(revenue)}
          />
          <Stat
            label="Orders"
            value={dailyOrders.length}
          />
          <Stat
            label="Items sold"
            value={itemsSold}
          />
          <Stat
            label="Average order"
            value={money(
              dailyOrders.length
                ? revenue / dailyOrders.length
                : 0
            )}
          />
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="num">Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Subtotal before tax</td>
                <td className="num">{money(subtotal)}</td>
              </tr>
              {discounts > 0 && (
                <tr>
                  <td>Rewards discounts</td>
                  <td className="num">−{money(discounts)}</td>
                </tr>
              )}
              <tr>
                <td>Tax collected</td>
                <td className="num">{money(tax)}</td>
              </tr>
              <tr>
                <td>Total revenue</td>
                <td className="num">{money(revenue)}</td>
              </tr>
              <tr>
                <td>Kiosk orders</td>
                <td className="num">{kioskOrders.length}</td>
              </tr>
              <tr>
                <td>Cashier orders</td>
                <td className="num">{cashierOrders.length}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Report visualizations: based on the same browser orders as the tables. */}
      <div className="report-chart-grid">
        <section className="panel" aria-label="Seven-day revenue chart">
          <h2>Revenue trend (7 days)</h2>
          <p className="muted">Seven days ending on the selected report date.</p>
          <RevenueChart values={revenueTrend} />
        </section>

        <section className="panel" aria-label="Order channel chart">
          <h2>Orders by channel</h2>
          <p className="muted">Orders placed on the selected report date.</p>
          <ChannelChart kiosk={kioskOrders.length} cashier={cashierOrders.length} />
        </section>
      </div>

      {/* Product sales report */}
      <section
        className="panel"
        aria-label="Product sales report"
      >
        <h2>Product sales report</h2>

        {productRows.length === 0 ? (
          <p className="muted">
            No orders recorded for this date.
          </p>
        ) : (
          <>
            <h3>Drinks sold by quantity</h3>

            <ul className="bar-list">
              {productRows.slice(0, 10).map((p) => (
                <li key={p.name}>
                  <span className="bar-label">
                    {p.name}
                  </span>

                  <span className="bar-track">
                    <span
                      className="bar-fill"
                      style={{
                        width: `${
                          (p.quantity / maxQuantity) * 100
                        }%`,
                      }}
                    />
                  </span>

                  <span className="bar-value">
                    {p.quantity}
                  </span>
                </li>
              ))}
            </ul>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Drink</th>
                    <th className="num">Quantity sold</th>
                    <th className="num">Sales before tax</th>
                  </tr>
                </thead>

                <tbody>
                  {productRows.map((p) => (
                    <tr key={p.name}>
                      <td>{p.name}</td>
                      <td className="num">
                        {p.quantity}
                      </td>
                      <td className="num">
                        {money(p.revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Inventory status report */}
      <section
        className="panel"
        aria-label="Inventory status report"
      >
        <h2>Inventory status report</h2>

        <p className="muted">
          Current inventory snapshot, not historical
          usage for the selected date.
        </p>

        <p>
          {inventory ? `${lowStock.length} of ${inventory.length} inventory items are low or out of stock.` : "Inventory unavailable."}
        </p>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Ingredient / supply</th>
                <th className="num">In stock</th>
                <th className="num">Minimum</th>
                <th>Status</th>
              </tr>
            </thead>

            <tbody>
              {(inventory ?? []).map((item) => (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  <td className="num">
                    {item.quantity} {item.unit}
                  </td>
                  <td className="num">
                    {item.minimum == null ? "—" : `${item.minimum} ${item.unit}`}
                  </td>
                  <td>
                    {inventoryStatus(item)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="muted">
        Reports reflect orders saved in this browser
        until the shared database is connected.
      </p>
    </>
  );
}

// Small, dependency-free charts; no charting library or backend is required.
/** @param {{ values: { date: string, label: string, revenue: number }[] }} props */
function RevenueChart({ values }) {
  const maxRevenue = Math.max(1, ...values.map((value) => value.revenue));
  const hasSales = values.some((value) => value.revenue > 0);

  return (
    <>
      {!hasSales && <p className="muted">No sales recorded in this seven-day period.</p>}
      <div
        className="revenue-chart"
        role="img"
        aria-label={values.map((value) => `${value.label}: ${money(value.revenue)}`).join(", ")}
      >
        {values.map((value) => (
          <div className="revenue-column" key={value.date}>
            <span className="revenue-value">{money(value.revenue)}</span>
            <div className="revenue-track">
              <div
                className="revenue-fill"
                style={{ height: `${(value.revenue / maxRevenue) * 100}%` }}
              />
            </div>
            <span className="revenue-label">{value.label}</span>
          </div>
        ))}
      </div>
    </>
  );
}

/** @param {{ kiosk: number, cashier: number }} props Order counts by channel. */
function ChannelChart({ kiosk, cashier }) {
  const total = kiosk + cashier;
  const kioskPercent = total ? Math.round((kiosk / total) * 100) : 0;
  const cashierPercent = total ? 100 - kioskPercent : 0;

  return (
    <div className="channel-chart">
      <div
        className={`channel-donut ${total === 0 ? "channel-donut-empty" : ""}`}
        role="img"
        aria-label={`${kiosk} kiosk orders and ${cashier} cashier orders`}
        style={total ? {
          background: `conic-gradient(#aa6b48 0 ${kioskPercent}%, #d4bba4 ${kioskPercent}% 100%)`,
        } : undefined}
      >
        <div className="channel-inner">
          <strong>{total}</strong>
          <span>orders</span>
        </div>
      </div>
      <div className="channel-legend">
        <p><span className="channel-swatch kiosk-swatch" /> Kiosk: {kiosk} ({kioskPercent}%)</p>
        <p><span className="channel-swatch cashier-swatch" /> Cashier: {cashier} ({cashierPercent}%)</p>
      </div>
    </div>
  );
}

/* ---------------- Orders ---------------- */


function Orders() {
  const orders = [...useLive(getAllOrders, ORDER_KEYS)].reverse();

  // Keep track of the manager's search and filter selections.
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [refunding, setRefunding] = useState(null); // order number in the cancel/refund window
  const [notice, setNotice] = useState("");

  const refundingOrder = orders.find((o) => o.number === refunding);

  function handleRefundDone(refund) {
    setRefunding(null);
    setNotice(
      refund.type === "cancellation"
        ? `Order #${refund.orderId} cancelled. ${money(refund.amount)} refunded.`
        : `Refunded ${money(refund.amount)} for order #${refund.orderId}.`
    );
    window.setTimeout(() => setNotice(""), 6000);
  }

  const searchTerm = search.trim().toLowerCase();

  // Only display orders that match both filters.
  const filteredOrders = orders.filter((order) => {
    const matchesSearch =
      String(order.number).includes(searchTerm.replace(/^#/, "")) ||
      (order.employee ?? "").toLowerCase().includes(searchTerm) ||
      order.items.some((item) =>
        item.name.toLowerCase().includes(searchTerm)
      );

    const matchesStatus =
      statusFilter === "all" || order.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  function clearFilters() {
    setSearch("");
    setStatusFilter("all");
  }

  if (orders.length === 0) {
    return (
      <p className="muted">
        No orders yet. Place one from the kiosk or cashier.
      </p>
    );
  }

  return (
    <>
      <div className="order-filters">
        <label>
          Search orders
          <input
            type="search"
            placeholder="Order #, drink, or employee"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>

        <label>
          Order status
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="new">New</option>
            <option value="in-progress">In progress</option>
            <option value="ready">Ready</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>

        <button
          type="button"
          className="btn"
          onClick={clearFilters}
          disabled={!search && statusFilter === "all"}
        >
          Clear filters
        </button>
      </div>

      <p className="muted" role="status">
        Showing {filteredOrders.length} of {orders.length} orders
      </p>

      {notice && (
        <p className="manager-notice" role="status">
          {notice}
        </p>
      )}

      {filteredOrders.length === 0 ? (
        <p className="muted">
          No orders match your search or filters.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Time</th>
                <th>Source</th>
                <th>Employee</th>
                <th>Items</th>
                <th>Payment</th>
                <th className="num">Total</th>
                <th>Status</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>

            <tbody>
              {filteredOrders.map((o) => (
                <tr key={o.number} className={o.status === "cancelled" ? "row-cancelled" : ""}>
                  <td>#{o.number}</td>
                  <td>
                    {new Date(o.placedAt).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </td>
                  <td>{o.source}</td>
                  <td>{o.employee ?? "—"}</td>
                  <td>
                    {o.items
                      .map((i) => `${i.quantity}× ${i.name}`)
                      .join(", ")}
                  </td>
                  <td>{o.payment}</td>
                  <td className="num">
                    {money(o.total)}
                    {o.refund?.type === "refund" && (
                      <span className="refund-note">−{money(o.refund.amount)} refunded</span>
                    )}
                  </td>
                  <td>
                    <span className={`status status-${o.status}`}>
                      {o.status === "in-progress"
                        ? "In progress"
                        : o.status === "ready"
                          ? "Ready"
                          : o.status === "cancelled"
                            ? "Cancelled"
                            : "New"}
                    </span>
                  </td>
                  <td className="order-actions-cell">
                    {o.refund ? (
                      <span
                        className="muted small"
                        title={`${o.refund.reason}${o.refund.employee ? ` · by ${o.refund.employee}` : ""}`}
                      >
                        {o.refund.type === "cancellation" ? "Cancelled" : "Refunded"}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setRefunding(o.number)}
                        aria-label={`Cancel or refund order ${o.number}`}
                      >
                        Cancel / Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {refundingOrder && (
        <RefundDialog order={refundingOrder} onClose={() => setRefunding(null)} onDone={handleRefundDone} />
      )}
    </>
  );
}


/* ---------------- Menu ---------------- */

const MAX_MENU_PRICE = 999.99; // menu.price is NUMERIC(5,2)
const EMPTY_MENU_FORM = { name: "", category: "", price: "", available: true, recipe: emptyRecipe() };

function validPrice(value) {
  const price = Number(value);
  return String(value).trim() !== "" && Number.isFinite(price) && price > 0 && price <= MAX_MENU_PRICE;
}

// Drinks saved in the PostgreSQL menu table. The kiosk and cashier show only
// available drinks and pick up changes the next time they load the menu.
function MenuTab() {
  const [menu, setMenu] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [showing, setShowing] = useState("all");
  const [form, setForm] = useState(EMPTY_MENU_FORM);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState(null); // { type: "success" | "error", text }
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_MENU_FORM);
  const [savingId, setSavingId] = useState(null);
  const [removing, setRemoving] = useState(null); // drink waiting for confirmation
  const [removeBusy, setRemoveBusy] = useState(false);
  const [newPhoto, setNewPhoto] = useState(null); // { blob, url, name } for the drink being added
  const [photoInputKey, setPhotoInputKey] = useState(0); // bump to clear the file input
  const [recipeFormKey, setRecipeFormKey] = useState(0); // bump to clear the recipe table
  const [recipeOpen, setRecipeOpen] = useState(false); // the new drink's recipe table is showing
  const [triedWithoutMain, setTriedWithoutMain] = useState(false); // Add was pressed with no main ingredient
  const [recipeDrink, setRecipeDrink] = useState(null);
  const [recipeInventory, setRecipeInventory] = useState([]);
  const [recipeInventoryError, setRecipeInventoryError] = useState("");
  // The shop's standard sugar, ice and topping amounts (from the server). New
  // drinks start with them, so only the drink's own ingredients are left to
  // fill in; the recipe editor marks each choice as Default or Adjusted.
  const [recipeDefaults, setRecipeDefaults] = useState(null);
  const standardRecipe = recipeDefaults?.length ? { ...emptyRecipe(), customizations: recipeDefaults } : null;
  const formRef = useRef(form);
  formRef.current = form;

  useEffect(() => {
    let active = true;
    fetchRecipeDefaults().then((customizations) => {
      if (!active || !customizations.length) return;
      setRecipeDefaults(customizations);
      // Only fill in the form if the manager hasn't started on the recipe yet.
      const current = formRef.current.recipe;
      if (!current.customizations.length && current.sizes.every((entry) => !entry.ingredients.length)) {
        setForm((latest) => ({ ...latest, recipe: { ...emptyRecipe(), customizations } }));
        setRecipeFormKey((key) => key + 1);
      }
    }).catch(() => {}); // without them, new drinks just start with an empty recipe
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    getInventory().then((items) => {
      if (active) {
        setRecipeInventory(items);
        setRecipeInventoryError("");
      }
    }).catch((error) => {
      if (active) setRecipeInventoryError(error.message);
    });
    return () => { active = false; };
  }, []);

  async function load() {
    setLoading(true);
    try {
      setMenu(await fetchManagerMenu());
      setLoadError("");
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Escape closes the remove confirmation.
  useEffect(() => {
    if (!removing) return undefined;
    const onKey = (e) => e.key === "Escape" && !removeBusy && setRemoving(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [removing, removeBusy]);

  function show(type, text) {
    setMessage({ type, text });
    window.setTimeout(() => setMessage((current) => (current?.text === text ? null : current)), 6000);
  }

  function replace(updated) {
    setMenu((list) => list.map((d) => (d.id === updated.id ? updated : d)));
  }

  // Always offer the standard categories (even before they have drinks), then any others.
  const categories = sortCategories(new Set([...MENU_CATEGORIES, ...menu.map((d) => d.category)]));

  function clearNewPhoto() {
    if (newPhoto) URL.revokeObjectURL(newPhoto.url);
    setNewPhoto(null);
    setPhotoInputKey((key) => key + 1);
  }

  async function pickNewPhoto(e) {
    const file = e.target.files?.[0];
    if (!file) return clearNewPhoto();
    try {
      const blob = await preparePhoto(file);
      if (newPhoto) URL.revokeObjectURL(newPhoto.url);
      setNewPhoto({ blob, url: URL.createObjectURL(blob), name: file.name });
    } catch (error) {
      clearNewPhoto();
      show("error", error.message);
    }
  }

  /**
   * Empties the Add a drink form: name, price, photo and recipe (Cancel, or after adding).
   * @param {string} [category] Category to keep for the next drink.
   */
  function clearAddForm(category = "") {
    setForm({ ...EMPTY_MENU_FORM, category, recipe: standardRecipe ?? emptyRecipe() });
    setRecipeFormKey((key) => key + 1); // start the next drink's recipe table fresh
    setRecipeOpen(false);
    setTriedWithoutMain(false);
    clearNewPhoto();
  }

  // Sizes still without a main ingredient; a drink can't be added until there are none.
  const missingMain = sizesMissingMain(form.recipe, standardCategory(form.category));

  async function add(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.category.trim() || !validPrice(form.price)) return;
    if (missingMain.length) {
      // Say what's missing (only now, after Add) and open the recipe to fix it.
      setTriedWithoutMain(true);
      setRecipeOpen(true);
      return;
    }
    setAdding(true);
    try {
      let { item, missing } = await createMenuItem({
        name: form.name,
        category: form.category,
        price: Number(form.price),
        available: form.available,
        recipe: form.recipe,
      });
      let photoNote = "";
      if (newPhoto) {
        try {
          item = { ...item, imageVersion: await uploadMenuPhoto(item.id, newPhoto.blob) };
          photoNote = " with its photo";
        } catch (error) {
          photoNote = `, but the photo didn't upload (${error.message}). Use Upload in its row to try again`;
        }
      }
      setMenu((list) => [...list, item]);
      clearAddForm(form.category);
      // A complete recipe is verified on save, so the only reasons a new drink
      // isn't on sale are an unfinished recipe or Available being unchecked.
      const shown = missing.slice(0, 6).join(", ") + (missing.length > 6 ? ` and ${missing.length - 6} more` : "");
      show(
        photoNote.startsWith(",") ? "error" : "success",
        item.available
          ? `Added ${item.name}${photoNote}. It's now on the kiosk and cashier menus.`
          : missing.length
            ? `Added ${item.name}${photoNote} as unavailable. Its recipe still needs: ${shown}. Open its recipe to finish it.`
            : `Added ${item.name}${photoNote} as unavailable. Turn it on when it's ready to sell.`
      );
    } catch (error) {
      // The drink may have been saved even though the reply was lost (a slow
      // or dropped connection). If it's on the menu now, treat it as added.
      const sameName = (drink) => drink.name.trim().toLowerCase() === form.name.trim().toLowerCase();
      const hadIt = menu.some(sameName);
      const latest = hadIt ? null : await fetchManagerMenu().catch(() => null);
      const added = latest?.find(sameName);
      if (added) {
        setMenu(latest);
        clearAddForm(form.category);
        show("success", `Added ${added.name}. Open its recipe to check it before selling.`);
      } else {
        show("error", error.message);
      }
    } finally {
      setAdding(false);
    }
  }

  async function update(drink, changes, successText) {
    setSavingId(drink.id);
    try {
      const updated = await saveMenuItem(drink.id, changes);
      replace(updated);
      show("success", successText(updated));
      return true;
    } catch (error) {
      show("error", error.message);
      // Reload so the table shows what is actually saved.
      load();
      return false;
    } finally {
      setSavingId(null);
    }
  }

  function startEditing(drink) {
    setEditingId(drink.id);
    setEditForm({ name: drink.name, category: drink.category, price: drink.price.toFixed(2) });
  }

  /**
   * Built-in photos are matched by drink name, so renaming a drink that shows
   * one would lose it. Before the rename, save that photo as the drink's own
   * uploaded photo (kept by its id, whatever it's called).
   * @returns {Promise<boolean>} false if the photo couldn't be kept (nothing was changed).
   */
  async function keepBuiltInPhoto(drink, newName) {
    const photo = !drink.imageVersion && !drink.imageHidden && builtInDrinkImage(drink.name);
    if (!photo || builtInDrinkImage(newName) === photo) return true; // nothing to keep
    setSavingId(drink.id);
    try {
      const response = await fetch(photo);
      if (!response.ok) throw new Error("the built-in photo couldn't be loaded");
      const blob = await response.blob();
      const prepared = await preparePhoto(new File([blob], photo.split("/").pop(), { type: blob.type || "image/png" }));
      const imageVersion = await uploadMenuPhoto(drink.id, prepared);
      setMenu((list) => list.map((x) => (x.id === drink.id ? { ...x, imageVersion } : x)));
      return true;
    } catch (error) {
      show("error", `Couldn't keep ${drink.name}'s photo (${error.message}), so the name wasn't changed. Try again.`);
      return false;
    } finally {
      setSavingId(null);
    }
  }

  async function saveEdit(drink) {
    if (!await keepBuiltInPhoto(drink, editForm.name)) return;
    const saved = await update(
      drink,
      { name: editForm.name, category: editForm.category, price: Number(editForm.price) },
      (u) => `Saved ${u.name}.`
    );
    if (saved) setEditingId(null);
  }

  async function confirmRemove() {
    const drink = removing;
    setRemoveBusy(true);
    try {
      const result = await removeMenuItem(drink.id);
      if (result.deleted) {
        setMenu((list) => list.filter((d) => d.id !== drink.id));
        show("success", `Deleted ${drink.name} from the menu.`);
      } else {
        replace(result.item);
        show("success", `${drink.name} is now unavailable. Its order history and recipe were kept.`);
      }
      if (editingId === drink.id) setEditingId(null);
      setRemoving(null);
    } catch (error) {
      show("error", error.message);
      setRemoving(null);
      load();
    } finally {
      setRemoveBusy(false);
    }
  }

  const term = search.trim().toLowerCase();
  const filteredMenu = menu.filter(
    (d) =>
      (showing === "all" || (showing === "available") === d.available) &&
      (d.name.toLowerCase().includes(term) || d.category.toLowerCase().includes(term))
  ).sort(byName); // A to Z, new drinks included

  const editValid = editForm.name.trim() && editForm.category.trim() && validPrice(editForm.price);

  if (loading && menu.length === 0) {
    return (
      <p className="muted" role="status">
        Loading menu…
      </p>
    );
  }

  if (loadError && menu.length === 0) {
    return (
      <>
        <p role="alert">Couldn't load the menu: {loadError}</p>
        <button type="button" className="btn" onClick={load}>
          Try again
        </button>
      </>
    );
  }

  return (
    <>
      <form className="inline-form menu-add-form" onSubmit={add} aria-label="Add menu item">
        <h2>Add a drink</h2>
        <label>
          Name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={100} required />
        </label>
        <label>
          Category
          <input
            list="menu-categories"
            value={form.category}
            placeholder="Choose or type"
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            maxLength={50}
            required
          />
        </label>
        <label>
          Price ($)
          <input
            type="number"
            min="0.01"
            max={MAX_MENU_PRICE}
            step="0.01"
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            required
          />
        </label>
        <div className="menu-form-photo">
          <span className="menu-form-photo-label" id="new-drink-photo-label">Photo (optional)</span>
          <div className="menu-form-photo-row">
            {/* The whole tile opens the file picker; the real input is hidden. */}
            <label className="menu-photo-picker">
              <input
                key={photoInputKey}
                className="menu-photo-picker-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-labelledby="new-drink-photo-label"
                onChange={pickNewPhoto}
              />
              {newPhoto ? (
                <img className="menu-photo-picker-thumb" src={newPhoto.url} alt="" />
              ) : (
                <svg className="menu-photo-picker-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <rect x="3" y="5" width="18" height="14" rx="2.5" />
                  <circle cx="9" cy="10" r="1.6" />
                  <path d="M4 17l5-4.5 3.5 3 3-2.5L20 17" />
                </svg>
              )}
              <span className="menu-photo-picker-text">{newPhoto ? newPhoto.name : "Choose photo"}</span>
            </label>
            {newPhoto && (
              <button type="button" className="menu-photo-picker-clear" onClick={clearNewPhoto} aria-label="Remove chosen photo" title="Remove photo">
                <span aria-hidden="true">✕</span>
              </button>
            )}
          </div>
        </div>
        <label className="toggle menu-form-check">
          <input type="checkbox" checked={form.available} onChange={(e) => setForm({ ...form, available: e.target.checked })} />
          Available
        </label>
        <div className="menu-recipe-form-section">
          <button
            type="button"
            className="btn btn-small menu-recipe-toggle"
            aria-expanded={recipeOpen}
            aria-controls="new-drink-recipe"
            onClick={() => setRecipeOpen((open) => !open)}
          >
            {recipeOpen ? "Hide recipe" : "+ Add recipe & ingredients"}
          </button>
          {/* Shown only after Add is pressed without a main ingredient; goes away once fixed. */}
          {triedWithoutMain && missingMain.length > 0 && (
            <span className="menu-missing-main" id="new-drink-missing-main" role="alert">
              {missingMainText(missingMain)}
            </span>
          )}
          {recipeOpen && (
            <div id="new-drink-recipe" className="menu-recipe-form-body">
              {recipeInventoryError && <p role="alert">Unable to load inventory ingredients: {recipeInventoryError}</p>}
              <RecipeIngredientsEditor
                key={recipeFormKey}
                value={form.recipe}
                inventory={recipeInventory}
                defaults={recipeDefaults}
                category={standardCategory(form.category)}
                onChange={(recipe) => setForm((current) => ({ ...current, recipe }))}
                disabled={adding}
              />
            </div>
          )}
        </div>
        <div className="menu-form-actions">
          {/* Only once something has been entered (the category is kept between drinks). */}
          {(form.name.trim() || form.price !== "" || newPhoto) && (
            <button type="button" className="btn" disabled={adding} onClick={() => clearAddForm()}>
              Cancel
            </button>
          )}
          <button
            className="btn btn-primary"
            disabled={adding}
            aria-describedby={triedWithoutMain && missingMain.length > 0 ? "new-drink-missing-main" : undefined}
          >
            {adding ? "Adding…" : "Add"}
          </button>
        </div>
      </form>
      <datalist id="menu-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {message && (
        <p className={message.type === "error" ? "menu-error" : "menu-success"} role={message.type === "error" ? "alert" : "status"}>
          {message.text}
        </p>
      )}

      {/* One slim bar right above the table: search, filter, refresh and the count. */}
      <div className="order-filters menu-filters">
        <label>
          <span className="visually-hidden">Search menu</span>
          <input
            type="search"
            placeholder="Search by drink or category"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          <span className="visually-hidden">Show</span>
          <select value={showing} onChange={(e) => setShowing(e.target.value)}>
            <option value="all">All drinks</option>
            <option value="available">Available</option>
            <option value="unavailable">Unavailable</option>
          </select>
        </label>
        <button type="button" className="btn btn-small" onClick={load} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
        <p className="muted menu-filters-count" role="status">
          Showing {filteredMenu.length} of {menu.length} drinks
        </p>
      </div>
      {filteredMenu.length === 0 ? (
        <p className="muted">{menu.length ? "No drinks match your search." : "No drinks on the menu yet."}</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table menu-table">
            <thead>
              <tr>
                <th>Photo</th>
                <th>Drink</th>
                <th>Category</th>
                <th className="num">Price ($)</th>
                <th>Available</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredMenu.map((d) => {
                const editing = editingId === d.id;
                const saving = savingId === d.id;
                // A drink with history is already "removed" once it's unavailable.
                const inUse = d.orderCount > 0 || d.recipeCount > 0;
                return (
                  <tr key={d.id} className={d.available ? "" : "row-off"}>
                    <td>
                      <MenuPhotoCell
                        drink={d}
                        onChange={(changes) =>
                          setMenu((list) => list.map((x) => (x.id === d.id ? { ...x, ...changes } : x)))
                        }
                        onMessage={show}
                      />
                    </td>
                    <td>
                      {editing ? (
                        <input
                          className="cell-input menu-cell-text"
                          value={editForm.name}
                          maxLength={100}
                          onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                          aria-label={`Edit name for ${d.name}`}
                        />
                      ) : (
                        <button
                          type="button"
                          className="menu-recipe-name"
                          aria-label={`View recipe details for ${d.name}`}
                          onClick={() => setRecipeDrink(d)}
                        >
                          {d.name}
                        </button>
                      )}
                    </td>
                    <td>
                      {editing ? (
                        <input
                          className="cell-input menu-cell-text"
                          list="menu-categories"
                          value={editForm.category}
                          maxLength={50}
                          onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                          aria-label={`Edit category for ${d.name}`}
                        />
                      ) : (
                        d.category
                      )}
                    </td>
                    <td className="num">
                      {editing ? (
                        <input
                          className="cell-input"
                          type="number"
                          min="0.01"
                          max={MAX_MENU_PRICE}
                          step="0.01"
                          value={editForm.price}
                          onChange={(e) => setEditForm({ ...editForm, price: e.target.value })}
                          aria-label={`Edit price for ${d.name}`}
                        />
                      ) : (
                        money(d.price)
                      )}
                    </td>
                    <td>
                      <label className="menu-available">
                        <input
                          type="checkbox"
                          checked={d.available}
                          disabled={saving}
                          aria-label={`${d.name} available`}
                          onChange={() =>
                            update(d, { available: !d.available }, (u) =>
                              u.available
                                ? `${u.name} is back on the kiosk and cashier menus.`
                                : `${u.name} is now hidden from the kiosk and cashier.`
                            )
                          }
                        />
                        <span aria-hidden="true">Yes</span>
                      </label>
                    </td>
                    <td>
                      {editing ? (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-small btn-primary"
                            onClick={() => saveEdit(d)}
                            disabled={!editValid || saving}
                          >
                            {saving ? "Saving…" : "Save"}
                          </button>
                          <button type="button" className="btn btn-small" onClick={() => setEditingId(null)} disabled={saving}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="row-actions menu-row-actions">
                          <button type="button" className="btn btn-small" onClick={() => startEditing(d)} disabled={saving}>
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-small"
                            onClick={() => setRecipeDrink(d)}
                            aria-label={`Recipe for ${d.name}`}
                          >
                            Recipe
                          </button>
                          <button
                            type="button"
                            className="btn btn-small btn-remove"
                            onClick={() => setRemoving(d)}
                            disabled={saving || (inUse && !d.available)}
                            title={inUse && !d.available ? "Already hidden. It's kept for order history." : undefined}
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {removing && (
        <RemoveDrinkDialog
          drink={removing}
          busy={removeBusy}
          onCancel={() => setRemoving(null)}
          onConfirm={confirmRemove}
        />
      )}
      {recipeDrink && (
        <RecipeDialog
          drink={recipeDrink}
          inventory={recipeInventory}
          defaults={recipeDefaults}
          onClose={() => setRecipeDrink(null)}
          onMessage={show}
        />
      )}
    </>
  );
}

function RemoveDrinkDialog({ drink, busy, onCancel, onConfirm }) {
  const dialogRef = useRef(null);
  useDialogFocus(dialogRef);
  const inUse = drink.orderCount > 0 || drink.recipeCount > 0;
  const uses = [
    drink.orderCount > 0 && `${drink.orderCount.toLocaleString()} past order${drink.orderCount === 1 ? "" : "s"}`,
    drink.recipeCount > 0 && `a recipe with ${drink.recipeCount} ingredient${drink.recipeCount === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return (
    <div ref={dialogRef} className="overlay" role="dialog" aria-modal="true" aria-labelledby="remove-drink-title" onClick={() => !busy && onCancel()}>
      <div className="dialog menu-dialog" onClick={(e) => e.stopPropagation()}>
        <h2 id="remove-drink-title">Remove {drink.name}?</h2>
        {inUse ? (
          <p>
            {drink.name} has {uses.join(" and ")}, so it will be marked unavailable instead of deleted. It will be
            hidden from the kiosk and cashier, and its order history, sales reports and recipe are kept. You can make it
            available again at any time.
          </p>
        ) : (
          <p>
            {drink.name} has no orders or recipe, so it will be permanently deleted from the menu. This can't be undone.
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel} disabled={busy} autoFocus>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={busy}>
            {busy ? "Removing…" : inUse ? "Mark unavailable" : "Delete drink"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Inventory ---------------- */

/**
 * Inventory list backed by PostgreSQL; restock history is browser-local.
 */
// Usual inventory types and units for the Add an item dropdowns. Any others
// already in inventory are listed too, and "Other…" allows a new one.
const INVENTORY_TYPES = ["Ingredient", "Topping", "Supply"];
const INVENTORY_UNITS = ["oz", "lb", "g", "kg", "ml", "L", "gal", "each", "box", "bag"];

/**
 * The standard choices plus any others in use, without duplicates (ignoring
 * case), standard ones first and the rest A to Z.
 * @param {string[]} standard
 * @param {string[]} inUse
 */
function mergeChoices(standard, inUse) {
  const seen = new Set(standard.map((c) => c.toLowerCase()));
  const extra = [...new Set(inUse.map((c) => (c ?? "").trim()).filter(Boolean))]
    .filter((c) => !seen.has(c.toLowerCase()))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  return [...standard, ...extra];
}

const OTHER = "__other__";

/**
 * A required dropdown of choices; "Other…" swaps in a text box for a new value
 * (with a link back to the list).
 * @param {object} props
 * @param {string} props.label
 * @param {string} props.value
 * @param {string[]} props.options
 * @param {string} props.otherPlaceholder
 * @param {(value: string) => void} props.onChange
 * @param {number} props.resetKey Changing it returns to the list.
 */
function SelectOrOther({ label, value, options, otherPlaceholder, onChange, resetKey }) {
  const [typing, setTyping] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => setTyping(false), [resetKey]);
  useEffect(() => {
    if (typing) inputRef.current?.focus();
  }, [typing]);

  if (typing) {
    return (
      <label className="select-or-other">
        {label}
        <span className="select-or-other-row">
          <input ref={inputRef} value={value} placeholder={otherPlaceholder} maxLength={50} required onChange={(e) => onChange(e.target.value)} />
          <button
            type="button"
            className="select-or-other-back"
            aria-label={`Choose ${label.toLowerCase()} from the list`}
            title="Back to the list"
            onClick={() => { setTyping(false); onChange(""); }}
          >
            <span aria-hidden="true">↩</span>
          </button>
        </span>
      </label>
    );
  }
  return (
    <label>
      {label}
      <select
        value={options.includes(value) ? value : ""}
        required
        onChange={(e) => {
          if (e.target.value === OTHER) {
            setTyping(true);
            onChange("");
          } else {
            onChange(e.target.value);
          }
        }}
      >
        <option value="" disabled>Choose…</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
        <option value={OTHER}>Other…</option>
      </select>
    </label>
  );
}

function InventoryTab({ inventory, onSaved, onOpenMenu }) {
  const restockHistory = useLive(getRestockHistory, RESTOCK_HISTORY_KEYS);
  const [historySearch, setHistorySearch] = useState("");
  const [restockError, setRestockError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deductionSettings, setDeductionSettings] = useState(null);
  const [deductionError, setDeductionError] = useState("");
  const [bulkReviewOpen, setBulkReviewOpen] = useState(false);
  const [bulkReviewBusy, setBulkReviewBusy] = useState(false);
  const [bulkReviewError, setBulkReviewError] = useState("");
  const [bulkReviewMessage, setBulkReviewMessage] = useState("");

  // Inventory search and low-stock filtering.
  const [search, setSearch] = useState("");
  const [showLowStockOnly, setShowLowStockOnly] = useState(false);
  const [restockAmounts, setRestockAmounts] = useState({});
  const emptyForm = { name: "", type: "", unit: "", quantity: "", minimum: "" };
  const [form, setForm] = useState(emptyForm);
  const [formKey, setFormKey] = useState(0); // bumped after adding, so Type/Unit go back to their lists

  useEffect(() => {
    let active = true;
    fetchInventoryDeductionSettings().then((settings) => {
      if (active) setDeductionSettings(settings);
    }).catch((error) => {
      if (active) setDeductionError(error.message);
    });
    return () => { active = false; };
  }, []);

  async function toggleDeductions() {
    if (!deductionSettings || busy) return;
    setBusy(true);
    setDeductionError("");
    // The bulk-verify message says deductions are disabled, which is out of date once toggled.
    setBulkReviewMessage("");
    try {
      const settings = await setInventoryDeductionEnabled(!deductionSettings.enabled);
      setDeductionSettings((current) => ({ ...current, ...settings }));
    } catch (error) {
      setDeductionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function bulkVerifyRecipes() {
    if (bulkReviewBusy || deductionSettings?.enabled) return;
    setBulkReviewBusy(true);
    setBulkReviewError("");
    setBulkReviewMessage("");
    try {
      const result = await verifyAllMenuRecipes(true);
      setDeductionSettings((current) => current && ({
        ...current,
        ready: true,
        incomplete: [],
        verifiedRecipes: result.verifiedCount,
      }));
      setBulkReviewMessage(result.message);
      setBulkReviewOpen(false);
      try {
        setDeductionSettings(await fetchInventoryDeductionSettings());
      } catch (error) {
        setDeductionError(error.message);
      }
    } catch (error) {
      setBulkReviewError(error.message);
    } finally {
      setBulkReviewBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setRestockError("");
    try {
      onSaved(await addInventoryItem({ ...form, minimum: form.minimum === "" ? null : form.minimum }));
      setForm(emptyForm);
      setFormKey((key) => key + 1);
    } catch (error) {
      setRestockError(error.message);
    } finally { setBusy(false); }
  }

  async function saveQuantity(event, item) {
    const input = event.currentTarget;
    const value = input.value;
    if (value === "" || !input.validity.valid || busy) { input.value = item.quantity; return; }
    if (Number(value) === item.quantity) return;
    setBusy(true);
    setRestockError("");
    try { onSaved(await updateInventoryItem(item.id, value)); }
    catch (error) { input.value = item.quantity; setRestockError(error.message); }
    finally { setBusy(false); }
  }

  async function saveMinimum(event, item) {
    const input = event.currentTarget;
    const value = input.value.trim();
    const minimum = value === "" ? null : value;
    if (value !== "" && (!input.validity.valid || !Number.isFinite(Number(value)))) {
      input.value = item.minimum ?? "";
      return;
    }
    if (busy || (minimum === null ? item.minimum === null : Number(minimum) === item.minimum)) return;
    setBusy(true);
    setRestockError("");
    try { onSaved(await updateInventoryMinimum(item.id, minimum)); }
    catch (error) { input.value = item.minimum ?? ""; setRestockError(error.message); }
    finally { setBusy(false); }
  }

  // Search by item name and optionally show only low-stock items.
  const filteredInventory = inventory.filter((item) => {
    const matchesSearch = item.name
      .toLowerCase()
      .includes(search.trim().toLowerCase());

    const matchesLowStock =
      !showLowStockOnly || isLowStock(item);

    return matchesSearch && matchesLowStock;
  });

  // Low-stock items at the top, then A to Z (new items included).
  const sorted = [...filteredInventory].sort(
    (a, b) => Number(isLowStock(b)) - Number(isLowStock(a)) || byName(a, b)
  );

  function clearInventoryFilters() {
    setSearch("");
    setShowLowStockOnly(false);
  }

  async function handleRestock(item) {
    if (busy) return;
    const input = restockAmounts[item.id];
    const amount = Number(input);

    // Only accept positive whole numbers.
    if (
      input === undefined ||
      String(input).trim() === "" ||
      !Number.isSafeInteger(amount) ||
      amount <= 0
    ) {
      return;
    }

    setBusy(true);
    try {
      const result = await restockInventoryItem(item.id, amount);
      onSaved(result.item);
      setRestockError(result.warning);
      // Clear the input only after a successful restock.
      setRestockAmounts((prev) => ({
        ...prev,
        [item.id]: "",
      }));
    } catch (error) {
      setRestockError(error.message || "Unable to save restock.");
    } finally { setBusy(false); }
  }


  return (
    <>
      <section className="inventory-deduction-settings" aria-labelledby="inventory-deduction-title">
        <div className="deduction-summary">
          <div className="deduction-heading">
            <h2 id="inventory-deduction-title">Automatic recipe deductions</h2>
            {deductionSettings?.configured && (
              <span className={`status ${deductionSettings.enabled ? "status-ok" : "status-low"}`}>
                {deductionSettings.enabled ? "On" : "Off"}
              </span>
            )}
            <p className="muted" role="status">
              {!deductionSettings
                ? "Loading…"
                : deductionSettings.enabled
                  ? "Each sale takes its ingredients out of stock."
                  : "Sales don't change stock."}
            </p>
          </div>
          {deductionSettings?.configured && (
            <div className="row-actions deduction-actions">
              <button type="button" className="btn btn-small" onClick={onOpenMenu}>
                Recipes in Menu
              </button>
              {!deductionSettings.enabled && (
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    setBulkReviewError("");
                    setBulkReviewOpen(true);
                  }}
                  disabled={bulkReviewBusy}
                >
                  Review and verify all recipes
                </button>
              )}
              <button
                type="button"
                className="btn btn-small"
                onClick={toggleDeductions}
                disabled={busy || (!deductionSettings.enabled && !deductionSettings.ready)}
              >
                {deductionSettings.enabled ? "Disable deductions" : "Enable deductions"}
              </button>
            </div>
          )}
        </div>
        {/* Drinks without a verified recipe can't be sold while deductions are on. */}
        {deductionSettings?.configured && !deductionSettings.ready && deductionSettings.incomplete.length > 0 && (
          <p className="deduction-note">
            Needs a verified recipe: {deductionSettings.incomplete.slice(0, 5).join(", ")}
            {deductionSettings.incomplete.length > 5 && `, and ${deductionSettings.incomplete.length - 5} more`}.
          </p>
        )}
        {deductionError && <p className="deduction-note" role="alert">{deductionError}</p>}
        {bulkReviewMessage && <p className="deduction-note" role="status">{bulkReviewMessage}</p>}
      </section>
      {bulkReviewOpen && deductionSettings?.configured && (
        <BulkRecipeReviewDialog
          totalRecipes={deductionSettings.totalRecipes}
          busy={bulkReviewBusy}
          error={bulkReviewError}
          onCancel={() => {
            if (!bulkReviewBusy) setBulkReviewOpen(false);
          }}
          onConfirm={bulkVerifyRecipes}
        />
      )}
      <form className="inline-form inventory-add-form" onSubmit={submit} aria-label="Add inventory item">
        <h2>Add an item</h2>
        <label>
          Name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </label>
        <SelectOrOther
          label="Type"
          value={form.type}
          options={mergeChoices(INVENTORY_TYPES, inventory.map((i) => i.type))}
          otherPlaceholder="New type"
          onChange={(type) => setForm((current) => ({ ...current, type }))}
          resetKey={formKey}
        />
        <SelectOrOther
          label="Unit"
          value={form.unit}
          options={mergeChoices(INVENTORY_UNITS, inventory.map((i) => i.unit))}
          otherPlaceholder="New unit"
          onChange={(unit) => setForm((current) => ({ ...current, unit }))}
          resetKey={formKey}
        />
        <label>
          Quantity
          <input type="number" min="0" step="0.01" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} required />
        </label>
        <label>
          Minimum
          <input type="number" min="0" step="0.01" value={form.minimum} onChange={(e) => setForm({ ...form, minimum: e.target.value })} />
        </label>
        <button className="btn btn-primary" disabled={busy}>Add</button>
      </form>

      <div className="inventory-filters">
        <label>
          Search inventory
          <input
            type="search"
            placeholder="Search by item name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>

        <label className="inventory-low-stock-toggle">
          <input
            type="checkbox"
            checked={showLowStockOnly}
            onChange={(e) => setShowLowStockOnly(e.target.checked)}
          />
          Show low-stock items only
        </label>

        <button
          type="button"
          className="btn"
          onClick={clearInventoryFilters}
          disabled={!search && !showLowStockOnly}
        >
          Clear filters
        </button>
      </div>

      <p className="muted" role="status">
        Showing {sorted.length} of {inventory.length} inventory items
      </p>

      {sorted.length === 0 && (
        <p className="muted">
          {inventory.length === 0
            ? "No inventory items yet."
            : "No inventory items match your filters."}
        </p>
      )}

      {restockError && <p role="alert" className="restock-error">{restockError}</p>}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Quantity</th>
              <th>Unit</th>
              <th className="num">Minimum</th>
              <th>Status</th>
              <th>Restock</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((i) => (
              <tr key={i.id}>
                <td>{i.name}</td>
                <td className="num">
                  <input
                    className="cell-input"
                    type="number"
                    min="0"
                    step="0.01"
                    key={`${i.id}-${i.quantity}`}
                    defaultValue={i.quantity}
                    disabled={busy}
                    aria-label={`Quantity of ${i.name}`}
                    onBlur={(e) => saveQuantity(e, i)}
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  />
                </td>
                <td>{i.unit}</td>
                <td className="num">
                  <input
                    className="cell-input"
                    type="number"
                    min="0"
                    step="0.01"
                    key={`${i.id}-minimum-${i.minimum ?? "none"}`}
                    defaultValue={i.minimum ?? ""}
                    disabled={busy}
                    aria-label={`Reorder threshold for ${i.name}`}
                    onBlur={(event) => saveMinimum(event, i)}
                    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  />
                </td>
                <td>
                  {isLowStock(i)
                    ? <span className="status status-low">{inventoryStatus(i)}</span>
                    : <span className="status status-ok">{inventoryStatus(i)}</span>}
                </td>
                <td>
                  <div className="row-actions">
                    <input
                      className="cell-input"
                      type="number"
                      min="1"
                      step="1"
                      placeholder="Qty"
                      value={restockAmounts[i.id] ?? ""}
                      aria-label={`Restock quantity for ${i.name}`}
                      onChange={(e) =>
                        setRestockAmounts((prev) => ({
                          ...prev,
                          [i.id]: e.target.value,
                        }))
                      }
                    />

                    <button
                      type="button"
                      className="btn btn-small btn-primary"
                      disabled={
                        busy || !Number.isSafeInteger(Number(restockAmounts[i.id])) ||
                        Number(restockAmounts[i.id]) <= 0
                      }
                      onClick={() => handleRestock(i)}
                    >
                      Add
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="restock-history" aria-label="Inventory restock history">
        <div className="restock-history-heading">
          <div>
            <h2>Restock history</h2>
            <p className="muted">Records quantities added using the Restock button on this browser. Direct quantity edits are not tracked.</p>
          </div>
          <label>
            Search history
            <input
              type="search"
              placeholder="Filter by item"
              value={historySearch}
              onChange={(event) => setHistorySearch(event.target.value)}
            />
          </label>
        </div>
        {(() => {
          const entries = restockHistory
            .filter((entry) => entry.itemName.toLowerCase().includes(historySearch.trim().toLowerCase()))
            .sort((a, b) => new Date(b.restockedAt) - new Date(a.restockedAt));
          return entries.length === 0 ? (
            <p className="muted">{restockHistory.length === 0 ? "No restocks recorded yet. Use Add in the Restock column to create the first entry." : "No restock history matches your search."}</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date &amp; time</th>
                    <th>Item</th>
                    <th className="num">Added</th>
                    <th className="num">Before</th>
                    <th className="num">After</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr key={entry.id}>
                      <td>{new Date(entry.restockedAt).toLocaleString()}</td>
                      <td>{entry.itemName}</td>
                      <td className="num">+{entry.amount} {entry.unit}</td>
                      <td className="num">{entry.previousQuantity}</td>
                      <td className="num">{entry.newQuantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </section>
    </>
  );
}

function BulkRecipeReviewDialog({ totalRecipes, busy, error, onCancel, onConfirm }) {
  const dialogRef = useRef(null);
  const [confirmed, setConfirmed] = useState(false);
  const close = useCallback(() => {
    if (!busy) onCancel();
  }, [busy, onCancel]);
  useDialogFocus(dialogRef);
  useEscapeKey(close);

  return (
    <div className="overlay recipe-overlay">
      <section
        className="dialog menu-dialog recipe-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-recipe-review-title"
        aria-describedby="bulk-recipe-review-description"
        ref={dialogRef}
      >
        <h2 id="bulk-recipe-review-title">Review and verify all recipes</h2>
        <p id="bulk-recipe-review-description">
          This will verify all {totalRecipes} menu recipes in one transaction. It will not change ingredient
          quantities, inventory stock, drink availability, or enable automatic deductions. If any recipe is
          incomplete, none will be verified.
        </p>
        <p className="muted">
          First review each drink in the Menu tab, especially estimated amounts, ingredient IDs, units,
          size mappings, and toppings. Record actual opening stock in Inventory before enabling deductions.
        </p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={busy}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          I have reviewed and approve the current recipes and mappings for all {totalRecipes} drinks.
        </label>
        {error && <p className="menu-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onConfirm}
            disabled={!confirmed || busy}
          >
            {busy ? "Verifying…" : `Verify all ${totalRecipes} recipes`}
          </button>
        </div>
      </section>
    </div>
  );
}

/* ---------------- Employees ---------------- */
// Employees tab lives in src/components/EmployeesTab.jsx (SCRUM-40).
