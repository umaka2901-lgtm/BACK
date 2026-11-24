const fs = require("fs");
const pool = require("./db");
pool.query(fs.readFileSync(process.argv[2], "utf8"))
  .then(() => { console.log("OK"); process.exit(); })
  .catch((e) => { console.error(e.message); process.exit(1); });
