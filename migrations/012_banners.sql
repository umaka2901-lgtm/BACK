CREATE TABLE IF NOT EXISTS banners (
  id serial PRIMARY KEY,
  title text NOT NULL,
  subtitle text,
  image_url text,
  link text,
  is_active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
