# Project 3 – Preliminary Interface (Sprint 1)

## Deployment

The application is deployed on Render.

Live Website: https://boba-bliss.onrender.com/

A React web app with all five interface views: Portal Hub, Manager Dashboard, Cashier Screen, Customer Kiosk, and Kitchen Display.

## Run it

```bash
npm install
npm run dev
```

Then open the link Vite prints (usually http://localhost:5173).

| View | URL |
| --- | --- |
| Portal Hub | `/` |
| Customer Kiosk | `/kiosk` |
| Kitchen Display | `/kitchen` |
| Manager Dashboard | `/manager` |
| Cashier Screen | `/cashier` |

## Customer rewards (Kiosk and Cashier)

Customers earn 10 points per $1 (before tax, after discounts) and redeem 100 / 300 / 500
points for $1 / $3 / $5 off, at the kiosk or at the cashier. No password is needed.

- **Returning customers** just enter their email (or tell it to the cashier). They see
  their points and earn points on that order without a code. This "earn-only" check-in
  uses a short-lived signed ticket that pays for one order; it can't redeem points, show
  the account history, or use or change the saved cup design.
- **New customers and redemptions** need a 6-digit code emailed from the shop's Gmail
  account through the Gmail API (HTTPS, not SMTP, which Render's free tier blocks). At
  the cashier the customer reads the code back to the cashier.

**Codes can be sent to any email address; recipients don't need to be registered
anywhere.** Guests can always order without rewards. Customer details are cleared after
each order, when the order is cleared, after inactivity, or when leaving the page. If the
Gmail sender or the rewards tables aren't set up, sign-in is hidden and ordering works as
before (returning customers can still check in to earn if `REWARDS_CODE_SECRET` is set).

Sign-in codes expire after 5 minutes, work once, allow 5 tries, and are replaced when a
new one is sent. Customers can request a new code every 30 seconds, up to 5 an hour.
Only a keyed hash of each code is stored.

### 1. Database (once)

Already applied to the team's shared database. For any other database (e.g. a local
copy), apply `server/sql/customer_rewards.sql`. It only adds new `rewards_*` tables and
is safe to run twice:

```bash
psql "host=<DB_HOST> dbname=<DB_NAME> user=<DB_USER> sslmode=require" \
  -v ON_ERROR_STOP=1 -f server/sql/customer_rewards.sql
```

Then apply `server/sql/rewards_customer_name.sql` (adds an optional `first_name`
column, also safe to run twice). New members give a first name when they join, and
it's printed on receipts once they've verified their email. Until this is applied,
rewards work as before and no names are saved.

```bash
psql "host=<DB_HOST> dbname=<DB_NAME> user=<DB_USER> sslmode=require" \
  -v ON_ERROR_STOP=1 -f server/sql/rewards_customer_name.sql
```

### 2. Google Cloud Console (one-time, about 10 minutes)

The sender is completely separate from employee Google sign-in: its own Google Cloud
project, OAuth client, permission (`gmail.send` only, so it can't read mail) and
`GMAIL_` environment variables. Customer rewards never use the employee `GOOGLE_`
credentials, `SESSION_SECRET`, sessions, roles or employee tables. Use a **new project**
rather than the employee sign-in project, because the consent-screen settings below
(publishing status, test users) apply to a whole project.

1. Go to <https://console.cloud.google.com/>, sign in with the Gmail account that will
   send the codes, and **create a project** (e.g. "Boba Bliss Rewards Email").
2. **Enable the Gmail API:** APIs & Services → Library → search "Gmail API" → Enable.
3. **Set up the consent screen:** APIs & Services → OAuth consent screen (in the newer
   console this is **Google Auth Platform**). Choose user type **External** (personal Gmail
   accounts can't use Internal).
   - App information: app name (e.g. "Boba Bliss Rewards Sender"), and your Gmail as the
     support and developer contact email.
   - Data access / Scopes: add `https://www.googleapis.com/auth/gmail.send`.
   - Audience / Test users: add the sender Gmail address.
4. **Publishing status:** the app can stay in **Testing**, but then the refresh token
   expires every 7 days (see [Renewing the Gmail refresh token](#renewing-the-gmail-refresh-token)).
   To avoid that, go to Audience → **Publish app** so the status is **In production**, then
   authorize again. You don't need Google's verification to use it with your own account.
5. **Create the OAuth client:** Credentials (or Clients) → Create credentials → OAuth
   client ID → Application type **Desktop app** → Create. Copy the **Client ID** and
   **Client secret**. No redirect URI is needed.
6. Put them in your local `.env`:
   ```
   GMAIL_CLIENT_ID=....apps.googleusercontent.com
   GMAIL_CLIENT_SECRET=...
   GMAIL_SENDER_EMAIL=the-sender@gmail.com
   GMAIL_SENDER_NAME=Boba Bliss
   ```
7. **Get the refresh token:** run `npm run gmail:authorize`, open the printed link, sign
   in as the sender account, and allow "Send email on your behalf". Because the app isn't
   verified, Google shows "Google hasn't verified this app": click **Advanced → Go to …
   (unsafe)**. This is expected for your own app. The terminal prints
   `GMAIL_REFRESH_TOKEN=...`; add it to `.env`. The script sends no email and saves
   nothing to disk. Treat the token like a password.

`GMAIL_SENDER_EMAIL` must be the account you authorized. Gmail sends from that account
regardless of the From header unless the address is a configured "Send mail as" alias.

### 3. Environment variables (backend only)

```
GMAIL_CLIENT_ID=
GMAIL_CLIENT_SECRET=
GMAIL_REFRESH_TOKEN=
GMAIL_SENDER_EMAIL=
GMAIL_SENDER_NAME=Boba Bliss
REWARDS_CODE_SECRET=   # required; at least 16 random characters
```

Generate `REWARDS_CODE_SECRET` with
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. It's separate
from `SESSION_SECRET` (employee sign-in) on purpose. It hashes sign-in codes and signs
earn-only check-in tickets, so changing it only cancels codes already emailed (they last
5 minutes) and check-ins in progress (they last 15 minutes).

Never prefix these with `VITE_`, never put them in frontend code, and never commit
`.env`.

For Render, see [Deploying rewards on Render](#deploying-rewards-on-render).

### Deploying rewards on Render

1. **Database:** nothing to do. The rewards tables are already in the shared database.
2. **Backend web service** → **Environment** → add the six variables above, with the
   values from your local `.env`. Mark `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` and
   `REWARDS_CODE_SECRET` as secret. `GMAIL_AUTH_PORT` is not needed.
3. Still on the backend, check that `CLIENT_ORIGIN` is the deployed frontend URL (e.g.
   `https://boba-bliss.onrender.com`). Rewards sign-in, logout and menu changes are
   refused from any other origin.
4. **Save, rebuild and deploy** the backend. The frontend static service needs no new
   variables (it only uses the existing `VITE_API_URL`). Redeploy it too so it includes
   the new kiosk screens.
5. **Check:** open `<backend URL>/api/rewards/status`. It should show
   `"rewardsAvailable":true` and `"emailAvailable":true`. Then sign in at the deployed
   kiosk with a real email address.

Render needs no redirect URI, because the refresh token is created on your computer. No
SMTP is involved, so Render's free-tier port limits don't apply.

### Renewing the Gmail refresh token

While the Google OAuth app is in **Testing**, the refresh token stops working 7 days
after you authorize. When it does, the kiosk only offers guest checkout and the server
logs `invalid_grant ... Run npm run gmail:authorize`. Renew it **before** it expires
(e.g. weekly, and right before a demo or grading):

1. `npm run gmail:authorize`, then sign in as the sender account and allow sending.
2. Replace `GMAIL_REFRESH_TOKEN` in your local `.env` with the printed value, and
   restart the local backend.
3. On Render: backend service → Environment → update `GMAIL_REFRESH_TOKEN` →
   **Save, rebuild and deploy**.
4. Check `<backend URL>/api/rewards/status` shows `"emailAvailable":true` and request a
   code at the kiosk.

### OAuth testing mode and refresh token limits

- **Testing mode is only about who can *authorize* the sender, not who receives email.**
  The test-user list only controls which Google accounts can sign in on the consent
  screen, and only the sender account does that. Professors and graders receive codes
  at any address without being added anywhere.
- **In "Testing" status, refresh tokens expire after 7 days.** Sign-in emails then stop
  until you renew the token (see above). Publishing the app (step 4) removes this limit;
  if you authorized while still in Testing, authorize again after publishing.
- **Unverified app:** `gmail.send` is a sensitive permission, so Google shows an
  "unverified app" warning on the consent screen and limits unverified apps to 100
  authorizing users. Neither matters here: only the shop account authorizes.
- **A published refresh token can still stop working** if you change the Google
  account's password, remove the app at <https://myaccount.google.com/permissions>, don't
  use the token for 6 months, or create more than about 100 refresh tokens for the same
  client (older ones are revoked). When that happens the kiosk falls back to guest
  checkout, the server logs `invalid_grant ... Run npm run gmail:authorize`, and you
  re-run the script and update `GMAIL_REFRESH_TOKEN` locally and on Render.
- **Sending limits:** a personal Gmail account can send about 500 emails a day. Past
  that, Google pauses sending for up to 24 hours and the kiosk shows "can't send more
  codes right now".
- The customer-facing From address is the sender Gmail, so you may prefer a separate free
  Gmail account for the project rather than a personal one.

### 4. Tests

`npm test` runs the unit tests, with email delivery and Google's endpoints mocked, so no
emails are sent. The end-to-end rewards test drops and recreates tables, so it only runs
when `REWARDS_TEST_DATABASE=1`, `DB_HOST` is local **and** `DB_NAME` contains "test"
(e.g. `rewards_test`). It never runs against the shared database or a local copy like
`boba_local`. See the comment at the top of `server/routes/rewards.integration.test.js`.
