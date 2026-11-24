const express = require("express");
const rateLimit = require("express-rate-limit");
const pool = require("./db");
const { authenticate } = require("./middleware");
const realtime = require("./realtime");
const { notify } = require("./notify");

const router = express.Router();
router.use(authenticate);

const sendLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Слишком часто, подождите минуту" },
});

async function member(convId, userId) {
  if (!Number.isInteger(convId)) return null;
  const q = await pool.query("SELECT * FROM conversations WHERE id = $1 AND (a_id = $2 OR b_id = $2)", [convId, userId]);
  return q.rows[0] || null;
}

async function markRead(c, userId) {
  await pool.query(
    "UPDATE notifications SET is_read = true WHERE user_id = $1 AND category = 'messages' AND link = $2",
    [userId, "/chat/" + c.id]
  );
  const r = await pool.query(
    "UPDATE messages SET read_at = now() WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL RETURNING id",
    [c.id, userId]
  );
  if (r.rowCount)
    realtime.push(c.a_id === userId ? c.b_id : c.a_id, { type: "read", conversation_id: c.id, upto: Math.max(...r.rows.map((x) => x.id)) });
}

router.post("/start", async (req, res) => {
  const placeId = Number(req.body && req.body.place_id) || 0;
  const productId = Number(req.body && req.body.product_id) || 0;
  if ((!placeId && !productId) || (placeId && productId))
    return res.status(422).json({ error: "Нужен place_id или product_id" });
  let other = null;
  if (placeId) {
    const q = await pool.query("SELECT owner_id FROM places WHERE id = $1 AND is_active = true AND is_approved = true", [placeId]);
    other = q.rows[0] && q.rows[0].owner_id;
  } else {
    const q = await pool.query("SELECT seller_id FROM products WHERE id = $1 AND is_active = true AND is_approved = true", [productId]);
    other = q.rows[0] && q.rows[0].seller_id;
  }
  if (!other) return res.status(404).json({ error: "Не найдено" });
  if (other === req.user.id) return res.status(422).json({ error: "Это ваше объявление" });
  const a = Math.min(req.user.id, other), b = Math.max(req.user.id, other);
  const q = await pool.query(
    `INSERT INTO conversations (a_id, b_id, place_id, product_id) VALUES ($1,$2,$3,$4)
     ON CONFLICT (a_id, b_id, place_id, product_id) DO UPDATE SET a_id = EXCLUDED.a_id RETURNING id`,
    [a, b, placeId, productId]
  );
  res.json({ id: q.rows[0].id });
});

router.get("/conversations", async (req, res) => {
  const q = await pool.query(
    `SELECT c.id, c.last_at,
       COALESCE(NULLIF(u.display_name, ''), left(split_part(u.email, '@', 1), 2) || '***') AS other_name, u.id AS other_id, u.is_verified AS other_verified, u.avatar_url AS other_avatar, u.role AS other_role,
       COALESCE(pl.title, pr.name) AS topic,
       (SELECT CASE WHEN image_url IS NOT NULL AND body = '' THEN 'Изображение' ELSE body END FROM messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1) AS last_body,
       (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> $1 AND m.read_at IS NULL)::int AS unread
     FROM conversations c
     JOIN users u ON u.id = CASE WHEN c.a_id = $1 THEN c.b_id ELSE c.a_id END
     LEFT JOIN places pl ON pl.id = c.place_id
     LEFT JOIN products pr ON pr.id = c.product_id
     WHERE (c.a_id = $1 OR c.b_id = $1) AND EXISTS (SELECT 1 FROM messages WHERE conversation_id = c.id)
     ORDER BY c.last_at DESC`,
    [req.user.id]
  );
  res.json(q.rows);
});

router.get("/unread", async (req, res) => {
  const q = await pool.query(
    `SELECT COUNT(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE (c.a_id = $1 OR c.b_id = $1) AND m.sender_id <> $1 AND m.read_at IS NULL`,
    [req.user.id]
  );
  res.json({ count: q.rows[0].n });
});

