-- One-time starter recipes for the current 33-menu snapshot.
-- Apply only after recipe_inventory.sql and only to a reviewed/test database.
-- Existing menu_inventory rows and existing stock values are never updated.
-- All new inventory rows start at zero; all initial recipes remain unverified.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM menu_inventory_size)
     OR EXISTS (SELECT 1 FROM menu_customization_inventory)
     OR EXISTS (SELECT 1 FROM menu_recipe_status) THEN
    RAISE EXCEPTION
      'Recipe seed refused: active recipe data already exists; preserve it and seed only missing rows manually';
  END IF;
  IF (SELECT COUNT(*) FROM menu) <> 33 THEN
    RAISE EXCEPTION 'Recipe seed expects the audited 33-menu database snapshot';
  END IF;
END;
$$;

-- Estimated oz units follow the existing ingredient/topping unit pattern.
-- Zero is an explicit unknown-stock sentinel, not a copied or inferred quantity.
WITH candidates(item_name, item_type, unit) AS (
  VALUES
    ('Sugar', 'Ingredient', 'oz'),
    ('Chocolate', 'Ingredient', 'oz'),
    ('Peppermint Syrup', 'Ingredient', 'oz'),
    ('Sweetened Condensed Milk', 'Ingredient', 'oz'),
    ('Gingerbread Syrup', 'Ingredient', 'oz'),
    ('Cream', 'Ingredient', 'oz'),
    ('Chestnut Praline Syrup', 'Ingredient', 'oz'),
    ('Crystal Boba', 'Topping', 'oz'),
    ('Whipped Cream', 'Topping', 'oz'),
    ('Cheese Foam', 'Topping', 'oz'),
    ('Salted Cheese Foam', 'Topping', 'oz'),
    ('Brown Sugar Syrup', 'Topping', 'oz'),
    ('Cinnamon Powder', 'Topping', 'oz')
)
INSERT INTO inventory (item_name, item_type, quantity_on_hand, unit, minimum_quantity)
SELECT c.item_name, c.item_type, 0, c.unit, NULL
FROM candidates c
WHERE NOT EXISTS (
  SELECT 1 FROM inventory i WHERE LOWER(i.item_name) = LOWER(c.item_name)
);

-- Legacy Medium quantities are the baseline. Only measured oz rows scale;
-- count-based rows remain constant. Ice and packaging are configured below.
WITH size_factors(size_label, multiplier) AS (
  VALUES ('Small', 0.75::numeric), ('Medium', 1.00::numeric), ('Large', 1.25::numeric)
)
INSERT INTO menu_inventory_size
  (menu_id, size_label, inventory_id, quantity_used, component_type, is_estimate, estimate_note)
SELECT mi.menu_id, sizes.size_label, mi.inventory_id,
       ROUND(mi.quantity_used * CASE WHEN LOWER(i.unit) = 'each' THEN 1 ELSE sizes.multiplier END, 2),
       'ingredient',
       sizes.size_label <> 'Medium' AND LOWER(i.unit) <> 'each',
       CASE
         WHEN sizes.size_label <> 'Medium' AND LOWER(i.unit) <> 'each'
           THEN 'Estimated from the preserved legacy Medium quantity using the approved size factor.'
         ELSE NULL
       END
FROM menu_inventory mi
JOIN inventory i ON i.inventory_id = mi.inventory_id
CROSS JOIN size_factors sizes
WHERE LOWER(i.item_name) <> 'ice'
  AND LOWER(i.item_name) NOT IN ('regular cup', 'large cup', 'straw');

