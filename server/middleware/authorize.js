import { pool } from "../db.js";

/**
 * Express middleware that only lets signed-in employees with one of the given
 * roles through. The role is read from the employee table on every request (not
 * from the session), so role changes take effect immediately.
 *
 * Responds 401 when nobody is signed in and 403 for any other role, including
 * "inactive" and accounts not linked to an employee. On success sets
 * `req.employee = { employee_id, role }`.
 *
 * @param {...string} allowedRoles e.g. "manager", "cashier", "kitchen".
 * @returns {import("express").RequestHandler}
 */
export function requireRole(...allowedRoles) {
  return async (req, res, next) => {
    try {
      const googleId = req.session?.user?.googleId;

      if (!googleId) {
        return res.status(401).json({
          error: "Sign in required",
        });
      }

      const result = await pool.query(
        `SELECT e.employee_id, e.role
         FROM employee e
         JOIN user_accounts a
           ON e.account_id = a.account_id
         WHERE a.google_id = $1`,
        [googleId]
      );

      const employee = result.rows[0];

      if (!employee || !allowedRoles.includes(employee.role)) {
        return res.status(403).json({
          error: "You do not have permission to access this resource",
        });
      }

      req.employee = employee;
      next();
    } catch (error) {
      next(error);
    }
  };
}