-- New food categories (cream cheese, soft and processed cheese, curd desserts, condensed milk, honey, jam, olives, corn, avocado,
-- soups, sushi, burgers): products that sat in a broader category move to their own one. Matched by name through products_fts
-- (brand and name, «ё» is stored as «е»); only products still in the category the name used to give them, a hand-picked one stays.
UPDATE products SET icon = 'fast_food' WHERE icon IN ('chicken', 'pork', 'beef', 'turkey_duck', 'cutlets', 'other', 'sausage')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'бургер OR гамбургер OR шаурма OR шаверма OR сэндвич OR сендвич OR буррито');
UPDATE products SET icon = 'curd_cheese' WHERE icon IN ('curd_snack', 'cheese')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH '"творожный сыр" OR "сыр творожный"');
UPDATE products SET icon = 'melted_cheese' WHERE icon IN ('cheese', 'other')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'плавлен*');
UPDATE products SET icon = 'soft_cheese' WHERE icon IN ('cheese', 'other')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'моцарел* OR фета OR брынз* OR рикотт* OR сулугун* OR адыгейск* OR буррат* OR "сыр мягкий"');
UPDATE products SET icon = 'curd_dessert' WHERE icon IN ('curd_snack', 'cheese', 'cottage', 'other')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH '(творожн* OR творожок OR пудинг*) NOT (сырок OR сырки OR "творожный сыр" OR "сыр творожный" OR глазированный)');
UPDATE products SET icon = 'condensed' WHERE icon IN ('milk', 'other')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'сгущ* NOT (орешки OR рожок OR корзиночка OR трубочк* OR трубочки OR думки OR сырок)');
UPDATE products SET icon = 'corn' WHERE icon IN ('veg_other')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'кукуруза');
UPDATE products SET icon = 'avocado' WHERE icon IN ('exotic')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'авокадо');
UPDATE products SET icon = 'olives' WHERE icon IN ('canned_veg')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'маслин* OR оливки');
UPDATE products SET icon = 'honey' WHERE icon IN ('sweetener')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'мед');
UPDATE products SET icon = 'jam' WHERE icon IN ('sweetener')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'варенье OR джем OR конфитюр OR повидл*');
UPDATE products SET icon = 'soup' WHERE icon IN ('instant', 'other')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'суп OR супчик OR борщ OR солянка OR рассольник OR харчо');
UPDATE products SET icon = 'sushi' WHERE icon IN ('salted_fish', 'fish', 'other', 'seeds')
  AND id IN (SELECT rowid FROM products_fts WHERE products_fts MATCH 'онигири OR суши OR ролл OR роллы');
-- 0009 took the categories eggs, buckwheat and chicken for the old drawings of the same name and reset them to «Другое».
UPDATE products SET icon = 'eggs' WHERE icon = 'other' AND created_by IS NULL AND id IN (5, 10, 11, 12, 13, 14, 15);
UPDATE products SET icon = 'buckwheat' WHERE icon = 'other' AND created_by IS NULL AND id IN (2, 8);
UPDATE products SET icon = 'chicken' WHERE icon = 'other' AND created_by IS NULL AND id IN (3, 16, 17, 18, 19, 20, 21, 22, 23);
-- The diary shows its own copy of the picture.
UPDATE diary_entries SET icon = (SELECT icon FROM products WHERE products.id = diary_entries.product_id)
  WHERE product_id IN (SELECT id FROM products WHERE icon IN ('fast_food', 'curd_cheese', 'melted_cheese', 'soft_cheese', 'curd_dessert', 'condensed', 'corn', 'avocado', 'olives', 'honey', 'jam', 'soup', 'sushi')
    OR id IN (5, 10, 11, 12, 13, 14, 15, 2, 8, 3, 16, 17, 18, 19, 20, 21, 22, 23));
