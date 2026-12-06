import { ICE_LEVELS, SIZES, SUGAR_LEVELS, TOPPINGS } from "../../config/customization.js";

const CUSTOMIZATION_TYPES = ["sugar", "ice", "topping"];

function optionsFor(type) {
  if (type === "sugar") return SUGAR_LEVELS;
  if (type === "ice") return ICE_LEVELS;
  return TOPPINGS.map(({ name }) => name);
}

export function emptyRecipe() {
  return {
    sizes: SIZES.map(({ label: size }) => ({ size, ingredients: [] })),
    customizations: [],
  };
}

function selectedInventory(inventory, inventoryId) {
  return inventory.find((item) => String(item.id) === String(inventoryId));
}

export default function RecipeIngredientsEditor({ value, inventory, onChange, disabled = false }) {
  const recipe = value || emptyRecipe();

  function updateSize(size, ingredients) {
    onChange({
      ...recipe,
      sizes: recipe.sizes.map((entry) => entry.size === size ? { ...entry, ingredients } : entry),
    });
  }

  function updateMapping(index, changes) {
    onChange({
      ...recipe,
      customizations: recipe.customizations.map((entry, current) =>
        current === index ? { ...entry, ...changes } : entry
      ),
    });
  }

  function addMapping() {
    const firstAvailable = SIZES.flatMap(({ label: size }) =>
      CUSTOMIZATION_TYPES.flatMap((type) =>
        optionsFor(type).map((value) => ({ size, type, value }))
      )
    ).find(({ size, type, value }) => !duplicateMapping(size, type, value));
    if (!firstAvailable) return;
    onChange({
      ...recipe,
      customizations: [...recipe.customizations, {
        ...firstAvailable,
        ingredients: [{ inventoryId: null, quantity: 0 }],
      }],
    });
  }

  function duplicateMapping(size, type, value, exceptIndex = -1) {
    return recipe.customizations.some((entry, index) =>
      index !== exceptIndex && entry.size === size && entry.type === type && entry.value === value
    );
  }

  return (
    <section className="recipe-editor" aria-label="Recipe and Ingredients">
      <h3>Recipe &amp; Ingredients</h3>
      <p className="muted">
        Pending proposal only: Small 0.75x, Medium 1x, and Large 1.25x for measured ingredients.
        Count-based supplies are not scaled. Regular Cup for Small/Medium and Large Cup for Large
        is also a proposal; confirm units and inventory IDs before entering quantities.
      </p>
      {recipe.sizes.map(({ size, ingredients }) => (
        <fieldset className="option-group recipe-size-block" key={size}>
          <legend className="option-label">{size} ingredients</legend>
          {ingredients.map((ingredient, index) => {
            const selected = selectedInventory(inventory, ingredient.inventoryId);
            return (
              <div className="recipe-ingredient-row" key={`${size}-${index}`}>
                <label>
                  Component
                  <select
                    value={ingredient.componentType || "ingredient"}
                    disabled={disabled}
                    onChange={(event) => {
                      const next = [...ingredients];
                      next[index] = { ...ingredient, componentType: event.target.value };
                      updateSize(size, next);
                    }}
                  >
                    <option value="ingredient">Drink ingredient</option>
                    <option value="cup">Cup</option>
                    <option value="straw">Straw</option>
                  </select>
                </label>
                <label>
                  Inventory item
                  <select
                    value={ingredient.inventoryId ?? ""}
                    disabled={disabled}
                    onChange={(event) => {
                      const next = [...ingredients];
                      next[index] = { ...ingredient, inventoryId: event.target.value ? Number(event.target.value) : null };
                      updateSize(size, next);
                    }}
                    required
                  >
                    <option value="">Select inventory item</option>
                    {inventory.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} — {item.unit} (ID {item.id})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Quantity ({selected?.unit || "unit"})
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={ingredient.quantity ?? ""}
                    disabled={disabled}
                    onChange={(event) => {
                      const next = [...ingredients];
                      next[index] = { ...ingredient, quantity: event.target.value };
                      updateSize(size, next);
                    }}
                    required
                  />
                </label>
                <button
                  type="button"
                  className="btn"
                  disabled={disabled}
                  aria-label={`Remove ${selected?.name || "ingredient"} from ${size} recipe`}
                  onClick={() => updateSize(size, ingredients.filter((_, current) => current !== index))}
                >
                  Remove
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="btn"
            disabled={disabled}
            onClick={() => updateSize(size, [...ingredients, { inventoryId: null, quantity: "" }])}
          >
            Add {size} ingredient
          </button>
        </fieldset>
      ))}

      <fieldset className="option-group recipe-customizations">
        <legend className="option-label">Sugar, ice, and topping mappings</legend>
        <p className="muted">
          Set the consumed inventory for each size and choice. Use a zero-quantity mapping only when no stock is consumed.
        </p>
        {recipe.customizations.map((mapping, mappingIndex) => (
          <fieldset className="option-group recipe-mapping" key={`${mapping.size}-${mapping.type}-${mapping.value}`}>
            <legend className="option-label">
              {mapping.size} — {mapping.type}: {mapping.value}
            </legend>
            <div className="recipe-mapping-controls">
              <label>
                Size
                <select
                  value={mapping.size}
                  disabled={disabled}
                  onChange={(event) => {
                    if (!duplicateMapping(event.target.value, mapping.type, mapping.value, mappingIndex)) {
                      updateMapping(mappingIndex, { size: event.target.value });
                    }
                  }}
                >
                  {SIZES.map(({ label }) => <option key={label} value={label}>{label}</option>)}
                </select>
              </label>
              <label>
                Customization
                <select
                  value={mapping.type}
                  disabled={disabled}
                  onChange={(event) => {
                    const type = event.target.value;
                    const first = optionsFor(type).find((option) =>
                      !duplicateMapping(mapping.size, type, option, mappingIndex)
                    );
                    if (first) {
                      updateMapping(mappingIndex, {
                        type, value: first,
                        ingredients: [{ inventoryId: null, quantity: 0 }],
                      });
                    }
                  }}
                >
                  {CUSTOMIZATION_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <label>
                Choice
                <select
                  value={mapping.value}
                  disabled={disabled}
                  onChange={(event) => {
                    if (duplicateMapping(mapping.size, mapping.type, event.target.value, mappingIndex)) {
                      return;
                    } else {
                      updateMapping(mappingIndex, { value: event.target.value });
                    }
                  }}
                >
                  {optionsFor(mapping.type).map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn"
                disabled={disabled}
                onClick={() => onChange({
                  ...recipe,
                  customizations: recipe.customizations.filter((_, index) => index !== mappingIndex),
                })}
              >
                Remove mapping
              </button>
            </div>
            {mapping.ingredients.map((ingredient, ingredientIndex) => {
              const selected = selectedInventory(inventory, ingredient.inventoryId);
              return (
                <div className="recipe-ingredient-row" key={`${mappingIndex}-${ingredientIndex}`}>
                  <label>
                    Ingredient
                    <select
                      value={ingredient.inventoryId ?? (mapping.type === "topping" ? "" : "__none__")}
                      disabled={disabled}
                      onChange={(event) => {
                        const ingredients = [...mapping.ingredients];
                        const inventoryId = event.target.value === "__none__"
                          ? null
                          : event.target.value ? Number(event.target.value) : null;
                        ingredients[ingredientIndex] = {
                          ...ingredient,
                          inventoryId,
                          quantity: inventoryId === null ? 0 : "",
                        };
                        updateMapping(mappingIndex, { ingredients });
                      }}
                    >
                      <option value="" disabled>Select inventory item</option>
                      {mapping.type !== "topping" && (
                        <option value="__none__">No stock consumption</option>
                      )}
                      {inventory.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} — {item.unit} (ID {item.id})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Quantity ({selected?.unit || "unit"})
                    <input
                      type="number"
                      min={ingredient.inventoryId == null ? "0" : "0.01"}
                      step="0.01"
                      value={ingredient.quantity ?? ""}
                      disabled={disabled || ingredient.inventoryId == null}
                      onChange={(event) => {
                        const ingredients = [...mapping.ingredients];
                        ingredients[ingredientIndex] = { ...ingredient, quantity: event.target.value };
                        updateMapping(mappingIndex, { ingredients });
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    disabled={disabled || mapping.ingredients.length === 1}
                    aria-label={`Remove ${selected?.name || "zero-consumption"} mapping ingredient`}
                    onClick={() => updateMapping(mappingIndex, {
                      ingredients: mapping.ingredients.filter((_, index) => index !== ingredientIndex),
                    })}
                  >
                    Remove
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              className="btn"
              disabled={disabled || mapping.ingredients.some((ingredient) => ingredient.inventoryId == null)}
              onClick={() => updateMapping(mappingIndex, {
                ingredients: [...mapping.ingredients, { inventoryId: null, quantity: 0 }],
              })}
            >
              Add mapped ingredient
            </button>
          </fieldset>
        ))}
        <button
          type="button"
          className="btn"
          disabled={disabled || recipe.customizations.length >= SIZES.length * CUSTOMIZATION_TYPES.reduce(
            (total, type) => total + optionsFor(type).length, 0
          )}
          onClick={addMapping}
        >
          Add customization mapping
        </button>
      </fieldset>
    </section>
  );
}
