import { useCallback, useEffect, useRef, useState } from "react";
import { drinkImageUrl } from "../data/drinkImages.js";
import { fetchMenuRecipe, saveMenuRecipe, verifyMenuRecipe } from "../data/menuApi.js";
import { money } from "../data/store.js";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { useEscapeKey } from "../hooks/useEscapeKey.js";
import RecipeIngredientsEditor from "./RecipeIngredientsEditor.jsx";

function quantityText(quantity) {
  return Number(quantity).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export default function RecipeDialog({ drink, inventory, onClose, onMessage }) {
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
      const recipe = await saveMenuRecipe(drink.id, {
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
      onMessage("success", `Saved the ${drink.name} recipe. Verify it after reviewing all mappings.`);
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
            {!recipe.configured && (
              <p className="muted" role="status" id="recipe-action-unavailable">
                Recipe editing and verification are unavailable because the recipe migration is missing from this database.
              </p>
            )}
            {recipe.estimated && (
              <p className="muted" role="status">
                Estimated recipe — review and adjust these initial quantities before verifying.
                {recipe.estimateNote ? ` ${recipe.estimateNote}` : ""}
              </p>
            )}
            {recipe.legacyIngredients.length > 0 && (
              <section aria-labelledby="legacy-recipe-title">
                <h3 id="legacy-recipe-title">Existing legacy recipe</h3>
                <p className="muted">Preserved as baseline data; editing size recipes will not change these rows.</p>
                <ul className="recipe-read-list">
                  {recipe.legacyIngredients.map((ingredient) => (
                    <li key={ingredient.inventoryId}>
                      {ingredient.name}: {quantityText(ingredient.quantity)} {ingredient.unit}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {editing ? (
              <>
                <RecipeIngredientsEditor
                  value={draft}
                  inventory={inventory}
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
                <section aria-labelledby="size-recipe-title">
                  <h3 id="size-recipe-title">Ingredients by size</h3>
                  {recipe.sizes.map(({ size, ingredients }) => (
                    <div className="recipe-size-read" key={size}>
                      <h4>{size}</h4>
                      {ingredients.length ? (
                        <ul className="recipe-read-list">
                          {ingredients.map((ingredient) => (
                            <li key={ingredient.inventoryId}>
                              {ingredient.name}: {quantityText(ingredient.quantity)} {ingredient.unit}
                            </li>
                          ))}
                        </ul>
                      ) : <p className="muted">Not configured</p>}
                    </div>
                  ))}
                </section>
                <section aria-labelledby="customization-recipe-title">
                  <h3 id="customization-recipe-title">Customization mappings</h3>
                  {recipe.customizations.length ? (
                    <ul className="recipe-read-list">
                      {recipe.customizations.map((mapping) => (
                        <li key={`${mapping.size}-${mapping.type}-${mapping.value}`}>
                          {mapping.size} — {mapping.type}: {mapping.value} — {mapping.ingredients.map((item) =>
                            item.inventoryId == null
                              ? "no stock consumption"
                              : `${item.name}: ${quantityText(item.quantity)} ${item.unit}`
                          ).join(", ")}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="muted">No customization mappings configured.</p>}
                </section>
                <p className="muted" role="status">
                  Recipe status: {recipe.verified ? "verified" : "not verified"}.
                  Inventory deduction is controlled separately in the Inventory tab.
                </p>
                {recipe.configured && recipe.verified && (
                  <p className="muted" role="status" id="recipe-action-unavailable">
                    This recipe is already verified. Edit and save it to reopen review.
                  </p>
                )}
                <div className="dialog-actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !recipe.configured}
                    aria-describedby={!recipe.configured ? "recipe-action-unavailable" : undefined}
                    onClick={() => setEditing(true)}
                  >
                    Edit Recipe
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !recipe.configured || recipe.verified}
                    aria-describedby={!recipe.configured || recipe.verified ? "recipe-action-unavailable" : undefined}
                    onClick={verify}
                  >
                    Verify Recipe
                  </button>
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
