// The rewards sign-in code email (provider-neutral) and the error a sender throws.
// Never log email addresses or codes.

/**
 * Thrown by an email sender. "rate_limited" means the provider's sending limit
 * was hit; everything else (bad credentials, network, setup) is "unavailable".
 */
export class EmailError extends Error {
  /**
   * @param {"unavailable"|"rate_limited"} kind
   * @param {number|null} [status] Provider HTTP status, for logs.
   */
  constructor(kind, status = null) {
    super(`Email error: ${kind}${status ? ` (${status})` : ""}`);
    this.kind = kind;
    this.status = status;
  }
}

/**
 * The sign-in code email. Plain, transactional wording on purpose (no images,
 * links, emoji or marketing language) because that helps it avoid spam folders,
 * and the HTML says the same thing as the text version.
 * @param {string} code Six digits.
 * @param {number} minutes How long the code lasts.
 * @returns {{ subject: string, text: string, html: string }} CRLF line endings.
 */
export function codeEmail(code, minutes) {
  const subject = "Your Boba Bliss verification code";
  const text = [
    "Your Boba Bliss verification code is:",
    "",
    code,
    "",
    `Enter this code on the Boba Bliss kiosk to sign in to your rewards account. It expires in ${minutes} minutes and can only be used once.`,
    "",
    "If you didn't request this code, you can ignore this email.",
    "",
    "Boba Bliss",
  ].join("\r\n");
  const html = [
    "<!DOCTYPE html>",
    "<html lang=\"en\">",
    "<head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Your Boba Bliss verification code</title></head>",
    "<body style=\"margin:0;padding:24px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#333333;font-size:15px;line-height:1.5;\">",
    "<div style=\"max-width:480px;margin:0 auto;\">",
    "<p style=\"margin:0 0 16px;font-size:18px;font-weight:bold;color:#98634B;\">Boba Bliss</p>",
    "<p style=\"margin:0 0 8px;\">Your verification code is:</p>",
    `<p style="margin:0 0 16px;font-size:28px;font-weight:bold;letter-spacing:4px;font-family:'Courier New',Courier,monospace;color:#333333;">${code}</p>`,
    `<p style="margin:0 0 16px;">Enter this code on the Boba Bliss kiosk to sign in to your rewards account. It expires in ${minutes} minutes and can only be used once.</p>`,
    "<p style=\"margin:0 0 24px;color:#666666;\">If you didn&#39;t request this code, you can ignore this email.</p>",
    "<p style=\"margin:0;color:#666666;\">Boba Bliss</p>",
    "</div>",
    "</body>",
    "</html>",
  ].join("\r\n");
  return { subject, text, html };
}
