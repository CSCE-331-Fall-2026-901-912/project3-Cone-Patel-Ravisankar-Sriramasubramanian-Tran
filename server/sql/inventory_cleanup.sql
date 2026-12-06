-- One-time inventory cleanup, run after recipe_inventory.sql and its seed.
--   1. Merges duplicate inventory items into one row: stock is added
--      together, and recipes that used the duplicate now use the kept row.
--   2. Renames "Pearls" to "Tapioca Boba" to match the topping name.
--   3. Gives the items that the seed added at zero a starting stock, so
--      drinks that use them aren't refused at checkout. Only items still at
--      zero are changed; adjust the amounts on the Inventory page afterwards.
-- Recipes are not verified and deductions are not turned on here: a manager
-- does both on the Inventory page. Safe to run twice.

BEGIN;

-- Which duplicate (drop_id) is merged into which row (keep_id). The kept row
-- is the one the recipes already use.
CREATE TEMP TABLE inventory_merge (keep_id INTEGER, drop_id INTEGER) ON COMMIT DROP;
INSERT INTO inventory_merge (keep_id, drop_id)
SELECT keep.inventory_id, dup.inventory_id
FROM (VALUES ('Black Tea'), ('Milk'), ('Strawberry'), ('Coconut Jelly')) AS names (item_name)
JOIN LATERAL (
  SELECT inventory_id FROM inventory i
  WHERE lower(i.item_name) = lower(names.item_name)
  ORDER BY inventory_id LIMIT 1
) keep ON TRUE
JOIN inventory dup
  ON lower(dup.item_name) = lower(names.item_name) AND dup.inventory_id <> keep.inventory_id;

-- Old recipes (menu_inventory): add the amounts if a drink used both rows.
INSERT INTO menu_inventory (menu_id, inventory_id, quantity_used)
SELECT r.menu_id, m.keep_id, r.quantity_used
FROM menu_inventory r JOIN inventory_merge m ON r.inventory_id = m.drop_id
ON CONFLICT (menu_id, inventory_id)
DO UPDATE SET quantity_used = menu_inventory.quantity_used + EXCLUDED.quantity_used;
DELETE FROM menu_inventory r USING inventory_merge m WHERE r.inventory_id = m.drop_id;

-- Size recipes.
INSERT INTO menu_inventory_size (menu_id, size_label, inventory_id, quantity_used, component_type, is_estimate)
SELECT r.menu_id, r.size_label, m.keep_id, r.quantity_used, r.component_type, r.is_estimate
FROM menu_inventory_size r JOIN inventory_merge m ON r.inventory_id = m.drop_id
ON CONFLICT (menu_id, size_label, inventory_id)
DO UPDATE SET quantity_used = menu_inventory_size.quantity_used + EXCLUDED.quantity_used,
              is_estimate = menu_inventory_size.is_estimate OR EXCLUDED.is_estimate;
DELETE FROM menu_inventory_size r USING inventory_merge m WHERE r.inventory_id = m.drop_id;

-- Sugar / ice / topping mappings.
INSERT INTO menu_customization_inventory
  (menu_id, size_label, customization_type, customization_value, inventory_id, quantity_used, is_estimate, estimate_note)
SELECT r.menu_id, r.size_label, r.customization_type, r.customization_value, m.keep_id,
       r.quantity_used, r.is_estimate, r.estimate_note
FROM menu_customization_inventory r JOIN inventory_merge m ON r.inventory_id = m.drop_id
ON CONFLICT (menu_id, size_label, customization_type, customization_value, inventory_id)
  WHERE inventory_id IS NOT NULL
DO UPDATE SET quantity_used = menu_customization_inventory.quantity_used + EXCLUDED.quantity_used;
DELETE FROM menu_customization_inventory r USING inventory_merge m WHERE r.inventory_id = m.drop_id;

-- Unapproved size estimates: keep the kept row's estimate if both exist.
UPDATE recipe_size_estimate_proposal p SET inventory_id = m.keep_id
FROM inventory_merge m
WHERE p.inventory_id = m.drop_id
  AND NOT EXISTS (
    SELECT 1 FROM recipe_size_estimate_proposal k
    WHERE k.menu_id = p.menu_id AND k.size_label = p.size_label AND k.inventory_id = m.keep_id
  );
DELETE FROM recipe_size_estimate_proposal p USING inventory_merge m WHERE p.inventory_id = m.drop_id;

-- Stock used at past checkouts points at the kept row too.
UPDATE inventory_consumption c SET inventory_id = m.keep_id
FROM inventory_merge m WHERE c.inventory_id = m.drop_id;

-- Add the duplicate's stock to the kept row, then remove the duplicate.
UPDATE inventory keep
SET quantity_on_hand = keep.quantity_on_hand + totals.extra
FROM (
  SELECT m.keep_id, SUM(d.quantity_on_hand) AS extra
  FROM inventory_merge m JOIN inventory d ON d.inventory_id = m.drop_id
  GROUP BY m.keep_id
) totals
WHERE keep.inventory_id = totals.keep_id;
DELETE FROM inventory i USING inventory_merge m WHERE i.inventory_id = m.drop_id;

-- The boba topping is called Tapioca Boba everywhere else.
UPDATE inventory SET item_name = 'Tapioca Boba'
WHERE item_name = 'Pearls'
  AND NOT EXISTS (SELECT 1 FROM inventory WHERE item_name = 'Tapioca Boba');

-- Starting stock for the items the seed added at zero.
UPDATE inventory i SET quantity_on_hand = start.quantity
FROM (VALUES
  ('Sugar', 1000),
  ('Sweetened Condensed Milk', 500),
  ('Cream', 500),
  ('Chocolate', 500),
  ('Peppermint Syrup', 500),
  ('Gingerbread Syrup', 500),
  ('Chestnut Praline Syrup', 500),
  ('Brown Sugar Syrup', 500),
  ('Cinnamon Powder', 500),
  ('Crystal Boba', 500),
  ('Cheese Foam', 500),
  ('Salted Cheese Foam', 500),
  ('Whipped Cream', 500)
) AS start (item_name, quantity)
WHERE i.item_name = start.item_name AND i.quantity_on_hand = 0;

COMMIT;
