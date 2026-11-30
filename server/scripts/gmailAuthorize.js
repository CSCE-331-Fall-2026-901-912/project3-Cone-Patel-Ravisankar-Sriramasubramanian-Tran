// One-time setup: authorizes the shop's Gmail account to send rewards codes
// and prints a refresh token for GMAIL_REFRESH_TOKEN.
//
//   1. Put GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (a "Desktop app" OAuth
//      client, separate from employee sign-in) in .env.
//   2. npm run gmail:authorize
//   3. Open the printed link, sign in as the sender Gmail account, allow
//      "Send email on your behalf".
//   4. Copy the printed refresh token into .env (and Render).
//
// Asks only for the gmail.send scope (it can't read mail). Sends no email and
// saves nothing to disk. Treat the printed token like a password.
import "dotenv/config";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { GMAIL_SEND_SCOPE, TOKEN_URL } from "../services/gmailEmail.js";

const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env first (see README).");
  process.exit(1);
}

const state = randomBytes(24).toString("base64url");
const verifier = randomBytes(48).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const port = Number(process.env.GMAIL_AUTH_PORT || 53682);
const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;

const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.search = new URLSearchParams({
  client_id: clientId,
  redirect_uri: redirectUri,
  response_type: "code",
  scope: GMAIL_SEND_SCOPE,
  access_type: "offline", // ask for a refresh token
  prompt: "consent", // always return a new refresh token
  state,
  code_challenge: challenge,
  code_challenge_method: "S256",
}).toString();

function page(res, status, message) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!DOCTYPE html><html><body style="font-family:sans-serif;padding:2rem;color:#58392F;background:#FFF8F1">
    <h1 style="color:#98634B">Boba Bliss</h1><p>${message}</p></body></html>`);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== "/oauth2callback") return page(res, 404, "Not found.");

  if (url.searchParams.get("state") !== state) return page(res, 400, "State didn't match. Run the script again.");
  if (url.searchParams.get("error")) {
    page(res, 400, "Authorization was cancelled. You can close this tab.");
    console.error(`Authorization failed: ${url.searchParams.get("error")}`);
    return server.close();
  }

  try {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code: url.searchParams.get("code") || "",
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }).toString(),
    });
    const data = await response.json();
    if (!response.ok || !data.refresh_token) {
      throw new Error(data.error_description || data.error || "No refresh token returned");
    }
    if (!String(data.scope || "").split(" ").includes(GMAIL_SEND_SCOPE)) {
      throw new Error("The gmail.send permission wasn't granted. Run again and allow sending email.");
    }
    page(res, 200, "Done! The refresh token is in your terminal. You can close this tab.");
    console.log("\nGmail sender authorized. Add this to .env and to Render (keep it secret):\n");
    console.log(`GMAIL_REFRESH_TOKEN=${data.refresh_token}\n`);
    console.log("Make sure GMAIL_SENDER_EMAIL is the Gmail address you just signed in with.");
  } catch (error) {
    page(res, 500, "Couldn't finish authorization. Check the terminal.");
    console.error(`Authorization failed: ${error.message}`);
  } finally {
    server.close();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log("Open this link and sign in with the Gmail account that will send rewards codes:\n");
  console.log(`${authUrl}\n`);
  console.log(`Waiting for Google to redirect to ${redirectUri} ...`);
});
