import pg from "pg";
import "dotenv/config";

const { Pool } = pg;

/** The shop's local time zone (College Station, TX). */
export const SHOP_TIME_ZONE = "America/Chicago";

/**
 * Shared PostgreSQL connection pool, configured from the DB_* environment
 * variables. Use pool.query for single statements and pool.connect() (then
 * release()) for transactions.
 *
 * Sessions run in the shop's time zone, so CURRENT_TIMESTAMP saved into a
 * TIMESTAMP (no time zone) column such as sale.sale_time is the shop's local
 * time, like the existing sales data. Read those columns back with
 * `::timestamptz` so the app gets the exact moment.
 */
export const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  ssl: process.env.DB_SSL === "true"
    ? { rejectUnauthorized: false }
    : false,
  connectionTimeoutMillis: 5000,
  options: `-c timezone=${SHOP_TIME_ZONE}`,
});

/**
 * @returns {Promise<{ database: string, server_time: Date }>}
 * @throws {Error} When the database can't be reached.
 */
export async function testDatabaseConnection() {
  const result = await pool.query(
    "SELECT current_database() AS database, NOW() AS server_time"
  );

  return result.rows[0];
}