-- Estimated Medium base quantities for the nine missing recipes and the
-- missing components of Pumpkin Coffee. The current Pumpkin Coffee coffee row
-- remains the unmodified legacy baseline. If an exact inventory label is
-- duplicated, prefer the row used by the most legacy recipes, then the lowest
-- ID; managers can still change every mapping in the recipe editor.
WITH proposed(menu_name, ingredient_name, medium_quantity) AS (
  VALUES
    ('Tropical Paradise', 'Green Tea', 3.00::numeric),
    ('Tropical Paradise', 'Mango Puree', 2.00::numeric),
    ('Tropical Paradise', 'Passion Fruit', 2.00::numeric),
    ('Mocha Ice Blended', 'Coffee', 2.00::numeric),
    ('Mocha Ice Blended', 'Milk', 5.00::numeric),
    ('Mocha Ice Blended', 'Chocolate', 1.50::numeric),
    ('Peppermint Milk Tea', 'Black Tea', 3.00::numeric),
    ('Peppermint Milk Tea', 'Milk', 5.00::numeric),
    ('Peppermint Milk Tea', 'Peppermint Syrup', 0.50::numeric),
    ('Peppermint Mocha Milk Tea', 'Black Tea', 2.00::numeric),
    ('Peppermint Mocha Milk Tea', 'Coffee', 1.00::numeric),
    ('Peppermint Mocha Milk Tea', 'Milk', 4.00::numeric),
    ('Peppermint Mocha Milk Tea', 'Chocolate', 1.00::numeric),
    ('Peppermint Mocha Milk Tea', 'Peppermint Syrup', 0.50::numeric),
    ('Vietnamese Coffee', 'Coffee', 3.00::numeric),
    ('Vietnamese Coffee', 'Sweetened Condensed Milk', 2.00::numeric),
    ('Thai Tea', 'Black Tea', 3.00::numeric),
    ('Thai Tea', 'Milk', 4.00::numeric),
    ('Gingerbread Milk Tea', 'Black Tea', 3.00::numeric),
    ('Gingerbread Milk Tea', 'Milk', 5.00::numeric),
    ('Gingerbread Milk Tea', 'Gingerbread Syrup', 1.00::numeric),
    ('Taro Cream Milk Tea', 'Black Tea', 3.00::numeric),
    ('Taro Cream Milk Tea', 'Milk', 4.00::numeric),
    ('Taro Cream Milk Tea', 'Taro Powder', 1.00::numeric),
    ('Taro Cream Milk Tea', 'Cream', 1.00::numeric),
    ('Chestnut praline', 'Coffee', 3.00::numeric),
    ('Chestnut praline', 'Milk', 4.00::numeric),
    ('Chestnut praline', 'Chestnut Praline Syrup', 1.50::numeric),
    ('Pumpkin Coffee', 'Milk', 4.00::numeric),
    ('Pumpkin Coffee', 'Pumpkin Spice', 1.00::numeric)
),
size_factors(size_label, multiplier) AS (
  VALUES ('Small', 0.75::numeric), ('Medium', 1.00::numeric), ('Large', 1.25::numeric)
),
legacy_usage AS (
  SELECT inventory_id, COUNT(*) AS recipe_count
  FROM menu_inventory
  GROUP BY inventory_id
),
inventory_lookup AS (
  SELECT DISTINCT ON (LOWER(i.item_name))
         LOWER(i.item_name) AS item_key, i.inventory_id
  FROM inventory i
  LEFT JOIN legacy_usage legacy ON legacy.inventory_id = i.inventory_id
  ORDER BY LOWER(i.item_name), COALESCE(legacy.recipe_count, 0) DESC, i.inventory_id
)
INSERT INTO menu_inventory_size
  (menu_id, size_label, inventory_id, quantity_used, component_type, is_estimate, estimate_note)
SELECT m.menu_id, sizes.size_label, i.inventory_id,
       ROUND(p.medium_quantity * sizes.multiplier, 2),
       'ingredient', TRUE,
       'Estimated Medium recipe quantity scaled by the proposed size factor; manager review required. Duplicate labels use the inventory ID referenced by the most legacy recipes (ties: lowest ID).'
FROM proposed p
JOIN menu m ON m.item_name = p.menu_name
JOIN inventory_lookup i ON i.item_key = LOWER(p.ingredient_name)
CROSS JOIN size_factors sizes;

-- One cup per drink: Regular Cup for Small/Medium and Large Cup for Large.
-- Straw count uses the preserved legacy Medium count where present; otherwise
-- one is a clearly marked packaging estimate. Neither count is size-scaled.
WITH sizes(size_label, cup_name) AS (
  VALUES ('Small', 'Regular Cup'), ('Medium', 'Regular Cup'), ('Large', 'Large Cup')
),
inventory_lookup AS (
  SELECT DISTINCT ON (LOWER(item_name))
         LOWER(item_name) AS item_key, inventory_id
  FROM inventory
  ORDER BY LOWER(item_name), inventory_id
),
legacy_straw AS (
  SELECT mi.menu_id, SUM(mi.quantity_used) AS quantity_used
  FROM menu_inventory mi
  JOIN inventory i ON i.inventory_id = mi.inventory_id
  WHERE LOWER(i.item_name) = 'straw'
  GROUP BY mi.menu_id
)
INSERT INTO menu_inventory_size
  (menu_id, size_label, inventory_id, quantity_used, component_type, is_estimate, estimate_note)
