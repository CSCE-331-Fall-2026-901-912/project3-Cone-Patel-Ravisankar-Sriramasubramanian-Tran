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
  const source = uploaded ? "Uploaded photo" : builtInDrinkImage(drink.name) ? "Built-in photo" : "No photo yet";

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
          ? `Removed the uploaded photo. The kiosk shows the built-in photo for ${drink.name} again.`
          : `Removed the photo. The kiosk shows a placeholder for ${drink.name}.`
      );
    } catch (error) {
      onMessage("error", `Couldn't remove the photo for ${drink.name}: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="menu-photo">
      <span className="menu-photo-thumb" title={source}>
        {url ? <img src={url} alt={`${drink.name} (${source.toLowerCase()})`} loading="lazy" /> : <span aria-hidden="true">🧋</span>}
      </span>
      <span className="menu-photo-actions">
        <span className="muted small">{busy ? "Saving…" : source}</span>
        <span className="row-actions">
          <button
            type="button"
            className="btn btn-small"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            aria-label={`${uploaded ? "Change" : "Upload"} photo for ${drink.name}`}
          >
            {uploaded ? "Change" : "Upload"}
          </button>
          {uploaded && (
            <button type="button" className="btn btn-small" onClick={remove} disabled={busy} aria-label={`Remove uploaded photo for ${drink.name}`}>
              Remove
            </button>
          )}
        </span>
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pick} />
      </span>
    </div>
  );
}
