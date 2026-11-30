// Unit tests for rewards math, email handling, sign-in codes, rate limiting and
// the Gmail API sender. Google is mocked: no emails are sent.
// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import {
  allocate, planRewards, pointsForCents, refundAdjustment, rewardOptions, rewardProgress,
} from "./rewardsMath.js";
import { maskEmail, normalizeEmail } from "./email.js";
import { RateLimiter } from "./rateLimit.js";
import { codeEmail, EmailError } from "./codeEmail.js";
import { buildMimeMessage, createGmailEmail } from "./gmailEmail.js";
import { generateCode, hashCode } from "./emailCodes.js";

test("earns 10 points per dollar, rounded down to whole points", () => {
  assert.equal(pointsForCents(0), 0);
  assert.equal(pointsForCents(9), 0);
  assert.equal(pointsForCents(99), 9);
  assert.equal(pointsForCents(100), 10);
  assert.equal(pointsForCents(675), 67);
  assert.equal(pointsForCents(1234), 123);
});

test("allocate splits exactly, in proportion, within caps", () => {
  assert.deepEqual(allocate(0, [500, 500]), [0, 0]);
  assert.deepEqual(allocate(300, [500, 500, 500]), [100, 100, 100]);
  const split = allocate(500, [450, 675, 1000]);
  assert.equal(split.reduce((a, b) => a + b, 0), 500);
  split.forEach((value, i) => assert.ok(value <= [450, 675, 1000][i]));
  assert.deepEqual(allocate(10, [1, 100], [0, 100]), [0, 10]);
  assert.throws(() => allocate(5, [1, 1], [1, 1]));
});

test("planRewards without a reward earns on the full subtotal", () => {
  const plan = planRewards([500, 675], 0, 0);
  assert.equal(plan.subtotalCents, 1175);
  assert.equal(plan.discountCents, 0);
  assert.equal(plan.pointsEarned, 117);
  assert.equal(plan.lines.reduce((s, l) => s + l.pointsEarned, 0), 117);
});

test("planRewards applies the discount before earning points", () => {
  const plan = planRewards([500, 675], 300, 450);
  assert.equal(plan.discountCents, 300);
  assert.equal(plan.pointsRedeemed, 300);
  assert.equal(plan.pointsEarned, pointsForCents(1175 - 300)); // 87
  assert.equal(plan.lines.reduce((s, l) => s + l.discountCents, 0), 300);
  assert.equal(plan.lines.reduce((s, l) => s + l.pointsRedeemed, 0), 300);
  plan.lines.forEach((line) => assert.ok(line.discountCents < line.subtotalCents));
});

test("planRewards rejects insufficient points, invalid tiers and oversized rewards", () => {
  assert.throws(() => planRewards([800], 300, 299), { code: "insufficient_points" });
  assert.throws(() => planRewards([800], 250, 1000), /valid reward/);
  assert.throws(() => planRewards([500], 500, 1000), { code: "reward_exceeds_subtotal" });
  assert.throws(() => planRewards([450], 500, 1000), { code: "reward_exceeds_subtotal" });
  assert.equal(planRewards([501], 500, 500).discountCents, 500);
  assert.throws(() => planRewards([], 0, 0));
  assert.throws(() => planRewards([10.5], 0, 0));
});

test("reward options and progress", () => {
  const options = rewardOptions(320, 600);
  assert.deepEqual(options.map((o) => o.enoughPoints), [true, true, false]);
  assert.deepEqual(options.map((o) => o.fitsOrder), [true, true, true]);
  assert.deepEqual(rewardOptions(1000, 400).map((o) => o.fitsOrder), [true, true, false]);

  assert.deepEqual(rewardProgress(0), { nextPoints: 100, nextDiscount: 1, pointsToNext: 100, fraction: 0, bestDiscount: 0 });
  assert.equal(rewardProgress(230).nextPoints, 300);
  assert.equal(rewardProgress(230).pointsToNext, 70);
  assert.equal(rewardProgress(230).bestDiscount, 1);
  assert.equal(rewardProgress(500).fraction, 1);
  assert.equal(rewardProgress(500).nextPoints, null);
});

