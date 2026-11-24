const express = require("express");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const pool = require("./db");
const { authenticate, requireRole } = require("./middleware");

const router = express.Router();
const admin = express.Router();
admin.use(authenticate, requireRole("admin"));

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Слишком много обращений, попробуйте позже" },
});

function who(req) {
  try {
    const h = req.headers.authorization || "";
    if (!h.startsWith("Bearer ")) return null;
    return Number(jwt.verify(h.slice(7), process.env.JWT_SECRET).sub);
  } catch {
    return null;
  }
}

router.post("/", limiter, async (req, res) => {
  const b = req.body || {};
  const message = String(b.message || "").trim();
  const name = b.name ? String(b.name).trim().slice(0, 80) : null;
  const email = b.email ? String(b.email).trim().slice(0, 120) : null;
  if (message.length < 5 || message.length > 2000)
    return res.status(422).json({ error: "Сообщение от 5 до 2000 символов" });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return res.status(422).json({ error: "Неверный email" });
  await pool.query("INSERT INTO feedback (user_id, name, email, message) VALUES ($1,$2,$3,$4)", [who(req), name, email, message]);
  res.status(201).json({ status: "sent" });
});

admin.get("/", async (req, res) => {
  const q = await pool.query("SELECT id, name, email, message, created_at FROM feedback WHERE status = 'new' ORDER BY id");
  res.json(q.rows);
});
admin.post("/:id/done", async (req, res) => {
  await pool.query("UPDATE feedback SET status = 'done' WHERE id = $1", [Number(req.params.id)]);
  res.json({ status: "done" });
});

module.exports = router;
module.exports.admin = admin;
