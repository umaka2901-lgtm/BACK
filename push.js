const webpush = require("web-push");
const pool = require("./db");

const ready = Boolean(
  process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT
);
if (ready) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT,
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

const columns = {
  messages: "push_messages",
  subscriptions: "push_subscriptions",
  recommendations: "push_recommendations",
  system: "push_system",
};

const MAX_ATTEMPTS = 5;
const BATCH = 20;

let transport = (sub, data) => webpush.sendNotification(sub, data, { TTL: 86400 });

function _setTransport(fn) {
  transport = fn;
}

async function sendPush(userId, category, payload) {
  if (!ready) return;
  const col = columns[category] || "push_system";
  const s = await pool.query(
    "SELECT push_enabled, " + col + " AS allowed FROM notification_settings WHERE user_id = $1",
    [userId]
  );
  if (!s.rows[0] || !s.rows[0].push_enabled || !s.rows[0].allowed) return;
  await pool.query(
    "INSERT INTO push_queue (subscription_id, payload) SELECT id, $2::jsonb FROM push_subscriptions WHERE user_id = $1",
    [userId, JSON.stringify(payload)]
  );
}

async function processBatch(only = null) {
  const stats = { sent: 0, retried: 0, failed: 0, dropped: 0 };
  const picked = await pool.query(
    `WITH picked AS (
       SELECT id FROM push_queue
       WHERE status = 'pending' AND next_attempt_at <= now()
         AND ($1::int[] IS NULL OR subscription_id = ANY($1::int[]))
       ORDER BY id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED
     ), upd AS (
       UPDATE push_queue q
       SET attempts = q.attempts + 1, next_attempt_at = now() + interval '2 minutes', updated_at = now()
       FROM picked WHERE q.id = picked.id
       RETURNING q.id, q.attempts, q.payload, q.subscription_id
     )
     SELECT upd.id, upd.attempts, upd.payload, s.id AS sub_id, s.endpoint, s.p256dh, s.auth
     FROM upd JOIN push_subscriptions s ON s.id = upd.subscription_id`,
    [only]
  );
  for (const row of picked.rows) {
    try {
      await transport(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify(row.payload)
      );
      await pool.query(
        "UPDATE push_queue SET status = 'sent', last_error = NULL, updated_at = now() WHERE id = $1",
        [row.id]
      );
      stats.sent++;
    } catch (e) {
      const code = e.statusCode;
      if (code === 404 || code === 410) {
        await pool.query("DELETE FROM push_subscriptions WHERE id = $1", [row.sub_id]);
        stats.dropped++;
        continue;
      }
      const retryable = !code || code >= 500 || code === 429 || code === 408;
      const msg = (code ? "HTTP " + code : e.message || "error").slice(0, 200);
      if (!retryable || row.attempts >= MAX_ATTEMPTS) {
        await pool.query(
          "UPDATE push_queue SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1",
          [row.id, msg]
        );
        stats.failed++;
      } else {
        const delay = 30 * 2 ** (row.attempts - 1);
        await pool.query(
          "UPDATE push_queue SET next_attempt_at = now() + make_interval(secs => $2::double precision), last_error = $3, updated_at = now() WHERE id = $1",
          [row.id, delay, msg]
        );
        stats.retried++;
      }
    }
  }
  return stats;
}

async function cleanup() {
  await pool.query(
    "DELETE FROM push_queue WHERE (status = 'sent' AND updated_at < now() - interval '7 days') OR (status = 'failed' AND updated_at < now() - interval '30 days')"
  );
}

function startWorker() {
  if (!ready) {
    console.log("push: ключи VAPID не заданы, очередь не запущена");
    return;
  }
  let busy = false;
  let ticks = 0;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await processBatch();
      ticks++;
      if (ticks % 720 === 0) await cleanup();
    } catch (e) {
      console.error("push worker:", e.message);
    } finally {
      busy = false;
    }
  }, 5000);
  timer.unref();
}

module.exports = { sendPush, processBatch, startWorker, _setTransport };
