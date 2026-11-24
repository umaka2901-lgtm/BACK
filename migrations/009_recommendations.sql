CREATE TABLE IF NOT EXISTS product_views (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id int NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  view_day date NOT NULL DEFAULT current_date,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id, view_day)
);
CREATE INDEX IF NOT EXISTS product_views_product_idx ON product_views(product_id, created_at);

CREATE TABLE IF NOT EXISTS user_interests (
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id int NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, category_id)
);
