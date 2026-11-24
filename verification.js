const express = require("express");
const { z } = require("zod");
const pool = require("./db");
const { authenticate, requireRole } = require("./middleware");
const { notify } = require("./notify");

const router = express.Router();
const admin = express.Router();
router.use(authenticate);
admin.use(authenticate, requireRole("admin"));

const requestSchema = z.object({
  message: z.string().trim().min(10).max(1000),
  document_url: z
    .string()
    .max(1000)
    .refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), "Ссылка должна начинаться с http:// или https://")
    .nullish(),
});

router.post("/", async (req, res) => {
  const p = requestSchema.safeParse(req.body || {});
  if (!p.success) return res.status(422).json({ error: "Опишите себя или организацию (от 10 символов), ссылка на документ только http(s)" });
  try {
    const u = await pool.query("SELECT is_verified FROM users WHERE id = $1", [req.user.id]);
    if (u.rows[0] && u.rows[0].is_verified) return res.status(409).json({ error: "Профиль уже подтверждён" });
    const q = await pool.query(
      "INSERT INTO verification_requests (user_id, message, document_url) VALUES ($1,$2,$3) RETURNING id, status, created_at",
      [req.user.id, p.data.message, p.data.document_url || null]
    );
    res.status(201).json(q.rows[0]);
  } catch (e) {
    if (e.code === "23505") return res.status(409).json({ error: "Заявка уже на рассмотрении" });
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/me", async (req, res) => {
  const u = await pool.query("SELECT is_verified FROM users WHERE id = $1", [req.user.id]);
  const q = await pool.query(
    "SELECT id, status, admin_comment, created_at, reviewed_at FROM verification_requests WHERE user_id = $1 ORDER BY id DESC LIMIT 1",
    [req.user.id]
  );
  res.json({ is_verified: Boolean(u.rows[0] && u.rows[0].is_verified), last_request: q.rows[0] || null });
});

admin.get("/pending", async (req, res) => {
  const q = await pool.query(
    `SELECT v.id, v.user_id, v.message, v.document_url, v.is_paid, v.created_at,
            u.role, COALESCE(NULLIF(u.display_name, ''), u.email) AS name
     FROM verification_requests v JOIN users u ON u.id = v.user_id
     WHERE v.status = 'pending' ORDER BY v.is_paid DESC, v.id`
  );
  res.json(q.rows);
});

admin.patch("/:id/paid", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Заявка не найдена" });
  const r = await pool.query(
    "UPDATE verification_requests SET is_paid = true WHERE id = $1 AND status = 'pending'",
    [id]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Заявка не найдена или уже обработана" });
  res.json({ status: "marked_paid" });
});

admin.patch("/:id/approve", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Заявка не найдена" });
  const comment = String((req.body && req.body.comment) || "").trim().slice(0, 300);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(
      "UPDATE verification_requests SET status = 'approved', admin_comment = $2, reviewed_at = now(), reviewed_by = $3 WHERE id = $1 AND status = 'pending' RETURNING user_id",
      [id, comment || null, req.user.id]
    );
    if (!r.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Заявка не найдена или уже обработана" });
    }
    await client.query("UPDATE users SET is_verified = true WHERE id = $1", [r.rows[0].user_id]);
    await client.query("COMMIT");
    await notify(r.rows[0].user_id, "system", "Профиль подтверждён", comment || "Теперь рядом с вашим именем стоит галочка", "/profiles/" + r.rows[0].user_id);
    res.json({ status: "approved" });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  } finally {
    client.release();
  }
});

admin.patch("/:id/reject", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Заявка не найдена" });
  const comment = String((req.body && req.body.comment) || "").trim().slice(0, 300);
  const r = await pool.query(
    "UPDATE verification_requests SET status = 'rejected', admin_comment = $2, reviewed_at = now(), reviewed_by = $3 WHERE id = $1 AND status = 'pending' RETURNING user_id",
    [id, comment || null, req.user.id]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Заявка не найдена или уже обработана" });
  await notify(r.rows[0].user_id, "system", "Проверка профиля не пройдена", comment || "Вы можете подать заявку повторно", "/verification/me");
  res.json({ status: "rejected" });
});

module.exports = router;
module.exports.admin = admin;
