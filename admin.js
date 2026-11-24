const express = require("express");
const pool = require("./db");
const { z } = require("zod");
const { authenticate, requireRole } = require("./middleware");
const { notify, notifyFollowers } = require("./notify");
const { sendPush } = require("./push");
const realtime = require("./realtime");
const router = express.Router();
router.use(authenticate, requireRole("admin"));

router.get("/products/pending", async (req, res) => {
  const q = await pool.query(
    "SELECT id, seller_id, name, price FROM products WHERE is_approved = false AND is_active = true ORDER BY id"
  );
  res.json(q.rows);
});

router.patch("/products/:id/approve", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Товар не найден" });
  const r = await pool.query(
    "UPDATE products SET is_approved = true WHERE id = $1 AND is_approved = false AND is_active = true RETURNING seller_id, name",
    [id]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Товар не найден или уже одобрен" });
  const p = r.rows[0];
  await notify(p.seller_id, "system", "Объявление одобрено", p.name, "/products/" + id);
  await notifyFollowers(p.seller_id, "subscriptions", "Новый товар", p.name, "/products/" + id);
  res.json({ status: "approved" });
});

router.patch("/products/:id/reject", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Товар не найден" });
  const reason = String((req.body && req.body.reason) || "").trim().slice(0, 200);
  const r = await pool.query(
    "UPDATE products SET is_active = false WHERE id = $1 AND is_approved = false AND is_active = true RETURNING seller_id, name",
    [id]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Товар не найден или уже обработан" });
  const p = r.rows[0];
  await notify(p.seller_id, "system", "Объявление отклонено", p.name + (reason ? ": " + reason : ""), "/seller/products");
  res.json({ status: "rejected" });
});

const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  parent_id: z.number().int().positive().nullable().optional(),
});

async function checkParent(parentId, selfId) {
  if (parentId === null) return null;
  if (parentId === selfId) return "Категория не может быть родителем самой себя";
  const par = await pool.query("SELECT parent_id FROM categories WHERE id = $1", [parentId]);
  if (!par.rows[0]) return "Родительская категория не найдена";
  if (par.rows[0].parent_id !== null) return "Допустимо только два уровня категорий";
  return null;
}

router.post("/categories", async (req, res) => {
  const p = categorySchema.safeParse(req.body || {});
  if (!p.success) return res.status(422).json({ error: "Название от 2 до 80 символов" });
  const parentId = p.data.parent_id ?? null;
  const bad = await checkParent(parentId, null);
  if (bad) return res.status(422).json({ error: bad });
  const dup = await pool.query(
    "SELECT 1 FROM categories WHERE lower(name) = lower($1) AND parent_id IS NOT DISTINCT FROM $2::int",
    [p.data.name, parentId]
  );
  if (dup.rowCount) return res.status(409).json({ error: "Такая категория уже есть" });
  const q = await pool.query(
    "INSERT INTO categories (name, parent_id) VALUES ($1, $2) RETURNING id, name, parent_id",
    [p.data.name, parentId]
  );
  res.status(201).json(q.rows[0]);
});

router.patch("/categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Категория не найдена" });
  const p = categorySchema.partial().safeParse(req.body || {});
  if (!p.success || (p.data.name === undefined && p.data.parent_id === undefined))
    return res.status(422).json({ error: "Неверные данные" });
  const cur = await pool.query("SELECT name, parent_id FROM categories WHERE id = $1", [id]);
  if (!cur.rows[0]) return res.status(404).json({ error: "Категория не найдена" });
  const name = p.data.name ?? cur.rows[0].name;
  const parentId = p.data.parent_id === undefined ? cur.rows[0].parent_id : p.data.parent_id;
  if (parentId !== null) {
    const kids = await pool.query("SELECT 1 FROM categories WHERE parent_id = $1 LIMIT 1", [id]);
    if (kids.rowCount) return res.status(422).json({ error: "У категории есть подкатегории, её нельзя вложить" });
  }
  const bad = await checkParent(parentId, id);
  if (bad) return res.status(422).json({ error: bad });
  const dup = await pool.query(
    "SELECT 1 FROM categories WHERE lower(name) = lower($1) AND parent_id IS NOT DISTINCT FROM $2::int AND id <> $3",
    [name, parentId, id]
  );
  if (dup.rowCount) return res.status(409).json({ error: "Такая категория уже есть" });
  const q = await pool.query(
    "UPDATE categories SET name = $1, parent_id = $2 WHERE id = $3 RETURNING id, name, parent_id",
    [name, parentId, id]
  );
  res.json(q.rows[0]);
});

