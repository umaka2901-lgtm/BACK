require("dotenv").config();
const { requestLog, notFound, errorHandler } = require("./observability");
const helmet = require("helmet");
const cors = require("cors");
const { general, authLimiter } = require("./security");
const express = require("express");
const pool = require("./db");
const { authenticate, requireRole } = require("./middleware");

const app = express();
app.use(requestLog);
app.use(express.json());
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(
  "/uploads",
  (req, res, next) => {
    res.set("Cross-Origin-Resource-Policy", "cross-origin");
    next();
  },
  express.static(require("path").join(__dirname, "uploads"), { index: false, dotfiles: "deny" })
);
app.use(general);
app.use("/auth", authLimiter);
app.use(express.static("public"));

app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch (e) {
    console.error(e.message);
    res.status(500).json({ status: "db error" });
  }
});

const { validate, credentials, cartAdd } = require("./validate");
app.post("/auth/register", validate(credentials));
app.post("/auth/login", validate(credentials));
app.post("/cart/items", validate(cartAdd));
app.use("/auth", require("./auth"));
app.get("/me", authenticate, (req, res) => res.json(req.user));
app.get("/admin/ping", authenticate, requireRole("admin"), (req, res) =>
  res.json({ status: "admin ok" })
);

app.use("/", require("./catalog"));
app.use("/cart", require("./cart"));
app.use("/orders", require("./orders"));
const { validate: v2, sellerProduct } = require("./validate");
app.post("/seller/products", authenticate, requireRole("seller", "admin"), v2(sellerProduct));
app.use("/places", require("./places"));
app.use("/admin/places", require("./places").admin);
app.use("/profiles", require("./profiles"));
app.use("/notifications", require("./notifications"));
app.use("/verification", require("./verification"));
app.use("/admin/verification", require("./verification").admin);
app.use("/recommendations", require("./recommendations"));
app.use("/upload", require("./upload"));
app.use("/banners", require("./banners"));
app.use("/admin/banners", require("./banners").admin);
app.use("/chat", require("./chat"));
app.use("/reports", require("./reports"));
app.use("/admin/reports", require("./reports").admin);
app.use("/feedback", require("./feedback"));
app.use("/admin/feedback", require("./feedback").admin);
app.use("/seller", require("./seller"));
app.use("/admin", require("./admin"));
app.use(require("./docs"));
app.use(notFound);
app.use(errorHandler);
const server = app.listen(process.env.PORT || 3000, () => console.log("Server on http://localhost:3000"));

require("./realtime").attach(server);

require("./push").startWorker();
