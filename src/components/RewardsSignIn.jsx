import { useCallback, useEffect, useRef, useState } from "react";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import { checkVerification, isValidEmail, POINTS_PER_DOLLAR, startVerification } from "../data/rewards.js";
import "./Rewards.css";

// Quick buttons so touch-screen customers type less.
const EMAIL_DOMAINS = ["@gmail.com", "@tamu.edu", "@yahoo.com", "@outlook.com"];

/**
 * Rewards sign-in dialog for the kiosk: email -> 6-digit emailed code -> account.
 * The email address stays in this component only and is gone when it closes.
 * @param {object} props
 * @param {(session: { token: string, expiresAt: number, isNew: boolean, account: object }) => void} props.onSignedIn
 * @param {() => void} props.onCancel Also used for "Continue as guest".
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function RewardsSignIn({ onSignedIn, onCancel, t = (text) => text }) {
  const [step, setStep] = useState("email"); // email | code | welcome
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [maskedEmail, setMaskedEmail] = useState("");
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [resendIn, setResendIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false); // code used up or expired
  const [emailDown, setEmailDown] = useState(false);
  const [session, setSession] = useState(null);
  const headingRef = useRef(null);
  const emailRef = useRef(null);

  const cancel = useCallback(() => !busy && onCancel(), [busy, onCancel]);
  useEscapeKey(cancel);

  useEffect(() => {
    if (step === "email") emailRef.current?.focus();
    else headingRef.current?.focus();
  }, [step]);

  // Resend cooldown.
  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = window.setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  // Code expiry countdown.
  useEffect(() => {
    if (step !== "code") return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [step]);
  const secondsLeft = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const expired = step === "code" && expiresAt > 0 && secondsLeft === 0;

  function showError(err) {
    if (err.code === "email_unavailable") setEmailDown(true);
    setError(t(err.message));
  }

  async function sendCode(event) {
    event?.preventDefault();
    if (busy || !isValidEmail(email)) return;
    setBusy(true);
    setError("");
    try {
      const data = await startVerification(email.trim());
      setMaskedEmail(data.maskedEmail);
      setExpiresAt(Date.now() + data.expiresInMinutes * 60 * 1000);
      setNow(Date.now());
      setResendIn(data.resendAfter);
      setCode("");
      setLocked(false);
      setStep("code");
    } catch (err) {
      if (err.retryAfter) setResendIn(err.retryAfter);
      showError(err);
    } finally {
      setBusy(false);
    }
  }

  async function verify(fullCode) {
    if (busy || locked || expired) return;
    setBusy(true);
    setError("");
    try {
      const result = await checkVerification(email.trim(), fullCode);
      setEmail("");
      setCode("");
      setSession(result);
      setStep("welcome");
    } catch (err) {
      setCode("");
      if (err.code === "too_many_attempts" || err.code === "expired_code") {
        setLocked(true);
        setResendIn((n) => (err.code === "expired_code" ? 0 : n));
      }
      showError(err);
      if (err.code === "incorrect_code" && Number.isInteger(err.attemptsLeft)) {
        setError(`${t(err.message)} ${t("Tries left:")} ${err.attemptsLeft}`);
      }
    } finally {
      setBusy(false);
    }
  }

  function press(value) {
    if (busy || locked || expired || step !== "code") return;
    setError("");
    if (value === "back") setCode((c) => c.slice(0, -1));
    else if (value === "clear") setCode("");
    else if (code.length < 6) {
      const next = code + value;
      setCode(next);
      if (next.length === 6) verify(next);
    }
  }

  // On the code step a physical keyboard works too.
  useEffect(() => {
    if (step !== "code") return undefined;
    const onKey = (event) => {
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === "Backspace") press("back");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function addDomain(domain) {
    setError("");
    setEmail((current) => `${current.trim().split("@")[0]}${domain}`);
    emailRef.current?.focus();
  }

  function changeEmail() {
    setStep("email");
    setCode("");
    setError("");
    setLocked(false);
  }

  const emailValid = isValidEmail(email);
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="rewards-signin-title">
      <div className="dialog rewards-dialog">
        {step === "email" && (
          <form onSubmit={sendCode} className="rewards-form" noValidate>
            <h2 id="rewards-signin-title" ref={headingRef} tabIndex={-1}>{t("Boba Bliss Rewards")}</h2>
            <p className="muted">
              {t("Enter your email to earn")} {POINTS_PER_DOLLAR} {t("points for every $1. We'll email you a code to sign in.")}
            </p>
            <label className="rewards-email-label">
              {t("Email address")}
              <input
                ref={emailRef}
                className="rewards-email-input"
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={254}
                placeholder="name@example.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError("");
                }}
                disabled={busy}
              />
            </label>
            <div className="rewards-domains" role="group" aria-label={t("Email endings")}>
              {EMAIL_DOMAINS.map((domain) => (
                <button key={domain} type="button" className="btn btn-small" onClick={() => addDomain(domain)} disabled={busy}>
                  {domain}
                </button>
              ))}
            </div>
            {error && <p className="rewards-error" role="alert">{error}</p>}
            <div className="rewards-actions">
              <button type="button" className="btn btn-lg" onClick={cancel} disabled={busy}>
                {t("Continue as guest")}
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-lg"
                disabled={busy || !emailValid || emailDown || resendIn > 0}
              >
                {busy ? t("Sending…") : resendIn > 0 ? `${t("Wait")} ${resendIn}s` : t("Email me a code")}
              </button>
            </div>
            <p className="muted small">{t("We only use your email for rewards sign-in codes.")}</p>
          </form>
        )}

        {step === "code" && (
          <>
            <h2 id="rewards-signin-title" ref={headingRef} tabIndex={-1}>{t("Enter your code")}</h2>
            <p className="muted">
              {t("We emailed a 6-digit code to")} <strong>{maskedEmail}</strong>.
            </p>
            <div className="rewards-code" aria-label={t("Verification code")} aria-live="polite">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className={`rewards-code-box ${i === code.length ? "rewards-code-current" : ""}`}>
                  {code[i] ?? ""}
                </span>
              ))}
            </div>
            <p className="rewards-hint">{t("Didn't receive your code? Check your spam or junk folder.")}</p>
            <p className={expired ? "rewards-error" : "muted small"} aria-live="polite">
              {expired
                ? t("This code has expired. Request a new code.")
                : `${t("Code expires in")} ${minutes}:${seconds}`}
            </p>
            {busy && <p className="muted" role="status">{t("Checking…")}</p>}
            <Keypad onPress={press} disabled={busy || locked || expired} t={t} />
            {error && <p className="rewards-error" role="alert">{error}</p>}
            <div className="rewards-actions">
              <button type="button" className="btn" onClick={() => sendCode()} disabled={busy || resendIn > 0 || emailDown}>
                {resendIn > 0 ? `${t("Resend code in")} ${resendIn}s` : t("Resend code")}
              </button>
              <button type="button" className="btn" onClick={changeEmail} disabled={busy}>
                {t("Change email")}
              </button>
              <button type="button" className="btn" onClick={cancel} disabled={busy}>
                {t("Cancel")}
              </button>
            </div>
          </>
        )}

        {step === "welcome" && session && (
          <>
            <h2 id="rewards-signin-title" ref={headingRef} tabIndex={-1}>
              {session.isNew ? t("You're enrolled!") : t("Welcome back!")}
            </h2>
            <p role="status">
              {session.isNew
                ? `${t("Your Boba Bliss Rewards account is ready. You'll earn")} ${POINTS_PER_DOLLAR} ${t("points for every $1 on this order.")}`
                : `${t("You have")} ${session.account.points} ${t("points.")}`}
            </p>
            <div className="rewards-actions">
              <button type="button" className="btn btn-primary btn-lg" autoFocus onClick={() => onSignedIn(session)}>
                {t("Start ordering")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Keypad({ onPress, disabled, t }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"];
  return (
    <div className="rewards-keypad" role="group" aria-label={t("Number pad")}>
      {keys.map((key) => (
        <button
          key={key}
          type="button"
          className="btn rewards-key"
          disabled={disabled}
          onClick={() => onPress(key)}
          aria-label={key === "back" ? t("Delete") : key === "clear" ? t("Clear") : key}
        >
          {key === "back" ? "⌫" : key === "clear" ? t("Clear") : key}
        </button>
      ))}
    </div>
  );
}