router.delete("/categories/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Категория не найдена" });
  const used = await pool.query(
    `SELECT
       (SELECT count(*) FROM categories WHERE parent_id = $1)::int AS kids,
       (SELECT count(*) FROM products WHERE category_id = $1)::int AS products,
       (SELECT count(*) FROM places WHERE category_id = $1)::int AS places`,
    [id]
  );
  const u = used.rows[0];
  if (u.kids || u.products || u.places)
    return res.status(409).json({ error: "Категория используется", ...u });
  const r = await pool.query("DELETE FROM categories WHERE id = $1", [id]);
  if (!r.rowCount) return res.status(404).json({ error: "Категория не найдена" });
  res.json({ status: "deleted" });
});

const fail = (res, e) => {
  console.error(e.message);
  res.status(500).json({ error: "Ошибка сервера" });
};

router.get("/stats", async (req, res) => {
  try {
    const one = async (sql) => (await pool.query(sql)).rows;
    const [users, products, places, activity, verification, reports] = await Promise.all([
      one("SELECT role, count(*)::int AS n FROM users GROUP BY role ORDER BY role"),
      one("SELECT count(*) FILTER (WHERE is_active AND is_approved)::int AS active, count(*) FILTER (WHERE is_active AND NOT is_approved)::int AS pending FROM products"),
      one("SELECT count(*) FILTER (WHERE is_active AND is_approved)::int AS active, count(*) FILTER (WHERE is_active AND NOT is_approved)::int AS pending FROM places"),
      one("SELECT (SELECT count(*) FROM users WHERE created_at > now() - interval '7 days')::int AS new_users_7d, (SELECT count(*) FROM messages WHERE created_at > now() - interval '7 days')::int AS messages_7d, (SELECT count(*) FROM conversations)::int AS conversations, (SELECT count(*) FROM follows)::int AS follows, (SELECT count(*) FROM users WHERE is_blocked)::int AS blocked"),
      one("SELECT count(*)::int AS pending FROM verification_requests WHERE status = 'pending'"),
      one("SELECT status, count(*)::int AS n FROM reports GROUP BY status ORDER BY status"),
    ]);
    res.json({
      users_by_role: users,
      products: products[0],
      places: places[0],
      activity: activity[0],
      verification_pending: verification[0].pending,
      reports_by_status: reports,
    });
  } catch (e) {
    fail(res, e);
  }
});

router.get("/users", async (req, res) => {
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);
  const where = [];
  const params = [];
  if (req.query.q) {
    params.push("%" + req.query.q + "%");
    where.push("(u.email ILIKE $" + params.length + " OR u.display_name ILIKE $" + params.length + ")");
  }
  if (["buyer", "seller", "trainer", "club", "admin"].includes(req.query.role)) {
    params.push(req.query.role);
    where.push("u.role = $" + params.length);
  }
  if (req.query.blocked === "1") where.push("u.is_blocked = true");
  const w = where.length ? "WHERE " + where.join(" AND ") : "";
  try {
    const total = Number((await pool.query("SELECT count(*) FROM users u " + w, params)).rows[0].count);
    const rows = await pool.query(
      "SELECT u.id, u.email, u.role, u.display_name, u.is_verified, COALESCE(u.is_blocked, false) AS is_blocked, u.created_at FROM users u " +
        w +
        " ORDER BY u.id DESC LIMIT $" + (params.length + 1) + " OFFSET $" + (params.length + 2),
      [...params, limit, (page - 1) * limit]
    );
    res.json({ items: rows.rows, page, limit, total, totalPages: Math.ceil(total / limit) });
  } catch (e) {
    fail(res, e);
  }
});

