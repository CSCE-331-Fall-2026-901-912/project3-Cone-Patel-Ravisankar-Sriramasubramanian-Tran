/**
 * Persistent Customer Kiosk controls for voice assistance and screen reading.
 */
export default function VoiceAssistanceControls({
  enabled,
  supported,
  onToggle,
  onReadCurrentScreen,
  t = (text) => text,
}) {
  return (
    <aside className="voice-assistance-controls" data-voice-controls aria-label={t("Accessibility controls")}>
      <button
        type="button"
        className="btn voice-assistance-toggle"
        aria-pressed={enabled}
        disabled={!supported}
        onClick={onToggle}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M4 9v6h4l5 4V5L8 9H4Z" />
          <path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a9 9 0 0 1 0 11" />
        </svg>
        <span>{t("Voice guide")}</span>
      </button>
      <button
        type="button"
        className="btn voice-assistance-read"
        aria-keyshortcuts="Alt+Shift+R"
        disabled={!supported}
        onClick={onReadCurrentScreen}
      >
        {/* A page with a speech wave: read this screen aloud. */}
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8" />
          <path d="M8 8h5M8 12h4M8 16h3" />
          <path d="M17 9.5a3.5 3.5 0 0 1 0 5M19.5 7a7 7 0 0 1 0 10" />
        </svg>
        <span>{t("Read screen")}</span>
      </button>
      {!supported && (
        <span className="voice-assistance-unavailable">
          {t("Voice assistance is unavailable in this browser.")}
        </span>
      )}
    </aside>
  );
}
