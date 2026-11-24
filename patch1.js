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
edit("catalog.js", [
  ['where.push(cond.replace("?", "$" + params.length));', 'where.push(cond.split("?").join("$" + params.length));'],
  ['add("p.category_id = ?", Number(req.query.category_id))', 'add("(p.category_id = ? OR p.category_id IN (SELECT id FROM categories WHERE parent_id = ?))", Number(req.query.category_id))'],
  ['"SELECT id, name FROM categories ORDER BY id"', '"SELECT id, name, parent_id FROM categories ORDER BY id"'],
]);
edit("seller.js", [
  ['"SELECT id, name FROM categories ORDER BY id"', `"SELECT c.id, CASE WHEN p.name IS NULL THEN c.name ELSE p.name || ' / ' || c.name END AS name FROM categories c LEFT JOIN categories p ON p.id = c.parent_id ORDER BY name"`],
]);