router.patch("/users/:id/block", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Пользователь не найден" });
  if (id === req.user.id) return res.status(422).json({ error: "Нельзя заблокировать себя" });
  const hide = Boolean(req.body && req.body.hide_content === true);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(
      "UPDATE users SET is_blocked = true WHERE id = $1 AND role <> 'admin' AND COALESCE(is_blocked, false) = false RETURNING id",
      [id]
    );
    if (!r.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Пользователь не найден, уже заблокирован или является администратором" });
    }
    await client.query("UPDATE refresh_tokens SET revoked = true WHERE user_id = $1", [id]);
    if (hide) {
      await client.query("UPDATE products SET is_active = false WHERE seller_id = $1", [id]);
      await client.query("UPDATE places SET is_active = false WHERE owner_id = $1", [id]);
    }
    await client.query("COMMIT");
    realtime.disconnect(id);
    res.json({ status: "blocked", content_hidden: hide });
  } catch (e) {
    await client.query("ROLLBACK");
    fail(res, e);
  } finally {
    client.release();
  }
});

router.patch("/users/:id/unblock", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Пользователь не найден" });
  try {
    const r = await pool.query("UPDATE users SET is_blocked = false WHERE id = $1 AND is_blocked = true", [id]);
    if (!r.rowCount) return res.status(404).json({ error: "Пользователь не найден или не заблокирован" });
    res.json({ status: "unblocked" });
  } catch (e) {
    fail(res, e);
  }
});

router.delete("/products/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Товар не найден" });
  const reason = String((req.body && req.body.reason) || "").trim().slice(0, 200);
  try {
    const r = await pool.query(
      "UPDATE products SET is_active = false WHERE id = $1 AND is_active = true RETURNING seller_id, name",
      [id]
    );
    if (!r.rowCount) return res.status(404).json({ error: "Товар не найден" });
    const p = r.rows[0];
    await notify(p.seller_id, "system", "Объявление удалено модератором", p.name + (reason ? ": " + reason : ""), "/seller/products");
    res.json({ status: "deleted" });
  } catch (e) {
    fail(res, e);
  }
});

const broadcastSchema = z
  .object({
    title: z.string().trim().min(2).max(100),
    body: z.string().trim().max(300).optional(),
    link: z.string().trim().max(200).regex(/^\/[^\s]*$/, "Ссылка должна быть внутренней и начинаться с /").optional(),
    role: z.enum(["buyer", "seller", "trainer", "club"]).optional(),
    user_ids: z.array(z.number().int().positive()).min(1).max(1000).optional(),
    all: z.literal(true).optional(),
  })
  .refine(
    (o) => [o.role, o.user_ids, o.all].filter((v) => v !== undefined).length === 1,
    "Укажите ровно одну аудиторию: role, user_ids или all"
  );

router.post("/broadcast", async (req, res) => {
  const p = broadcastSchema.safeParse(req.body || {});
  if (!p.success) return res.status(422).json({ error: p.error.issues.map((i) => i.message).join("; ") });
  const d = p.data;
  const params = [d.title, d.body || null, d.link || null];
  let cond = "true";
  if (d.role) {
    params.push(d.role);
    cond = "role = $4";
  } else if (d.user_ids) {
    params.push(d.user_ids);
    cond = "id = ANY($4::int[])";
  }
  try {
    const r = await pool.query(
      "INSERT INTO notifications (user_id, category, title, body, link) SELECT id, 'system', $1, $2, $3 FROM users WHERE COALESCE(is_blocked, false) = false AND " +
        cond +
        " RETURNING user_id",
      params
    );
    for (const row of r.rows)
      sendPush(row.user_id, "system", { title: d.title, body: d.body || "", link: d.link || "/" }).catch((e) =>
        console.error("push:", e.message)
      );
    res.json({ sent: r.rowCount });
  } catch (e) {
    fail(res, e);
  }
});

module.exports = router;
