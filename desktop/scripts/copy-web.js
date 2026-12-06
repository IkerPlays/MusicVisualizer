// Copia la web (carpeta raíz del repo) a desktop/app para empaquetarla dentro de la app.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const out = path.join(__dirname, "..", "app");
const FILES = ["index.html", "styles.css", "app.js", "studio.js", "download.js", "version.js", "manifest.webmanifest"];
const DIRS = ["icons", "vendor"];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(out, f));
for (const d of DIRS) fs.cpSync(path.join(root, d), path.join(out, d), { recursive: true });
console.log("Web copiada a", out);
