CREATE TABLE IF NOT EXISTS verification_requests (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message text NOT NULL,
  document_url text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_comment text,
  is_paid boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by int REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS verification_one_pending_idx
  ON verification_requests(user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS verification_status_idx ON verification_requests(status, created_at);
