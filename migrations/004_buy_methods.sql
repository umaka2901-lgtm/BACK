ALTER TABLE products
  ADD COLUMN IF NOT EXISTS buy_url text,
  ADD COLUMN IF NOT EXISTS qr_image_url text;
