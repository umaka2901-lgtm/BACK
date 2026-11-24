const express = require("express");
const multer = require("multer");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { authenticate } = require("./middleware");

const router = express.Router();
const dir = path.join(__dirname, "uploads");
fs.mkdirSync(dir, { recursive: true });

const MAX_BYTES = 2 * 1024 * 1024;
const receive = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
}).single("file");

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Слишком много загрузок, подождите несколько минут" },
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function detect(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 12 && buf.subarray(0, 8).equals(PNG)) return "png";
  if (
    buf.length > 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  )
    return "webp";
  return null;
}

router.post("/", authenticate, limiter, (req, res) => {
  receive(req, res, async (err) => {
    if (err) {
      if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Файл больше 2 МБ" });
      return res.status(422).json({ error: "Не удалось принять файл" });
    }
    if (!req.file) return res.status(422).json({ error: "Нужен файл в поле file" });
    const ext = detect(req.file.buffer);
    if (!ext) return res.status(415).json({ error: "Допустимы только JPG, PNG и WebP" });
    const name = crypto.randomBytes(16).toString("hex") + "." + ext;
    try {
      await fs.promises.writeFile(path.join(dir, name), req.file.buffer, { flag: "wx" });
    } catch (e) {
      console.error(e.message);
      return res.status(500).json({ error: "Ошибка сервера" });
    }
    const base = (process.env.PUBLIC_URL || req.protocol + "://" + req.get("host")).replace(/\/$/, "");
    res.status(201).json({ url: base + "/uploads/" + name, size: req.file.size });
  });
});

module.exports = router;
