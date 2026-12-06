"use strict";
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { setupUpdater } = require("./updater");

// La web se sirve por un protocolo propio (mvl://) para que funcionen los módulos ES y el import map.
protocol.registerSchemesAsPrivileged([
  { scheme: "mvl", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const WEB_ROOT = path.join(__dirname, "app");
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

// Portátiles con dos GPU: usa la dedicada y evita la lista negra de GPU para tener codificación por hardware.
app.commandLine.appendSwitch("force_high_performance_gpu");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-features", "VaapiVideoEncoder,PlatformHEVCEncoderSupport");

let win = null;
let updater = null;
const files = new Map(); // archivos de salida abiertos: id -> { fh, path }
let fileSeq = 0;

// Recuerda tamaño y posición de la ventana, y evita abrir dos instancias
const stateFile = () => path.join(app.getPath("userData"), "window-state.json");
function loadWinState() { try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch (_) { return {}; } }
if (!app.requestSingleInstanceLock()) { app.quit(); }
else app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function createWindow() {
  const ws = loadWinState();
  win = new BrowserWindow({
    width: ws.width || 1480, height: ws.height || 920, x: ws.x, y: ws.y, minWidth: 980, minHeight: 640,
    backgroundColor: "#0a0a10",
    title: "Music Visualizer Lab",
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: "no-user-gesture-required",
      backgroundThrottling: false, // no frenar el render al minimizar durante una exportación
    },
  });
  if (ws.max) win.maximize();
  win.on("close", () => {
    try {
      const b = win.getNormalBounds();
      fs.writeFileSync(stateFile(), JSON.stringify({ ...b, max: win.isMaximized() }));
    } catch (_) {}
  });
  win.loadURL("mvl://app/index.html");
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith("mvl://")) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on("closed", () => { win = null; });
}

app.whenReady().then(() => {
  protocol.handle("mvl", async (req) => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (p === "/" || !p) p = "/index.html";
    const file = path.normalize(path.join(WEB_ROOT, p));
    if (!file.startsWith(WEB_ROOT)) return new Response("Forbidden", { status: 403 });
    try {
      const data = await fs.promises.readFile(file);
      return new Response(data, { headers: { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" } });
    } catch (_) {
      return new Response("Not found", { status: 404 });
    }
  });
  Menu.setApplicationMenu(null);
  createWindow();
  updater = setupUpdater((msg) => { if (win && !win.isDestroyed()) win.webContents.send("mvl:update", msg); });
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", async () => {
  for (const f of files.values()) { try { await f.fh.close(); } catch (_) {} }
  files.clear();
  if (process.platform !== "darwin") app.quit();
});

/* ---------- IPC: exportación (el codificador es el de Chromium/WebCodecs; aquí solo se escribe a disco) ---------- */

// Recuerda la última carpeta donde guardaste un vídeo
const lastDirFile = () => path.join(app.getPath("userData"), "last-dir.json");
function lastDir() {
  try { const d = JSON.parse(fs.readFileSync(lastDirFile(), "utf8")).dir; if (d && fs.existsSync(d)) return d; } catch (_) {}
  return app.getPath("videos");
}
function saveLastDir(dir) { try { fs.writeFileSync(lastDirFile(), JSON.stringify({ dir })); } catch (_) {} }

ipcMain.handle("mvl:pickSave", async (_e, o) => {
  const ext = (o && o.ext) || "mp4";
  const r = await dialog.showSaveDialog(win, {
    title: "Guardar vídeo",
    defaultPath: path.join(lastDir(), (o && o.defaultName) || `visualizer.${ext}`),
    filters: [{ name: ext === "mp4" ? "Vídeo MP4" : "Vídeo WebM", extensions: [ext] }],
  });
  if (!r.canceled && r.filePath) saveLastDir(path.dirname(r.filePath));
  return r.canceled ? null : r.filePath;
});

ipcMain.handle("mvl:fileOpen", async (_e, p) => {
  try {
    const fh = await fs.promises.open(p, "w");
    const id = ++fileSeq;
    files.set(id, { fh, path: p });
    return { ok: true, id };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
});

ipcMain.handle("mvl:fileWrite", async (_e, id, pos, buf) => {
  const f = files.get(id);
  if (!f) return { ok: false, error: "Archivo no abierto" };
  try {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength);
    let off = 0;
    while (off < b.length) { const { bytesWritten } = await f.fh.write(b, off, b.length - off, pos + off); off += bytesWritten; }
    return { ok: true };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
});

ipcMain.handle("mvl:fileClose", async (_e, id, discard) => {
  const f = files.get(id);
  if (!f) return { ok: true };
  files.delete(id);
  try { await f.fh.close(); } catch (err) { return { ok: false, error: String(err.message || err) }; }
  if (discard) { try { await fs.promises.unlink(f.path); } catch (_) {} }
  return { ok: true };
});

// Instala una versión concreta (más nueva o más vieja): descarga el instalador y lo abre.
ipcMain.handle("mvl:installVersion", async (_e, url, name) => {
  try {
    if (!/^https:\/\/github\.com\/IkerPlays\/MusicVisualizer\/releases\/download\//.test(String(url))) return { ok: false, error: "URL no permitida" };
    if (process.platform === "darwin") { shell.openExternal(url); return { ok: true, opened: true }; }
    const dir = process.platform === "win32" ? os.tmpdir() : app.getPath("downloads");
    const file = path.join(dir, path.basename(String(name || "MusicVisualizer-installer")).replace(/[^\w.\-]+/g, "_"));
    const res = await require("electron").net.fetch(url);
    if (!res.ok || !res.body) return { ok: false, error: "Descarga fallida (HTTP " + res.status + ")" };
    const total = Number(res.headers.get("content-length")) || 0;
    const out = fs.createWriteStream(file);
    let got = 0, lastSent = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!out.write(Buffer.from(value))) await new Promise((r) => out.once("drain", r));
      got += value.length;
      const now = Date.now();
      if (total && now - lastSent > 200 && win && !win.isDestroyed()) { lastSent = now; win.webContents.send("mvl:installProgress", Math.round((got / total) * 100)); }
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    if (process.platform === "win32") {
      const err = await shell.openPath(file);
      if (err) return { ok: false, error: err };
      setTimeout(() => app.quit(), 1500); // el instalador reemplaza la app: la cerramos
    } else {
      try { fs.chmodSync(file, 0o755); } catch (_) {}
      shell.showItemInFolder(file);
    }
    return { ok: true, file };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
});

ipcMain.handle("mvl:updateInstall", () => { if (updater) updater.install(); return true; });
ipcMain.handle("mvl:updateCheck", () => { if (updater) updater.check(); return true; });

ipcMain.handle("mvl:showItem", (_e, p) => { if (p) shell.showItemInFolder(p); return true; });
