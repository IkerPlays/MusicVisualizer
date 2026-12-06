// Copia la web (raíz del repo) a android-app/www para empaquetarla en el APK.
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..", "..");
const out = path.join(__dirname, "..", "www");
const FILES = ["index.html", "styles.css", "app.js", "studio.js", "download.js", "version.js", "manifest.webmanifest"];
const DIRS = ["icons", "vendor"];
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(out, f));
for (const d of DIRS) fs.cpSync(path.join(root, d), path.join(out, d), { recursive: true });
console.log("Web copiada a", out);

// El servidor interno de Capacitor no sirve .mjs con el tipo MIME de JavaScript y el navegador
// rechaza los módulos ES. Se renombran a .js y se actualizan las referencias.
const vdir = path.join(out, "vendor");
for (const f of fs.readdirSync(vdir)) if (f.endsWith(".mjs")) fs.renameSync(path.join(vdir, f), path.join(vdir, f.replace(/\.mjs$/, ".js")));
for (const f of ["index.html", "app.js", "studio.js"]) {
  const p = path.join(out, f);
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/(vendor\/[\w.\-]+)\.mjs/g, "$1.js"));
}
console.log("Módulos .mjs -> .js");
