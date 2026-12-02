import { Router } from "express";
import { maskEmail, normalizeEmail } from "../services/email.js";
import { RateLimiter } from "../services/rateLimit.js";
import { EmailError } from "../services/codeEmail.js";
import { createGmailEmail } from "../services/gmailEmail.js";
import { CODE_RULES, codeSecretConfigured, sendEmailCode } from "../services/emailCodes.js";
import {
  POINTS_PER_DOLLAR, REWARD_TIERS, findActiveCustomer, loadAccount, readBearerToken,
  lookupAccountByEmail, normalizeFirstName, revokeSession, rewardsTablesReady, unavailableError, verifyCodeAndSignIn,
} from "../services/rewards.js";
import { requireRole } from "../middleware/authorize.js";
import { pool } from "../db.js";
import { loadCupDesign, saveCupDesign } from "../services/cupDesigns.js";
import { earnTicketsAvailable, issueEarnTicket } from "../services/earnTickets.js";

// Customer Kiosk rewards: email sign-in with a one-time code, and the signed-in
// customer's points. Separate from employee Google sign-in (routes/auth.js).
// Never log email addresses or codes.

const MINUTE = 60 * 1000;
// Per-email limits (cooldown, codes per hour, tries per code) are kept in the
// database by services/emailCodes.js. These per-IP limits only slow down abuse;
// they're generous because a shop's kiosks may share one IP address.
export const IP_LIMITS = {
  sends: { limit: 30, windowMs: 15 * MINUTE },
  checks: { limit: 60, windowMs: 15 * MINUTE },
  identifies: { limit: 30, windowMs: 15 * MINUTE },
};
// Cashier lookups are per signed-in employee, so one register can't be used to
// probe for which emails are enrolled.
export const LOOKUP_LIMIT = { limit: 30, windowMs: 5 * MINUTE };

const EMAIL_UNAVAILABLE = "Email sign-in is unavailable right now. You can still order as a guest.";

function fail(res, status, error, code, extra = {}) {
  return res.status(status).json({ error, code, ...extra });
}

/**
 * Builds the `/api/rewards` router. Tests inject a mock mailer and clock.
 * @param {{ mailer?: { configured: boolean, sendCode: Function }, limiter?: RateLimiter }} [deps]
 * @returns {import("express").Router}
 */
