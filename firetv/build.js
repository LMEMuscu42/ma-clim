// Construit « Ma télé.js » (le script à mettre dans Scriptable) à partir de l'interface et du code.
// node firetv/build.js
const fs = require("fs"), path = require("path");
const dir = __dirname;
const html = fs.readFileSync(path.join(dir, "ma-tele.html"), "utf8");
const src = fs.readFileSync(path.join(dir, "scriptable-src.js"), "utf8");
const head = "// Variables used by Scriptable.\n// These must be at the very top of the file. Do not edit.\n// icon-color: deep-blue; icon-glyph: tv;\n";
fs.writeFileSync(path.join(dir, "Ma télé.js"), head + src.replace("__HTML__", () => JSON.stringify(html)));
console.log("OK : Ma télé.js");
