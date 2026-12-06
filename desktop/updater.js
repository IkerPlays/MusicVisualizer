"use strict";
// Actualizaciones automáticas desde las releases de GitHub.
// Windows y Linux (AppImage): electron-updater descarga e instala solo. macOS sin firmar no puede
// autoinstalarse, así que ahí (y si electron-updater falla) solo se avisa con enlace de descarga.
const { app } = require("electron");

const REPO = "IkerPlays/MusicVisualizer";
const tail = (v) => parseInt(String(v).split(".").pop(), 10) || 0;

function setupUpdater(send) {
  let ready = false;
  let timer = null;

  async function manualCheck() {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
      if (!r.ok) return;
      const rel = await r.json();
      if (tail(rel.tag_name) <= tail(app.getVersion())) return;
      const re = process.platform === "win32" ? /Setup\.exe$/i : process.platform === "darwin" ? /\.dmg$/i : /\.AppImage$/i;
      const asset = (rel.assets || []).find((a) => re.test(a.name) && (process.platform !== "darwin" || a.name.includes(process.arch === "arm64" ? "arm64" : "x64")));
      send({ state: "manual", version: String(rel.tag_name).replace(/^v/, ""), url: asset ? asset.browser_download_url : rel.html_url });
    } catch (_) { /* sin red */ }
  }

  if (!app.isPackaged) return { check: () => {}, install: () => {} };

  let autoUpdater = null;
  if (process.platform !== "darwin") {
    try { autoUpdater = require("electron-updater").autoUpdater; } catch (_) { autoUpdater = null; }
  }
  if (autoUpdater) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = null;
    autoUpdater.on("update-available", (i) => send({ state: "downloading", version: i.version, percent: 0 }));
    autoUpdater.on("download-progress", (p) => send({ state: "downloading", percent: Math.round(p.percent || 0) }));
    autoUpdater.on("update-downloaded", (i) => { ready = true; send({ state: "ready", version: i.version }); });
    autoUpdater.on("error", () => { if (!ready) manualCheck(); });
  }

  const check = () => {
    if (ready) return;
    if (autoUpdater) autoUpdater.checkForUpdates().catch(() => manualCheck());
    else manualCheck();
  };
  setTimeout(check, 4000);
  timer = setInterval(check, 3 * 3600 * 1000);
  if (timer.unref) timer.unref();

  return {
    check,
    install: () => { if (autoUpdater && ready) autoUpdater.quitAndInstall(false, true); },
  };
}

module.exports = { setupUpdater };
