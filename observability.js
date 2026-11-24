const crypto = require("crypto");

function write(level, msg, fields) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

const logger = {
  info: (msg, fields) => write("info", msg, fields),
  warn: (msg, fields) => write("warn", msg, fields),
  error: (msg, fields) => write("error", msg, fields),
};

function requestLog(req, res, next) {
  req.id = crypto.randomUUID();
  res.set("X-Request-Id", req.id);
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    if (req.path === "/health") return;
    const status = res.statusCode;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
    write(level, "request", {
      id: req.id,
      method: req.method,
      path: req.path,
      status,
      ms: Math.round(Number(process.hrtime.bigint() - start) / 1e6),
      user: req.user ? req.user.id : null,
    });
  });
  next();
}

function notFound(req, res) {
  res.status(404).json({ error: "Не найдено" });
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode;
  if (status && status >= 400 && status < 500) {
    return res.status(status).json({ error: status === 413 ? "Слишком большой запрос" : "Неверный запрос" });
  }
  if (err.code === "22P02" || err.code === "22003") return res.status(404).json({ error: "Не найдено" });
  logger.error("unhandled", {
    id: req.id,
    method: req.method,
    path: req.path,
    error: err.message,
    stack: err.stack,
  });
  res.status(500).json({ error: "Ошибка сервера", request_id: req.id });
}

process.on("unhandledRejection", (e) => {
  logger.error("unhandledRejection", { error: String((e && e.message) || e) });
});

process.on("uncaughtException", (e) => {
  logger.error("uncaughtException", { error: e.message, stack: e.stack });
  process.exit(1);
});

module.exports = { logger, requestLog, notFound, errorHandler };
