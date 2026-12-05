import { useRef, useState } from "react";
import { builtInDrinkImage, drinkImageUrl } from "../data/drinkImages.js";
import { preparePhoto, removeMenuPhoto, uploadMenuPhoto } from "../data/menuPhotos.js";
import "./MenuPhotoCell.css";

/**
 * Photo column in the Manager Dashboard menu table (SCRUM-112): shows the photo
 * the kiosk uses and lets the manager upload, change or remove an uploaded one.
 * @param {object} props
 * @param {{ id: number, name: string, imageVersion: number|null }} props.drink
 * @param {(imageVersion: number|null) => void} props.onChange Called after a save.
 * @param {(type: "success"|"error", text: string) => void} props.onMessage
 */
export default function MenuPhotoCell({ drink, onChange, onMessage }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const url = drinkImageUrl(drink);
  const uploaded = Boolean(drink.imageVersion);
  const source = uploaded ? "Custom photo" : url ? "Default photo" : "No photo";
  const action = url ? "Change" : "Add";

  async function pick(event) {
    const file = event.target.files?.[0];
    event.target.value = ""; // so picking the same file again still works
    if (!file) return;
    setBusy(true);
    try {
      const version = await uploadMenuPhoto(drink.id, await preparePhoto(file));
      onChange(version);
      onMessage("success", `Saved a new photo for ${drink.name}. The kiosk shows it the next time it loads the menu.`);
    } catch (error) {
      onMessage("error", `Couldn't save the photo for ${drink.name}: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await removeMenuPhoto(drink.id);
      onChange(null);
      onMessage(
        "success",
        builtInDrinkImage(drink.name)
          ? `Removed the custom photo. The kiosk shows the default photo for ${drink.name} again.`
          : `Removed the photo. The kiosk shows a placeholder for ${drink.name}.`
      );
    } catch (error) {
      onMessage("error", `Couldn't remove the photo for ${drink.name}: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`menu-photo${url ? "" : " menu-photo-empty"}`} aria-busy={busy}>
      <button
        type="button"
        className="menu-photo-button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        title={`${source}. Click to ${uploaded || url ? "change" : "add"} it.`}
        aria-label={`${source} for ${drink.name}. ${uploaded || url ? "Change" : "Add"} photo`}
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
      {uploaded && (
        <button
          type="button"
          className="menu-photo-remove"
          onClick={remove}
          disabled={busy}
          title="Remove custom photo"
          aria-label={`Remove custom photo for ${drink.name}`}
        >
          <span aria-hidden="true">✕</span>
        </button>
      )}
      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pick} />
    </div>
  );
}
