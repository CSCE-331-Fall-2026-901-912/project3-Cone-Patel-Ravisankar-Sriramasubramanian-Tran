// Sends rewards sign-in codes from one Gmail account using the Gmail API over
// HTTPS (no SMTP, which Render's free tier blocks).
//
// This is a separate OAuth client from employee Google sign-in (routes/auth.js):
// it only holds the shop's own refresh token with the gmail.send scope, created
// once with `npm run gmail:authorize`. Customers never sign in to Google.
// Credentials come only from backend environment variables.
// Never log email addresses, codes or tokens here.
import { randomBytes } from "node:crypto";
import { codeEmail, EmailError } from "./codeEmail.js";

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

const PRINTABLE_ASCII = /^[\x20-\x7E]*$/;

// Header text: plain when it's printable ASCII (normal for this email); RFC 2047
// encoded only when needed. Needless encoding is a common spam-filter signal.
function headerText(value) {
  return PRINTABLE_ASCII.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

// "Boba Bliss" <sender@gmail.com>
function displayName(name) {
  if (!PRINTABLE_ASCII.test(name)) return headerText(name);
  return `"${name.replace(/["\\]/g, "\\$&")}"`;
}

function noLineBreaks(value) {
  if (/[\r\n]/.test(value)) throw new EmailError("unavailable");
  return value;
}

// Body part: 7bit for plain ASCII with short lines (normal for this email),
// otherwise base64. Line endings are always CRLF.
function bodyPart(contentType, body) {
  const crlf = body.replace(/\r?\n/g, "\r\n");
  const plain = /^[\x00-\x7F]*$/.test(crlf) && crlf.split("\r\n").every((line) => line.length <= 998);
  return [
    `Content-Type: ${contentType}; charset="UTF-8"`,
    `Content-Transfer-Encoding: ${plain ? "7bit" : "base64"}`,
    "",
    plain ? crlf : Buffer.from(crlf, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trimEnd(),
  ];
}

/**
 * Builds the raw RFC 5322 message: multipart/alternative with text, then HTML.
 * Gmail adds Date, Message-ID and its DKIM signature when it sends.
 * @param {{ from: string, fromName: string, to: string, subject: string, text: string, html: string }} message
 * @returns {string}
 * @throws {EmailError} If a header value contains a line break (header injection).
 */
export function buildMimeMessage({ from, fromName, to, subject, text, html }) {
  const boundary = `bb_${randomBytes(12).toString("hex")}`;
  return [
    `From: ${displayName(noLineBreaks(fromName))} <${noLineBreaks(from)}>`,
    `To: ${noLineBreaks(to)}`,
    `Subject: ${headerText(noLineBreaks(subject))}`,
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    ...bodyPart("text/plain", text),
    `--${boundary}`,
    ...bodyPart("text/html", html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/**
 * Creates the email sender used by the rewards routes. Options default to the
 * GMAIL_* environment variables; tests pass their own `fetch` and clock.
 * @returns {{ configured: boolean, sendCode: (email: string, code: string, minutes: number) => Promise<void> }}
 *   sendCode throws EmailError when the email can't be sent.
 */
export function createGmailEmail({
  clientId = process.env.GMAIL_CLIENT_ID,
  clientSecret = process.env.GMAIL_CLIENT_SECRET,
  refreshToken = process.env.GMAIL_REFRESH_TOKEN,
  senderEmail = process.env.GMAIL_SENDER_EMAIL,
  senderName = process.env.GMAIL_SENDER_NAME || "Boba Bliss",
  fetch: fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = 10000,
} = {}) {
  const configured = Boolean(clientId && clientSecret && refreshToken && senderEmail);
  let accessToken = null;
  let accessTokenExpiresAt = 0;

  async function request(url, options) {
    try {
      return await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new EmailError("unavailable");
    }
  }

  // Trades the long-lived refresh token for a short-lived access token (cached).
  async function getAccessToken() {
    if (accessToken && now() < accessTokenExpiresAt) return accessToken;
    const response = await request(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }).toString(),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status !== 200 || !data.access_token) {
      // invalid_grant: the refresh token expired or was revoked. Run
      // `npm run gmail:authorize` again and update GMAIL_REFRESH_TOKEN.
      if (data.error === "invalid_grant") {
        console.error("Gmail sender authorization expired or was revoked (invalid_grant). Run npm run gmail:authorize.");
      }
      throw new EmailError("unavailable", response.status);
    }
    accessToken = data.access_token;
    // Refresh a minute early.
    accessTokenExpiresAt = now() + Math.max(0, (Number(data.expires_in) || 3600) - 60) * 1000;
    return accessToken;
  }

  async function send(raw) {
    const token = await getAccessToken();
    return request(SEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
  }

  return {
    configured,

    async sendCode(email, code, minutes) {
      if (!configured) throw new EmailError("unavailable");
      const { subject, text, html } = codeEmail(code, minutes);
      const raw = Buffer.from(
        buildMimeMessage({ from: senderEmail, fromName: senderName, to: email, subject, text, html }),
        "utf8"
      ).toString("base64url");

      let response = await send(raw);
      if (response.status === 401) {
        // The cached access token was rejected; get a fresh one and retry once.
        accessToken = null;
        response = await send(raw);
      }
      if (response.status >= 200 && response.status < 300) return;

      const data = await response.json().catch(() => ({}));
      const reason = data.error?.errors?.[0]?.reason;
      // Gmail's daily sending limit or per-user rate limit.
      if (response.status === 429 ||
          ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded", "quotaExceeded"].includes(reason)) {
        throw new EmailError("rate_limited", response.status);
      }
      throw new EmailError("unavailable", response.status);
    },
  };
}
