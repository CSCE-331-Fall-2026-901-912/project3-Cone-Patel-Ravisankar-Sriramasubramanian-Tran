-- Additive, review-only recipe inventory migration.
-- Do not apply to a shared database until the proposed quantities and ingredient
-- inventory entries have been reviewed. Existing menu_inventory rows are retained.
BEGIN;

CREATE TABLE IF NOT EXISTS menu_inventory_size (
  menu_id INTEGER NOT NULL REFERENCES menu(menu_id) ON DELETE CASCADE,
  size_label TEXT NOT NULL CHECK (size_label IN ('Small', 'Medium', 'Large')),
  inventory_id INTEGER NOT NULL REFERENCES inventory(inventory_id) ON DELETE RESTRICT,
  quantity_used NUMERIC(10, 2) NOT NULL CHECK (quantity_used > 0),
  component_type TEXT NOT NULL DEFAULT 'ingredient'
    CHECK (component_type IN ('ingredient', 'cup', 'straw')),
  is_estimate BOOLEAN NOT NULL DEFAULT FALSE,
  estimate_note TEXT,
  PRIMARY KEY (menu_id, size_label, inventory_id)
);
ALTER TABLE menu_inventory_size
  ADD COLUMN IF NOT EXISTS component_type TEXT NOT NULL DEFAULT 'ingredient'
    CHECK (component_type IN ('ingredient', 'cup', 'straw'));
ALTER TABLE menu_inventory_size
  ADD COLUMN IF NOT EXISTS is_estimate BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS estimate_note TEXT;

