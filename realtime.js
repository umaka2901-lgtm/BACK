const { WebSocketServer } = require("ws");
const jwt = require("jsonwebtoken");
const pool = require("./db");

const clients = new Map();

function push(userId, payload) {
  const set = clients.get(userId);
  if (!set) return;
  const data = JSON.stringify(payload);
  for (const ws of set) if (ws.readyState === 1) ws.send(data);
}

function disconnect(userId, code, reason) {
  const set = clients.get(userId);
  if (!set) return;
  for (const ws of [...set]) ws.close(code || 4003, reason || "forbidden");
}

function attach(server) {
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 });
  wss.on("connection", async (ws, req) => {
    ws.on("error", () => {});
    let user;
    try {
      const token = new URL(req.url, "http://x").searchParams.get("token");
      user = Number(jwt.verify(token, process.env.JWT_SECRET).sub);
    } catch {
      ws.close(4001, "unauthorized");
      return;
    }
    try {
      const q = await pool.query("SELECT COALESCE(is_blocked, false) AS blocked FROM users WHERE id = $1", [user]);
      if (!q.rows[0] || q.rows[0].blocked) {
        ws.close(4003, "forbidden");
        return;
      }
    } catch {
      ws.close(1011, "server error");
      return;
    }
    if (ws.readyState !== 1) return;
    if (!clients.has(user)) clients.set(user, new Set());
    const set = clients.get(user);
    if (set.size >= 5) {
      ws.close(4002, "too many connections");
      return;
    }
    set.add(ws);
    ws.isAlive = true;
    ws.on("pong", () => (ws.isAlive = true));
    ws.on("close", () => {
      set.delete(ws);
      if (!set.size && clients.get(user) === set) clients.delete(user);
    });
    ws.send(JSON.stringify({ type: "hello" }));
  });
  setInterval(() => {
    wss.clients.forEach((ws) => {
      if (!ws.isAlive) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);
}

module.exports = { attach, push, disconnect };
