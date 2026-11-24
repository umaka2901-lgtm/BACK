ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role = ANY (ARRAY['buyer'::text, 'seller'::text, 'trainer'::text, 'club'::text, 'admin'::text]));
