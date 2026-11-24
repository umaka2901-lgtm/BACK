const fs = require("fs");
function edit(file, pairs) {
  let s = fs.readFileSync(file, "utf8");
  for (const [a, b] of pairs) {
    if (!s.includes(a)) { console.log("НЕ НАЙДЕНО в " + file + ": " + a.slice(0, 50)); continue; }
    s = s.replace(a, () => b);
    console.log("ок: " + file);
  }
  fs.writeFileSync(file, s);
}
edit("auth.js", [['const r = role === "seller" ? "seller" : "buyer";', 'const r = ["seller", "trainer"].includes(role) ? role : "buyer";']]);
edit("validate.js", [['z.enum(["buyer", "seller"])', 'z.enum(["buyer", "seller", "trainer"])']]);
edit("places.js", [['router.post("/", authenticate, requireRole("seller", "admin")', 'router.post("/", authenticate, requireRole("seller", "trainer", "admin")']]);
