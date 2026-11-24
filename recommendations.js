const express = require("express");
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const pool = require("./db");
const { authenticate } = require("./middleware");

const router = express.Router();

function optionalUserId(req) {
  try {
    const h = req.headers.authorization || "";
    if (!h.startsWith("Bearer ")) return 0;
    return Number(jwt.verify(h.slice(7), process.env.JWT_SECRET).sub) || 0;
  } catch {
    return 0;
  }
}

const fail = (res, e) => {
  console.error(e.message);
  res.status(500).json({ error: "Ошибка сервера" });
};

const FROM = `FROM products p JOIN brands b ON b.id = p.brand_id JOIN categories c ON c.id = p.category_id`;
const LIVE = `p.is_active = true AND p.is_approved = true`;
const COLS = `p.id, p.name, p.price, p.image_url, b.name AS brand, c.name AS category`;

const TASTE = `WITH liked AS (
    SELECT c.id FROM categories c
    WHERE c.id IN (SELECT category_id FROM user_interests WHERE user_id = $1)
       OR c.parent_id IN (SELECT category_id FROM user_interests WHERE user_id = $1)
  ),
  seen AS (
    SELECT DISTINCT p.category_id AS id FROM product_views v JOIN products p ON p.id = v.product_id
    WHERE v.user_id = $1 AND v.created_at > now() - interval '30 days'
  ),
  followed AS (SELECT following_id AS id FROM follows WHERE follower_id = $1)`;

const popular = async () =>
  (
    await pool.query(
      `SELECT * FROM (
         SELECT ${COLS},
           (SELECT count(*) FROM product_views v WHERE v.product_id = p.id AND v.created_at > now() - interval '30 days')::int AS views,
           (SELECT count(*) FROM conversations cv WHERE cv.product_id = p.id)::int AS chats
         ${FROM} WHERE ${LIVE}
       ) t ORDER BY t.views + 3 * t.chats DESC, t.id DESC LIMIT 12`
    )
  ).rows;

const recent = async () =>
  (
    await pool.query(
      `SELECT ${COLS} ${FROM} WHERE ${LIVE} ORDER BY p.created_at DESC, p.id DESC LIMIT 12`
    )
  ).rows;

const forYou = async (uid) =>
  (
    await pool.query(
      `${TASTE}
       SELECT ${COLS},
         (CASE WHEN p.category_id IN (SELECT id FROM liked) THEN 3 ELSE 0 END
        + CASE WHEN p.category_id IN (SELECT id FROM seen) THEN 2 ELSE 0 END
        + CASE WHEN p.seller_id IN (SELECT id FROM followed) THEN 4 ELSE 0 END
        + CASE WHEN p.created_at > now() - interval '14 days' THEN 1 ELSE 0 END
        + LEAST((SELECT count(*) FROM product_views v WHERE v.product_id = p.id AND v.created_at > now() - interval '30 days'), 10) / 10.0) AS score
       ${FROM}
       WHERE ${LIVE} AND p.seller_id <> $1
         AND p.id NOT IN (SELECT product_id FROM product_views WHERE user_id = $1)
       ORDER BY score DESC, p.created_at DESC LIMIT 12`,
      [uid]
    )
  ).rows;

const discover = async (uid) =>
  uid
    ? (
        await pool.query(
          `${TASTE}
           SELECT * FROM (
             SELECT ${COLS},
               (SELECT count(*) FROM product_views v WHERE v.product_id = p.id AND v.created_at > now() - interval '30 days')::int AS views
             ${FROM}
             WHERE ${LIVE} AND p.seller_id <> $1
               AND p.category_id NOT IN (SELECT id FROM liked)
               AND p.category_id NOT IN (SELECT id FROM seen)
           ) t ORDER BY t.views DESC, t.id DESC LIMIT 12`,
          [uid]
        )
      ).rows
    : (await pool.query(`SELECT ${COLS} ${FROM} WHERE ${LIVE} ORDER BY random() LIMIT 12`)).rows;

