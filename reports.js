const express = require("express");
const pool = require("./db");
const { authenticate, requireRole } = require("./middleware");
const realtime = require("./realtime");

const router = express.Router();
router.use(authenticate);
const admin = express.Router();
admin.use(authenticate, requireRole("admin"));

const REASONS = ["spam", "fraud", "abuse", "inappropriate", "other"];

router.post("/", async (req, res) => {
  const { target_type: t, target_id, reason, details } = req.body || {};
  const id = Number(target_id);
  if (!["place", "product", "conversation", "user"].includes(t) || !Number.isInteger(id) || !REASONS.includes(reason))
    return res.status(422).json({ error: "Неверные данные жалобы" });
  let q;
  if (t === "place") q = await pool.query("SELECT 1 FROM places WHERE id = $1", [id]);
  else if (t === "product") q = await pool.query("SELECT 1 FROM products WHERE id = $1", [id]);
  else if (t === "user") q = await pool.query("SELECT 1 FROM users WHERE id = $1 AND id <> $2", [id, req.user.id]);
  else q = await pool.query("SELECT 1 FROM conversations WHERE id = $1 AND (a_id = $2 OR b_id = $2)", [id, req.user.id]);
  if (!q.rowCount) return res.status(404).json({ error: "Не найдено" });
  const dup = await pool.query(
    "SELECT 1 FROM reports WHERE reporter_id = $1 AND target_type = $2 AND target_id = $3 AND status = 'new'",
    [req.user.id, t, id]
  );
  if (dup.rowCount) return res.status(409).json({ error: "Вы уже отправили жалобу, мы её рассмотрим" });
  await pool.query(
    "INSERT INTO reports (reporter_id, target_type, target_id, reason, details) VALUES ($1,$2,$3,$4,$5)",
    [req.user.id, t, id, reason, details ? String(details).slice(0, 500) : null]
  );
  res.status(201).json({ status: "sent" });
});

const REPORT_SQL = `SELECT r.id, r.target_type, r.target_id, r.reason, r.details, r.created_at,
    left(split_part(u.email, '@', 1), 2) || '***' AS reporter,
    CASE r.target_type WHEN 'place' THEN pl.title WHEN 'product' THEN pr.name WHEN 'user' THEN COALESCE(NULLIF(ou.display_name, ''), left(split_part(ou.email, '@', 1), 2) || '***') ELSE 'Диалог №' || r.target_id END AS title,
    CASE r.target_type WHEN 'place' THEN pl.owner_id WHEN 'product' THEN pr.seller_id WHEN 'user' THEN r.target_id
      ELSE CASE WHEN cv.a_id = r.reporter_id THEN cv.b_id ELSE cv.a_id END END AS offender_id
  FROM reports r
  JOIN users u ON u.id = r.reporter_id
  LEFT JOIN places pl ON r.target_type = 'place' AND pl.id = r.target_id
  LEFT JOIN products pr ON r.target_type = 'product' AND pr.id = r.target_id
  LEFT JOIN conversations cv ON r.target_type = 'conversation' AND cv.id = r.target_id
  LEFT JOIN users ou ON r.target_type = 'user' AND ou.id = r.target_id
  WHERE r.status = 'new'`;

admin.get("/", async (req, res) => {
  const q = await pool.query(REPORT_SQL + " ORDER BY r.id");
  res.json(q.rows);
});

admin.get("/:id/messages", async (req, res) => {
  const q = await pool.query(
    `SELECT m.id, left(split_part(u.email, '@', 1), 2) || '***' AS author, m.body, m.created_at
     FROM messages m JOIN users u ON u.id = m.sender_id
     WHERE m.conversation_id = (SELECT target_id FROM reports WHERE id = $1 AND target_type = 'conversation')
     ORDER BY m.id DESC LIMIT 30`,
    [Number(req.params.id)]
  );
  res.json(q.rows);
});

admin.post("/:id/resolve", async (req, res) => {
  const id = Number(req.params.id);
  const action = (req.body || {}).action;
  if (!["dismiss", "hide", "block"].includes(action)) return res.status(422).json({ error: "Неверное действие" });
  const q = await pool.query(REPORT_SQL + " AND r.id = $1", [id]);
  const r = q.rows[0];
  if (!r) return res.status(404).json({ error: "Жалоба не найдена" });
  if (action === "hide") {
    if (r.target_type === "place") await pool.query("UPDATE places SET is_active = false WHERE id = $1", [r.target_id]);
    else if (r.target_type === "product") await pool.query("UPDATE products SET is_active = false WHERE id = $1", [r.target_id]);
    else return res.status(422).json({ error: "Для диалога и пользователя используйте блокировку автора" });
  }
  if (action === "block") {
    if (!r.offender_id) return res.status(404).json({ error: "Автор не найден" });
    const bl = await pool.query("UPDATE users SET is_blocked = true WHERE id = $1 AND role <> 'admin' RETURNING id", [r.offender_id]);
    await pool.query("UPDATE refresh_tokens SET revoked = true WHERE user_id = $1", [r.offender_id]);
    if (bl.rowCount) realtime.disconnect(r.offender_id);
  }
  await pool.query("UPDATE reports SET status = 'resolved' WHERE id = $1", [id]);
  res.json({ status: "resolved" });
});

module.exports = router;
module.exports.admin = admin;
