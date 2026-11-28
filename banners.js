const express = require("express");
const { z } = require("zod");
const pool = require("./db");
const { authenticate, requireRole } = require("./middleware");

const router = express.Router();
const admin = express.Router();
admin.use(authenticate, requireRole("admin"));

const url = z
  .string()
  .max(1000)
  .refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), "Ссылка должна начинаться с http:// или https://")
  .nullish();

const schema = z.object({
  title: z.string().trim().min(2).max(80),
  subtitle: z.string().trim().max(140).nullish(),
  image_url: url,
  link: url,
  is_active: z.boolean(),
  sort: z.number().int().min(-1000).max(100000),
});

router.get("/", async (req, res) => {
  const q = await pool.query(
    "SELECT id, title, subtitle, image_url, link FROM banners WHERE is_active ORDER BY sort, id"
  );
  res.json(q.rows);
});

admin.get("/", async (req, res) => {
  const q = await pool.query(
    "SELECT id, title, subtitle, image_url, link, is_active, sort FROM banners ORDER BY sort, id"
  );
  res.json(q.rows);
});

admin.post("/", async (req, res) => {
  const p = schema.omit({ is_active: true, sort: true }).safeParse(req.body || {});
  if (!p.success) return res.status(422).json({ error: "Название от 2 символов, ссылки только http(s)" });
  const d = p.data;
  const q = await pool.query(
    "INSERT INTO banners (title, subtitle, image_url, link, sort) VALUES ($1,$2,$3,$4,(SELECT COALESCE(MAX(sort), 0) + 1 FROM banners)) RETURNING id",
    [d.title, d.subtitle || null, d.image_url || null, d.link || null]
  );
  res.status(201).json(q.rows[0]);
});

admin.patch("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Баннер не найден" });
  const p = schema.partial().safeParse(req.body || {});
  const keys = p.success ? Object.keys(p.data) : [];
  if (!keys.length) return res.status(422).json({ error: "Неверные данные" });
  const sets = keys.map((k, i) => k + " = $" + (i + 1)).join(", ");
  const r = await pool.query(
    "UPDATE banners SET " + sets + " WHERE id = $" + (keys.length + 1),
    [...keys.map((k) => (p.data[k] === undefined ? null : p.data[k])), id]
  );
  if (!r.rowCount) return res.status(404).json({ error: "Баннер не найден" });
  res.json({ status: "updated" });
});

admin.delete("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Баннер не найден" });
  const r = await pool.query("DELETE FROM banners WHERE id = $1", [id]);
  if (!r.rowCount) return res.status(404).json({ error: "Баннер не найден" });
  res.json({ status: "deleted" });
});

module.exports = router;
module.exports.admin = admin;