const sections = async (uid) =>
  (
    await pool.query(
      `${TASTE}
       SELECT * FROM (
         SELECT p.id, p.title, p.city, p.price_from, c.name AS category,
           (SELECT url FROM place_photos WHERE place_id = p.id ORDER BY sort, id LIMIT 1) AS cover,
           (SELECT ROUND(AVG(rating), 1) FROM place_reviews WHERE place_id = p.id) AS rating_avg,
           (SELECT COUNT(*) FROM place_reviews WHERE place_id = p.id)::int AS reviews_count,
           (CASE WHEN p.category_id IN (SELECT id FROM liked) THEN 3 ELSE 0 END
          + CASE WHEN p.owner_id IN (SELECT id FROM followed) THEN 4 ELSE 0 END) AS score
         FROM places p LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.is_active = true AND p.is_approved = true AND p.kind = 'section' AND p.owner_id <> $1
       ) t ORDER BY t.score DESC, t.rating_avg DESC NULLS LAST, t.id DESC LIMIT 12`,
      [uid]
    )
  ).rows;

const wrap = (fn) => async (req, res) => {
  try {
    res.json(await fn(optionalUserId(req)));
  } catch (e) {
    fail(res, e);
  }
};

router.get("/popular", wrap(() => popular()));
router.get("/recent", wrap(() => recent()));
router.get("/for-you", wrap((uid) => (uid ? forYou(uid) : popular())));
router.get("/discover", wrap((uid) => discover(uid)));
router.get("/sections", wrap((uid) => sections(uid)));

router.get(
  "/home",
  wrap(async (uid) => {
    const [forYouRows, popularRows, recentRows, discoverRows, sectionRows] = await Promise.all([
      uid ? forYou(uid) : popular(),
      popular(),
      recent(),
      discover(uid),
      sections(uid),
    ]);
    return {
      for_you: forYouRows,
      popular: popularRows,
      recent: recentRows,
      discover: discoverRows,
      sections: sectionRows,
    };
  })
);

router.get("/similar/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Товар не найден" });
  try {
    const t = await pool.query(
      `SELECT p.category_id, p.brand_id, p.price FROM products p WHERE p.id = $1 AND ${LIVE}`,
      [id]
    );
    if (!t.rows[0]) return res.status(404).json({ error: "Товар не найден" });
    const x = t.rows[0];
    const q = await pool.query(
      `SELECT ${COLS} ${FROM}
       WHERE ${LIVE} AND p.id <> $1 AND p.category_id = $2
       ORDER BY (p.brand_id = $3) DESC, abs(p.price - $4::numeric) ASC, p.id DESC LIMIT 8`,
      [id, x.category_id, x.brand_id, x.price]
    );
    res.json(q.rows);
  } catch (e) {
    fail(res, e);
  }
});

router.post("/view/:id", authenticate, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: "Товар не найден" });
  try {
    await pool.query(
      `INSERT INTO product_views (user_id, product_id)
       SELECT $1::int, p.id FROM products p WHERE p.id = $2 AND ${LIVE} AND p.seller_id <> $1
       ON CONFLICT DO NOTHING`,
      [req.user.id, id]
    );
    res.json({ status: "ok" });
  } catch (e) {
    fail(res, e);
  }
});

const interestsSchema = z.object({
  category_ids: z.array(z.number().int().positive()).max(30),
});

const readInterests = (uid) =>
  pool.query(
    "SELECT c.id, c.name FROM user_interests i JOIN categories c ON c.id = i.category_id WHERE i.user_id = $1 ORDER BY c.id",
    [uid]
  );

router.get("/interests", authenticate, async (req, res) => {
  try {
    res.json((await readInterests(req.user.id)).rows);
  } catch (e) {
    fail(res, e);
  }
});

router.put("/interests", authenticate, async (req, res) => {
  const p = interestsSchema.safeParse(req.body || {});
  if (!p.success) return res.status(422).json({ error: "Нужен массив category_ids (до 30 чисел)" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM user_interests WHERE user_id = $1", [req.user.id]);
    await client.query(
      "INSERT INTO user_interests (user_id, category_id) SELECT $1::int, id FROM categories WHERE id = ANY($2::int[])",
      [req.user.id, p.data.category_ids]
    );
    await client.query("COMMIT");
    res.json((await readInterests(req.user.id)).rows);
  } catch (e) {
    await client.query("ROLLBACK");
    fail(res, e);
  } finally {
    client.release();
  }
});

module.exports = router;
