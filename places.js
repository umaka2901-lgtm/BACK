const express = require("express");
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const pool = require("./db");
const { authenticate, requireRole } = require("./middleware");
const { notify, notifyFollowers } = require("./notify");

const router = express.Router();
const admin = express.Router();
admin.use(authenticate, requireRole("admin"));

const hoursSchema = z
  .record(z.string(), z.string().regex(/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/, "Часы в виде 09:00-21:00"))
  .refine((o) => Object.keys(o).every((k) => /^[1-7]$/.test(k)), "Дни недели от 1 до 7")
  .default({});

const placeSchema = z.object({
  kind: z.enum(["section", "service"]),
  title: z.string().trim().min(2).max(150),
  category_id: z.number().int().positive(),
  description: z.string().max(4000).nullish(),
  phone: z.string().trim().max(40).nullish(),
  website: z.string().trim().max(200).nullish(),
  city: z.string().trim().min(2).max(80),
  address: z.string().trim().min(3).max(200),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  price_from: z.number().min(0).max(1000000).nullish(),
  price_note: z.string().max(100).nullish(),
  age_min: z.number().int().min(0).max(120).nullish(),
  age_max: z.number().int().min(0).max(120).nullish(),
  hours: hoursSchema,
  gis_url: z.string().trim().max(300).nullish()
    .refine((v) => !v || /^https:\/\/(www\.)?(2gis\.[a-z]+|go\.2gis\.com)\//.test(v), "Ссылка должна вести на 2ГИС"),
  photos: z.array(z.string().url().max(500)).max(8).default([]),
});
const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  text: z.string().trim().max(1000).nullish(),
});

function who(req) {
  try {
    const h = req.headers.authorization || "";
    if (!h.startsWith("Bearer ")) return null;
    const p = jwt.verify(h.slice(7), process.env.JWT_SECRET);
    return { id: Number(p.sub), role: p.role };
  } catch {
    return null;
  }
}
const errText = (r) => r.error.issues.map((i) => (i.path.join(".") ? i.path.join(".") + ": " : "") + i.message).join("; ");

const LIST = `SELECT p.id, p.kind, p.title, p.city, p.address, p.price_from, p.price_note, p.hours,
  c.name AS category,
  (SELECT url FROM place_photos WHERE place_id = p.id ORDER BY sort, id LIMIT 1) AS cover,
  (SELECT ROUND(AVG(rating), 1) FROM place_reviews WHERE place_id = p.id) AS rating_avg,
  (SELECT COUNT(*) FROM place_reviews WHERE place_id = p.id)::int AS reviews_count
  FROM places p LEFT JOIN categories c ON c.id = p.category_id`;