test("refund adjustments reverse earned and restore redeemed points proportionally", () => {
  assert.deepEqual(
    refundAdjustment({ pointsEarned: 40, pointsRedeemed: 120, refundCents: 100, paidCents: 433, type: "cancellation" }),
    { reversePoints: 40, restorePoints: 120 }
  );
  assert.deepEqual(
    refundAdjustment({ pointsEarned: 40, pointsRedeemed: 120, refundCents: 433, paidCents: 433, type: "refund" }),
    { reversePoints: 40, restorePoints: 120 }
  );
  assert.deepEqual(
    refundAdjustment({ pointsEarned: 40, pointsRedeemed: 100, refundCents: 200, paidCents: 400, type: "refund" }),
    { reversePoints: 20, restorePoints: 50 }
  );
});

test("normalizes and masks email addresses", () => {
  assert.equal(normalizeEmail("  Jamie.Lee@Gmail.COM "), "jamie.lee@gmail.com");
  assert.equal(normalizeEmail("a+rewards@tamu.edu"), "a+rewards@tamu.edu");
  for (const bad of ["", "jamie", "jamie@", "@gmail.com", "jamie@gmail", "ja mie@gmail.com", "jamie..lee@gmail.com",
    ".jamie@gmail.com", "jamie@gmail..com", "jamie@-gmail.com", `${"a".repeat(65)}@gmail.com`,
    `a@${"b".repeat(250)}.com`, null, 42, "<script>@x.com"]) {
    assert.equal(normalizeEmail(bad), null, String(bad));
  }
  assert.equal(maskEmail("jamie.lee@gmail.com"), "j•••@gmail.com");
  assert.equal(maskEmail("nonsense"), "•••");
});

test("sign-in codes are 6 random digits and stored only as keyed hashes", () => {
  const codes = new Set(Array.from({ length: 200 }, generateCode));
  for (const code of codes) assert.match(code, /^\d{6}$/);
  assert.ok(codes.size > 190, "codes should not repeat often");
  const key = "k".repeat(32);
  const hash = hashCode("a@b.co", "123456", key);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.notEqual(hash, hashCode("a@b.co", "123457", key));
  assert.notEqual(hash, hashCode("c@b.co", "123456", key), "bound to the email");
  assert.notEqual(hash, hashCode("a@b.co", "123456", "x".repeat(32)), "keyed with the server secret");
  assert.ok(!hash.includes("123456"));
});

test("rate limiter enforces limits and cooldowns", () => {
  let now = 0;
  const limiter = new RateLimiter({ now: () => now });
  assert.equal(limiter.wait("k", 2, 1000), 0);
  limiter.record("k");
  limiter.record("k");
  assert.equal(limiter.wait("k", 2, 1000), 1);
  now = 1001;
  assert.equal(limiter.wait("k", 2, 1000), 0);
  limiter.record("k");
  assert.equal(limiter.count("k", 1000), 1);
  limiter.reset("k");
  assert.equal(limiter.count("k", 1000), 0);
});

test("a short cooldown check doesn't erase hits a longer window needs", () => {
  let now = 0;
  const limiter = new RateLimiter({ now: () => now });
  for (let i = 0; i < 5; i += 1) {
    now += 31000;
    assert.equal(limiter.wait("p", 1, 30000), 0);
    assert.equal(limiter.wait("p", 5, 3600000), 0);
    limiter.record("p");
  }
  now += 31000;
  assert.equal(limiter.wait("p", 1, 30000), 0);
  assert.ok(limiter.wait("p", 5, 3600000) > 0);
  limiter.sweep(3600000);
  assert.equal(limiter.count("p", 3600000), 5);
  now += 3600000;
  limiter.sweep(3600000);
  assert.equal(limiter.count("p", 3600000), 0);
});

// Mock of Google's token and Gmail send endpoints.
function mockGoogle(sendResponses, { tokenResponse = { status: 200, body: { access_token: "ya29.test", expires_in: 3599 } } } = {}) {
  const calls = { token: [], send: [] };
  const fetch = async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      calls.token.push(new URLSearchParams(options.body));
      const r = typeof tokenResponse === "function" ? tokenResponse(calls.token.length) : tokenResponse;
      return { status: r.status, json: async () => r.body };
    }
    assert.equal(url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    calls.send.push({ headers: options.headers, raw: JSON.parse(options.body).raw });
    const next = sendResponses.shift() ?? { status: 200, body: { id: "msg" } };
    if (next instanceof Error) throw next;
    return { status: next.status, json: async () => next.body ?? {} };
  };
  return { fetch, calls };
}

