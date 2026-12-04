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
        aria-label={t("Voice Assistance")}
        aria-pressed={enabled}
        disabled={!supported}
        onClick={onToggle}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M4 9v6h4l5 4V5L8 9H4Z" />
          <path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a9 9 0 0 1 0 11" />
        </svg>
        <span>{t("Voice Assistance")}</span>
      </button>
      <button
        type="button"
        className="btn voice-assistance-read"
        aria-keyshortcuts="Alt+Shift+R"
        disabled={!supported}
        onClick={onReadCurrentScreen}
      >
        {t("Read Current Screen")}
      </button>
      {!supported && (
        <span className="voice-assistance-unavailable">
          {t("Voice assistance is unavailable in this browser.")}
        </span>
      )}
    </aside>
  );
}
