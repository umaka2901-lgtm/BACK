const express = require("express");
const { z } = require("zod");
const pool = require("./db");
const { authenticate } = require("./middleware");
const { notify } = require("./notify");

const router = express.Router();
const uid = (u) => u.id ?? u.sub;
const parseId = (v) => (/^\d+$/.test(v) ? Number(v) : null);

router.get("/feed", authenticate, async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT t.*, COALESCE(u.display_name, 'Пользователь #' || u.id) AS author_name
       FROM (
         SELECT 'product' AS type, p.id, p.name AS title, p.image_url AS image,
                p.seller_id AS author_id, p.created_at
         FROM products p JOIN follows f ON f.following_id = p.seller_id
         WHERE f.follower_id = $1 AND p.is_active AND p.is_approved
         UNION ALL
         SELECT 'place', pl.id, pl.title, NULL, pl.owner_id, pl.created_at
         FROM places pl JOIN follows f ON f.following_id = pl.owner_id
         WHERE f.follower_id = $1 AND pl.is_active AND pl.is_approved
       ) t JOIN users u ON u.id = t.author_id
       ORDER BY t.created_at DESC LIMIT 30`,
      [uid(req.user)]
    );
    res.json(q.rows);
  } catch (e) {
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

const profileSchema = z
  .object({
    display_name: z.string().trim().min(2).max(60),
    avatar_url: z.string().url().max(500),
    bio: z.string().max(1000),
    contact_phone: z.string().max(30),
    contact_email_public: z.boolean(),
    contact_phone_public: z.boolean(),
  })
  .partial();

router.patch("/me", authenticate, async (req, res) => {
  const p = profileSchema.safeParse(req.body || {});
  if (!p.success) return res.status(422).json({ error: "Неверные данные" });
  const keys = Object.keys(p.data);
  if (!keys.length) return res.status(422).json({ error: "Нечего менять" });
  try {
    const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(", ");
    const q = await pool.query(
      `UPDATE users SET ${sets} WHERE id = $${keys.length + 1}
       RETURNING id, display_name, avatar_url, bio, contact_phone,
                 contact_email_public, contact_phone_public`,
      [...keys.map((k) => p.data[k]), uid(req.user)]
    );
    res.json(q.rows[0]);
  } catch (e) {
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.get("/:id", async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Неверный id" });
  try {
    const u = (
      await pool.query(
        `SELECT id, role, display_name, avatar_url, bio, is_verified, created_at,
                CASE WHEN contact_email_public THEN email END AS email,
                CASE WHEN contact_phone_public THEN contact_phone END AS phone,
                (SELECT count(*) FROM follows WHERE following_id = users.id)::int AS followers,
                (SELECT count(*) FROM follows WHERE follower_id = users.id)::int AS following
         FROM users WHERE id = $1 AND COALESCE(is_blocked, false) = false`,
        [id]
      )
    ).rows[0];
    if (!u) return res.status(404).json({ error: "Профиль не найден" });
    const products = (
      await pool.query(
        "SELECT id, name, price, image_url FROM products WHERE seller_id=$1 AND is_active AND is_approved ORDER BY created_at DESC",
        [id]
      )
    ).rows;
    const places = (
      await pool.query(
        "SELECT id, title, kind, city FROM places WHERE owner_id=$1 AND is_active AND is_approved ORDER BY created_at DESC",
        [id]
      )
    ).rows;
    res.json({ ...u, products, places });
  } catch (e) {
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.post("/:id/follow", authenticate, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id || id === uid(req.user)) return res.status(400).json({ error: "Нельзя подписаться" });
  try {
    const ins = await pool.query(
      "INSERT INTO follows (follower_id, following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [uid(req.user), id]
    );
    if (ins.rowCount) await notify(id, "subscriptions", "Новый подписчик", "На вас подписался пользователь", "/profiles/" + uid(req.user));
    res.json({ status: "following" });
  } catch (e) {
    if (e.code === "23503") return res.status(404).json({ error: "Профиль не найден" });
    console.error(e.message);
    res.status(500).json({ error: "Ошибка сервера" });
  }
});

router.delete("/:id/follow", authenticate, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Неверный id" });
  await pool.query("DELETE FROM follows WHERE follower_id=$1 AND following_id=$2", [uid(req.user), id]);
  res.json({ status: "unfollowed" });
});

const list = (col, other) => async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: "Неверный id" });
  const q = await pool.query(
    `SELECT u.id, u.role, u.display_name, u.avatar_url, u.is_verified
     FROM follows f JOIN users u ON u.id = f.${other}
     WHERE f.${col} = $1 ORDER BY f.created_at DESC LIMIT 100`,
    [id]
  );
  res.json(q.rows);
};
router.get("/:id/followers", list("following_id", "follower_id"));
router.get("/:id/following", list("follower_id", "following_id"));

module.exports = router;
