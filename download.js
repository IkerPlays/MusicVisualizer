/* Sección "Descargar app": detecta tu sistema y enlaza con la última release de GitHub */
(() => {
  "use strict";
  const REPO = "IkerPlays/MusicVisualizer";
  const RELEASES = `https://github.com/${REPO}/releases/latest`;
  const $ = (id) => document.getElementById(id);

  // Sistema operativo recomendado
  const ua = navigator.userAgent || "";
  const os = /Android/i.test(ua) ? "android" : /Windows/i.test(ua) ? "windows" : /Mac/i.test(ua) ? "mac" : /Linux|X11/i.test(ua) && !/Android/i.test(ua) ? "linux" : "";
  if (os) { const c = document.querySelector(`.dl-card[data-os="${os}"]`); if (c) c.classList.add("recommended"); }

  const links = { win: $("dlWin"), arm: $("dlMacArm"), x64: $("dlMacX64"), linux: $("dlLinux"), android: $("dlAndroid") };
  Object.values(links).forEach((a) => { a.href = RELEASES; });

  async function loadRelease() {
    const st = $("dlStatus");
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
      if (r.status === 404) throw new Error("none");
      if (!r.ok) throw new Error("http " + r.status);
      const rel = await r.json();
      const assets = rel.assets || [];
      const find = (re) => assets.find((a) => re.test(a.name));
      const set = (a, asset) => { if (asset) { a.href = asset.browser_download_url; a.classList.remove("off"); } else { a.classList.add("off"); } };
      set(links.win, find(/\.exe$/i));
      set(links.arm, find(/arm64.*\.dmg$/i));
      set(links.x64, find(/(x64|x86_64|intel).*\.dmg$/i) || find(/\.dmg$/i));
      set(links.linux, find(/\.AppImage$/i));
      set(links.android, find(/\.apk$/i));
      st.textContent = `Última versión: ${rel.tag_name}${rel.published_at ? " · " + new Date(rel.published_at).toLocaleDateString("es-ES") : ""}`;
      st.classList.add("ok");
    } catch (err) {
      st.textContent = err.message === "none"
        ? "Aún no hay versión publicada. Puedes compilarla tú mismo (abajo) o instalar la web como app."
        : "No se pudo consultar GitHub. Usa el enlace de Releases.";
    }
  }
  document.addEventListener("mvl:view", (e) => { if (e.detail === "download" && !loadRelease.done) { loadRelease.done = true; loadRelease(); } });

  // Instalación como PWA
  let deferred = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e;
    $("btnPwa").disabled = false;
  });
  $("btnPwa").addEventListener("click", async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    $("btnPwa").disabled = true;
  });
  window.addEventListener("appinstalled", () => window.MVL && window.MVL.toast("App instalada", "ok"));
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) $("btnPwa").title = "Disponible al abrir la web desde Internet (Chrome o Edge)";
})();
