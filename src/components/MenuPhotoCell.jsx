import { useRef, useState } from "react";
import { builtInDrinkImage, drinkImageUrl } from "../data/drinkImages.js";
import { preparePhoto, removeMenuPhoto, setBuiltInPhotoHidden, uploadMenuPhoto } from "../data/menuPhotos.js";
import "./MenuPhotoCell.css";

/**
 * Photo column in the Manager Dashboard menu table (SCRUM-112): shows the photo
 * the kiosk uses and lets the manager upload or change it, remove it with ✕
 * (an uploaded photo, or the built-in one), and bring a removed built-in photo
 * back with ↺.
 * @param {object} props
 * @param {{ id: number, name: string, imageVersion: number|null, imageHidden?: boolean }} props.drink
 * @param {(changes: { imageVersion?: number|null, imageHidden?: boolean }) => void} props.onChange
 *   Called after a save with the fields that changed.
 * @param {(type: "success"|"error", text: string) => void} props.onMessage
 */
export default function MenuPhotoCell({ drink, onChange, onMessage }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const url = drinkImageUrl(drink);
  const uploaded = Boolean(drink.imageVersion);
  const builtIn = builtInDrinkImage(drink.name);
  const showingBuiltIn = !uploaded && Boolean(url);
  const canRestore = !url && Boolean(builtIn) && drink.imageHidden;
  const source = uploaded ? "Custom photo" : url ? "Default photo" : "No photo";
  const action = url ? "Change" : "Add";

  async function run(work, success, failure) {
    setBusy(true);
    try {
      await work();
      onMessage("success", success);
    } catch (error) {
      onMessage("error", `${failure}: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function pick(event) {
    const file = event.target.files?.[0];
    event.target.value = ""; // so picking the same file again still works
    if (!file) return;
    await run(
      async () => onChange({ imageVersion: await uploadMenuPhoto(drink.id, await preparePhoto(file)) }),
      `Saved a new photo for ${drink.name}. The kiosk shows it the next time it loads the menu.`,
      `Couldn't save the photo for ${drink.name}`
    );
  }

  /** ✕: removes the uploaded photo, or hides the built-in one when that's what is showing. */
  async function remove() {
    if (uploaded) {
      const fallback = builtIn && !drink.imageHidden;
      await run(
        async () => { await removeMenuPhoto(drink.id); onChange({ imageVersion: null }); },
        fallback
          ? `Removed the custom photo. The kiosk shows the default photo for ${drink.name} again.`
          : `Removed the photo. The kiosk shows a placeholder for ${drink.name}.`,
        `Couldn't remove the photo for ${drink.name}`
      );
    } else {
      await run(
        async () => { await setBuiltInPhotoHidden(drink.id, true); onChange({ imageHidden: true }); },
        `Removed the default photo. The kiosk shows a placeholder for ${drink.name}.`,
        `Couldn't remove the photo for ${drink.name}`
      );
    }
  }

  async function restore() {
    await run(
      async () => { await setBuiltInPhotoHidden(drink.id, false); onChange({ imageHidden: false }); },
      `Brought back the default photo for ${drink.name}.`,
      `Couldn't bring back the photo for ${drink.name}`
    );
  }

  return (
    <div className={`menu-photo${url ? "" : " menu-photo-empty"}`} aria-busy={busy}>
      <button
        type="button"
        className="menu-photo-button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        title={`${source}. Click to ${url ? "change" : "add"} it.`}
        aria-label={`${source} for ${drink.name}. ${action} photo`}
      >
        {url ? (
          <img src={url} alt="" loading="lazy" />
        ) : (
          <svg className="menu-photo-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        )}
        <span className="menu-photo-overlay" aria-hidden="true">{busy ? "Saving…" : action}</span>
        {uploaded && !busy && <span className="menu-photo-tag" aria-hidden="true">Custom</span>}
      </button>
      {(uploaded || showingBuiltIn) && (
        <button
          type="button"
          className="menu-photo-remove"
          onClick={remove}
          disabled={busy}
          title={uploaded ? "Remove custom photo" : "Remove default photo"}
          aria-label={`Remove ${uploaded ? "custom" : "default"} photo for ${drink.name}`}
        >
          <span aria-hidden="true">✕</span>
        </button>
      )}
      {canRestore && (
        <button
          type="button"
          className="menu-photo-remove menu-photo-restore"
          onClick={restore}
          disabled={busy}
          title="Bring back default photo"
          aria-label={`Bring back default photo for ${drink.name}`}
        >
          <span aria-hidden="true">↺</span>
        </button>
      )}
      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pick} />
    </div>
  );
}
