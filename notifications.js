const express = require("express");
const { z } = require("zod");
const pool = require("./db");
const { authenticate } = require("./middleware");

const router = express.Router();
router.use(authenticate);
const uid = (u) => u.id ?? u.sub;

router.get("/", async (req, res) => {
  const onlyUnread = req.query.unread === "1";
  const q = await pool.query(
    `SELECT id, category, title, body, link, is_read, created_at
     FROM notifications WHERE user_id = $1 ${onlyUnread ? "AND is_read = false" : ""}
     ORDER BY created_at DESC LIMIT 50`,
    [uid(req.user)]
  );
  res.json(q.rows);
});

router.get("/unread-count", async (req, res) => {
  const q = await pool.query(
    "SELECT count(*)::int AS count FROM notifications WHERE user_id=$1 AND is_read=false",
    [uid(req.user)]
  );
  res.json(q.rows[0]);
});

router.post("/read-all", async (req, res) => {
  await pool.query("UPDATE notifications SET is_read=true WHERE user_id=$1", [uid(req.user)]);
  res.json({ status: "ok" });
});

const settingsSchema = z
  .object({
    push_enabled: z.boolean(),
    push_messages: z.boolean(),
    push_subscriptions: z.boolean(),
    push_recommendations: z.boolean(),
    push_system: z.boolean(),
  })
  .partial();

router.get("/settings", async (req, res) => {
  await pool.query(
    "INSERT INTO notification_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING",
    [uid(req.user)]
  );
  const q = await pool.query("SELECT * FROM notification_settings WHERE user_id=$1", [uid(req.user)]);
  res.json(q.rows[0]);
});

router.put("/settings", async (req, res) => {
  const p = settingsSchema.safeParse(req.body || {});
  const keys = p.success ? Object.keys(p.data) : [];
  if (!keys.length) return res.status(422).json({ error: "Неверные данные" });
  await pool.query(
    "INSERT INTO notification_settings (user_id) VALUES ($1) ON CONFLICT DO NOTHING",
    [uid(req.user)]
  );
  const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(", ");
  const q = await pool.query(
    `UPDATE notification_settings SET ${sets} WHERE user_id = $${keys.length + 1} RETURNING *`,
    [...keys.map((k) => p.data[k]), uid(req.user)]
  );
  res.json(q.rows[0]);
});

router.post("/:id/read", async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: "Неверный id" });
  await pool.query("UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2", [
    req.params.id,
    uid(req.user),
  ]);
  res.json({ status: "ok" });
});

router.get("/push/public-key", (req, res) =>
  res.json({ key: process.env.VAPID_PUBLIC_KEY || null })
);

const subSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
});

router.post("/push/subscribe", async (req, res) => {
  const p = subSchema.safeParse(req.body || {});
  if (!p.success) return res.status(422).json({ error: "Неверные данные" });
  await pool.query(
    "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4) ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth",
    [uid(req.user), p.data.endpoint, p.data.keys.p256dh, p.data.keys.auth]
  );
  await pool.query(
    "INSERT INTO notification_settings (user_id, push_enabled) VALUES ($1, true) ON CONFLICT (user_id) DO UPDATE SET push_enabled = true",
    [uid(req.user)]
  );
  res.status(201).json({ status: "subscribed" });
});

router.post("/push/unsubscribe", async (req, res) => {
  const endpoint = req.body && req.body.endpoint;
  if (typeof endpoint === "string")
    await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [
      endpoint,
      uid(req.user),
    ]);
  res.json({ status: "unsubscribed" });
});

module.exports = router;
