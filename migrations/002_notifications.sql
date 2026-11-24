CREATE TABLE IF NOT EXISTS notifications (
  id serial PRIMARY KEY,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL DEFAULT 'system',
  title text NOT NULL,
  body text,
  link text,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx
  ON notifications(user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_settings (
  user_id int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  push_enabled boolean NOT NULL DEFAULT false,
  push_messages boolean NOT NULL DEFAULT true,
  push_subscriptions boolean NOT NULL DEFAULT true,
  push_recommendations boolean NOT NULL DEFAULT true,
  push_system boolean NOT NULL DEFAULT true
);
