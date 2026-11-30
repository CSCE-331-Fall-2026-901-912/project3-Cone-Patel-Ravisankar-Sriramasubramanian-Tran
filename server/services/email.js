// Email addresses for rewards sign-in.

const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/;

/**
 * Trims and lowercases, so one address always maps to one rewards account.
 * @param {unknown} input
 * @returns {string|null} null if it isn't a usable email address.
 */
export function normalizeEmail(input) {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (email.length < 6 || email.length > 254) return null;
  const [local] = email.split("@");
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || email.includes("..")) return null;
  return EMAIL_PATTERN.test(email) ? email : null;
}

/**
 * For showing which address a code went to without revealing it:
 * "jamie.lee@gmail.com" -> "j•••@gmail.com".
 * @param {string} email
 * @returns {string}
 */
export function maskEmail(email) {
  const [local, domain] = String(email ?? "").split("@");
  if (!local || !domain) return "•••";
  return `${local[0]}•••@${domain}`;
}
