const fs = require("fs");
function edit(file, pairs) {
  let s = fs.readFileSync(file, "utf8");
  for (const [a, b] of pairs) {
    if (!s.includes(a)) { console.log("НЕ НАЙДЕНО в " + file + ": " + a.slice(0, 60)); continue; }
    s = s.replace(a, () => b);
    console.log("ок: " + file);
  }
  fs.writeFileSync(file, s);
}
edit("chat.js", [
  ['const { authenticate } = require("./middleware");', 'const { authenticate } = require("./middleware");\nconst realtime = require("./realtime");'],
  ['router.post("/start", async (req, res) => {', `async function markRead(c, userId) {
  const r = await pool.query(
    "UPDATE messages SET read_at = now() WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL RETURNING id",
    [c.id, userId]
  );
  if (r.rowCount)
    realtime.push(c.a_id === userId ? c.b_id : c.a_id, { type: "read", conversation_id: c.id, upto: Math.max(...r.rows.map((x) => x.id)) });
}

router.post("/start", async (req, res) => {`],
  ['"SELECT id, sender_id, body, created_at FROM messages WHERE conversation_id = $1 AND id > $2 ORDER BY id LIMIT 100"', '"SELECT id, sender_id, body, created_at, read_at FROM messages WHERE conversation_id = $1 AND id > $2 ORDER BY id LIMIT 100"'],
  ['SELECT id, sender_id, body, created_at FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 50', 'SELECT id, sender_id, body, created_at, read_at FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 50'],
  [`  await pool.query(
    "UPDATE messages SET read_at = now() WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL",
    [id, req.user.id]
  );`, '  await markRead(c, req.user.id);'],
  ['  const body = String((req.body && req.body.body) || "").trim();', `  const bl = await pool.query("SELECT is_blocked FROM users WHERE id = $1", [req.user.id]);
  if (bl.rows[0] && bl.rows[0].is_blocked) return res.status(403).json({ error: "Аккаунт заблокирован" });
  const body = String((req.body && req.body.body) || "").trim();`],
  ['  res.status(201).json(q.rows[0]);', '  realtime.push(c.a_id === req.user.id ? c.b_id : c.a_id, { type: "message", conversation_id: id, message: q.rows[0] });\n  res.status(201).json(q.rows[0]);'],
  ['module.exports = router;', `router.post("/:id/read", async (req, res) => {
  const c = await member(Number(req.params.id), req.user.id);
  if (!c) return res.status(404).json({ error: "Диалог не найден" });
  await markRead(c, req.user.id);
  res.json({ status: "ok" });
});

module.exports = router;`],
]);
edit("places.js", [
  ['  photos: z.array(z.string().url().max(500)).max(8).default([]),', `  gis_url: z.string().trim().max(300).nullish()
    .refine((v) => !v || /^https:\\/\\/(www\\.)?(2gis\\.[a-z]+|go\\.2gis\\.com)\\//.test(v), "Ссылка должна вести на 2ГИС"),
  photos: z.array(z.string().url().max(500)).max(8).default([]),`],
  ['    await client.query("COMMIT");\n    res.status(201).json({ id, is_approved: approved });', '    if (d.gis_url) await client.query("UPDATE places SET gis_url = $1 WHERE id = $2", [d.gis_url, id]);\n    await client.query("COMMIT");\n    res.status(201).json({ id, is_approved: approved });'],
]);
edit("auth.js", [
  ['    res.json(await issueTokens(client, u));', '    if (u.is_blocked) return res.status(403).json({ error: "Аккаунт заблокирован" });\n    res.json(await issueTokens(client, u));'],
  ['"SELECT id, email, role, password_hash FROM users WHERE email = $1"', '"SELECT id, email, role, password_hash, is_blocked FROM users WHERE email = $1"'],
]);
edit("index.js", [
  ['app.listen(process.env.PORT || 3000,', 'const server = app.listen(process.env.PORT || 3000,'],
  ['app.use("/seller", require("./seller"));', 'app.use("/reports", require("./reports"));\napp.use("/admin/reports", require("./reports").admin);\napp.use("/seller", require("./seller"));'],
]);
fs.appendFileSync("index.js", '\nrequire("./realtime").attach(server);\n');
