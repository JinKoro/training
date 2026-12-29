-- How the dish was added last time: 1 = a part of a big pot, 0 = all of it at once; NULL = not added yet.
ALTER TABLE dishes ADD COLUMN part INTEGER;