router.get("/:id", async (req, res) => {
  const c = await member(Number(req.params.id), req.user.id);
  if (!c) return res.status(404).json({ error: "Диалог не найден" });
  const otherId = c.a_id === req.user.id ? c.b_id : c.a_id;
  const q = await pool.query(
    `SELECT COALESCE(NULLIF(u.display_name, ''), left(split_part(u.email, '@', 1), 2) || '***') AS other_name, u.id AS other_id, u.is_verified AS other_verified, u.avatar_url AS other_avatar, u.role AS other_role,
       COALESCE((SELECT title FROM places WHERE id = $2), (SELECT name FROM products WHERE id = $3)) AS topic
     FROM users u WHERE u.id = $1`,
    [otherId, c.place_id, c.product_id]
  );
  res.json(q.rows[0]);
});

router.get("/:id/messages", async (req, res) => {
  const id = Number(req.params.id);
  const c = await member(id, req.user.id);
  if (!c) return res.status(404).json({ error: "Диалог не найден" });
  const after = Number(req.query.after) || 0;
  const q = after
    ? await pool.query(
        "SELECT id, sender_id, body, image_url, created_at, read_at FROM messages WHERE conversation_id = $1 AND id > $2 ORDER BY id LIMIT 100",
        [id, after]
      )
    : await pool.query(
        `SELECT * FROM (SELECT id, sender_id, body, image_url, created_at, read_at FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 50) t ORDER BY id`,
        [id]
      );
  await markRead(c, req.user.id);
  res.json({ messages: q.rows, me: req.user.id });
});

router.post("/:id/messages", sendLimiter, async (req, res) => {
  const id = Number(req.params.id);
  const c = await member(id, req.user.id);
  if (!c) return res.status(404).json({ error: "Диалог не найден" });
  const bl = await pool.query("SELECT is_blocked FROM users WHERE id = $1", [req.user.id]);
  if (bl.rows[0] && bl.rows[0].is_blocked) return res.status(403).json({ error: "Аккаунт заблокирован" });
  const body = String((req.body && req.body.body) || "").trim();
  const rawImg = req.body && req.body.image_url;
  const imageUrl = rawImg === undefined || rawImg === null || rawImg === "" ? null : rawImg;
  if (imageUrl !== null && !(typeof imageUrl === "string" && imageUrl.length <= 1000 && /^https?:\/\//i.test(imageUrl) && URL.canParse(imageUrl)))
    return res.status(422).json({ error: "Ссылка на изображение должна начинаться с http:// или https://" });
  if ((!body && !imageUrl) || body.length > 2000)
    return res.status(422).json({ error: "Сообщение от 1 до 2000 символов или изображение" });
  const q = await pool.query(
    "INSERT INTO messages (conversation_id, sender_id, body, image_url) VALUES ($1,$2,$3,$4) RETURNING id, sender_id, body, image_url, created_at",
    [id, req.user.id, body, imageUrl]
  );
  await pool.query("UPDATE conversations SET last_at = now() WHERE id = $1", [id]);
  realtime.push(c.a_id === req.user.id ? c.b_id : c.a_id, { type: "message", conversation_id: id, message: q.rows[0] });
  const to = c.a_id === req.user.id ? c.b_id : c.a_id;
  const dup = await pool.query(
    "SELECT 1 FROM notifications WHERE user_id = $1 AND category = 'messages' AND link = $2 AND is_read = false LIMIT 1",
    [to, "/chat/" + id]
  );
  if (!dup.rowCount) await notify(to, "messages", "Новое сообщение", (body || "Изображение").slice(0, 80), "/chat/" + id);
  res.status(201).json(q.rows[0]);
});

router.post("/:id/read", async (req, res) => {
  const c = await member(Number(req.params.id), req.user.id);
  if (!c) return res.status(404).json({ error: "Диалог не найден" });
  await markRead(c, req.user.id);
  res.json({ status: "ok" });
});

module.exports = router;
