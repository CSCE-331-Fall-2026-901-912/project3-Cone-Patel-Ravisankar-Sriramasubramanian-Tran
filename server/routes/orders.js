
import { Router } from "express";
import { pool } from "../db.js";

/**
 * Read-only feed of recent order lines (`/api/orders`), straight from the
 * orders/menu/sale tables. The POS screens use /api/pos/orders instead.
 */
const router = Router();

// SCRUM-54: GET /api/orders - the latest 20 order lines, newest first, with each
// line's most recent sale time.
router.get("/", async (req, res) => {
  try {
    const result = await pool.query({
      text: `
        SELECT
          o.order_id,
          o.employee_id,
          o.menu_id,
          m.item_name,
          o.quantity,
          o.size,
          o.sugar_level,
          o.ice_level,
          o.toppings,
          s.sale_time::timestamptz AS sale_time
        FROM (
          SELECT *
          FROM orders
          ORDER BY order_id DESC
          LIMIT 20
        ) AS o
        JOIN menu AS m ON o.menu_id = m.menu_id
        LEFT JOIN LATERAL (
          SELECT sale_time
          FROM sale
          WHERE order_id = o.order_id
          ORDER BY sale_time DESC NULLS LAST
          LIMIT 1
        ) AS s ON true
        ORDER BY o.order_id DESC
      `,
      query_timeout: 10000
    });

    res.json({ orders: result.rows });
  } catch (error) {
    console.error("Failed to fetch orders:", error.message);
    res.status(500).json({
      error: "Unable to retrieve orders"
    });
  }
});

export default router;
