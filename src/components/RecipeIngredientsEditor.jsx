import { useEffect, useMemo, useRef, useState } from "react";
import {
  NONE, addCupsAndStraws, blankAmounts, choiceIsSet, componentTypeFor, defaultRows,
  emptyRecipe, fillChoiceDefaults, filled, matchesDefault, recipeLayout, toRecipe, toTable,
} from "../data/recipeTable.js";

export { emptyRecipe };

/**
 * Recipe table: what one drink of each size uses, then what each sugar, ice
 * and topping choice adds. Edits the recipe, or shows it when readOnly.
 * @param {object} props
 * @param {{ sizes: object[], customizations: object[] }} props.value
 * @param {{ id: number, name: string, unit: string }[]} props.inventory
 * @param {(recipe: object) => void} [props.onChange]
 * @param {boolean} [props.disabled]
 * @param {boolean} [props.readOnly]
 * @param {object[] | null} [props.defaults] Standard sugar/ice/topping mappings:
 *   unset choices start with them, and each choice shows Default or Adjusted.
 * @param {string} [props.category] The item's menu category: only the sizes
 *   and choices it offers are shown (a snack has one size and no cup or straw).
 */
export default function RecipeIngredientsEditor({
  value, inventory, onChange = () => {}, disabled = false, readOnly = false, defaults = null, category,
}) {
  const [editTable, setEditTable] = useState(() => toTable(value || emptyRecipe()));
  const table = readOnly ? toTable(value || emptyRecipe()) : editTable;
  const layout = recipeLayout(category);
  const SIZE_LABELS = layout.sizes;
  // One size only (snacks, water): a single "Amount" column.
  const sizeTitle = (size) => (SIZE_LABELS.length === 1 ? "Amount" : size);

  const findItem = (id) => inventory.find((item) => item.id === Number(id));
  const itemName = (id) => findItem(id)?.name ?? `Item ${id}`;
  const amountText = (row, size) => {
    if (!filled(row.amounts[size])) return "—";
    const amount = Number(row.amounts[size]).toLocaleString(undefined, { maximumFractionDigits: 2 });
    return `${amount} ${findItem(row.inventoryId)?.unit ?? ""}`.trim();
  };

  function change(next) {
    setEditTable(next);
    onChange(toRecipe(next, category));
  }

  // A new category can use different sizes and choices: send the recipe again.
  const lastCategory = useRef(category);
  useEffect(() => {
    if (readOnly || lastCategory.current === category) return;
    lastCategory.current = category;
    onChange(toRecipe(editTable, category));
  }, [category]); // eslint-disable-line react-hooks/exhaustive-deps

  // The shop's standard sugar/ice/topping amounts, as table rows.
  const defaultTable = useMemo(
    () => (defaults?.length ? toTable({ sizes: emptyRecipe().sizes, customizations: defaults }) : null),
    [defaults]
  );

  // Fill in what's missing once its data is here (the manager can still change
  // it): a cup and a straw for each size, and the default for every sugar, ice
  // and topping choice that isn't set. Each runs once, in one update.
  const cupsAdded = useRef(false);
  const defaultsAdded = useRef(false);
  useEffect(() => {
    if (readOnly) return;
    let next = editTable;
    if (!cupsAdded.current && inventory.length) {
      cupsAdded.current = true;
      next = addCupsAndStraws(next, inventory);
    }
    if (!defaultsAdded.current && defaultTable) {
      defaultsAdded.current = true;
      next = fillChoiceDefaults(next, defaultTable);
    }
    if (next !== editTable) change(next);
  }, [inventory, defaultTable]); // eslint-disable-line react-hooks/exhaustive-deps
  function setBaseRow(index, changes) {
    change({ ...table, base: table.base.map((row, i) => (i === index ? { ...row, ...changes } : row)) });
  }
  function setChoiceRow(key, index, changes) {
    change({
      ...table,
      choices: { ...table.choices, [key]: table.choices[key].map((row, i) => (i === index ? { ...row, ...changes } : row)) },
    });
  }

  /**
   * Inventory dropdown.
   * @param {object} options
   * @param {object[]} [options.items] Items to list (all inventory by default).
   */
  function itemSelect({ value: selected, label, onSelect, allowNone, items = inventory }) {
    return (
      <select
        aria-label={label}
        value={selected}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          onSelect(next === "" || next === NONE ? next : Number(next));
        }}
      >
        <option value="">Not set</option>
        {allowNone && <option value={NONE}>Nothing</option>}
        {items.map((item) => (
          <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>
        ))}
      </select>
    );
  }

  // Cups and straws (every drink needs them) are kept apart from the drink's
  // own ingredients, in their own section; each list only offers its own kind.
  const isUtensil = (row) => row.componentType === "cup" || row.componentType === "straw";
  const utensilItems = inventory.filter((item) => componentTypeFor(item) !== "ingredient");
  const ingredientItems = inventory.filter((item) => componentTypeFor(item) === "ingredient");
  // Rows keep their place in table.base so edits and removals hit the right one.
  const ingredientRows = table.base.map((row, index) => ({ row, index })).filter(({ row }) => !isUtensil(row));
  const utensilRows = table.base.map((row, index) => ({ row, index })).filter(({ row }) => isUtensil(row));
  const utensilsNotSet = SIZE_LABELS.reduce((count, size) => count +
    ["cup", "straw"].filter((type) =>
      !table.base.some((row) => row.componentType === type && filled(row.amounts[size]))
    ).length, 0);

  /** One row of the base recipe: an item, its amount per size, and a remove button. */
  function baseRow({ row, index }, { kind, items }) {
    const name = row.inventoryId === "" ? `${kind} ${index + 1}` : itemName(row.inventoryId);
    return (
      <tr key={index}>
        <th scope="row">
          {readOnly ? name : itemSelect({
            value: row.inventoryId,
            label: `${kind} ${index + 1}`,
            items,
            onSelect: (id) => setBaseRow(index, { inventoryId: id, componentType: componentTypeFor(findItem(id)) }),
          })}
        </th>
        {amountCells(row, name, (amounts) => setBaseRow(index, { amounts }))}
        {!readOnly && (
          <td className="recipe-remove-cell">
            <button
              type="button"
              className="recipe-remove"
              aria-label={`Remove ${name}`}
              disabled={disabled}
              onClick={() => change({ ...table, base: table.base.filter((_, i) => i !== index) })}
            >
              ✕
            </button>
          </td>
        )}
      </tr>
    );
  }

  function amountCells(row, name, onAmount) {
    const usesStock = row.inventoryId !== "" && row.inventoryId !== NONE;
    return SIZE_LABELS.map((size) => (
      <td key={size} className="recipe-amount">
        {readOnly ? (usesStock ? amountText(row, size) : "—") : (
          <input
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            placeholder="—"
            aria-label={`${SIZE_LABELS.length === 1 ? "Amount" : `${size} amount`} of ${name}`}
            value={row.amounts[size]}
            disabled={disabled || !usesStock}
            onChange={(event) => onAmount({ ...row.amounts, [size]: event.target.value })}
          />
        )}
      </td>
    ));
  }

  const hasIngredient = ingredientRows.length > 0;
  /**
   * "Default" while a choice matches the shop's standard amounts; "Adjusted"
   * (with Reset when editing) once it's changed. Nothing for an unset choice.
   */
  function choiceStatus(key, rows) {
    const standard = defaultTable.choices[key];
    if (!choiceIsSet(rows) || !standard || !choiceIsSet(standard)) return null;
    if (matchesDefault(rows, standard)) return <span className="recipe-status-default">Default</span>;
    return (
      <span className="recipe-status-adjusted">
        Adjusted
        {!readOnly && (
          <button
            type="button"
            className="recipe-reset"
            disabled={disabled}
            onClick={() => change({ ...table, choices: { ...table.choices, [key]: defaultRows(defaultTable, key) } })}
          >
            Reset<span className="visually-hidden"> {key.split(":")[1]} to default</span>
          </button>
        )}
      </span>
    );
  }

  const sizeHeaders = SIZE_LABELS.map((size) => <th key={size} scope="col" className="recipe-amount">{sizeTitle(size)}</th>);

  return (
    <div className={`recipe-editor${defaultTable ? " recipe-editor-defaults" : ""}`}>
      {/* The drink's own ingredients, in a tinted card so they stand apart from the extras below. */}
      <div className="recipe-main">
        <div className="recipe-table-wrap">
          {/* The card's title doubles as the first column's header, beside the sizes. */}
          <table className="recipe-table" aria-label="Base recipe">
            <thead>
              <tr>
                <th scope="col" className="recipe-main-title">Base recipe</th>
                {ingredientRows.length > 0 && sizeHeaders}
                {ingredientRows.length > 0 && !readOnly && (
                  <th scope="col" className="recipe-remove-cell"><span className="visually-hidden">Remove</span></th>
                )}
              </tr>
            </thead>
            <tbody>
              {ingredientRows.map((entry) => baseRow(entry, { kind: "Ingredient", items: ingredientItems }))}
            </tbody>
          </table>
        </div>
        {!readOnly && (
          // Once there is an ingredient row, the link gets quieter and drops "(required)".
          <button
            type="button"
            className={`recipe-add-link${hasIngredient ? " recipe-add-link-more" : ""}`}
            disabled={disabled}
            onClick={() => change({ ...table, base: [...table.base, { inventoryId: "", componentType: "ingredient", amounts: blankAmounts() }] })}
          >
            {hasIngredient
              ? "+ Add another ingredient"
              : <>+ Add main ingredient<span className="recipe-add-note">(required)</span></>}
          </button>
        )}
      </div>

      {/* Extras, lined up with the Base recipe card above (same side padding). */}
      <div className="recipe-extras">
        {(layout.cupAndStraw || layout.groups.length > 0) && (
          <p className="recipe-extras-title">
            {[layout.cupAndStraw && "Cups", ...layout.groups.map(({ title }) => title.toLowerCase())]
              .filter(Boolean).join(", ").replace(/, ([^,]*)$/, " & $1").replace(/^./, (c) => c.toUpperCase())}
          </p>
        )}
        {layout.cupAndStraw && <details className="recipe-choices">
          <summary>
            Cups &amp; straws
            {utensilsNotSet > 0 && <span className="recipe-not-set"> · {utensilsNotSet} not set</span>}
          </summary>
          <div className="recipe-table-wrap">
            <table className="recipe-table">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  {sizeHeaders}
                  {!readOnly && <th scope="col" className="recipe-remove-cell"><span className="visually-hidden">Remove</span></th>}
                </tr>
              </thead>
              <tbody>
                {utensilRows.map((entry) => baseRow(entry, { kind: "Cup or straw", items: utensilItems }))}
              </tbody>
            </table>
          </div>
          {!readOnly && (
            <button
              type="button"
              className="recipe-add-link"
              disabled={disabled}
              onClick={() => change({ ...table, base: [...table.base, { inventoryId: "", componentType: "cup", amounts: blankAmounts() }] })}
            >
              + Add cup or straw
            </button>
          )}
        </details>}

        {layout.groups.map(({ type, title, values }) => {
          const notSet = values.filter((value) =>
            table.choices[`${type}:${value}`].every((row) => row.inventoryId === "")
          ).length;
          return (
            <details key={type} className="recipe-choices">
              <summary>
                {title}
                {notSet > 0 && <span className="recipe-not-set"> · {notSet} not set</span>}
              </summary>
              <div className="recipe-table-wrap">
                <table className="recipe-table">
                  <thead>
                    <tr>
                      <th scope="col">Choice</th>
                      <th scope="col">Uses</th>
                      {sizeHeaders}
                      {/* Last column: the status, or an empty one lining the sizes up with Base recipe. */}
                      {defaultTable
                        ? <th scope="col" className="recipe-status">Status</th>
                        : !readOnly && <td className="recipe-spacer" aria-hidden="true" />}
                    </tr>
                  </thead>
                  <tbody>
                    {values.flatMap((value) => {
                      const key = `${type}:${value}`;
                      const rows = table.choices[key];
                      return rows.map((row, index) => (
                        <tr key={`${key}:${index}`}>
                          <th scope="row">
                            {index === 0 ? value : ""}
                            {/* Phones: the status sits under the choice instead of in its own column. */}
                            {defaultTable && index === 0 && (
                              <span className="recipe-status-inline">{choiceStatus(key, rows)}</span>
                            )}
                          </th>
                          <td>
                            {readOnly
                              ? (row.inventoryId === NONE ? "Nothing" : row.inventoryId === "" ? "Not set" : itemName(row.inventoryId))
                              : itemSelect({
                                value: row.inventoryId,
                                label: `${title} ${value} uses`,
                                allowNone: type !== "topping",
                                onSelect: (id) => setChoiceRow(key, index, { inventoryId: id }),
                              })}
                          </td>
                          {amountCells(row, value, (amounts) => setChoiceRow(key, index, { amounts }))}
                          {defaultTable
                            ? index === 0 && (
                              <td className="recipe-status" rowSpan={rows.length}>
                                {choiceStatus(key, rows)}
                              </td>
                            )
                            : !readOnly && <td className="recipe-spacer" aria-hidden="true" />}
                        </tr>
                      ));
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}