CREATE TABLE IF NOT EXISTS menu_customization_inventory (
  mapping_id BIGSERIAL PRIMARY KEY,
  menu_id INTEGER NOT NULL REFERENCES menu(menu_id) ON DELETE CASCADE,
  size_label TEXT NOT NULL CHECK (size_label IN ('Small', 'Medium', 'Large')),
  customization_type TEXT NOT NULL CHECK (customization_type IN ('sugar', 'ice', 'topping')),
  customization_value TEXT NOT NULL,
  inventory_id INTEGER REFERENCES inventory(inventory_id) ON DELETE RESTRICT,
  quantity_used NUMERIC(10, 2) NOT NULL CHECK (quantity_used >= 0),
  is_estimate BOOLEAN NOT NULL DEFAULT FALSE,
  estimate_note TEXT,
  CHECK (
    (inventory_id IS NOT NULL AND quantity_used > 0)
    OR (inventory_id IS NULL AND quantity_used = 0)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS menu_customization_inventory_item_unique
  ON menu_customization_inventory
    (menu_id, size_label, customization_type, customization_value, inventory_id)
  WHERE inventory_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS menu_customization_inventory_zero_unique
  ON menu_customization_inventory
    (menu_id, size_label, customization_type, customization_value)
  WHERE inventory_id IS NULL;
ALTER TABLE menu_customization_inventory
  ADD COLUMN IF NOT EXISTS is_estimate BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS estimate_note TEXT;

CREATE TABLE IF NOT EXISTS menu_recipe_status (
  menu_id INTEGER PRIMARY KEY REFERENCES menu(menu_id) ON DELETE CASCADE,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  estimated BOOLEAN NOT NULL DEFAULT FALSE,
  estimate_note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE menu_recipe_status
  ADD COLUMN IF NOT EXISTS estimated BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS estimate_note TEXT;

CREATE TABLE IF NOT EXISTS recipe_inventory_config (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  deductions_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO recipe_inventory_config (singleton, deductions_enabled)
VALUES (TRUE, FALSE)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS inventory_consumption (
  order_id INTEGER NOT NULL REFERENCES orders(order_id) ON DELETE RESTRICT,
  inventory_id INTEGER NOT NULL REFERENCES inventory(inventory_id) ON DELETE RESTRICT,
  quantity_used NUMERIC(12, 4) NOT NULL CHECK (quantity_used > 0),
  unit_snapshot TEXT NOT NULL,
  recipe_snapshot JSONB NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (order_id, inventory_id)
);
COMMENT ON TABLE inventory_consumption IS
  'Immutable record of ingredients consumed at checkout; refunds do not restore consumed stock.';

CREATE TABLE IF NOT EXISTS pos_checkout_request (
  request_key UUID PRIMARY KEY,
  request_hash TEXT NOT NULL,
  response_status INTEGER,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (response_status IS NULL AND response_body IS NULL)
    OR (response_status BETWEEN 200 AND 299 AND response_body IS NOT NULL)
  )
);

-- Proposed multipliers are explicitly unapproved. No estimate is copied into an
-- active recipe and no inventory quantity is modified by this migration.
CREATE TABLE IF NOT EXISTS recipe_size_factor_proposal (
  size_label TEXT PRIMARY KEY CHECK (size_label IN ('Small', 'Medium', 'Large')),
  multiplier NUMERIC(4, 2) NOT NULL CHECK (multiplier > 0),
  approved BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO recipe_size_factor_proposal (size_label, multiplier, approved)
VALUES ('Small', 0.75, FALSE), ('Medium', 1.00, FALSE), ('Large', 1.25, FALSE)
ON CONFLICT (size_label) DO NOTHING;

-- Legacy quantities are copied to a proposal workspace only. Unit scaling is
-- deferred until a manager confirms whether each inventory unit is measured or
-- count-based. proposed_quantity remains NULL until that review is performed.
CREATE TABLE IF NOT EXISTS recipe_size_estimate_proposal (
  menu_id INTEGER NOT NULL REFERENCES menu(menu_id) ON DELETE CASCADE,
  size_label TEXT NOT NULL CHECK (size_label IN ('Small', 'Medium', 'Large')),
  inventory_id INTEGER NOT NULL REFERENCES inventory(inventory_id) ON DELETE RESTRICT,
  legacy_quantity NUMERIC(10, 2) NOT NULL,
  inventory_unit TEXT NOT NULL,
  proposed_multiplier NUMERIC(4, 2),
  proposed_quantity NUMERIC(10, 2),
  count_based BOOLEAN,
  approved BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (menu_id, size_label, inventory_id)
);
INSERT INTO recipe_size_estimate_proposal
  (menu_id, size_label, inventory_id, legacy_quantity, inventory_unit,
   proposed_multiplier, proposed_quantity, count_based)
SELECT mi.menu_id, factors.size_label, mi.inventory_id, mi.quantity_used, i.unit,
       CASE WHEN LOWER(i.unit) = 'each' THEN 1.00 ELSE factors.multiplier END,
       ROUND(mi.quantity_used * CASE WHEN LOWER(i.unit) = 'each' THEN 1.00 ELSE factors.multiplier END, 2),
       LOWER(i.unit) = 'each'
FROM menu_inventory mi
JOIN inventory i ON i.inventory_id = mi.inventory_id
CROSS JOIN recipe_size_factor_proposal factors
ON CONFLICT (menu_id, size_label, inventory_id) DO NOTHING;
UPDATE recipe_size_estimate_proposal proposal
SET proposed_multiplier = CASE WHEN LOWER(inventory.unit) = 'each' THEN 1.00 ELSE factors.multiplier END,
    proposed_quantity = ROUND(
      proposal.legacy_quantity *
      CASE WHEN LOWER(inventory.unit) = 'each' THEN 1.00 ELSE factors.multiplier END,
      2
    ),
    count_based = LOWER(inventory.unit) = 'each'
FROM inventory, recipe_size_factor_proposal factors
WHERE proposal.inventory_id = inventory.inventory_id
  AND proposal.size_label = factors.size_label
  AND proposal.proposed_quantity IS NULL;

CREATE TABLE IF NOT EXISTS menu_recipe_proposal (
  menu_id INTEGER PRIMARY KEY REFERENCES menu(menu_id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'draft', 'approved')),
  review_note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO menu_recipe_proposal (menu_id, review_note)
SELECT m.menu_id,
       CASE
         WHEN LOWER(m.item_name) = 'pumpkin coffee'
           THEN 'Legacy recipe is incomplete; propose missing components only after ingredient and unit review.'
         ELSE 'No legacy recipe exists; ingredient composition and quantities require manager review.'
       END
FROM menu m
LEFT JOIN menu_inventory mi ON mi.menu_id = m.menu_id
GROUP BY m.menu_id, m.item_name
HAVING COUNT(mi.inventory_id) = 0
    OR (LOWER(m.item_name) = 'pumpkin coffee' AND COUNT(mi.inventory_id) < 2)
ON CONFLICT (menu_id) DO NOTHING;

-- Draft inventory candidates only. Units and opening stock are intentionally
-- unset; no similarly named inventory item is substituted.
CREATE TABLE IF NOT EXISTS inventory_item_proposal (
  item_name TEXT PRIMARY KEY,
  proposed_item_type TEXT NOT NULL DEFAULT 'Ingredient',
  proposed_unit TEXT,
  opening_quantity NUMERIC(10, 2),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  review_note TEXT NOT NULL
);
INSERT INTO inventory_item_proposal (item_name, proposed_item_type, proposed_unit, review_note) VALUES
  ('Sugar', 'Ingredient', 'oz', 'Estimated unit based on existing ingredient units; opening stock is unknown and left unset.'),
  ('Chocolate', 'Ingredient', 'oz', 'Estimated unit based on existing ingredient units; confirm product and opening stock.'),
  ('Peppermint Syrup', 'Ingredient', 'oz', 'Estimated unit based on existing ingredient units; verify product identity and stock.'),
  ('Sweetened Condensed Milk', 'Ingredient', 'oz', 'Estimated unit based on existing ingredient units; verify product and stock.'),
  ('Gingerbread Syrup', 'Ingredient', 'oz', 'Estimated unit based on existing ingredient units; verify opening stock.'),
  ('Cream', 'Ingredient', 'oz', 'Estimated unit based on existing ingredient units; verify product identity and stock.'),
  ('Chestnut Praline Syrup', 'Ingredient', 'oz', 'Estimated unit based on existing ingredient units; verify opening stock.'),
  ('Crystal Boba', 'Topping', 'oz', 'Estimated unit based on existing topping units; verify product identity and stock.'),
  ('Whipped Cream', 'Topping', 'oz', 'Estimated unit based on existing topping units; verify product identity and stock.'),
  ('Cheese Foam', 'Topping', 'oz', 'Estimated unit based on existing topping units; verify product identity and stock.'),
  ('Salted Cheese Foam', 'Topping', 'oz', 'Estimated unit based on existing topping units; verify product identity and stock.'),
  ('Brown Sugar Syrup', 'Topping', 'oz', 'Estimated unit based on existing topping units; verify opening stock.'),
  ('Cinnamon Powder', 'Topping', 'oz', 'Estimated unit based on existing topping units; verify opening stock.')
ON CONFLICT (item_name) DO NOTHING;

-- Records which combinations still need an explicit, manager-reviewed mapping.
-- These rows contain no inventory IDs or quantities and are not used at checkout.
CREATE TABLE IF NOT EXISTS menu_customization_proposal (
  menu_id INTEGER NOT NULL REFERENCES menu(menu_id) ON DELETE CASCADE,
  size_label TEXT NOT NULL CHECK (size_label IN ('Small', 'Medium', 'Large')),
  customization_type TEXT NOT NULL CHECK (customization_type IN ('sugar', 'ice', 'topping')),
  customization_value TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'not-applicable')),
  PRIMARY KEY (menu_id, size_label, customization_type, customization_value)
);
INSERT INTO menu_customization_proposal
  (menu_id, size_label, customization_type, customization_value)
SELECT m.menu_id, sizes.size_label, options.customization_type, options.customization_value
FROM menu m
CROSS JOIN (VALUES ('Small'), ('Medium'), ('Large')) AS sizes(size_label)
CROSS JOIN (VALUES
  ('sugar', '0%'), ('sugar', '25%'), ('sugar', '50%'), ('sugar', '75%'), ('sugar', '100%'), ('sugar', '125%'),
  ('ice', 'Hot'), ('ice', 'No Ice'), ('ice', 'Less Ice'), ('ice', 'Regular Ice'), ('ice', 'Extra Ice'),
  ('topping', 'Tapioca Boba'), ('topping', 'Crystal Boba'), ('topping', 'Red Bean'),
  ('topping', 'Lychee Jelly'), ('topping', 'Pudding'), ('topping', 'Whipped Cream'),
  ('topping', 'Cheese Foam'), ('topping', 'Salted Cheese Foam'),
  ('topping', 'Brown Sugar Syrup'), ('topping', 'Cinnamon Powder')
) AS options(customization_type, customization_value)
ON CONFLICT (menu_id, size_label, customization_type, customization_value) DO NOTHING;

-- New/updated writes must not create negative inventory. NOT VALID leaves
-- existing rows untouched while enforcing the rule for future changes.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'inventory_quantity_nonnegative'
      AND conrelid = 'inventory'::regclass
  ) THEN
    ALTER TABLE inventory
      ADD CONSTRAINT inventory_quantity_nonnegative
      CHECK (quantity_on_hand >= 0) NOT VALID;
  END IF;
END;
$$;

COMMIT;