SELECT m.menu_id, sizes.size_label, cup.inventory_id, 1, 'cup', TRUE,
       'Estimated packaging mapping: one size-appropriate cup per drink.'
FROM menu m
CROSS JOIN sizes
JOIN inventory_lookup cup ON cup.item_key = LOWER(sizes.cup_name);

WITH sizes(size_label) AS (
  VALUES ('Small'), ('Medium'), ('Large')
),
inventory_lookup AS (
  SELECT DISTINCT ON (LOWER(item_name))
         LOWER(item_name) AS item_key, inventory_id
  FROM inventory
  ORDER BY LOWER(item_name), inventory_id
),
legacy_straw AS (
  SELECT mi.menu_id, SUM(mi.quantity_used) AS quantity_used
  FROM menu_inventory mi
  JOIN inventory i ON i.inventory_id = mi.inventory_id
  WHERE LOWER(i.item_name) = 'straw'
  GROUP BY mi.menu_id
)
INSERT INTO menu_inventory_size
  (menu_id, size_label, inventory_id, quantity_used, component_type, is_estimate, estimate_note)
SELECT m.menu_id, sizes.size_label, straw.inventory_id,
       COALESCE(legacy_straw.quantity_used, 1), 'straw',
       legacy_straw.menu_id IS NULL,
       CASE WHEN legacy_straw.menu_id IS NULL
         THEN 'Estimated packaging mapping: one straw per drink.'
         ELSE NULL
       END
FROM menu m
CROSS JOIN sizes
JOIN inventory_lookup straw ON straw.item_key = 'straw'
LEFT JOIN legacy_straw ON legacy_straw.menu_id = m.menu_id;

-- Explicit, editable initial sugar estimates: 1 oz at Medium/100%, scaled by
-- sugar percentage and size. Zero sugar is represented by an explicit zero map.
WITH sizes(size_label, multiplier) AS (
  VALUES ('Small', 0.75::numeric), ('Medium', 1.00::numeric), ('Large', 1.25::numeric)
),
sugar_levels(value, percentage) AS (
  VALUES ('0%', 0::numeric), ('25%', 0.25::numeric), ('50%', 0.50::numeric),
         ('75%', 0.75::numeric), ('100%', 1.00::numeric), ('125%', 1.25::numeric)
),
inventory_lookup AS (
  SELECT DISTINCT ON (LOWER(item_name))
         LOWER(item_name) AS item_key, inventory_id
  FROM inventory
  ORDER BY LOWER(item_name), inventory_id
)
INSERT INTO menu_customization_inventory
  (menu_id, size_label, customization_type, customization_value, inventory_id,
   quantity_used, is_estimate, estimate_note)
SELECT m.menu_id, sizes.size_label, 'sugar', sugar_levels.value,
       CASE WHEN sugar_levels.percentage = 0 THEN NULL ELSE sugar.inventory_id END,
       ROUND(sugar_levels.percentage * sizes.multiplier, 2), TRUE,
       'Estimated sugar use: 1 oz at Medium/100%; adjust after recipe review.'
FROM menu m
CROSS JOIN sizes
CROSS JOIN sugar_levels
LEFT JOIN inventory_lookup sugar ON sugar.item_key = 'sugar';

