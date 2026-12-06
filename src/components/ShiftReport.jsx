import { useEffect, useState } from "react";
import { apiJson } from "../data/api.js";

const dayLabel = (date) =>
  date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const timeLabel = (date) => date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * Groups shifts (newest first) by the local day they started.
 * @param {Array<{ clock_in: string, hours: number|string }>} shifts
 * @returns {Array<{ day: string, hours: number, shifts: object[] }>}
 */
function groupByDay(shifts) {
  const days = [];
  for (const shift of shifts) {
    const day = dayLabel(new Date(shift.clock_in));
    let group = days[days.length - 1];
    if (group?.day !== day) {
      group = { day, hours: 0, shifts: [] };
      days.push(group);
    }
    group.shifts.push(shift);
    group.hours += Number(shift.hours);
  }
  return days;
}

/** Manager view of recent clock-ins and clock-outs, with one merged date cell per day. */
export default function ShiftReport() {
  const [shifts, setShifts] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    apiJson("/api/shifts")
      .then((data) => setShifts(data.shifts))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <section className="panel" aria-label="Employee shifts">
      <h2>Recent shifts</h2>
      {error && <p role="alert">{error}</p>}
      {!error && shifts.length === 0 && <p className="muted">No shifts recorded yet.</p>}
      {shifts.length > 0 && (
        <div className="table-wrap">
          <table className="data-table shift-table">
            <thead>
              <tr><th>Date</th><th>Employee</th><th>Clock in</th><th>Clock out</th><th>Hours</th></tr>
            </thead>
            {groupByDay(shifts).map((group) => (
              // One tbody per day, so the merged date cell and its shifts read as one block.
              <tbody key={group.day} className="shift-day">
                {group.shifts.map((s, index) => {
                  const clockIn = new Date(s.clock_in);
                  const clockOut = s.clock_out ? new Date(s.clock_out) : null;
                  // A shift that ends on another day shows that date too.
                  const outDay = clockOut && dayLabel(clockOut) !== group.day
                    ? `${clockOut.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, `
                    : "";
                  return (
                    <tr key={s.shift_id}>
                      {index === 0 && (
                        <th scope="rowgroup" rowSpan={group.shifts.length} className="shift-date">
                          {group.day}
                          {group.shifts.length > 1 && (
                            <span className="shift-day-summary">
                              {group.shifts.length} shifts · {group.hours.toFixed(2)} h
                            </span>
                          )}
                        </th>
                      )}
                      <td>{s.employee_name}</td>
                      <td>{timeLabel(clockIn)}</td>
                      <td>{clockOut ? outDay + timeLabel(clockOut) : <span className="status status-ok">On shift</span>}</td>
                      <td>{Number(s.hours).toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </section>
  );
}
