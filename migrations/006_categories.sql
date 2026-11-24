SELECT setval(pg_get_serial_sequence('categories', 'id'), (SELECT max(id) FROM categories));

INSERT INTO categories (name, parent_id)
SELECT 'Другие виды спорта', NULL
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Другие виды спорта' AND parent_id IS NULL);

INSERT INTO categories (name, parent_id)
SELECT 'Медали и кубки', NULL
WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Медали и кубки' AND parent_id IS NULL);

INSERT INTO categories (name, parent_id)
SELECT v.name, (SELECT id FROM categories WHERE name = 'Медали и кубки' AND parent_id IS NULL LIMIT 1)
FROM (VALUES ('Медали'), ('Кубки'), ('Награды и трофеи'), ('Наградная атрибутика')) AS v(name)
WHERE NOT EXISTS (
  SELECT 1 FROM categories c
  WHERE c.name = v.name
    AND c.parent_id = (SELECT id FROM categories WHERE name = 'Медали и кубки' AND parent_id IS NULL LIMIT 1)
);
