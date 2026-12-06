// Pone el icono de la app (en vez del de Capacitor) en el proyecto Android generado. Tolerante a fallos.
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const res = path.join(__dirname, "..", "android", "app", "src", "main", "res");
const icon = path.join(__dirname, "..", "..", "icons", "icon-512.png");
try {
  const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [d, px] of Object.entries(sizes)) {
    const dir = path.join(res, `mipmap-${d}`);
    if (!fs.existsSync(dir)) continue;
    for (const n of ["ic_launcher.png", "ic_launcher_round.png"]) execSync(`convert "${icon}" -resize ${px}x${px} "${path.join(dir, n)}"`);
    // primer plano adaptativo: logo al 62 % centrado sobre transparente (lienzo 108dp)
    const fg = Math.round(px * 2.25);
    execSync(`convert "${icon}" -resize ${Math.round(fg * 0.62)}x${Math.round(fg * 0.62)} -background none -gravity center -extent ${fg}x${fg} "${path.join(dir, "ic_launcher_foreground.png")}"`);
  }
  // Iconos adaptativos propios: fondo oscuro + logo (sustituye al de la plantilla de Capacitor)
  const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/mvl_icon_bg"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n';
  for (const n of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
    const p = path.join(res, "mipmap-anydpi-v26", n);
    if (fs.existsSync(path.dirname(p))) fs.writeFileSync(p, adaptive);
  }
  fs.mkdirSync(path.join(res, "values"), { recursive: true });
  fs.writeFileSync(path.join(res, "values", "mvl_colors.xml"), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="mvl_icon_bg">#0A0A10</color>\n</resources>\n');
  const bg = path.join(res, "values", "ic_launcher_background.xml");
  if (fs.existsSync(bg)) fs.writeFileSync(bg, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0A0A10</color>\n</resources>\n');
  console.log("Icono de Android aplicado");
} catch (e) { console.log("No se pudo aplicar el icono (se deja el de por defecto):", e.message); }
