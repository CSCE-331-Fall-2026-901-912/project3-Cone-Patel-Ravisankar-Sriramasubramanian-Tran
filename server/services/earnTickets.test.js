// Unit tests for earn-only rewards tickets. Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { EARN_TICKET_MINUTES, earnTicketsAvailable, issueEarnTicket, readEarnTicket } from "./earnTickets.js";

const SECRET = "unit-test-secret-0123456789abcdef";

function withSecret(value, fn) {
  const previous = process.env.REWARDS_CODE_SECRET;
  process.env.REWARDS_CODE_SECRET = value;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.REWARDS_CODE_SECRET;
    else process.env.REWARDS_CODE_SECRET = previous;
  }
}

const isInvalid = (error) => error.status === 401 && error.code === "earn_ticket_invalid";

test("a kiosk ticket round-trips with a one-time checkout key", () => withSecret(SECRET, () => {
  const now = 1_700_000_000_000;
  const { ticket, expiresAt } = issueEarnTicket({ customerId: 42, channel: "Kiosk", now });
  assert.equal(expiresAt, now + EARN_TICKET_MINUTES * 60 * 1000);
  const read = readEarnTicket(ticket, { channel: "Kiosk", now: now + 1000 });
  assert.equal(read.customerId, 42);
  assert.equal(read.channel, "Kiosk");
  assert.match(read.requestKey, /^[0-9a-f-]{36}$/);
  const again = issueEarnTicket({ customerId: 42, channel: "Kiosk", now });
  assert.notEqual(readEarnTicket(again.ticket, { channel: "Kiosk", now }).requestKey, read.requestKey,
    "each ticket pays for its own single order");
}));

test("a cashier ticket only works for the employee it was issued to", () => withSecret(SECRET, () => {
  const { ticket } = issueEarnTicket({ customerId: 7, channel: "Cashier", employeeId: 3 });
  assert.equal(readEarnTicket(ticket, { channel: "Cashier", employeeId: 3 }).customerId, 7);
  assert.throws(() => readEarnTicket(ticket, { channel: "Cashier", employeeId: 4 }), isInvalid);
  assert.throws(() => readEarnTicket(ticket, { channel: "Cashier", employeeId: null }), isInvalid);
  assert.throws(() => readEarnTicket(ticket, { channel: "Kiosk" }), isInvalid, "cashier tickets can't be used at the kiosk");
}));

test("kiosk tickets can't be used at the cashier", () => withSecret(SECRET, () => {
  const { ticket } = issueEarnTicket({ customerId: 7, channel: "Kiosk" });
  assert.throws(() => readEarnTicket(ticket, { channel: "Cashier", employeeId: 3 }), isInvalid);
}));

test("expired, forged and malformed tickets are refused", () => withSecret(SECRET, () => {
  const now = 1_700_000_000_000;
  const { ticket, expiresAt } = issueEarnTicket({ customerId: 9, channel: "Kiosk", now });
  assert.throws(() => readEarnTicket(ticket, { channel: "Kiosk", now: expiresAt }), isInvalid);

  const [body, signature] = ticket.split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  const otherCustomer = Buffer.from(JSON.stringify({ ...payload, c: 10 })).toString("base64url");
  assert.throws(() => readEarnTicket(`${otherCustomer}.${signature}`, { channel: "Kiosk", now }), isInvalid,
    "changing the customer breaks the signature");
  const flipped = signature.slice(0, -1) + (signature.endsWith("A") ? "B" : "A");
  assert.throws(() => readEarnTicket(`${body}.${flipped}`, { channel: "Kiosk", now }), isInvalid);
  for (const bad of [undefined, null, 42, "", "abc", `${body}`, `${ticket}.x`, "x".repeat(2000)]) {
    assert.throws(() => readEarnTicket(bad, { channel: "Kiosk", now }), isInvalid, String(bad).slice(0, 20));
  }
  assert.throws(() => withSecret("a-different-secret-0123456789", () => readEarnTicket(ticket, { channel: "Kiosk", now })),
    isInvalid, "signed with the server secret");
}));

test("tickets are unavailable without a strong enough secret", () => {
  withSecret("", () => {
    assert.equal(earnTicketsAvailable(), false);
    assert.throws(() => issueEarnTicket({ customerId: 1, channel: "Kiosk" }));
  });
  withSecret("short", () => assert.equal(earnTicketsAvailable(), false));
  withSecret(SECRET, () => assert.equal(earnTicketsAvailable(), true));
});
