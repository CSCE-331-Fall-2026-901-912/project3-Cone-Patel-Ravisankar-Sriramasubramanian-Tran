import { useCallback, useRef, useState } from "react";
import CupArt, { StickerShape, describeDesign, stickerPercent } from "./CupArt.jsx";
import {
  CUP_COLORS, LID_COLORS, STRAW_COLORS, PATTERNS, TEXT_COLORS, STICKERS,
  DEFAULT_DESIGN, MAX_STICKERS, MAX_TEXT_LENGTH, TEXT_PATTERN, labelOf, saveCupDesign,
} from "../data/cupDesigns.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import "./Rewards.css";
import "./CupDesigner.css";

const MOVE_STEP = 2; // percent per arrow key press (Shift: 10)
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value) => Math.round(value * 100) / 100;

function copyDesign(design) {
  const base = design ?? DEFAULT_DESIGN;
  return { ...base, stickers: base.stickers.map((sticker) => ({ ...sticker })) };
}

/**
 * Full-screen cup / sticker designer for signed-in rewards customers who have
 * earned enough lifetime points. Saves to the customer's rewards account.
 * @param {object} props
 * @param {string} props.token Rewards bearer token.
 * @param {object|null} props.initialDesign The customer's saved design, if any.
 * @param {(design: object) => void} props.onSaved Called with the design the server saved.
 * @param {() => void} props.onCancel Leave without saving.
 * @param {(error: Error) => void} props.onSessionEnded Called when the rewards sign-in has ended.
 * @param {(text: string) => string} [props.t] Kiosk translator.
 */
