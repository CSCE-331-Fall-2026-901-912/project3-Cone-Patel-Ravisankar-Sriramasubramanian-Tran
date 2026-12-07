import { useCallback, useEffect, useRef, useState } from "react";
import { drinkImageUrl } from "../data/drinkImages.js";
import { fetchMenuRecipe, saveMenuRecipe, verifyMenuRecipe } from "../data/menuApi.js";
import { money } from "../data/store.js";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import RecipeIngredientsEditor from "./RecipeIngredientsEditor.jsx";
import { missingMainText, sizesMissingMain } from "../data/recipeTable.js";

/**
 * View, edit and verify one drink's recipe.
 * @param {object} props
 * @param {object[] | null} [props.defaults] Standard sugar/ice/topping mappings
 *   (see fetchRecipeDefaults), for the Default / Adjusted column.
 */
export default function RecipeDialog({ drink, inventory, defaults = null, onClose, onMessage }) {
  const dialogRef = useRef(null);
  const [record, setRecord] = useState(null);
  const [draft, setDraft] = useState(null);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  useDialogFocus(dialogRef);
  useEscapeKey(close);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchMenuRecipe(drink.id).then((result) => {
      if (!active) return;
      setRecord(result);
      setDraft(result.recipe);
      setError("");
    }).catch((loadError) => {
      if (active) setError(loadError.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [drink.id]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const { recipe, missing } = await saveMenuRecipe(drink.id, {
        sizes: draft.sizes.map(({ size, ingredients }) => ({
          size,
          ingredients: ingredients.map(({ inventoryId, quantity, componentType }) => ({
            inventoryId, quantity, componentType,
          })),
        })),
        customizations: draft.customizations.map(({ size, type, value, ingredients }) => ({
          size,
          type,
          value,
          ingredients: ingredients.map(({ inventoryId, quantity }) => ({ inventoryId, quantity })),
        })),
      });
      setRecord((current) => ({ ...current, recipe }));
      setDraft(recipe);
      setEditing(false);
      // A complete recipe is verified as it's saved; otherwise say what's left.
      const shown = missing.slice(0, 6).join(", ") + (missing.length > 6 ? ` and ${missing.length - 6} more` : "");
      onMessage("success", missing.length
        ? `Saved the ${drink.name} recipe as a draft. It still needs: ${shown}.`
        : `Saved and verified the ${drink.name} recipe.`);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError("");
    try {
      const recipe = await verifyMenuRecipe(drink.id);
      setRecord((current) => ({ ...current, recipe }));
      setDraft(recipe);
      onMessage("success", `Verified the ${drink.name} recipe.`);
    } catch (verifyError) {
      setError(verifyError.message);
    } finally {
      setBusy(false);
    }
  }

  const recipe = record?.recipe;
  const missingMain = recipe ? sizesMissingMain(recipe, drink.category) : [];
  const image = drinkImageUrl(drink);

  return (
    <div className="overlay recipe-overlay">
      <section
        className="dialog menu-dialog recipe-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recipe-dialog-title"
        ref={dialogRef}
      >
        <h2 id="recipe-dialog-title">Recipe details</h2>
        <div className="recipe-drink-summary">
          {image && <img src={image} alt={drink.name} />}
          <div>
            <h3>{drink.name}</h3>
            <p>{drink.category} · {money(drink.price)} · {drink.available ? "Available" : "Unavailable"}</p>
          </div>
        </div>

        {loading && <p role="status">Loading recipe…</p>}
        {!loading && error && <p className="menu-error" role="alert">{error}</p>}
        {!loading && recipe && (
          <>
            {editing ? (
              <>
                <RecipeIngredientsEditor
                  value={draft}
                  inventory={inventory}
                  defaults={defaults}
                  category={drink.category}
                  onChange={setDraft}
                  disabled={busy}
                />
                <div className="dialog-actions">
                  <button type="button" className="btn" disabled={busy} onClick={() => {
                    setDraft(recipe);
                    setEditing(false);
                  }}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
                    {busy ? "Saving…" : "Save Recipe"}
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* No main ingredient yet (e.g. added without one): say so, with a quick way in. */}
                {missingMain.length > 0 && (
                  <p className="recipe-missing-main">
                    {missingMainText(missingMain)}
                    <button type="button" className="recipe-add-link" disabled={busy} onClick={() => setEditing(true)}>
                      + Add main ingredient
                    </button>
                  </p>
                )}
                <RecipeIngredientsEditor value={recipe} inventory={inventory} defaults={defaults} category={drink.category} readOnly />
                {/* With deductions on, an unverified drink can't be sold. */}
                {recipe.configured && !recipe.verified && (
                  <p className="muted" role="status">Not verified yet. This drink can't be sold until it is.</p>
                )}
                <div className="dialog-actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !recipe.configured}
                    onClick={() => setEditing(true)}
                  >
                    Edit Recipe
                  </button>
                  {!recipe.verified && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !recipe.configured || missingMain.length > 0}
                      onClick={verify}
                    >
                      Verify Recipe
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
        {!loading && !recipe && !error && <p role="status">No recipe data available.</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" disabled={busy} onClick={close}>Close</button>
        </div>
      </section>
    </div>
  );
}