export function createRewardsRouter({ mailer = createGmailEmail(), limiter = new RateLimiter() } = {}) {
  const router = Router();
  const sweep = setInterval(() => limiter.sweep(15 * MINUTE), 5 * MINUTE);
  sweep.unref?.();
  const emailAvailable = () => mailer.configured && codeSecretConfigured();

  function sendError(res, error, fallback) {
    if (error.status) {
      return fail(res, error.status, error.message, error.code,
        error.retryAfter ? { retryAfter: error.retryAfter } : {});
    }
    console.error(fallback, error.code || error.message);
    return fail(res, 500, fallback, "server_error");
  }

  function ipWait(res, kind, ip) {
    const { limit, windowMs } = IP_LIMITS[kind];
    const key = `${kind}:${ip}`;
    const wait = limiter.wait(key, limit, windowMs);
    if (wait > 0) {
      fail(res, 429, "Too many requests from this kiosk. Please wait a moment.", "rate_limited", { retryAfter: wait });
      return true;
    }
    limiter.record(key);
    return false;
  }

  // GET /api/rewards/status - whether the kiosk should offer rewards sign-in
  router.get("/status", async (req, res) => {
    let rewardsAvailable = false;
    try {
      rewardsAvailable = await rewardsTablesReady();
    } catch (error) {
      console.error("Rewards status check failed:", error.message);
    }
    res.json({
      rewardsAvailable,
      emailAvailable: emailAvailable(),
      // Returning customers can check in to earn points without a code.
      checkInAvailable: earnTicketsAvailable(),
      pointsPerDollar: POINTS_PER_DOLLAR,
      tiers: REWARD_TIERS.map((tier) => ({ points: tier.points, discount: tier.discountCents / 100 })),
      resendCooldownSeconds: CODE_RULES.resendCooldownSeconds,
      codeExpiresMinutes: CODE_RULES.expiresMinutes,
    });
  });

  // POST /api/rewards/verify/start { email } - email a 6-digit code
  router.post("/verify/start", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) return fail(res, 400, "Enter a valid email address", "invalid_email");
    if (!emailAvailable()) return fail(res, 503, EMAIL_UNAVAILABLE, "email_unavailable");
    if (ipWait(res, "sends", req.ip)) return undefined;

    try {
      if (!(await rewardsTablesReady())) throw unavailableError();
      await sendEmailCode(email, mailer);
    } catch (error) {
      if (error instanceof EmailError) {
        console.error("Gmail send failed:", error.status ?? error.kind);
        return error.kind === "rate_limited"
          ? fail(res, 429, "We can't send more codes right now. Please try again later.", "rate_limited", { retryAfter: 600 })
          : fail(res, 503, EMAIL_UNAVAILABLE, "email_unavailable");
      }
      return sendError(res, error, "Unable to start sign-in");
    }

    res.json({
      maskedEmail: maskEmail(email),
      resendAfter: CODE_RULES.resendCooldownSeconds,
      expiresInMinutes: CODE_RULES.expiresMinutes,
    });
  });

  // POST /api/rewards/verify/check { email, code, firstName? } - sign in or enroll.
  // firstName (optional) is saved for a new member, or one who has no name yet.
  router.post("/verify/check", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = req.body?.code;
    if (!email) return fail(res, 400, "Enter a valid email address", "invalid_email");
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) {
      return fail(res, 400, "Enter the 6-digit code from the email", "invalid_code");
    }
    const rawName = req.body?.firstName;
    const firstName = rawName == null || rawName === "" ? null : normalizeFirstName(rawName);
    if (rawName != null && rawName !== "" && !firstName) {
      return fail(res, 400, "Enter a first name using letters only (up to 30).", "invalid_name");
    }
    if (!emailAvailable()) return fail(res, 503, EMAIL_UNAVAILABLE, "email_unavailable");
    if (ipWait(res, "checks", req.ip)) return undefined;

    try {
      if (!(await rewardsTablesReady())) throw unavailableError();
      const outcome = await verifyCodeAndSignIn(email, code, firstName);
      if (outcome.result === "incorrect") {
        return fail(res, 400, "That code isn't right. Check the email and try again.", "incorrect_code",
          { attemptsLeft: outcome.attemptsLeft });
      }
      if (outcome.result === "expired") {
        return fail(res, 410, "That code has expired or was already used. Request a new code.", "expired_code");
      }
      if (outcome.result === "too_many") {
        return fail(res, 429, "Too many tries. Request a new code to try again.", "too_many_attempts");
      }
      const { result, ...session } = outcome;
      res.json(session);
    } catch (error) {
      sendError(res, error, "Unable to open your rewards account");
    }
  });

  // GET /api/rewards/account - the signed-in customer's points (Bearer token)
  router.get("/account", async (req, res) => {
    try {
      if (!(await rewardsTablesReady())) throw unavailableError();
      const { customerId, expiresAt } = await findActiveCustomer(readBearerToken(req));
      const account = await loadAccount(pool, customerId);
      res.json({ account, expiresAt });
    } catch (error) {
      sendError(res, error, "Unable to load your rewards");
    }
  });

  // POST /api/rewards/identify { email } - kiosk check-in for a returning customer,
  // no code needed. -> { account, earnTicket, expiresAt }: the earn-only view
  // (points, rewards, progress; no history) and a ticket that can earn points on
  // one order. 404 no_account when the email isn't enrolled, so the kiosk can
  // offer registration. Redeeming still needs /verify/start + /verify/check.
  router.post("/identify", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) return fail(res, 400, "Enter a valid email address", "invalid_email");
    if (!earnTicketsAvailable()) return fail(res, 503, EMAIL_UNAVAILABLE, "email_unavailable");
    if (ipWait(res, "identifies", req.ip)) return undefined;

    try {
      if (!(await rewardsTablesReady())) throw unavailableError();
      const found = await lookupAccountByEmail(email);
      if (!found) return fail(res, 404, "No rewards account found for that email.", "no_account");
      const { ticket, expiresAt } = issueEarnTicket({ customerId: found.customerId, channel: "Kiosk" });
      res.json({ account: found.account, earnTicket: ticket, expiresAt });
    } catch (error) {
      sendError(res, error, "Unable to check in to rewards");
    }
  });

  // GET /api/rewards/lookup?email= - cashier/manager only. Points meter for a
  // customer at the register (masked email, points, rewards, progress; no history)
  // plus an earn-only ticket tied to this employee, so the order can earn points.
  // Never creates an account; 404 if the email isn't enrolled. earnTicket is null
  // when REWARDS_CODE_SECRET isn't set. Redeeming still needs email verification.
  router.get("/lookup", requireRole("cashier", "manager"), async (req, res) => {
    const email = normalizeEmail(req.query.email);
    if (!email) return fail(res, 400, "Enter a valid email address", "invalid_email");

    const key = `lookup:${req.employee.employee_id}`;
    const wait = limiter.wait(key, LOOKUP_LIMIT.limit, LOOKUP_LIMIT.windowMs);
    if (wait > 0) {
      return fail(res, 429, "Too many lookups. Please wait a moment.", "rate_limited", { retryAfter: wait });
    }
    limiter.record(key);

    try {
      if (!(await rewardsTablesReady())) throw unavailableError();
      const found = await lookupAccountByEmail(email);
      if (!found) {
        return fail(res, 404, "No rewards account found for that email.", "no_account");
      }
      const issued = earnTicketsAvailable()
        ? issueEarnTicket({ customerId: found.customerId, channel: "Cashier", employeeId: req.employee.employee_id })
        : null;
      res.json({ account: found.account, earnTicket: issued?.ticket ?? null, expiresAt: issued?.expiresAt ?? null });
    } catch (error) {
      sendError(res, error, "Unable to look up rewards");
    }
  });

  // GET /api/rewards/cup-design - unlock progress and the saved cup design (Bearer token)
  router.get("/cup-design", async (req, res) => {
    try {
      if (!(await rewardsTablesReady())) throw unavailableError();
      const { customerId } = await findActiveCustomer(readBearerToken(req));
      res.json(await loadCupDesign(pool, customerId));
    } catch (error) {
      sendError(res, error, "Unable to load your cup design");
    }
  });

  // PUT /api/rewards/cup-design { design } - save the cup design (Bearer token).
  // Refused with 403 cup_design_locked until the customer has earned enough points.
  router.put("/cup-design", async (req, res) => {
    try {
      if (!(await rewardsTablesReady())) throw unavailableError();
      const { customerId } = await findActiveCustomer(readBearerToken(req));
      const design = await saveCupDesign(pool, customerId, req.body?.design);
      res.json({ design });
    } catch (error) {
      sendError(res, error, "Unable to save your cup design");
    }
  });

  // POST /api/rewards/sign-out - end the kiosk sign-in (Bearer token)
  router.post("/sign-out", async (req, res) => {
    try {
      if (await rewardsTablesReady()) await revokeSession(readBearerToken(req));
      res.json({ signedOut: true });
    } catch (error) {
      sendError(res, error, "Unable to sign out");
    }
  });

  return router;
}

export default createRewardsRouter();
