import { API_URL } from "../data/api.js";
import { useEffect, useRef, useState } from "react";

const STARTER = { role: "assistant", content: "Hi! I'm Boba Buddy 🧋 Ask me about our drinks, prices, or what to try!" };
const SUGGESTIONS = ["What drinks do you recommend?", "What's on the menu?", "What can you tell me about milk tea?"];

/** "Boba Buddy" chat widget shown on every screen (POST /api/assistant/chat). */
export default function AssistantChat({language = "EN"}) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([STARTER]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [translations, setTranslations] = useState({});
  function t(text) {
    if (language === "EN") return text;
    return translations[language]?.[text] || text;
  }
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const controllerRef = useRef(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (open) bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading, open]);
  useEffect(() => () => controllerRef.current?.abort(), []);
  useEffect(() => {
    if (language === "EN" || translations[language]) return;

    let cancelled = false;

    const texts = [
      "Chat with Boba Buddy",
      "Close Boba Buddy chat",
      "Boba Buddy assistant",
      "Your Boba Bliss assistant",
      "Close chat",
      "Clear Conversation",
      "Thinking…",
      "Ask Boba Buddy a question",
      "Ask about the menu…",
      "Send",
      "Send message",
      "AI replies may be inaccurate. Confirm allergens and ingredients with staff. Don't share personal information.",
      STARTER.content,
      ...SUGGESTIONS
    ];

    async function translateChat() {
      try {
        const response = await fetch(`${API_URL}/api/translate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: texts,
            targetLang: language
          })
        });

        if (!response.ok) return;

        const data = await response.json();

        if (!cancelled) {
          setTranslations((previous) => ({
            ...previous,
            [language]: Object.fromEntries(
              data.translations.map((item) => [
                item.text,
                item.translatedText
              ])
            )
          }));
        }
      } catch (error) {
        console.error("Chatbot translation failed:", error);
      }
    }

    translateChat();

    return () => {
      cancelled = true;
    };
  }, [language, translations]);
  async function send(text = draft) {
    const message = text.trim();
    if (!message || loading || message.length > 1200) return;
    const history = messages.slice(1).slice(-8);
    const sent = { role: "user", content: message };
    setMessages((previous) => [...previous, sent]);
    setDraft("");
    setError("");
    setLoading(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {

      const response = await fetch(`${API_URL}/api/assistant/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to get a response.");
      if (typeof data.reply !== "string") throw new Error("Invalid response from assistant.");
      setMessages((previous) => [...previous, { role: "assistant", content: data.reply }]);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message || "Assistant unavailable.");
    } finally {
      setLoading(false);
      controllerRef.current = null;
    }
  }

  function clearChat() {
    setMessages([STARTER]);
    setDraft("");
    setError("");
    inputRef.current?.focus();
  }

  return (
    <div className="assistant-widget">
      {open && (
        <section className="assistant-panel" aria-label={t("Boba Buddy assistant")}>
          <header className="assistant-header">
            <div><strong>🧋 Boba Buddy</strong><span>{t("Your Boba Bliss assistant")}</span></div>
            <button type="button" aria-label={t("Close chat")} onClick={() => setOpen(false)}>×</button>
          </header>
          <button
            type="button"
            className="assistant-clear"
            onClick={clearChat}
            disabled={loading}
          >
            {t("Clear Conversation")}
          </button>
          <div className="assistant-conversation" role="log" aria-live="polite" aria-relevant="additions text">
            {messages.map((item, index) => (
              <p key={index} className={`assistant-message assistant-message-${item.role}`}>{index === 0 ? t(item.content) : item.content}</p>
            ))}
            {messages.length === 1 && (
              <div className="assistant-suggestions">
                {SUGGESTIONS.map((text) => (<button type="button" key={text} onClick={() => send(t(text))}>
                    {t(text)}
                  </button>
                ))}
              </div>
            )}
            {loading && <p className="assistant-message assistant-message-assistant">{t("Thinking…")}</p>}
            {error && <p className="assistant-error" role="alert">{error}</p>}
            <div ref={bottomRef} />
          </div>
          <form className="assistant-compose" onSubmit={(event) => { event.preventDefault(); send(); }}>
            <label className="assistant-sr-only" htmlFor="assistant-input">{t("Ask Boba Buddy a question")}</label>
            <input id="assistant-input" ref={inputRef} value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={1200} placeholder={t("Ask about the menu…")} disabled={loading} />
            <button type="submit" disabled={!draft.trim() || loading} aria-label={t("Send message")}>{t("Send")}</button>
          </form>
          <p className="assistant-disclaimer">{t("AI replies may be inaccurate. Confirm allergens and ingredients with staff. Don't share personal information.")}</p>
        </section>
      )}
      <button
        className="assistant-launcher"
        type="button"
        aria-expanded={open}
        aria-label={open
          ? t("Close Boba Buddy chat")
          : t("Chat with Boba Buddy")}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? "×" : <>🧋<span className="assistant-launcher-text"> {t("Chat with Boba Buddy")}</span></>}
      </button>
    </div>
  );
}