export default function CupDesigner({ token, initialDesign, onSaved, onCancel, onSessionEnded, t = (text) => text }) {
  const [design, setDesign] = useState(() => copyDesign(initialDesign));
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const svgRef = useRef(null);
  const dragRef = useRef(null); // { index, pointerId }

  useEscapeKey(useCallback(() => !saving && onCancel(), [saving, onCancel]));

  const textValid = TEXT_PATTERN.test(design.text);
  const canAddSticker = design.stickers.length < MAX_STICKERS;
  const selectedSticker = selected === null ? null : design.stickers[selected];

  function update(changes) {
    setDesign((current) => ({ ...current, ...changes }));
    setError("");
  }

  function updateSticker(index, changes) {
    setDesign((current) => ({
      ...current,
      stickers: current.stickers.map((sticker, i) => (i === index ? { ...sticker, ...changes } : sticker)),
    }));
  }

  function addSticker(type) {
    if (!canAddSticker) return;
    // Spread new stickers out a little so they don't stack exactly.
    const offset = (design.stickers.length % 5) * 8;
    const sticker = { type, x: 30 + offset, y: 30 + offset, size: 1, rotation: 0 };
    setDesign((current) => ({ ...current, stickers: [...current.stickers, sticker] }));
    setSelected(design.stickers.length);
    setAnnouncement(`${t(labelOf(STICKERS, type))} ${t("sticker added.")}`);
    setError("");
  }

  function removeSticker(index) {
    const type = design.stickers[index]?.type;
    setDesign((current) => ({ ...current, stickers: current.stickers.filter((_, i) => i !== index) }));
    setSelected(null);
    if (type) setAnnouncement(`${t(labelOf(STICKERS, type))} ${t("sticker removed.")}`);
  }

  // ----- Dragging stickers (mouse, touch or pen) -----
  function svgPoint(event) {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  }

  function startDrag(index, event) {
    event.preventDefault();
    setSelected(index);
    dragRef.current = { index, pointerId: event.pointerId };
    svgRef.current?.setPointerCapture?.(event.pointerId);
  }

  function moveDrag(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = svgPoint(event);
    if (point) updateSticker(drag.index, stickerPercent(point));
  }

  function endDrag(event) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  // ----- Keyboard controls for the focused sticker -----
  function stickerKeyDown(index, event) {
    const sticker = design.stickers[index];
    const step = event.shiftKey ? 10 : MOVE_STEP;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) {
      const [dx, dy] = moves[event.key];
      updateSticker(index, { x: clamp(sticker.x + dx, 0, 100), y: clamp(sticker.y + dy, 0, 100) });
    } else if (event.key === "+" || event.key === "=") {
      updateSticker(index, { size: round(clamp(sticker.size + 0.1, 0.5, 2)) });
    } else if (event.key === "-" || event.key === "_") {
      updateSticker(index, { size: round(clamp(sticker.size - 0.1, 0.5, 2)) });
    } else if (event.key === "[" || event.key === "]") {
      const turn = event.key === "]" ? 15 : -15;
      updateSticker(index, { rotation: clamp(sticker.rotation + turn, -180, 180) });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      removeSticker(index);
    } else if (event.key === "Enter" || event.key === " ") {
      setSelected(index);
    } else {
      return;
    }
    event.preventDefault();
  }

  function stickerProps(index) {
    const sticker = design.stickers[index];
    return {
      className: `cup-sticker${selected === index ? " cup-sticker-selected" : ""}`,
      tabIndex: 0,
      role: "button",
      "aria-label": `${t(labelOf(STICKERS, sticker.type))} ${t("sticker")} ${index + 1}`,
      "aria-pressed": selected === index,
      onPointerDown: (event) => startDrag(index, event),
      onFocus: () => setSelected(index),
      onKeyDown: (event) => stickerKeyDown(index, event),
    };
  }

  async function save() {
    if (saving) return;
    if (!textValid) {
      setError(t("Use only letters, numbers, spaces and simple punctuation in your cup text."));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const { design: saved } = await saveCupDesign(token, design);
      onSaved(saved);
    } catch (saveError) {
      if (saveError.status === 401) {
        onSessionEnded(saveError);
        return;
      }
      setError(
        saveError.code === "cup_design_locked"
          ? t("Cup designs unlock at 200 lifetime points.")
          : t(saveError.message)
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="cup-designer" aria-labelledby="cup-designer-title">
      <header className="cup-designer-header">
        <div>
          <h1 id="cup-designer-title">{t("Design your cup")}</h1>
          <p className="muted">{t("Your design is saved to your rewards account. You can add it to any order.")}</p>
        </div>
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>
          {t("Cancel")}
        </button>
      </header>

      <div className="cup-designer-body">
        <section className="cup-designer-stage" aria-label={t("Cup preview")}>
          <div
            className="cup-designer-canvas"
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <CupArt
              design={design}
              width={300}
              selected={selected}
              stickerProps={stickerProps}
              svgRef={svgRef}
            />
          </div>
          <p className="cup-designer-summary muted small" aria-live="polite">
            {describeDesign(design, t)}
          </p>
          <p className="muted small cup-designer-help">
            {t("Drag stickers to move them. With a keyboard: Tab to a sticker, then use the arrow keys to move, + and − to resize, [ and ] to rotate, and Delete to remove.")}
          </p>
          <p className="rewards-sr-only" role="status">{announcement}</p>
        </section>

        <div className="cup-designer-controls">
          <SwatchGroup legend={t("Cup color")} name="cup-color" options={CUP_COLORS}
            value={design.cupColor} onChange={(cupColor) => update({ cupColor })} t={t} />
          <SwatchGroup legend={t("Lid")} name="lid-color" options={LID_COLORS}
            value={design.lidColor} onChange={(lidColor) => update({ lidColor })} t={t} />
          <SwatchGroup legend={t("Straw")} name="straw-color" options={STRAW_COLORS}
            value={design.strawColor} onChange={(strawColor) => update({ strawColor })} t={t} />

          <fieldset className="cup-designer-group">
            <legend>{t("Pattern")}</legend>
            <div className="cup-designer-chips">
              {PATTERNS.map((option) => (
                <label key={option.value} className="cup-chip">
                  <input
                    type="radio"
                    name="cup-pattern"
                    value={option.value}
                    checked={design.pattern === option.value}
                    onChange={() => update({ pattern: option.value })}
                  />
                  <span>{t(option.label)}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="cup-designer-group">
            <legend>
              {t("Stickers")} <span className="muted small">({design.stickers.length}/{MAX_STICKERS})</span>
            </legend>
            <div className="cup-sticker-palette">
              {STICKERS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="cup-sticker-button"
                  onClick={() => addSticker(option.value)}
                  disabled={!canAddSticker}
                  aria-label={`${t("Add")} ${t(option.label)} ${t("sticker")}`}
                  title={t(option.label)}
                >
                  <svg viewBox="-16 -16 32 32" width="36" height="36" aria-hidden="true" focusable="false">
                    <StickerShape type={option.value} />
                  </svg>
                </button>
              ))}
            </div>
            {!canAddSticker && (
              <p className="muted small">{t("You've added the most stickers a cup can hold.")}</p>
            )}

            {selectedSticker && (
              <div className="cup-sticker-editor">
                <p className="cup-sticker-editor-title">
                  {t("Selected")}: <strong>{t(labelOf(STICKERS, selectedSticker.type))}</strong>
                </p>
                <label>
                  {t("Size")}
                  <input
                    type="range"
                    min="0.5"
                    max="2"
                    step="0.1"
                    value={selectedSticker.size}
                    onChange={(event) => updateSticker(selected, { size: Number(event.target.value) })}
                  />
                </label>
                <label>
                  {t("Turn")}
                  <input
                    type="range"
                    min="-180"
                    max="180"
                    step="5"
                    value={selectedSticker.rotation}
                    onChange={(event) => updateSticker(selected, { rotation: Number(event.target.value) })}
                  />
                </label>
                <div className="cup-sticker-editor-actions">
                  <button type="button" className="btn btn-small" onClick={() => removeSticker(selected)}>
                    {t("Remove sticker")}
                  </button>
                  <button type="button" className="btn btn-small" onClick={() => setSelected(null)}>
                    {t("Done")}
                  </button>
                </div>
              </div>
            )}
            {design.stickers.length > 0 && !selectedSticker && (
              <button type="button" className="btn btn-small cup-clear-stickers"
                onClick={() => { update({ stickers: [] }); setAnnouncement(t("All stickers removed.")); }}>
                {t("Remove all stickers")}
              </button>
            )}
          </fieldset>

          <fieldset className="cup-designer-group">
            <legend>{t("Cup text")}</legend>
            <label className="cup-text-field">
              <span>{t("Name or message")} <span className="muted small">({t("optional")})</span></span>
              <input
                type="text"
                value={design.text}
                maxLength={MAX_TEXT_LENGTH}
                autoComplete="off"
                aria-invalid={!textValid}
                aria-describedby="cup-text-hint"
                onChange={(event) => update({ text: event.target.value })}
              />
            </label>
            <p id="cup-text-hint" className={textValid ? "muted small" : "rewards-error small"}>
              {textValid
                ? `${design.text.length}/${MAX_TEXT_LENGTH} ${t("characters")}`
                : t("Use only letters, numbers, spaces and simple punctuation in your cup text.")}
            </p>
            <SwatchGroup legend={t("Text color")} name="text-color" options={TEXT_COLORS}
              value={design.textColor} onChange={(textColor) => update({ textColor })} t={t} nested />
          </fieldset>

          {error && <p className="rewards-error" role="alert">{error}</p>}

          <div className="cup-designer-actions">
            <button type="button" className="btn" onClick={() => { setDesign(copyDesign(null)); setSelected(null); }} disabled={saving}>
              {t("Start over")}
            </button>
            <button type="button" className="btn btn-primary btn-lg" onClick={save} disabled={saving || !textValid}>
              {saving ? t("Saving…") : t("Save my cup")}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

/** A row of round color choices (radio buttons). */
function SwatchGroup({ legend, name, options, value, onChange, t, nested = false }) {
  return (
    <fieldset className={nested ? "cup-designer-subgroup" : "cup-designer-group"}>
      <legend>
        {legend}: <span className="muted">{t(labelOf(options, value))}</span>
      </legend>
      <div className="cup-swatches">
        {options.map((option) => (
          <label key={option.value} className="cup-swatch" title={t(option.label)}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span
              className={`cup-swatch-color${option.value === "clear" ? " cup-swatch-clear" : ""}`}
              style={{ background: option.hex }}
              aria-hidden="true"
            />
            <span className="rewards-sr-only">{t(option.label)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
