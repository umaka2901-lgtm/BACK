const pool = require("./db");
const { sendPush } = require("./push");
const realtime = require("./realtime");

async function notify(userId, category, title, body, link) {
  try {
    const r = await pool.query(
      "INSERT INTO notifications (user_id, category, title, body, link) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at",
      [userId, category, title, body || null, link || null]
    );
    realtime.push(userId, {
      type: "notification",
      notification: {
        id: r.rows[0].id,
        category,
        title,
        body: body || null,
        link: link || null,
        is_read: false,
        created_at: r.rows[0].created_at,
      },
    });
    sendPush(userId, category, { title, body: body || "", link: link || "/" }).catch((e) =>
      console.error("push:", e.message)
    );
  } catch (e) {
    console.error("notify:", e.message);
  }
}

async function notifyFollowers(authorId, category, title, body, link) {
  try {
    const r = await pool.query(
      "INSERT INTO notifications (user_id, category, title, body, link) SELECT follower_id, $2, $3, $4, $5 FROM follows WHERE following_id = $1 RETURNING id, user_id, created_at",
      [authorId, category, title, body || null, link || null]
    );
    for (const row of r.rows) {
      realtime.push(row.user_id, {
        type: "notification",
        notification: {
          id: row.id,
          category,
          title,
          body: body || null,
          link: link || null,
          is_read: false,
          created_at: row.created_at,
        },
      });
      sendPush(row.user_id, category, { title, body: body || "", link: link || "/" }).catch((e) =>
        console.error("push:", e.message)
      );
    }
  } catch (e) {
    console.error("notifyFollowers:", e.message);
  }
}

module.exports = { notify, notifyFollowers };
