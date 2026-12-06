import { useEffect, useRef, useState } from "react";
import { API_URL, apiJson } from "../data/api.js";

/**
 * Sends a clock-out that still goes through while the page is closing or
 * reloading. sendBeacon with a form body needs no CORS preflight.
 * @param {number} employeeId
 */
function clockOutOnExit(employeeId) {
  const body = new URLSearchParams({ employeeId: String(employeeId) });
  const url = `${API_URL}/api/shifts/clock-out`;
  if (!navigator.sendBeacon?.(url, body)) {
    fetch(url, { method: "POST", body, keepalive: true, credentials: "include" }).catch(() => {});
  }
}

/**
 * Clock-in / clock-out button for the selected employee (Cashier screen).
 * Choosing a name only shows that person's status; their shift starts when
 * they press Clock in. Anyone on shift at this register is clocked out
 * automatically when the Cashier screen is closed, reloaded or left, so a
 * forgotten clock-out doesn't keep counting hours.
 * @param {{ employee: { id: number, name: string } | null }} props
 */
export default function ClockInOut({ employee }) {
  const [shift, setShift] = useState(null);
  const [error, setError] = useState("");
  // Employees on shift at this register (to clock out when the screen closes).
  const onShiftHere = useRef(new Set());
  // Bumped when the browser restores this page from its back/forward cache,
  // so the status is read again after the clock-out sent on leaving.
  const [restored, setRestored] = useState(0);

  // Check whether the selected employee already has an open shift.
  useEffect(() => {
    setShift(null);
    if (!employee) return undefined;
    let active = true;
    setError("");
    apiJson(`/api/shifts/status/${employee.id}`)
      .then((data) => {
        if (!active) return;
        setShift(data.shift);
        if (data.shift) onShiftHere.current.add(employee.id);
      })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [employee?.id, restored]);

  // Leaving the screen (another page in the app, closing the tab or reloading) clocks everyone out.
  useEffect(() => {
    const clockOutEveryone = () => {
      for (const id of onShiftHere.current) clockOutOnExit(id);
      onShiftHere.current.clear();
    };
    const reloadStatus = (event) => { if (event.persisted) setRestored((count) => count + 1); };
    window.addEventListener("pagehide", clockOutEveryone);
    window.addEventListener("pageshow", reloadStatus);
    return () => {
      window.removeEventListener("pagehide", clockOutEveryone);
      window.removeEventListener("pageshow", reloadStatus);
      clockOutEveryone();
    };
  }, []);

  async function toggle() {
    setError("");
    try {
      const path = shift ? "/api/shifts/clock-out" : "/api/shifts/clock-in";
      const data = await apiJson(path, {
        method: "POST",
        body: JSON.stringify({ employeeId: employee.id }),
      });
      if (shift) onShiftHere.current.delete(employee.id);
      else onShiftHere.current.add(employee.id);
      setShift(shift ? null : data.shift);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="clock-in-out">
      <button type="button" className="btn btn-small" disabled={!employee} onClick={toggle}>
        {shift ? "Clock out" : "Clock in"}
      </button>
      {shift && (
        <span className="muted-light small">
          On shift since {new Date(shift.clock_in).toLocaleTimeString()}
        </span>
      )}
      {error && <span role="alert" className="small">{error}</span>}
    </div>
  );
}