const creds = {
  clientId: "client.apps.googleusercontent.com",
  clientSecret: "secret",
  refreshToken: "1//refresh",
  senderEmail: "bobabliss.rewards@gmail.com",
  senderName: "Boba Bliss",
};

// Splits a raw Gmail message into its headers and its text/html parts.
function decodeRaw(raw) {
  const message = Buffer.from(raw, "base64url").toString("utf8");
  const [head] = message.split("\r\n\r\n");
  const parts = [...message.matchAll(/Content-Transfer-Encoding: (7bit|base64)\r\n\r\n([\s\S]*?)\r\n--/g)]
    .map(([, encoding, body]) => ({
      encoding,
      body: encoding === "base64" ? Buffer.from(body.replace(/\s/g, ""), "base64").toString("utf8") : body,
    }));
  return { message, head, text: parts[0]?.body, html: parts[1]?.body, encodings: parts.map((p) => p.encoding) };
}

test("Gmail sender is unavailable without all credentials", async () => {
  for (const missing of ["clientId", "clientSecret", "refreshToken", "senderEmail"]) {
    const mailer = createGmailEmail({ ...creds, [missing]: "" });
    assert.equal(mailer.configured, false, missing);
  }
  await assert.rejects(createGmailEmail({ ...creds, refreshToken: "" }).sendCode("a@b.co", "123456", 5),
    (e) => e instanceof EmailError && e.kind === "unavailable");
});

test("Gmail sender refreshes the access token and sends the branded email", async () => {
  const { fetch, calls } = mockGoogle([]);
  await createGmailEmail({ ...creds, fetch }).sendCode("jamie@tamu.edu", "042917", 5);
  const [token] = calls.token;
  assert.equal(token.get("grant_type"), "refresh_token");
  assert.equal(token.get("refresh_token"), "1//refresh");
  assert.equal(token.get("client_id"), creds.clientId);
  const [send] = calls.send;
  assert.equal(send.headers.Authorization, "Bearer ya29.test");
  const { message, head, text, html, encodings } = decodeRaw(send.raw);
  assert.match(head, /^From: "Boba Bliss" <bobabliss\.rewards@gmail\.com>$/m);
  assert.match(head, /^To: jamie@tamu\.edu$/m);
  assert.match(head, /^Subject: Your Boba Bliss verification code$/m);
  assert.match(head, /^MIME-Version: 1\.0$/m);
  assert.match(head, /^Auto-Submitted: auto-generated$/m);
  assert.match(head, /^Content-Type: multipart\/alternative; boundary="bb_[0-9a-f]{24}"$/m);
  assert.ok(!head.includes("=?UTF-8?"), "plain ASCII headers aren't encoded");
  assert.deepEqual(encodings, ["7bit", "7bit"], "plain ASCII bodies aren't base64");
  assert.ok(!/[^\r]\n/.test(message), "CRLF line endings only");
  assert.ok(message.indexOf("text/plain") < message.indexOf("text/html"), "text part first, HTML preferred");
  assert.match(text, /042917/);
  assert.match(text, /5 minutes/);
  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /042917/);
});

test("Gmail access token is cached until it nearly expires", async () => {
  let clock = 0;
  const { fetch, calls } = mockGoogle([]);
  const mailer = createGmailEmail({ ...creds, fetch, now: () => clock });
  await mailer.sendCode("a@b.co", "111111", 5);
  await mailer.sendCode("a@b.co", "222222", 5);
  assert.equal(calls.token.length, 1);
  clock = 3540 * 1000; // within a minute of expiry
  await mailer.sendCode("a@b.co", "333333", 5);
  assert.equal(calls.token.length, 2);
});

test("Gmail sender retries once with a new token after a 401", async () => {
  const { fetch, calls } = mockGoogle([{ status: 401 }, { status: 200 }]);
  await createGmailEmail({ ...creds, fetch }).sendCode("a@b.co", "123456", 5);
  assert.equal(calls.token.length, 2);
  assert.equal(calls.send.length, 2);
});

