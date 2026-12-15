-- The product library is sorted by how often each product is in the diary: without this index
-- every product scanned the whole diary, millions of rows read per list.
CREATE INDEX IF NOT EXISTS diary_product ON diary_entries(product_id);
-- «Мои продукты» lists one user's products.
CREATE INDEX IF NOT EXISTS products_created_by ON products(created_by);
