CREATE TABLE IF NOT EXISTS push_queue (
  id bigserial PRIMARY KEY,
  subscription_id int NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_queue_due_idx ON push_queue(next_attempt_at) WHERE status = 'pending';