test("Gmail sender maps errors", async () => {
  const cases = [
    [[{ status: 429 }], "rate_limited"],
    [[{ status: 403, body: { error: { errors: [{ reason: "dailyLimitExceeded" }] } } }], "rate_limited"],
    [[{ status: 403, body: { error: { errors: [{ reason: "userRateLimitExceeded" }] } } }], "rate_limited"],
    [[{ status: 403, body: { error: { errors: [{ reason: "insufficientPermissions" }] } } }], "unavailable"],
    [[{ status: 400 }], "unavailable"],
    [[{ status: 500 }], "unavailable"],
    [[new Error("network")], "unavailable"],
  ];
  for (const [responses, kind] of cases) {
    const { fetch } = mockGoogle(responses);
    await assert.rejects(createGmailEmail({ ...creds, fetch }).sendCode("a@b.co", "123456", 5), (e) => e.kind === kind);
  }
});

test("an expired or revoked refresh token makes email unavailable", async () => {
  const { fetch, calls } = mockGoogle([], { tokenResponse: { status: 400, body: { error: "invalid_grant" } } });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try {
    await assert.rejects(createGmailEmail({ ...creds, fetch }).sendCode("a@b.co", "123456", 5), (e) => e.kind === "unavailable");
  } finally {
    console.error = original;
  }
  assert.equal(calls.send.length, 0);
  assert.match(errors.join("\n"), /gmail:authorize/);
  assert.ok(!errors.join("\n").includes("a@b.co") && !errors.join("\n").includes("123456"), "no email or code logged");
});

test("MIME falls back to encoding only for non-ASCII content", () => {
  const base = { from: "a@b.co", fromName: "Boba Bliss", to: "c@d.co", subject: "Hi", text: "t", html: "h" };
  const fancy = buildMimeMessage({ ...base, fromName: "Bóba Bliss", subject: "Código", text: "Olá", html: "<p>x</p>" });
  assert.match(fancy, /^From: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= <a@b\.co>\r$/m);
  assert.match(fancy, /^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\r$/m);
  const [, textPart, htmlPart] = fancy.split(/--bb_[0-9a-f]{24}/);
  assert.match(textPart, /Content-Transfer-Encoding: base64/);
  assert.match(htmlPart, /Content-Transfer-Encoding: 7bit/);
  assert.match(buildMimeMessage({ ...base, fromName: 'Boba "B" Bliss' }), /^From: "Boba \\"B\\" Bliss" <a@b\.co>\r$/m);
  const longLine = buildMimeMessage({ ...base, html: "x".repeat(1200) });
  assert.match(longLine.split(/--bb_[0-9a-f]{24}/)[2], /base64/, "lines over 998 chars are encoded");
});

test("MIME headers can't be injected with line breaks", () => {
  const base = { from: "a@b.co", fromName: "Boba Bliss", to: "c@d.co", subject: "Hi", text: "t", html: "h" };
  assert.ok(buildMimeMessage(base).includes("To: c@d.co\r\n"));
  assert.throws(() => buildMimeMessage({ ...base, to: "c@d.co\r\nBcc: x@y.co" }));
  assert.throws(() => buildMimeMessage({ ...base, fromName: "Boba\nBliss" }));
});

test("code email is plain, transactional and the same in text and HTML", () => {
  const { subject, text, html } = codeEmail("314159", 5);
  assert.equal(subject, "Your Boba Bliss verification code");
  assert.ok(!subject.includes("314159"), "code isn't in the subject");
  for (const body of [text, html]) {
    assert.match(body, /314159/);
    assert.match(body, /expires in 5 minutes/);
    assert.match(body, /can only be used once/);
    assert.match(body, /didn(?:'|&#39;)t request this code/);
  }
  assert.match(html, /^<!DOCTYPE html>/);
  assert.ok(!/<img|<a\s|https?:\/\/|<script|&#1[0-9]{5};/i.test(html), "no images, links, scripts or emoji");
  assert.ok(!/free|offer|deal|promo|click|win|\$\d/i.test(text), "no promotional wording");
  assert.ok(/^[\x00-\x7F]*$/.test(text + html), "ASCII only");
});
