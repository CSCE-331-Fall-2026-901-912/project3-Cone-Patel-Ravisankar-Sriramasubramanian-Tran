import { useEffect, useState } from "react";
import { apiJson } from "./api.js";

/**
 * The signed-in employee from GET /api/auth/me, fetched once on mount.
 * @returns {{ name: string, email: string, role: string, employeeId: number|null } | null}
 *   null for guests (and until the request finishes).
 */
export function useCurrentUser() {
  const [user, setUser] = useState(null);
  useEffect(() => {
    apiJson("/api/auth/me").then((d) => setUser(d.user)).catch(() => setUser(null));
  }, []);
  return user;
}