/* Audio Studio: biblioteca, edición de etiquetas y conversión de audio (todo en el navegador) */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const MVL = () => window.MVL;
  const toast = (m, t) => MVL().toast(m, t);

  const FORMATS = {
    mp3: { ext: "mp3", mime: "audio/mpeg", rates: [22050, 32000, 44100, 48000], lossy: true, def: 44100 },
    m4a: { ext: "m4a", mime: "audio/mp4", rates: [22050, 32000, 44100, 48000], lossy: true, def: 44100 },
    opus: { ext: "opus", mime: "audio/ogg", rates: [16000, 24000, 48000], lossy: true, def: 48000 },
    flac: { ext: "flac", mime: "audio/flac", rates: [44100, 48000, 96000], lossy: false, def: 44100 },
    wav: { ext: "wav", mime: "audio/wav", rates: [22050, 44100, 48000, 96000], lossy: false, def: 44100 },
  };

  const items = [];
  let cur = null;
  let nextId = 1;
  let actx = null;
  const getCtx = () => (actx || (actx = new (window.AudioContext || window.webkitAudioContext)()));

  const fmt = (s) => {
    if (!isFinite(s)) return "0:00";
    const m = Math.floor(s / 60);
    return `${m}:${Math.floor(s % 60).toString().padStart(2, "0")}`;
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const baseName = (n) => n.replace(/\.[^.]+$/, "");
  const cleanName = (n) => n.replace(/[\\/:*?"<>|]+/g, "").trim() || "audio";
  const bytes = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.round(n / 1e3) + " KB");

  /* ---------- Biblioteca ---------- */
  function newItem(file) {
    return {
      id: nextId++, file, size: file.size, duration: 0, info: null, buf: null, peaks: null,
      tags: {}, cover: null, // cover: {data: Uint8Array, mimeType}
      name: cleanName(baseName(file.name)),
      format: "mp3", bitrate: 320, rate: 44100, channels: 2, bits: "16",
      gain: 0, normalize: false, fadeIn: 0, fadeOut: 0, start: 0, end: 0,
    };
  }

  async function addFiles(fileList) {
    const files = [...fileList].filter((f) => f.type.startsWith("audio") || f.type.startsWith("video") || /\.(mp3|wav|ogg|opus|m4a|aac|flac|webm|mp4)$/i.test(f.name));
    if (!files.length) { toast("No hay archivos de audio válidos.", "error"); return; }
    let first = null;
    for (const f of files) {
      const it = newItem(f);
      items.push(it);
      if (!first) first = it;
      renderList();
      readInfo(it).then(() => { renderList(); if (cur === it) fillEditor(); });
    }
    renderList();
    if (!cur && first) select(first);
  }

  async function readInfo(it) {
    try {
      const mb = await MVL().getMB();
      const input = new mb.Input({ source: new mb.BlobSource(it.file), formats: mb.ALL_FORMATS });
      const track = await input.getPrimaryAudioTrack();
      if (!track) throw new Error("sin pista de audio");
      it.duration = await input.computeDuration();
      let tags = {};
      try { tags = (await input.getMetadataTags()) || {}; } catch (_) {}
      const fmtObj = await input.getFormat();
      it.info = {
        container: (fmtObj && fmtObj.name) || it.file.name.split(".").pop().toUpperCase(),
        codec: track.codec || "?",
        sampleRate: track.sampleRate,
        channels: track.numberOfChannels,
      };
      it.tags = {
        title: tags.title || "", artist: tags.artist || "", album: tags.album || "", albumArtist: tags.albumArtist || "",
        year: tags.date instanceof Date && !isNaN(tags.date) ? tags.date.getUTCFullYear() : "",
        genre: tags.genre || "", track: tags.trackNumber || "", bpm: tags.beatsPerMinute || "", comment: tags.comment || "",
      };
      const img = tags.images && tags.images[0];
      if (img) it.cover = { data: img.data, mimeType: img.mimeType };
      input.dispose && input.dispose();
    } catch (err) {
      // contenedor no reconocido: usamos Web Audio para sacar los datos básicos
      try {
        const buf = await getCtx().decodeAudioData((await it.file.arrayBuffer()).slice(0));
        it.duration = buf.duration;
        it.info = { container: it.file.name.split(".").pop().toUpperCase(), codec: "?", sampleRate: buf.sampleRate, channels: buf.numberOfChannels };
      } catch (e2) {
        it.info = { container: "?", codec: "?", sampleRate: 0, channels: 0 };
        it.error = true;
      }
    }
    it.end = it.duration;
    it.segs = [{ a: 0, b: it.duration, keep: true }];
    it.rate = nearestRate(it.format, it.info && it.info.sampleRate);
    it.channels = it.info && it.info.channels === 1 ? 1 : 2;
  }

  function nearestRate(format, sr) {
    const list = FORMATS[format].rates;
    if (!sr) return FORMATS[format].def;
    return list.reduce((a, b) => (Math.abs(b - sr) < Math.abs(a - sr) ? b : a));
  }

  function renderList() {
    const box = $("sList");
    box.innerHTML = "";
    items.forEach((it) => {
      const d = document.createElement("div");
      d.className = "lib-item" + (it === cur ? " active" : "");
      const meta = it.info ? `${it.info.container} · ${fmt(it.duration)} · ${bytes(it.size)}` : "Leyendo…";
      d.innerHTML = `<div class="n"></div><div class="m"></div><button class="rm" title="Quitar">×</button>`;
      d.querySelector(".n").textContent = it.file.name;
      d.querySelector(".m").textContent = it.error ? "No se pudo leer" : meta;
      d.addEventListener("click", (e) => {
        if (e.target.classList.contains("rm")) { removeItem(it); return; }
        select(it);
      });
      box.appendChild(d);
    });
    const has = items.length > 0;
    $("sConvertAll").disabled = !has;
    $("sApplyAll").disabled = items.length < 2;
  }

  function removeItem(it) {
    const i = items.indexOf(it);
    if (i < 0) return;
    items.splice(i, 1);
    if (cur === it) { stopPlay(); cur = null; select(items[Math.min(i, items.length - 1)] || null); }
    renderList();
  }

  /* ---------- Selección y editor ---------- */
  async function select(it) {
    cur = it;
    renderList();
    const has = !!it;
    $("sEmpty").hidden = has;
    $("sEditor").hidden = !has;
    $("sRight").hidden = !has;
    stopPlay();
    if (!it) return;
    if (it.info) fillEditor();
    await ensureBuf(it);
    if (cur === it) { drawWave(); }
    // liberar memoria de otros audios decodificados
    items.forEach((o) => { if (o !== it) { o.buf = null; } });
    setupPlayer(it);
  }

  function fillEditor() {
    const it = cur;
    if (!it) return;
    $("sFileName").textContent = it.file.name;
    const i = it.info || {};
    const kbps = it.duration ? Math.round((it.size * 8) / it.duration / 1000) : 0;
    $("sInfo").textContent = `${i.container || "?"} · códec ${i.codec || "?"} · ${i.sampleRate ? (i.sampleRate / 1000).toFixed(1) + " kHz" : "?"} · ${i.channels || "?"} canal(es) · ~${kbps} kbps · ${fmt(it.duration)} · ${bytes(it.size)}`;
    $("tTitle").value = it.tags.title || "";
    $("tArtist").value = it.tags.artist || "";
    $("tAlbum").value = it.tags.album || "";
    $("tAlbumArtist").value = it.tags.albumArtist || "";
    $("tYear").value = it.tags.year || "";
    $("tGenre").value = it.tags.genre || "";
    $("tTrack").value = it.tags.track || "";
    $("tBpm").value = it.tags.bpm || "";
    $("tComment").value = it.tags.comment || "";
    showCover();
    $("oName").value = it.name;
    $("oFormat").value = it.format;
    fillRates();
    $("oBitrate").value = String(it.bitrate);
    $("oBits").value = it.bits;
    $("oChannels").value = String(it.channels);
    $("oGain").value = it.gain; $("oNorm").checked = it.normalize;
    $("oFadeIn").value = it.fadeIn; $("oFadeOut").value = it.fadeOut;
    $("sStart").value = it.start.toFixed(2);
    $("sEnd").value = it.end.toFixed(2);
    renderSegs();
    syncOutUI();
  }

  function fillRates() {
    const it = cur, f = FORMATS[it.format];
    const sel = $("oRate");
    sel.innerHTML = "";
    f.rates.forEach((r) => {
      const o = document.createElement("option");
      o.value = r;
      o.textContent = r === 44100 ? "44,1 kHz (CD)" : r === 48000 ? "48 kHz (vídeo)" : (r / 1000).toString().replace(".", ",") + " kHz";
      sel.appendChild(o);
    });
    if (!f.rates.includes(it.rate)) it.rate = nearestRate(it.format, it.rate);
    sel.value = String(it.rate);
  }

  function syncOutUI() {
    const it = cur;
    const f = FORMATS[it.format];
    $("oExt").textContent = "." + f.ext;
    $("fBitrate").hidden = !f.lossy;
    $("fBits").hidden = it.format !== "wav";
    $("oBitrateVal").textContent = effectiveBitrate(it) + " kbps";
    $("oGainVal").textContent = (+it.gain > 0 ? "+" : "") + it.gain + " dB";
    $("oFadeInVal").textContent = (+it.fadeIn).toFixed(1) + " s";
    $("oFadeOutVal").textContent = (+it.fadeOut).toFixed(1) + " s";
    const od = keptIntervals(it).reduce((n, v) => n + (v[1] - v[0]), 0);
    $("sOutDur").textContent = "Salida: " + fmt(od);
    let note = "";
    if (it.format === "mp3" && it.rate < 32000 && it.bitrate > 160) note = "MP3 a menos de 32 kHz admite como máximo 160 kbps; se ajustará automáticamente.";
    else if (it.format === "wav") note = "WAV no comprime ni admite etiquetas completas; ideal para edición.";
    else if (it.format === "flac") note = "FLAC es sin pérdida: el tamaño depende del contenido, no del bitrate.";
    else if (it.format === "opus") note = "Opus ofrece muy buena calidad a bitrates bajos y trabaja a 48 kHz internamente.";
    $("oNote").textContent = note;
  }

  const effectiveBitrate = (it) => (it.format === "mp3" && it.rate < 32000 ? Math.min(it.bitrate, 160) : it.bitrate);

  function showCover() {
    const box = $("tCoverBox");
    if (cur && cur.cover) {
      const url = URL.createObjectURL(new Blob([cur.cover.data], { type: cur.cover.mimeType }));
      box.style.backgroundImage = `url(${url})`;
      box.textContent = "";
    } else {
      box.style.backgroundImage = "";
      box.textContent = "Sin portada";
    }
  }

  // enlaces formulario -> item
  const bindText = (id, getter) => $(id).addEventListener("input", () => { if (cur) getter($(id).value); });
  bindText("tTitle", (v) => (cur.tags.title = v));
  bindText("tArtist", (v) => (cur.tags.artist = v));
  bindText("tAlbum", (v) => (cur.tags.album = v));
  bindText("tAlbumArtist", (v) => (cur.tags.albumArtist = v));
  bindText("tYear", (v) => (cur.tags.year = v));
  bindText("tGenre", (v) => (cur.tags.genre = v));
  bindText("tTrack", (v) => (cur.tags.track = v));
  bindText("tBpm", (v) => (cur.tags.bpm = v));
  bindText("tComment", (v) => (cur.tags.comment = v));
  bindText("oName", (v) => (cur.name = v));

  $("tCover").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f || !cur) return;
    cur.cover = { data: new Uint8Array(await f.arrayBuffer()), mimeType: f.type || "image/jpeg" };
    showCover();
    e.target.value = "";
  });
  $("tCoverRemove").addEventListener("click", () => { if (cur) { cur.cover = null; showCover(); } });

  $("oFormat").addEventListener("change", () => {
    cur.format = $("oFormat").value;
    cur.rate = nearestRate(cur.format, cur.rate);
    fillRates();
    syncOutUI();
  });
  $("oBitrate").addEventListener("change", () => { cur.bitrate = +$("oBitrate").value; syncOutUI(); });
  $("oBits").addEventListener("change", () => { cur.bits = $("oBits").value; });
  $("oRate").addEventListener("change", () => { cur.rate = +$("oRate").value; syncOutUI(); });
  $("oChannels").addEventListener("change", () => { cur.channels = +$("oChannels").value; });
  $("oGain").addEventListener("input", () => { cur.gain = +$("oGain").value; syncOutUI(); });
  $("oNorm").addEventListener("change", () => { cur.normalize = $("oNorm").checked; });
  $("oFadeIn").addEventListener("input", () => { cur.fadeIn = +$("oFadeIn").value; syncOutUI(); });
  $("oFadeOut").addEventListener("input", () => { cur.fadeOut = +$("oFadeOut").value; syncOutUI(); });
  $("sStart").addEventListener("change", () => { setTrim(+$("sStart").value, cur.end); });
  $("sEnd").addEventListener("change", () => { setTrim(cur.start, +$("sEnd").value); });
  $("sTrimReset").addEventListener("click", () => setTrim(0, cur.duration));

  function setTrim(s, e) {
    if (!cur) return;
    s = clamp(s, 0, Math.max(0, cur.duration - 0.05));
    e = clamp(e, s + 0.05, cur.duration);
    cur.start = s; cur.end = e;
    $("sStart").value = s.toFixed(2);
    $("sEnd").value = e.toFixed(2);
    syncOutUI();
    drawWave();
  }

  $("sApplyAll").addEventListener("click", () => {
    if (!cur) return;
    items.forEach((o) => {
      if (o === cur) return;
      Object.assign(o, { format: cur.format, bitrate: cur.bitrate, bits: cur.bits, channels: cur.channels, gain: cur.gain, normalize: cur.normalize, fadeIn: cur.fadeIn, fadeOut: cur.fadeOut });
      o.rate = nearestRate(o.format, cur.rate);
    });
    toast("Ajustes de salida aplicados a todos los archivos.", "ok");
  });

  /* ---------- Subida ---------- */
  $("sFiles").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
  const drop = $("sDrop");
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("drag"); }));
  drop.addEventListener("drop", (e) => { e.stopPropagation(); addFiles(e.dataTransfer.files); });

  document.addEventListener("mvl:to-studio", (e) => {
    const f = e.detail;
    let it = items.find((o) => o.file === f);
    if (!it) { addFiles([f]); return; }
    select(it);
  });

  /* ---------- Decodificación y forma de onda ---------- */
  async function ensureBuf(it) {
    if (it.buf) return it.buf;
    try {
      it.buf = await getCtx().decodeAudioData((await it.file.arrayBuffer()).slice(0));
      if (!it.duration) { it.duration = it.buf.duration; it.end = it.end || it.duration; }
      if (!it.segs) it.segs = [{ a: 0, b: it.duration, keep: true }];
      computePeaks(it);
    } catch (err) {
      toast("No se pudo decodificar " + it.file.name, "error");
    }
    return it.buf;
  }

  function computePeaks(it) {
    const N = 1600, buf = it.buf;
    const peaks = new Float32Array(N);
    const chs = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
    const per = buf.length / N;
    for (let i = 0; i < N; i++) {
      let m = 0;
      const a = Math.floor(i * per), b = Math.min(buf.length, Math.floor((i + 1) * per));
      const step = Math.max(1, Math.floor((b - a) / 64));
      for (const d of chs) for (let k = a; k < b; k += step) { const v = Math.abs(d[k]); if (v > m) m = v; }
      peaks[i] = m;
    }
    it.peaks = peaks;
  }

  const wave = $("wave");
  let playPos = 0;
  function sizeWave() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(200, Math.floor(wave.clientWidth * dpr));
    if (wave.width !== w) wave.width = w;
    wave.height = Math.floor(160 * dpr);
  }
  new ResizeObserver(() => { if (cur) { sizeWave(); drawWave(); } }).observe($("waveWrap"));

  function drawWave() {
    if (!cur || !cur.peaks) return;
    sizeWave();
    const c = wave.getContext("2d"), W = wave.width, H = wave.height, mid = H / 2;
    c.clearRect(0, 0, W, H);
    const dur = cur.duration || 1;
    const xs = (cur.start / dur) * W, xe = (cur.end / dur) * W;
    const P = cur.peaks, n = P.length;
    for (let x = 0; x < W; x++) {
      const v = P[Math.min(n - 1, Math.floor((x / W) * n))];
      const h = Math.max(1, v * (H * 0.46));
      c.fillStyle = x >= xs && x <= xe ? "#8b5cf6" : "#3a3a55";
      c.fillRect(x, mid - h, 1, h * 2);
    }
    // partes eliminadas (rojo) y divisiones (amarillo)
    if (cur.segs) {
      for (const g of cur.segs) {
        if (!g.keep) { c.fillStyle = "rgba(239,68,68,.28)"; c.fillRect((g.a / dur) * W, 0, ((g.b - g.a) / dur) * W, H); }
      }
      c.fillStyle = "#fbbf24";
      for (let i = 1; i < cur.segs.length; i++) c.fillRect((cur.segs[i].a / dur) * W - 1, 0, 2, H);
    }
    // fundidos (visual)
    c.fillStyle = "rgba(34,211,238,.18)";
    const fi = (cur.fadeIn / dur) * W, fo = (cur.fadeOut / dur) * W;
    if (fi > 0) c.fillRect(xs, 0, fi, H);
    if (fo > 0) c.fillRect(xe - fo, 0, fo, H);
    // asas de recorte
    c.fillStyle = "#22d3ee";
    c.fillRect(xs - 1, 0, 3, H);
    c.fillRect(xe - 2, 0, 3, H);
    // cabezal
    const px = (playPos / dur) * W;
    c.fillStyle = "#fff";
    c.fillRect(px - 1, 0, 2, H);
  }

  let drag = null;
  const posToTime = (e) => { const r = wave.getBoundingClientRect(); return clamp(((e.clientX - r.left) / r.width) * cur.duration, 0, cur.duration); };
  wave.addEventListener("pointerdown", (e) => {
    if (!cur) return;
    wave.setPointerCapture(e.pointerId);
    const t = posToTime(e), tol = (10 / wave.getBoundingClientRect().width) * cur.duration;
    if (Math.abs(t - cur.start) < tol) drag = "start";
    else if (Math.abs(t - cur.end) < tol) drag = "end";
    else { drag = "seek"; seekTo(t); }
  });
  wave.addEventListener("pointermove", (e) => {
    if (!cur || !drag) return;
    const t = posToTime(e);
    if (drag === "start") setTrim(Math.min(t, cur.end - 0.05), cur.end);
    else if (drag === "end") setTrim(cur.start, Math.max(t, cur.start + 0.05));
    else seekTo(t);
  });
  wave.addEventListener("pointerup", () => { drag = null; });


  /* ---------- Dividir y recortar partes ---------- */
  // it.segs: partes contiguas que cubren todo el audio, cada una con keep (se conserva) o no (se elimina).
  // El recorte Inicio/Fin se aplica además por encima.
  function keptIntervals(it) {
    if (!it.segs) return it.duration ? [[clamp(it.start, 0, it.duration), clamp(it.end || it.duration, 0, it.duration)]] : [];
    const out = [];
    for (const g of it.segs) {
      if (!g.keep) continue;
      const a = Math.max(g.a, it.start), b = Math.min(g.b, it.end || it.duration);
      if (b - a > 0.01) out.push([a, b]);
    }
    return out;
  }
  const segLabel = (g) => `${fmt(g.a)} → ${fmt(g.b)} (${(g.b - g.a).toFixed(1)} s)`;
  function splitAt(t) {
    if (!cur || !cur.segs) return;
    if (t < cur.start + 0.1 || t > cur.end - 0.1) { toast("Pon el cabezal dentro de la zona seleccionada para dividir.", "error"); return; }
    const i = cur.segs.findIndex((g) => t > g.a && t < g.b);
    if (i < 0 || t - cur.segs[i].a < 0.1 || cur.segs[i].b - t < 0.1) { toast("Ya hay una división muy cerca de ahí.", "error"); return; }
    const g = cur.segs[i];
    cur.segs.splice(i, 1, { a: g.a, b: t, keep: g.keep }, { a: t, b: g.b, keep: g.keep });
    renderSegs(); syncOutUI(); drawWave();
  }
  function renderSegs() {
    const box = $("sSegs");
    box.innerHTML = "";
    if (!cur || !cur.segs || cur.segs.length < 2) { $("sExportParts").disabled = true; return; }
    $("sExportParts").disabled = false;
    cur.segs.forEach((g, i) => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:6px 10px;border:1px solid var(--border);border-radius:8px;" + (g.keep ? "" : "opacity:.55;");
      const lab = document.createElement("span");
      lab.className = "mono"; lab.style.flex = "1"; lab.style.minWidth = "180px";
      lab.textContent = `Parte ${i + 1} · ${segLabel(g)}${g.keep ? "" : " · ELIMINADA"}`;
      const mk = (txt, fn, title) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn btn-ghost btn-sm"; b.textContent = txt; if (title) b.title = title; b.addEventListener("click", fn); return b; };
      row.appendChild(lab);
      row.appendChild(mk("▶", () => { stopPlay(); seekTo(Math.max(g.a, 0)); $("sPlay").click(); }, "Escuchar desde aquí"));
      row.appendChild(mk(g.keep ? "🗑 Eliminar" : "↩ Restaurar", () => { g.keep = !g.keep; renderSegs(); syncOutUI(); drawWave(); }));
      if (i < cur.segs.length - 1) row.appendChild(mk("⇄ Unir con la siguiente", () => {
        const n = cur.segs[i + 1];
        cur.segs.splice(i, 2, { a: g.a, b: n.b, keep: g.keep || n.keep });
        renderSegs(); syncOutUI(); drawWave();
      }));
      box.appendChild(row);
    });
  }
  $("sSplit").addEventListener("click", () => splitAt(playPos));
  $("sSegReset").addEventListener("click", () => { if (!cur) return; cur.segs = [{ a: 0, b: cur.duration, keep: true }]; renderSegs(); syncOutUI(); drawWave(); });
  $("sSplitN").addEventListener("click", () => {
    if (!cur) return;
    const n = parseInt(window.prompt("¿En cuántas partes iguales quieres dividir la zona seleccionada? (2–50)", "4"), 10);
    if (!(n >= 2 && n <= 50)) return;
    const len = (cur.end - cur.start) / n;
    const pts = [0];
    if (cur.start > 0.01) pts.push(cur.start);
    for (let k = 1; k < n; k++) pts.push(cur.start + len * k);
    if (cur.end < cur.duration - 0.01) pts.push(cur.end);
    pts.push(cur.duration);
    cur.segs = pts.slice(0, -1).map((x, i) => ({ a: x, b: pts[i + 1], keep: true }));
    renderSegs(); syncOutUI(); drawWave();
  });
  document.addEventListener("keydown", (e) => {
    if (!cur || !(e.key === "s" || e.key === "S") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if ($("view-studio") && $("view-studio").hidden) return;
    splitAt(playPos);
  });

  /* ---------- Reproducción de vista previa ---------- */
  const pa = new Audio();
  let paUrl = null, raf = 0;
  function setupPlayer(it) {
    if (paUrl) URL.revokeObjectURL(paUrl);
    paUrl = URL.createObjectURL(it.file);
    pa.src = paUrl;
    playPos = it.start;
    updateTime();
  }
  // En la vista previa se salta lo eliminado, para oír exactamente lo que saldrá
  function skipRemoved() {
    if (!cur || !cur.segs) return;
    const t = pa.currentTime, g = cur.segs.find((x) => t >= x.a && t < x.b);
    if (g && !g.keep) {
      const next = cur.segs.find((x) => x.a >= g.b - 1e-6 && x.keep);
      pa.currentTime = next ? next.a : cur.end;
    }
  }
  function seekTo(t) { playPos = t; if (cur) pa.currentTime = t; updateTime(); drawWave(); }
  function stopPlay() { pa.pause(); cancelAnimationFrame(raf); $("sPlay").textContent = "▶ Escuchar"; }
  function updateTime() { $("sTime").textContent = `${fmt(playPos)} / ${fmt(cur ? cur.duration : 0)}`; }
  $("sPlay").addEventListener("click", () => {
    if (!cur) return;
    if (!pa.paused) { stopPlay(); return; }
    if (pa.currentTime < cur.start || pa.currentTime >= cur.end - 0.05) pa.currentTime = cur.start;
    skipRemoved();
    pa.play();
    $("sPlay").textContent = "❚❚ Pausa";
    const tick = () => {
      skipRemoved();
      playPos = pa.currentTime;
      if (playPos >= cur.end) { stopPlay(); pa.currentTime = cur.start; playPos = cur.start; }
      updateTime(); drawWave();
      if (!pa.paused) raf = requestAnimationFrame(tick);
    };
    tick();
  });
  document.addEventListener("mvl:view", (e) => { if (e.detail !== "studio") stopPlay(); });

  /* ---------- Procesado y codificación ---------- */
  async function process(it, ivs) {
    const buf = await ensureBuf(it);
    if (!buf) throw new Error("No se pudo decodificar el audio");
    ivs = (ivs || keptIntervals(it)).map(([a, b]) => [clamp(a, 0, buf.duration), clamp(b, 0, buf.duration)]).filter(([a, b]) => b - a > 0.005);
    if (!ivs.length) throw new Error("No queda nada de audio: restaura alguna parte.");
    const outDur = ivs.reduce((n, v) => n + (v[1] - v[0]), 0);
    const len = Math.max(1, Math.round(outDur * it.rate));
    const off = new OfflineAudioContext(it.channels, len, it.rate);
    const RAMP = 0.004; // 4 ms en cada unión para que no haya clics
    let when = 0;
    ivs.forEach(([a, b], k) => {
      const d = b - a;
      const src = off.createBufferSource();
      src.buffer = buf;
      const g = off.createGain();
      src.connect(g); g.connect(off.destination);
      const r = Math.min(RAMP, d / 3);
      if (k > 0) { g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(1, when + r); } else g.gain.setValueAtTime(1, when);
      if (k < ivs.length - 1) { g.gain.setValueAtTime(1, when + d - r); g.gain.linearRampToValueAtTime(0, when + d); }
      src.start(when, a, d);
      when += d;
    });
    const out = await off.startRendering();

    let lin = Math.pow(10, it.gain / 20);
    if (it.normalize) {
      let peak = 0;
      for (let c = 0; c < out.numberOfChannels; c++) { const d = out.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; } }
      lin = peak > 0 ? 0.8913 / peak : 1;
    }
    const fi = Math.round(it.fadeIn * it.rate), fo = Math.round(it.fadeOut * it.rate);
    for (let c = 0; c < out.numberOfChannels; c++) {
      const d = out.getChannelData(c);
      for (let i = 0; i < d.length; i++) {
        let v = d[i] * lin;
        if (fi && i < fi) v *= i / fi;
        if (fo && i > d.length - fo) v *= (d.length - i) / fo;
        d[i] = v > 1 ? 1 : v < -1 ? -1 : v;
      }
    }
    return out;
  }

  async function ensureEncoder(mb, codec, opts) {
    if (await mb.canEncodeAudio(codec, opts)) return;
    if (codec === "mp3") (await import("./vendor/mediabunny-mp3-encoder.min.mjs")).registerMp3Encoder();
    else if (codec === "aac") (await import("./vendor/mediabunny-aac-encoder.min.mjs")).registerAacEncoder();
    else if (codec === "flac") (await import("./vendor/mediabunny-flac-encoder.min.mjs")).registerFlacEncoder();
    if (!(await mb.canEncodeAudio(codec, opts))) throw new Error(`Este navegador no puede codificar ${codec.toUpperCase()}.`);
  }

  function buildTags(it) {
    const t = it.tags, o = {};
    if (t.title) o.title = t.title;
    if (t.artist) o.artist = t.artist;
    if (t.album) o.album = t.album;
    if (t.albumArtist) o.albumArtist = t.albumArtist;
    if (t.genre) o.genre = t.genre;
    if (t.comment) o.comment = t.comment;
    if (+t.track > 0) o.trackNumber = +t.track;
    if (+t.bpm > 0) o.beatsPerMinute = +t.bpm;
    if (+t.year > 0) o.date = new Date(Date.UTC(+t.year, 0, 1));
    if (it.cover && it.format !== "wav") o.images = [{ data: it.cover.data, mimeType: it.cover.mimeType, kind: "coverFront" }];
    return o;
  }

  async function encode(it, audioBuf, onProgress, forceFormat) {
    const mb = await MVL().getMB();
    const format = forceFormat || it.format;
    const f = FORMATS[format];
    const codec = format === "mp3" ? "mp3" : format === "m4a" ? "aac" : format === "opus" ? "opus" : format === "flac" ? "flac" : (it.bits === "24" ? "pcm-s24" : it.bits === "32f" ? "pcm-f32" : "pcm-s16");
    const bitrate = f.lossy ? effectiveBitrate(it) * 1000 : undefined;
    await ensureEncoder(mb, codec, { numberOfChannels: audioBuf.numberOfChannels, sampleRate: audioBuf.sampleRate, ...(bitrate ? { bitrate } : {}) });

    const target = new mb.BufferTarget();
    const outFmt = format === "mp3" ? new mb.Mp3OutputFormat()
      : format === "m4a" ? new mb.Mp4OutputFormat({ fastStart: "in-memory" })
      : format === "opus" ? new mb.OggOutputFormat()
      : format === "flac" ? new mb.FlacOutputFormat()
      : new mb.WavOutputFormat();
    const output = new mb.Output({ format: outFmt, target });
    try { const tags = buildTags(it); if (Object.keys(tags).length) output.setMetadataTags(tags); } catch (_) {}
    const src = new mb.AudioBufferSource({ codec, ...(bitrate ? { bitrate } : {}) });
    output.addAudioTrack(src);
    await output.start();

    const sr = audioBuf.sampleRate, nCh = audioBuf.numberOfChannels, chunk = sr; // 1 s
    for (let pos = 0; pos < audioBuf.length; pos += chunk) {
      const len = Math.min(chunk, audioBuf.length - pos);
      const part = new AudioBuffer({ length: len, numberOfChannels: nCh, sampleRate: sr });
      for (let c = 0; c < nCh; c++) part.copyToChannel(audioBuf.getChannelData(c).subarray(pos, pos + len), c);
      await src.add(part);
      if (onProgress) onProgress((pos + len) / audioBuf.length);
    }
    src.close();
    await output.finalize();
    return new Blob([target.buffer], { type: f.mime });
  }

  async function download(blob, name) {
    const r = await window.MVL.saveBlob(blob, name);
    if (window.MVL.isNative && r && r.where) window.MVL.toast(`Guardado en ${r.where}`, "ok");
    return r;
  }

  const setProg = (v) => { $("oProgWrap").hidden = v == null; $("oProg").style.width = ((v || 0) * 100).toFixed(0) + "%"; };
  let busy = false;

  async function convertOne(it, onProg) {
    const out = await process(it);
    onProg && onProg(0.15);
    const blob = await encode(it, out, (p) => onProg && onProg(0.15 + p * 0.85));
    return blob;
  }

  $("oConvert").addEventListener("click", async () => {
    if (!cur || busy) return;
    busy = true; $("oConvert").disabled = true;
    try {
      setProg(0.02);
      const t0 = performance.now();
      const blob = await convertOne(cur, setProg);
      download(blob, `${cleanName(cur.name)}.${FORMATS[cur.format].ext}`);
      toast(`Listo: ${cleanName(cur.name)}.${FORMATS[cur.format].ext} (${bytes(blob.size)}) en ${((performance.now() - t0) / 1000).toFixed(1)} s`, "ok");
    } catch (err) {
      toast("Error al convertir: " + (err.message || err), "error");
    }
    setProg(null); busy = false; $("oConvert").disabled = false;
  });

  $("oUse").addEventListener("click", async () => {
    if (!cur || busy) return;
    busy = true; $("oUse").disabled = true;
    try {
      setProg(0.02);
      const out = await process(cur);
      const blob = await encode(cur, out, (p) => setProg(0.15 + p * 0.85), "wav");
      const file = new File([blob], `${cleanName(cur.name)}.wav`, { type: "audio/wav" });
      setProg(null);
      await MVL().loadAudio(file);
      if (cur.tags.title) document.getElementById("title").value = cur.tags.title;
      if (cur.tags.artist) document.getElementById("artist").value = cur.tags.artist;
      document.getElementById("title").dispatchEvent(new Event("input", { bubbles: true }));
    } catch (err) {
      toast("Error: " + (err.message || err), "error");
    }
    setProg(null); busy = false; $("oUse").disabled = false;
  });

  $("sExportParts").addEventListener("click", async () => {
    if (!cur || busy) return;
    const parts = keptIntervals(cur);
    if (parts.length < 1) { toast("No hay partes conservadas.", "error"); return; }
    busy = true; $("sExportParts").disabled = true;
    try {
      const baseTitle = cur.tags.title, baseTrack = cur.tags.track;
      for (let i = 0; i < parts.length; i++) {
        setProg(i / parts.length);
        const out = await process(cur, [parts[i]]);
        cur.tags.track = i + 1;
        const blob = await encode(cur, out, (p) => setProg((i + p) / parts.length));
        const nm = `${cleanName(cur.name)} - parte ${i + 1}.${FORMATS[cur.format].ext}`;
        await download(blob, nm);
      }
      cur.tags.title = baseTitle; cur.tags.track = baseTrack;
      toast(`Listo: ${parts.length} partes exportadas.`, "ok");
    } catch (err) {
      toast("Error: " + (err.message || err), "error");
    }
    setProg(null); busy = false; renderSegs();
  });

  $("sConvertAll").addEventListener("click", async () => {
    if (!items.length || busy) return;
    busy = true; $("sConvertAll").disabled = true;
    let ok = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      try {
        if (!it.info) await readInfo(it);
        const blob = await convertOne(it, (p) => setProg((i + p) / items.length));
        download(blob, `${cleanName(it.name)}.${FORMATS[it.format].ext}`);
        ok++;
        await new Promise((r) => setTimeout(r, 400)); // evita que el navegador bloquee descargas múltiples
      } catch (err) {
        toast(`${it.file.name}: ${err.message || err}`, "error");
      }
    }
    setProg(null); busy = false; $("sConvertAll").disabled = false;
    toast(`Convertidos ${ok}/${items.length} archivos.`, ok ? "ok" : "error");
  });

  // gancho de pruebas (no se usa en la interfaz)
  window.__studio = { items, addFiles, select, process, encode, get cur() { return cur; } };
})();