-- Ice was removed from the base rows so preference mappings replace, rather
-- than double-count, each legacy ice quantity. Missing baselines use a labeled
-- 6 oz Medium estimate; no inventory stock quantity is inferred.
WITH sizes(size_label, multiplier) AS (
  VALUES ('Small', 0.75::numeric), ('Medium', 1.00::numeric), ('Large', 1.25::numeric)
),
ice_levels(value, factor) AS (
  VALUES ('Hot', 0::numeric), ('No Ice', 0::numeric), ('Less Ice', 0.5::numeric),
         ('Regular Ice', 1.0::numeric), ('Extra Ice', 1.5::numeric)
),
ice_lookup AS (
  SELECT MIN(inventory_id) AS inventory_id FROM inventory WHERE LOWER(item_name) = 'ice'
),
legacy_ice AS (
  SELECT mi.menu_id, SUM(mi.quantity_used) AS medium_quantity
  FROM menu_inventory mi
  JOIN inventory i ON i.inventory_id = mi.inventory_id
  WHERE LOWER(i.item_name) = 'ice'
  GROUP BY mi.menu_id
)
INSERT INTO menu_customization_inventory
  (menu_id, size_label, customization_type, customization_value, inventory_id,
   quantity_used, is_estimate, estimate_note)
SELECT m.menu_id, sizes.size_label, 'ice', ice_levels.value,
       CASE WHEN ice_levels.factor = 0 THEN NULL ELSE ice_lookup.inventory_id END,
       ROUND(COALESCE(legacy_ice.medium_quantity, 6) * sizes.multiplier * ice_levels.factor, 2),
       TRUE,
       CASE WHEN legacy_ice.menu_id IS NULL
         THEN 'Estimated Medium/Regular Ice baseline: 6 oz; adjust after recipe review.'
         ELSE 'Estimated preference/size adjustment from the preserved Medium legacy ice quantity.'
       END
FROM menu m
CROSS JOIN sizes
CROSS JOIN ice_levels
CROSS JOIN ice_lookup
LEFT JOIN legacy_ice ON legacy_ice.menu_id = m.menu_id;

-- Explicit topping-to-stock mappings; Pearls is the reviewed inventory item
-- selected for Tapioca Boba. These are not inferred by substring/name matching.
WITH toppings(customization_value, inventory_name) AS (
  VALUES
    ('Tapioca Boba', 'Pearls'),
    ('Crystal Boba', 'Crystal Boba'),
    ('Red Bean', 'Red Bean'),
    ('Lychee Jelly', 'Lychee Jelly'),
    ('Pudding', 'Pudding'),
    ('Whipped Cream', 'Whipped Cream'),
    ('Cheese Foam', 'Cheese Foam'),
    ('Salted Cheese Foam', 'Salted Cheese Foam'),
    ('Brown Sugar Syrup', 'Brown Sugar Syrup'),
    ('Cinnamon Powder', 'Cinnamon Powder')
),
sizes(size_label, multiplier) AS (
  VALUES ('Small', 0.75::numeric), ('Medium', 1.00::numeric), ('Large', 1.25::numeric)
),
inventory_lookup AS (
  SELECT DISTINCT ON (LOWER(item_name))
         LOWER(item_name) AS item_key, inventory_id
  FROM inventory
  ORDER BY LOWER(item_name), inventory_id
)
INSERT INTO menu_customization_inventory
  (menu_id, size_label, customization_type, customization_value, inventory_id,
   quantity_used, is_estimate, estimate_note)
SELECT m.menu_id, sizes.size_label, 'topping', toppings.customization_value,
       inventory_lookup.inventory_id, ROUND(sizes.multiplier, 2), TRUE,
       'Estimated one oz per topping portion at Medium; verify explicit inventory mapping and adjust.'
FROM menu m
CROSS JOIN sizes
CROSS JOIN toppings
JOIN inventory_lookup ON inventory_lookup.item_key = LOWER(toppings.inventory_name);

INSERT INTO menu_recipe_status (menu_id, verified, estimated, estimate_note)
SELECT menu_id, FALSE, TRUE,
       'Initial recipe seed includes legacy baselines and clearly labeled size/customization estimates; manager review required.'
FROM menu
ON CONFLICT (menu_id) DO NOTHING;

DO $$
BEGIN
  IF (SELECT COUNT(*) FROM menu_recipe_status) <> 33
     OR EXISTS (
       SELECT 1 FROM menu m
       WHERE (SELECT COUNT(DISTINCT size_label)
              FROM menu_inventory_size r WHERE r.menu_id = m.menu_id) <> 3
          OR (SELECT COUNT(*)
              FROM menu_customization_inventory c WHERE c.menu_id = m.menu_id) <> 63
     ) THEN
    RAISE EXCEPTION 'Recipe seed did not configure all 33 drinks and 63 customization mappings per drink';
  END IF;
END;
$$;

COMMIT;