router.get("/", async (req, res) => {
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 12, 1), 50);
  const where = ["p.is_active = true", "p.is_approved = true"];
  const params = [];
  const add = (c, v) => { params.push(v); where.push(c.split("?").join("$" + params.length)); };
  if (req.query.q) add("(p.title ILIKE ? OR p.address ILIKE ?)", "%" + req.query.q + "%");
  if (["section", "service"].includes(req.query.kind)) add("p.kind = ?", req.query.kind);
  const cid = parseInt(req.query.category_id);
  if (cid) add("(p.category_id = ? OR p.category_id IN (SELECT id FROM categories WHERE parent_id = ?))", cid);
  if (req.query.city) add("p.city ILIKE ?", "%" + req.query.city + "%");
  const order = { rating: "rating_avg DESC NULLS LAST", price: "p.price_from ASC NULLS LAST" }[req.query.sort] || "p.id DESC";
  const w = where.join(" AND ");
  try {
    const total = Number((await pool.query(`SELECT COUNT(*) FROM places p WHERE ${w}`, params)).rows[0].count);
    const rows = await pool.query(
      `${LIST} WHERE ${w} ORDER BY ${order} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    );
    res.json({ items: rows.rows, page, limit, total, totalPages: Math.ceil(total / limit) });
  } catch (e) {
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/mine", authenticate, async (req, res) => {
  const q = await pool.query(
    "SELECT id, title, kind, city, address, is_approved FROM places WHERE owner_id = $1 AND is_active = true ORDER BY id DESC",
    [req.user.id]
  );
  res.json(q.rows);
});

router.get("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Не найдено" });
  const u = who(req);
  const q = await pool.query(
    `SELECT p.*, c.name AS category,
       (SELECT COALESCE(json_agg(url ORDER BY sort, id), '[]'::json) FROM place_photos WHERE place_id = p.id) AS photos,
       (SELECT ROUND(AVG(rating), 1) FROM place_reviews WHERE place_id = p.id) AS rating_avg,
       (SELECT COUNT(*) FROM place_reviews WHERE place_id = p.id)::int AS reviews_count
     FROM places p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = $1 AND p.is_active = true AND (p.is_approved = true OR p.owner_id = $2 OR $3 = 'admin')`,
    [id, u ? u.id : 0, u ? u.role : ""]
  );
  if (!q.rows[0]) return res.status(404).json({ error: "Не найдено" });
  const row = q.rows[0];
  delete row.owner_id;
  res.json(row);
});

router.get("/:id/reviews", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.json([]);
  const q = await pool.query(
    `SELECT r.rating, r.text, r.created_at, left(split_part(u.email, '@', 1), 2) || '***' AS author
     FROM place_reviews r JOIN users u ON u.id = r.user_id
     WHERE r.place_id = $1 ORDER BY r.id DESC LIMIT 50`,
    [id]
  );
  res.json(q.rows);
});

router.post("/:id/reviews", authenticate, async (req, res) => {
  const id = Number(req.params.id);
  const r = reviewSchema.safeParse(req.body || {});
  if (!r.success) return res.status(422).json({ error: errText(r) });
  const pl = await pool.query("SELECT owner_id FROM places WHERE id = $1 AND is_active = true AND is_approved = true", [id]);
  if (!pl.rows[0]) return res.status(404).json({ error: "Не найдено" });
  if (pl.rows[0].owner_id === req.user.id) return res.status(403).json({ error: "Нельзя оценивать свою секцию" });
  await pool.query(
    `INSERT INTO place_reviews (place_id, user_id, rating, text) VALUES ($1,$2,$3,$4)
     ON CONFLICT (place_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, text = EXCLUDED.text, created_at = now()`,
    [id, req.user.id, r.data.rating, r.data.text || null]
  );
  res.json({ status: "saved" });
});

router.post("/", authenticate, requireRole("seller", "trainer", "club", "admin"), async (req, res) => {
  const r = placeSchema.safeParse(req.body || {});
  if (!r.success) return res.status(422).json({ error: errText(r) });
  const d = r.data;
  const approved = req.user.role === "admin";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const p = await client.query(
      `INSERT INTO places (owner_id, kind, category_id, title, description, phone, website, city, address,
         lat, lng, hours, price_from, price_note, age_min, age_max, is_approved)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17) RETURNING id`,
      [req.user.id, d.kind, d.category_id, d.title, d.description || null, d.phone || null, d.website || null,
       d.city, d.address, d.lat ?? null, d.lng ?? null, JSON.stringify(d.hours), d.price_from ?? null,
       d.price_note || null, d.age_min ?? null, d.age_max ?? null, approved]
    );
    const id = p.rows[0].id;
    for (let i = 0; i < d.photos.length; i++)
      await client.query("INSERT INTO place_photos (place_id, url, sort) VALUES ($1,$2,$3)", [id, d.photos[i], i]);
    if (d.gis_url) await client.query("UPDATE places SET gis_url = $1 WHERE id = $2", [d.gis_url, id]);
    await client.query("COMMIT");
    res.status(201).json({ id, is_approved: approved });
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23503") return res.status(422).json({ error: "Категория не найдена" });
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  } finally {
    client.release();
  }
});

router.delete("/:id", authenticate, async (req, res) => {
  const r = await pool.query(
    "UPDATE places SET is_active = false WHERE id = $1 AND is_active = true AND (owner_id = $2 OR $3 = 'admin')",
    [Number(req.params.id), req.user.id, req.user.role]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Не найдено" });
  res.json({ status: "hidden" });
});

admin.get("/pending", async (req, res) => {
  const q = await pool.query(
    "SELECT id, title, kind, city, address FROM places WHERE is_approved = false AND is_active = true ORDER BY id"
  );
  res.json(q.rows);
});
admin.patch("/:id/approve", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Не найдено" });
  const r = await pool.query(
    "UPDATE places SET is_approved = true WHERE id = $1 AND is_approved = false AND is_active = true RETURNING owner_id, title",
    [id]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Не найдено или уже одобрено" });
  const p = r.rows[0];
  await notify(p.owner_id, "system", "Объявление одобрено", p.title, "/places/" + id);
  await notifyFollowers(p.owner_id, "subscriptions", "Новая секция или услуга", p.title, "/places/" + id);
  res.json({ status: "approved" });
});

admin.patch("/:id/reject", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Не найдено" });
  const reason = String((req.body && req.body.reason) || "").trim().slice(0, 200);
  const r = await pool.query(
    "UPDATE places SET is_active = false WHERE id = $1 AND is_approved = false AND is_active = true RETURNING owner_id, title",
    [id]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Не найдено или уже обработано" });
  const p = r.rows[0];
  await notify(p.owner_id, "system", "Объявление отклонено", p.title + (reason ? ": " + reason : ""), "/places/mine");
  res.json({ status: "rejected" });
});

module.exports = router;
module.exports.admin = admin;
