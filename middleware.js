const jwt = require("jsonwebtoken");
const pool = require("./db");

async function authenticate(req, res, next) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Нет токена" });
  let p;
  try {
    p = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: "Невалидный или просроченный токен" });
  }
  let u;
  try {
    const q = await pool.query(
      "SELECT role, COALESCE(is_blocked, false) AS is_blocked FROM users WHERE id = $1",
      [Number(p.sub)]
    );
    u = q.rows[0];
  } catch (e) {
    console.error(e.message);
    return res.status(500).json({ error: "Ошибка сервера" });
  }
  if (!u) return res.status(401).json({ error: "Пользователь не найден" });
  if (u.is_blocked) return res.status(403).json({ error: "Аккаунт заблокирован" });
  req.user = { id: Number(p.sub), role: u.role };
  next();
}

const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Недостаточно прав" });

module.exports = { authenticate, requireRole };
