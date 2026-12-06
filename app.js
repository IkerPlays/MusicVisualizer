(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const canvas = $("canvas");
  const mctx = canvas.getContext("2d", { alpha: false });
  let ctx = mctx; // contexto activo (principal o capa del visualizador)
  const audio = $("audio");

  // Capa donde se dibuja el visualizador (sin glow) y mini-capas para el glow
  const glowA = document.createElement("canvas");
  const glowAc = glowA.getContext("2d");
  const glowB = document.createElement("canvas");
  const glowBc = glowB.getContext("2d");
  const glowC = document.createElement("canvas");
  const glowCc = glowC.getContext("2d");

  const state = {
    style: "bars",
    ratio: "16:9",
    bgImg: null,
    audioCtx: null,
    analyser: null,
    srcNode: null,
    freq: null,
    time: null,
    smoothed: null,
    particles: [],
    exporting: false,
    cancelled: false,
    hasAudio: false,
    fileBuf: null,
    bass: 0,
    bassFlash: 0,
    dt: 1,
    coverImg: null,
    curTime: 0,
    curDur: 0,
    file: null,
  };
  const desktop = window.mvlDesktop || null; // puente de la app de escritorio (Electron)

  const RATIOS = { "16:9": [16, 9], "9:16": [9, 16], "1:1": [1, 1], "4:5": [4, 5] };
  const BASE_SHORT = 720;

  const dimsFor = (ratio, short) => {
    const [a, b] = RATIOS[ratio];
    const m = Math.min(a, b);
    const even = (n) => Math.round(n / 2) * 2;
    return [even((a / m) * short), even((b / m) * short)];
  };

  const PRESETS = [
    { n: "Neón", a: "#8b5cf6", b: "#22d3ee", bg: "#0b0b12" },
    { n: "Fuego", a: "#f97316", b: "#ef4444", bg: "#120806" },
    { n: "Océano", a: "#38bdf8", b: "#2dd4bf", bg: "#04121a" },
    { n: "Atardecer", a: "#f472b6", b: "#fb923c", bg: "#14060e" },
    { n: "Matrix", a: "#22c55e", b: "#a3e635", bg: "#030a05" },
    { n: "Mono", a: "#ffffff", b: "#9ca3af", bg: "#000000" },
  ];

  /* ---------- Utilidades ---------- */
  const fmt = (s) => {
    if (!isFinite(s)) return "0:00";
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60).toString().padStart(2, "0");
    return `${m}:${r}`;
  };
  const val = (id) => $(id).value;
  const num = (id) => parseFloat($(id).value);
  // Color con "ciclo": gira el tono con el tiempo (determinista, también en la exportación)
  const hueCache = new Map();
  function hueShift(hex, deg) {
    const key = hex + "|" + Math.round(deg);
    let v = hueCache.get(key);
    if (v) return v;
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    let hh = 0, ss = 0;
    if (d) {
      ss = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      hh = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      hh *= 60;
    }
    v = `hsl(${((hh + deg) % 360).toFixed(0)} ${(ss * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)`;
    if (hueCache.size > 2000) hueCache.clear();
    hueCache.set(key, v);
    return v;
  }
  function col(id) {
    const base = $(id).value;
    const sp = parseFloat($("hueCycle").value) || 0; // grados por segundo
    return sp > 0 ? hueShift(base, (((state.curTime || 0) * sp) % 360)) : base;
  }
  let K = 1; // factor de escala respecto a la vista previa (lado corto 720)

  function toast(msg, type = "") {
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.textContent = msg;
    $("toasts").appendChild(t);
    setTimeout(() => t.remove(), 6000);
  }

  function setRatio(r, short = BASE_SHORT) {
    state.ratio = r;
    const [w, h] = dimsFor(r, short);
    canvas.width = w;
    canvas.height = h;
    state.particles = [];
    updateBadge();
  }
  function updateBadge() { $("badge").textContent = `${canvas.width}×${canvas.height}`; }

  function ensureLayers() {
    const W = canvas.width, H = canvas.height;
    const a = [Math.max(2, W >> 2), Math.max(2, H >> 2)];
    const b = [Math.max(2, W >> 4), Math.max(2, H >> 4)];
    if (glowA.width !== a[0] || glowA.height !== a[1]) { glowA.width = a[0]; glowA.height = a[1]; }
    if (glowB.width !== b[0] || glowB.height !== b[1]) { glowB.width = b[0]; glowB.height = b[1]; }
    if (glowC.width !== a[0] || glowC.height !== a[1]) { glowC.width = a[0]; glowC.height = a[1]; }
  }

  /* ---------- Ajustes persistentes ---------- */
  const SAVE_IDS = ["colA", "colB", "gradient", "bgColor", "sens", "smooth", "count", "thick", "glow",
    "bgFx", "lrcPos", "lrcSize", "lrcNext", "lrcOffset", "vignette", "bgPulse", "hueCycle", "flash", "bgDim", "title", "artist", "font", "textPos", "textSize", "textColor",
    "coverShape", "coverPos", "coverSize", "coverPulse", "progShow", "progPos", "progThick", "progTime",
    "xRes", "xFps", "xQuality", "xBitrate", "xRange", "xDup", "xHw", "xGpu", "xLat", "vol"];
  const LS_KEY = "mvl-settings-v6";
  const DEFAULTS = {};
  SAVE_IDS.forEach((id) => {
    const el = $(id);
    DEFAULTS[id] = el.type === "checkbox" ? el.checked : el.value;
  });
  DEFAULTS.style = "bars";
  DEFAULTS.ratio = "16:9";

  function saveSettings() {
    try {
      const o = { style: state.style, ratio: state.ratio, xCodec: val("xCodec") };
      SAVE_IDS.forEach((id) => { const el = $(id); o[id] = el.type === "checkbox" ? el.checked : el.value; });
      localStorage.setItem(LS_KEY, JSON.stringify(o));
    } catch (_) { /* sin almacenamiento */ }
  }
  function applySettings(o) {
    SAVE_IDS.forEach((id) => {
      if (!(id in o)) return;
      const el = $(id);
      if (el.type === "checkbox") el.checked = !!o[id]; else el.value = o[id];
    });
    if (o.xCodec) state.prefCodec = o.xCodec;
    if (o.style) setStyle(o.style);
    if (o.ratio && RATIOS[o.ratio]) setRatioUI(o.ratio);
    audio.volume = num("vol");
    refreshVals();
  }
  function loadSettings() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) applySettings(JSON.parse(raw));
      else if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
        $("xFps").value = "30"; $("xRes").value = "1080"; // en móvil: valores razonables por defecto
      }
    } catch (_) { /* ignorar */ }
  }
  function refreshVals() {
    document.querySelectorAll(".val").forEach((s) => {
      const el = $(s.dataset.for);
      if (!el) return;
      const dec = el.step && el.step.includes(".") ? el.step.split(".")[1].length : 0;
      s.textContent = (+el.value).toFixed(dec);
    });
  }

  /* ---------- Audio ---------- */
  function initAudio() {
    if (state.audioCtx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new AC();
    state.analyser = state.audioCtx.createAnalyser();
    state.analyser.fftSize = 2048;
    state.analyser.smoothingTimeConstant = 0.6;
    state.srcNode = state.audioCtx.createMediaElementSource(audio);
    state.srcNode.connect(state.analyser);
    state.analyser.connect(state.audioCtx.destination);
    state.freq = new Uint8Array(state.analyser.frequencyBinCount);
    state.time = new Uint8Array(state.analyser.fftSize);
  }

  async function loadAudio(file, quiet) {
    if (!file) return;
    if (!file.type.startsWith("audio") && !/\.(mp3|wav|ogg|m4a|flac|aac|opus|webm)$/i.test(file.name)) {
      toast("Ese archivo no parece ser audio.", "error");
      return;
    }
    initAudio();
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.src = URL.createObjectURL(file);
    audio.load();
    state.file = file;
    state.fileBuf = null;
    file.arrayBuffer().then((b) => { state.fileBuf = b; }).catch(() => {});
    $("dzText").textContent = file.name;
    if (!quiet && !$("title").value) $("title").value = file.name.replace(/\.[^.]+$/, "");
    state.hasAudio = true;
    ["btnPlay", "seek", "btnExport", "btnSnap"].forEach((id) => ($(id).disabled = false));
    $("emptyHint").classList.add("hidden");
    if (!quiet) toast("Audio cargado", "ok");
    saveSettings();
  }

  // ---- Lote: varios audios a la vez ----
  state.batch = [];
  const isAudioFile = (f) => f.type.startsWith("audio") || /\.(mp3|wav|ogg|m4a|flac|aac|opus|webm)$/i.test(f.name);
  function takeFiles(list) {
    const files = [...(list || [])].filter(isAudioFile);
    if (!files.length) { if (list && list.length) toast("Ese archivo no parece ser audio.", "error"); return; }
    state.batch = files.length > 1 ? files : [];
    $("title").value = "";
    loadAudio(files[0], files.length > 1);
    $("fBatch").hidden = files.length < 2;
    if (files.length > 1) {
      $("batchList").textContent = `${files.length} audios: ` + files.map((f) => f.name.replace(/\.[^.]+$/, "")).join(" · ");
      toast(`${files.length} audios cargados: elige en Exportar si quieres un vídeo por canción o uno solo.`, "ok");
    }
  }
  async function waitReady() {
    for (let k = 0; k < 400; k++) {
      if (state.fileBuf && audio.readyState >= 1 && isFinite(audio.duration) && audio.duration > 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("No se pudo leer uno de los audios del lote.");
  }
  async function mergeBatch(files) {
    initAudio();
    const bufs = [];
    for (const f of files) bufs.push(await state.audioCtx.decodeAudioData(await f.arrayBuffer()));
    const sr = bufs[0].sampleRate, total = bufs.reduce((s, b) => s + b.length, 0);
    const pcm = new DataView(new ArrayBuffer(44 + total * 4));
    const wr = (o, s) => { for (let i = 0; i < s.length; i++) pcm.setUint8(o + i, s.charCodeAt(i)); };
    wr(0, "RIFF"); pcm.setUint32(4, 36 + total * 4, true); wr(8, "WAVEfmt "); pcm.setUint32(16, 16, true);
    pcm.setUint16(20, 1, true); pcm.setUint16(22, 2, true); pcm.setUint32(24, sr, true); pcm.setUint32(28, sr * 4, true);
    pcm.setUint16(32, 4, true); pcm.setUint16(34, 16, true); wr(36, "data"); pcm.setUint32(40, total * 4, true);
    let o = 44;
    for (const b of bufs) {
      const L = b.getChannelData(0), R = b.numberOfChannels > 1 ? b.getChannelData(1) : L;
      for (let i = 0; i < b.length; i++, o += 4) {
        pcm.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true);
        pcm.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true);
      }
    }
    return new File([pcm.buffer], "Lote.wav", { type: "audio/wav" });
  }
  $("audioFile").addEventListener("change", (e) => takeFiles(e.target.files));
  const dz = $("dropzone");
  ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); }));
  dz.addEventListener("drop", (e) => takeFiles(e.dataTransfer.files));
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.target.closest && e.target.closest("#dropzone")) return;
    const f = e.dataTransfer.files[0];
    if (f) loadAudio(f);
  });

  /* ---------- Transporte ---------- */
  function togglePlay() {
    if (!state.hasAudio || state.exporting) return;
    if (state.audioCtx.state === "suspended") state.audioCtx.resume();
    if (audio.paused) audio.play(); else audio.pause();
  }
  $("btnPlay").addEventListener("click", togglePlay);
  audio.addEventListener("play", () => { $("icoPlay").style.display = "none"; $("icoPause").style.display = ""; });
  audio.addEventListener("pause", () => { $("icoPlay").style.display = ""; $("icoPause").style.display = "none"; });
  audio.addEventListener("loadedmetadata", () => { $("tDur").textContent = fmt(audio.duration); updateSummary(); });
  audio.addEventListener("timeupdate", () => {
    $("tCur").textContent = fmt(audio.currentTime);
    if (!seeking && audio.duration) $("seek").value = (audio.currentTime / audio.duration) * 1000;
  });
  let seeking = false;
  $("seek").addEventListener("input", () => {
    seeking = true;
    if (audio.duration) audio.currentTime = (val("seek") / 1000) * audio.duration;
  });
  $("seek").addEventListener("change", () => { seeking = false; });
  $("vol").addEventListener("input", () => { audio.volume = num("vol"); });
  $("btnLoop").addEventListener("click", () => {
    audio.loop = !audio.loop;
    $("btnLoop").setAttribute("aria-pressed", audio.loop);
  });
  function toggleMute() {
    audio.muted = !audio.muted;
    $("btnMute").setAttribute("aria-pressed", audio.muted);
    $("btnMute").textContent = audio.muted ? "Mute" : "Vol";
  }
  $("btnMute").addEventListener("click", toggleMute);

  /* ---------- Controles ---------- */
  function setStyle(s) {
    state.style = s;
    document.querySelectorAll(".style-btn").forEach((x) => x.classList.toggle("active", x.dataset.style === s));
    state.particles = [];
    state.peaks = null;
  }
  function setRatioUI(r) {
    document.querySelectorAll(".seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.ratio === r));
    if ($("xRatio")) $("xRatio").value = r;
    setRatio(r);
  }
  $("xRatio").addEventListener("input", () => { if (!state.exporting) { setRatioUI(val("xRatio")); saveSettings(); updateSummary(); } });
  $("styleGrid").addEventListener("click", (e) => {
    const b = e.target.closest(".style-btn");
    if (!b) return;
    setStyle(b.dataset.style);
    saveSettings();
  });
  $("ratioSeg").addEventListener("click", (e) => {
    const b = e.target.closest(".seg-btn");
    if (!b || state.exporting) return;
    setRatioUI(b.dataset.ratio);
    saveSettings();
  });

  PRESETS.forEach((p) => {
    const b = document.createElement("button");
    b.className = "preset";
    b.textContent = p.n;
    b.style.background = `linear-gradient(135deg, ${p.a}, ${p.b})`;
    b.addEventListener("click", () => {
      $("colA").value = p.a; $("colB").value = p.b; $("bgColor").value = p.bg;
      $("gradient").checked = true;
      saveSettings();
    });
    $("presets").appendChild(b);
  });


  /* ---------- Looks completos (estilo + colores + efectos) ---------- */
  const LOOKS = [
    { n: "Neón", style: "bars", a: "#8b5cf6", b: "#22d3ee", bg: "#0b0b12", glow: 14, thick: 10, count: 64, vignette: 0.4 },
    { n: "Synthwave", fx: "grid", style: "peaks", a: "#f472b6", b: "#22d3ee", bg: "#12061a", glow: 22, thick: 12, count: 48, vignette: 0.5 },
    { n: "Fuego", style: "waves", a: "#f97316", b: "#ef4444", bg: "#120806", glow: 18, thick: 8, count: 72, vignette: 0.5 },
    { n: "Océano", style: "area", a: "#38bdf8", b: "#2dd4bf", bg: "#04121a", glow: 12, thick: 8, count: 80, vignette: 0.35 },
    { n: "Reactor", fx: "stars", style: "radial", a: "#22d3ee", b: "#8b5cf6", bg: "#05060d", glow: 20, thick: 8, count: 56, vignette: 0.45 },
    { n: "Minimal", style: "mirror", a: "#ffffff", b: "#9ca3af", bg: "#000000", glow: 0, thick: 6, count: 48, vignette: 0 },
    { n: "Matrix", style: "dots", a: "#22c55e", b: "#a3e635", bg: "#030a05", glow: 16, thick: 7, count: 40, vignette: 0.5 },
    { n: "Estrellas", fx: "stars", style: "particles", a: "#fde68a", b: "#f472b6", bg: "#06060f", glow: 24, thick: 8, count: 64, vignette: 0.55 },
    { n: "Pulso", style: "ring", a: "#ef4444", b: "#f97316", bg: "#0d0505", glow: 20, thick: 8, count: 64, vignette: 0.5 },
  ];
  function applyLook(l) {
    $("colA").value = l.a; $("colB").value = l.b; $("bgColor").value = l.bg; $("gradient").checked = true;
    ["glow", "thick", "count", "vignette"].forEach((k) => { if (l[k] != null) $(k).value = l[k]; });
    $("bgFx").value = l.fx || "none";
    setStyle(l.style);
    state.smoothed = null;
    refreshVals(); saveSettings();
  }
  LOOKS.forEach((l) => {
    const b = document.createElement("button");
    b.className = "preset";
    b.textContent = l.n;
    b.style.background = `linear-gradient(135deg, ${l.a}, ${l.b})`;
    b.addEventListener("click", () => applyLook(l));
    $("looks").appendChild(b);
  });

  /* ---------- Proyecto: guardar / cargar ajustes ---------- */
  $("btnSaveProj").addEventListener("click", async () => {
    const o = { app: "music-visualizer-lab", v: 1, style: state.style, ratio: state.ratio };
    SAVE_IDS.forEach((id) => { if (/^x|^vol$/.test(id)) return; const el = $(id); o[id] = el.type === "checkbox" ? el.checked : el.value; });
    await window.MVL.saveBlob(new Blob([JSON.stringify(o, null, 2)], { type: "application/json" }), `${safeName()}.mvl.json`);
    toast("Ajustes guardados", "ok");
  });
  $("projFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const o = JSON.parse(await f.text());
      if (o.app !== "music-visualizer-lab") throw new Error("no es un archivo de ajustes");
      applySettings(o); state.smoothed = null; refreshVals(); saveSettings();
      toast("Ajustes cargados", "ok");
    } catch (err) { toast("No se pudo cargar: " + err.message, "error"); }
  });

  /* ---------- Tarjetas plegables ---------- */
  (function foldCards() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("mvl-fold") || "{}"); } catch (_) {}
    const small = window.matchMedia("(max-width: 700px)").matches;
    document.querySelectorAll("#view-visualizer .panel .card").forEach((card) => {
      const h = card.querySelector(":scope > h2");
      if (!h) return;
      const key = h.textContent.trim();
      h.tabIndex = 0; h.setAttribute("role", "button");
      const keepOpen = /^(audio|estilo)$/i.test(key);
      const initial = key in saved ? saved[key] : (small && !keepOpen);
      card.classList.toggle("collapsed", !!initial);
      const toggle = () => {
        card.classList.toggle("collapsed");
        saved[key] = card.classList.contains("collapsed");
        try { localStorage.setItem("mvl-fold", JSON.stringify(saved)); } catch (_) {}
      };
      h.addEventListener("click", toggle);
      h.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    });
  })();

  $("bgImage").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      state.bgImg = img;
      $("rowBgDim").style.display = "";
      $("bgRemove").style.display = "";
    };
    img.src = URL.createObjectURL(f);
  });
  $("bgRemove").addEventListener("click", () => {
    state.bgImg = null;
    $("rowBgDim").style.display = "none";
    $("bgRemove").style.display = "none";
    $("bgImage").value = "";
  });

  document.querySelectorAll("input, select").forEach((el) => {
    if (el.id === "audioFile" || el.id === "bgImage" || el.id === "seek") return;
    el.addEventListener("input", () => { refreshVals(); saveSettings(); });
  });

  $("btnReset").addEventListener("click", () => {
    applySettings(DEFAULTS);
    saveSettings();
    toast("Ajustes restablecidos", "ok");
  });

  const safeName = () => (state.outName || val("title") || "visualizer").replace(/[^\w\- ]+/g, "").trim() || "visualizer";

  $("btnSnap").addEventListener("click", () => {
    canvas.toBlob((b) => {
      if (!b) return;
      window.MVL.saveBlob(b, `${safeName()}.png`).then((r) => { if (isNative && r.where) toast(`Guardado en ${r.where}`, "ok"); });
    }, "image/png");
  });

  function toggleFull() {
    const w = $("canvasWrap");
    if (document.fullscreenElement) document.exitFullscreen();
    else if (w.requestFullscreen) w.requestFullscreen();
  }
  $("btnFull").addEventListener("click", toggleFull);

  document.addEventListener("keydown", (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== "range") return;
    if ($("exportDlg").open) return;
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    else if (e.code === "ArrowRight" && state.hasAudio) audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
    else if (e.code === "ArrowLeft" && state.hasAudio) audio.currentTime = Math.max(0, audio.currentTime - 5);
    else if (e.key === "m" || e.key === "M") toggleMute();
    else if (e.key === "f" || e.key === "F") toggleFull();
    else if ((e.key === "e" || e.key === "E") && state.hasAudio) openExport();
  });

  /* ---------- Análisis ---------- */
  function analyse() {
    const n = Math.round(num("count"));
    if (!state.smoothed || state.smoothed.length !== n) state.smoothed = new Float32Array(n);
    const sens = num("sens");
    const smooth = Math.pow(num("smooth"), state.dt); // independiente de los fps

    if (!state.offline) {
      if (state.analyser && state.hasAudio) {
        state.analyser.getByteFrequencyData(state.freq);
        state.analyser.getByteTimeDomainData(state.time);
      } else if (state.freq) {
        state.freq.fill(0);
        state.time.fill(128);
      }
    }
    if (!state.freq) { state.freq = new Uint8Array(1024); state.time = new Uint8Array(2048).fill(128); }

    const usable = Math.floor(state.freq.length * 0.75);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(Math.pow(i / n, 2) * usable);
      const b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / n, 2) * usable));
      let sum = 0;
      for (let k = a; k < b; k++) sum += state.freq[k];
      let v = (sum / (b - a) / 255) * sens;
      v *= 0.8 + (i / n) * 0.9;
      v = Math.min(1, v);
      state.smoothed[i] = state.smoothed[i] * smooth + v * (1 - smooth);
    }

    let bass = 0;
    for (let i = 1; i < 12; i++) bass += state.freq[i];
    bass = (bass / 11 / 255) * sens;
    state.bass = Math.min(1, bass);
    state.bassFlash = Math.max(state.bassFlash * Math.pow(0.85, state.dt), Math.max(0, state.bass - 0.55) * 2.2);
  }

  /* ---------- Análisis offline (FFT propia, determinista por fotograma) ---------- */
  const FFT_N = 2048;
  const fftRe = new Float32Array(FFT_N), fftIm = new Float32Array(FFT_N);
  const fftCos = new Float32Array(FFT_N / 2), fftSin = new Float32Array(FFT_N / 2);
  const fftRev = new Uint16Array(FFT_N);
  const blackman = new Float32Array(FFT_N);
  for (let i = 0; i < FFT_N / 2; i++) { fftCos[i] = Math.cos((2 * Math.PI * i) / FFT_N); fftSin[i] = -Math.sin((2 * Math.PI * i) / FFT_N); }
  for (let i = 0; i < FFT_N; i++) {
    let r = 0, x = i;
    for (let b = 0; b < 11; b++) { r = (r << 1) | (x & 1); x >>= 1; }
    fftRev[i] = r;
    blackman[i] = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_N) + 0.08 * Math.cos((4 * Math.PI * i) / FFT_N);
  }
  function fft() {
    for (let i = 0; i < FFT_N; i++) {
      const j = fftRev[i];
      if (j > i) {
        let t = fftRe[i]; fftRe[i] = fftRe[j]; fftRe[j] = t;
        t = fftIm[i]; fftIm[i] = fftIm[j]; fftIm[j] = t;
      }
    }
    for (let size = 2; size <= FFT_N; size <<= 1) {
      const half = size >> 1, step = FFT_N / size;
      for (let start = 0; start < FFT_N; start += size) {
        for (let k = 0, tw = 0; k < half; k++, tw += step) {
          const a = start + k, b = a + half;
          const tr = fftRe[b] * fftCos[tw] - fftIm[b] * fftSin[tw];
          const ti = fftRe[b] * fftSin[tw] + fftIm[b] * fftCos[tw];
          fftRe[b] = fftRe[a] - tr; fftIm[b] = fftIm[a] - ti;
          fftRe[a] += tr; fftIm[a] += ti;
        }
      }
    }
  }
  const smoothMag = new Float32Array(FFT_N / 2);
  function offlineFrame(mono, sr, t, dt) {
    const end = Math.floor(t * sr);
    const start = end - FFT_N + 1;
    if (!state.time) { state.time = new Uint8Array(FFT_N); state.freq = new Uint8Array(FFT_N / 2); }
    for (let i = 0; i < FFT_N; i++) {
      const idx = start + i;
      const s = idx >= 0 && idx < mono.length ? mono[idx] : 0;
      fftRe[i] = s * blackman[i];
      fftIm[i] = 0;
      state.time[i] = Math.max(0, Math.min(255, Math.round(s * 128 + 128)));
    }
    fft();
    const tc = Math.pow(0.6, dt);
    for (let k = 0; k < FFT_N / 2; k++) {
      const mag = Math.hypot(fftRe[k], fftIm[k]) / FFT_N;
      smoothMag[k] = tc * smoothMag[k] + (1 - tc) * mag;
      const db = 20 * Math.log10(smoothMag[k] + 1e-12);
      state.freq[k] = Math.max(0, Math.min(255, Math.floor(((db + 100) / 70) * 255)));
    }
  }

  /* ---------- Dibujo ---------- */
  function makeFill(x0, y0, x1, y1) {
    const a = col("colA"), b = col("colB");
    if (!$("gradient").checked) return a;
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    return g;
  }

  function drawBackground() {
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = val("bgColor");
    ctx.fillRect(0, 0, W, H);
    if (state.bgImg) {
      const iw = state.bgImg.width, ih = state.bgImg.height;
      const s = Math.max(W / iw, H / ih) * (1 + state.bass * num("bgPulse") * 0.08);
      const w = iw * s, h = ih * s;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(state.bgImg, (W - w) / 2, (H - h) / 2, w, h);
      ctx.fillStyle = `rgba(0,0,0,${num("bgDim")})`;
      ctx.fillRect(0, 0, W, H);
    }
    const fl = num("flash");
    if (fl > 0 && state.bassFlash > 0.01) {
      ctx.globalAlpha = Math.min(0.35, state.bassFlash * fl * 0.25);
      ctx.fillStyle = col("colA");
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  // Glow: el visualizador se dibuja una vez a 1/4 de resolución (casi gratis) y de ahí sale el glow;
  // después se dibuja nítido a resolución completa directamente sobre la imagen (sin capa intermedia).

  // Efectos de fondo deterministas (dependen solo del tiempo y de los graves)
  const STARS = (() => { let x = 12345; const r = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296); return Array.from({ length: 150 }, () => ({ x: r(), y: r(), z: r(), ph: r() * 6.28 })); })();
  function drawBgFx() {
    const fx = val("bgFx");
    if (fx === "none") return;
    const W = canvas.width, H = canvas.height, t = state.curTime || 0;
    ctx.save();
    if (fx === "stars") {
      ctx.fillStyle = col("colB");
      for (const s of STARS) {
        const y = (s.y + t * 0.012 * (0.3 + s.z)) % 1;
        ctx.globalAlpha = Math.min(1, 0.2 + 0.45 * s.z * (0.6 + 0.4 * Math.sin(t * (1 + s.z * 2) + s.ph)) + state.bass * 0.25 * s.z);
        const r = (0.7 + s.z * 1.9) * K * (1 + state.bass * 0.4);
        ctx.beginPath(); ctx.arc(s.x * W, y * H, r, 0, 6.2832); ctx.fill();
      }
    } else if (fx === "grid") {
      const hz = H * 0.58, cx = W / 2;
      ctx.strokeStyle = col("colB");
      ctx.lineWidth = Math.max(1, 1.6 * K);
      const rows = 14, mv = (t * 0.5) % 1;
      for (let k = 0; k < rows; k++) {
        const p = (k + mv) / rows, y = hz + (H - hz) * p * p;
        ctx.globalAlpha = 0.08 + 0.4 * p * (0.7 + state.bass * 0.6);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }
      for (let i = -12; i <= 12; i++) {
        ctx.globalAlpha = 0.28;
        ctx.beginPath(); ctx.moveTo(cx + i * W * 0.018, hz); ctx.lineTo(cx + i * W * 0.15, H); ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawStyle() {
    switch (state.style) {
      case "bars": drawBars(false); break;
      case "mirror": drawBars(true); break;
      case "area": drawArea(); break;
      case "wave": drawWave(); break;
      case "circle": drawCircle(); break;
      case "ring": drawRing(); break;
      case "dots": drawDots(); break;
      case "particles": drawParticles(); break;
      case "peaks": drawPeaks(); break;
      case "radial": drawRadial(); break;
      case "waves": drawWaves(); break;
    }
  }
  function drawGlow(g) {
    const W = canvas.width, H = canvas.height;
    glowAc.setTransform(1, 0, 0, 1, 0, 0);
    glowAc.clearRect(0, 0, glowA.width, glowA.height);
    glowAc.setTransform(glowA.width / W, 0, 0, glowA.height / H, 0, 0);
    ctx = glowAc;
    drawStyle();
    glowAc.setTransform(1, 0, 0, 1, 0, 0);
    ctx = mctx;
    glowBc.imageSmoothingQuality = "low"; glowCc.imageSmoothingQuality = "low";
    glowBc.globalCompositeOperation = "copy";
    glowBc.drawImage(glowA, 0, 0, glowB.width, glowB.height);
    glowCc.globalCompositeOperation = "copy";
    glowCc.globalAlpha = Math.min(1, (g / 40) * 0.9);
    glowCc.drawImage(glowA, 0, 0);
    glowCc.globalCompositeOperation = "lighter";
    glowCc.globalAlpha = Math.min(1, (g / 40) * 1.3);
    glowCc.drawImage(glowB, 0, 0, glowC.width, glowC.height);
    glowCc.globalAlpha = 1;
    mctx.imageSmoothingEnabled = true;
    mctx.imageSmoothingQuality = "low";
    mctx.globalCompositeOperation = "lighter";
    mctx.drawImage(glowC, 0, 0, W, H);
    mctx.globalCompositeOperation = "source-over";
  }

  function drawVignette() {
    const v = num("vignette");
    if (v <= 0) return;
    const W = canvas.width, H = canvas.height;
    const g = mctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${v})`);
    mctx.fillStyle = g;
    mctx.fillRect(0, 0, W, H);
  }

  // Solo traza el camino (sin rellenar): para clip, stroke o fill posterior
  function roundedPath(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
  }

  function drawBars(mirror) {
    const W = canvas.width, H = canvas.height;
    const n = state.smoothed.length;
    const pad = W * 0.08;
    const gap = Math.max(2 * K, num("thick") * 0.4 * K);
    const bw = (W - pad * 2 - gap * (n - 1)) / n;
    const base = mirror ? H * 0.5 : H * 0.78;
    const maxH = mirror ? H * 0.32 : H * 0.5;
    ctx.fillStyle = makeFill(0, base - maxH, 0, base + (mirror ? maxH : 0));
    for (let i = 0; i < n; i++) {
      const h = Math.max(3 * K, state.smoothed[i] * maxH);
      const x = pad + i * (bw + gap);
      const r = Math.min(bw / 2, h / 2, 6 * K);
      roundRect(x, base - h, bw, h, r);
      if (mirror) roundRect(x, base, bw, h, r);
    }
  }

  function drawArea() {
    const W = canvas.width, H = canvas.height;
    const n = state.smoothed.length;
    const pad = W * 0.08;
    const base = H * 0.78;
    const maxH = H * 0.5;
    const pts = [];
    for (let i = 0; i < n; i++) pts.push([pad + (i / (n - 1)) * (W - pad * 2), base - Math.max(2 * K, state.smoothed[i] * maxH)]);
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < n - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      ctx.lineTo(pts[n - 1][0], pts[n - 1][1]);
    };
    path();
    ctx.lineTo(pts[n - 1][0], base);
    ctx.lineTo(pts[0][0], base);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, base - maxH, 0, base);
    g.addColorStop(0, col("colA"));
    g.addColorStop(1, $("gradient").checked ? col("colB") : col("colA"));
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = g;
    ctx.fill();
    ctx.globalAlpha = 1;
    path();
    ctx.lineWidth = num("thick") * K * 0.6;
    ctx.lineJoin = "round";
    ctx.strokeStyle = makeFill(pad, 0, W - pad, 0);
    ctx.stroke();
  }

  function drawWave() {
    const W = canvas.width, H = canvas.height;
    const t = state.time;
    ctx.lineWidth = num("thick") * K;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = makeFill(0, 0, W, 0);
    ctx.beginPath();
    const step = Math.max(1, Math.floor(t.length / 512));
    const amp = H * 0.28 * num("sens");
    for (let i = 0; i < t.length; i += step) {
      const px = (i / t.length) * (W * 0.84) + W * 0.08;
      const py = H * 0.5 + ((t[i] - 128) / 128) * amp;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  function drawCircle() {
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const n = state.smoothed.length;
    const R = Math.min(W, H) * (0.2 + state.bass * 0.025);
    const maxL = Math.min(W, H) * 0.2;
    ctx.lineWidth = Math.max(2 * K, num("thick") * 0.6 * K);
    ctx.lineCap = "round";
    ctx.strokeStyle = makeFill(cx - R, cy - R, cx + R, cy + R);
    for (let i = 0; i < n; i++) {
      const idx = i < n / 2 ? i : n - 1 - i;
      const v = state.smoothed[Math.floor(idx * 2) % n];
      const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
      const l = 4 * K + v * maxL;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R);
      ctx.lineTo(cx + Math.cos(ang) * (R + l), cy + Math.sin(ang) * (R + l));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.96, 0, Math.PI * 2);
    ctx.lineWidth = 2 * K;
    ctx.globalAlpha = 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawRing() {
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const t = state.time;
    const R = Math.min(W, H) * (0.22 + state.bass * 0.03);
    const amp = Math.min(W, H) * 0.12 * num("sens");
    const N = 360;
    ctx.lineWidth = num("thick") * K * 0.8;
    ctx.lineJoin = "round";
    ctx.strokeStyle = makeFill(cx - R, cy - R, cx + R, cy + R);
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const j = Math.floor(((i % N) / N) * (t.length / 2));
      const m = i < N / 2 ? j : Math.floor(((N - i) / N) * (t.length / 2));
      const d = ((t[m] - 128) / 128) * amp;
      const ang = (i / N) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(ang) * (R + d), y = cy + Math.sin(ang) * (R + d);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  function drawDots() {
    const W = canvas.width, H = canvas.height;
    const n = state.smoothed.length;
    const pad = W * 0.08;
    const col = (W - pad * 2) / n;
    const rows = 14;
    const maxH = H * 0.5;
    const base = H * 0.78;
    const r = Math.max(2 * K, Math.min(col * 0.38, num("thick") * 0.9 * K));
    ctx.fillStyle = makeFill(0, base - maxH, 0, base);
    for (let i = 0; i < n; i++) {
      const lit = Math.round(state.smoothed[i] * rows);
      for (let j = 0; j < lit; j++) {
        ctx.beginPath();
        ctx.arc(pad + col * i + col / 2, base - (j / rows) * maxH, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }


  // Picos que caen despacio sobre las barras
  function stepPeaks() {
    const n = state.smoothed.length;
    if (!state.peaks || state.peaks.length !== n) state.peaks = new Float32Array(n);
    for (let i = 0; i < n; i++) state.peaks[i] = Math.max(state.smoothed[i], state.peaks[i] - 0.012 * state.dt);
  }
  function drawPeaks() {
    drawBars(false);
    const W = canvas.width, H = canvas.height;
    const n = state.smoothed.length;
    const pad = W * 0.08;
    const gap = Math.max(2 * K, num("thick") * 0.4 * K);
    const bw = (W - pad * 2 - gap * (n - 1)) / n;
    const base = H * 0.78, maxH = H * 0.5;
    const ch = Math.max(3 * K, bw * 0.28);
    ctx.fillStyle = col("colB");
    for (let i = 0; i < n; i++) {
      const y = base - Math.max(3 * K, state.peaks[i] * maxH) - ch * 1.8;
      roundRect(pad + i * (bw + gap), y, bw, ch, Math.min(ch / 2, bw / 2));
    }
  }
  // Barras que salen en abanico desde un círculo que gira despacio
  function drawRadial() {
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const n = state.smoothed.length;
    const R = Math.min(W, H) * (0.17 + state.bass * 0.03);
    const maxL = Math.min(W, H) * 0.26;
    const rot = (state.curTime || 0) * 0.12;
    const bw = Math.max(2 * K, Math.min((2 * Math.PI * R) / (n * 2) * 0.8, num("thick") * 0.8 * K));
    ctx.fillStyle = makeFill(cx - R - maxL, cy - R - maxL, cx + R + maxL, cy + R + maxL);
    for (let i = 0; i < n * 2; i++) {
      const idx = i < n ? i : 2 * n - 1 - i;
      const v = state.smoothed[idx];
      const l = 3 * K + v * maxL;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot + (i / (n * 2)) * Math.PI * 2);
      roundRect(-bw / 2, -R - l, bw, l, Math.min(bw / 2, 4 * K));
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, R * (0.55 + state.bassFlash * 0.12), 0, Math.PI * 2);
    ctx.globalAlpha = 0.22 + state.bassFlash * 0.3;
    ctx.fillStyle = col("colA");
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  // Tres ondas rellenas y simétricas, como una montaña de sonido
  function drawWaves() {
    const W = canvas.width, H = canvas.height;
    const n = state.smoothed.length;
    const pad = W * 0.06, cy = H * 0.5, maxH = H * 0.34;
    const a = col("colA"), b = $("gradient").checked ? col("colB") : col("colA");
    const layers = [[1, 0.28, a], [0.7, 0.4, b], [0.42, 0.55, a]];
    for (const [sc, al, col] of layers) {
      const pts = [];
      for (let i = 0; i < n; i++) {
        const v = (state.smoothed[i] * 0.6 + state.smoothed[Math.max(0, i - 1)] * 0.2 + state.smoothed[Math.min(n - 1, i + 1)] * 0.2) * sc;
        pts.push([pad + (i / (n - 1)) * (W - pad * 2), Math.max(2 * K, v * maxH)]);
      }
      ctx.beginPath();
      ctx.moveTo(pts[0][0], cy - pts[0][1]);
      for (let i = 1; i < n - 1; i++) {
        ctx.quadraticCurveTo(pts[i][0], cy - pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, cy - (pts[i][1] + pts[i + 1][1]) / 2);
      }
      ctx.lineTo(pts[n - 1][0], cy - pts[n - 1][1]);
      for (let i = n - 1; i > 0; i--) {
        ctx.quadraticCurveTo(pts[i][0], cy + pts[i][1], (pts[i][0] + pts[i - 1][0]) / 2, cy + (pts[i][1] + pts[i - 1][1]) / 2);
      }
      ctx.lineTo(pts[0][0], cy + pts[0][1]);
      ctx.closePath();
      ctx.globalAlpha = al;
      ctx.fillStyle = col;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function stepParticles() {
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const dt = state.dt;
    const want = (state.bass * 8 + 1) * dt;
    let spawn = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
    for (let i = 0; i < spawn; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = (1.5 + Math.random() * 3 + state.bass * 6) * K;
      state.particles.push({
        x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life: 1, size: (1 + Math.random() * num("thick") * 0.5) * K,
      });
    }
    if (state.particles.length > 1500) state.particles.splice(0, state.particles.length - 1500);
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.life -= 0.012 * dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }
  }
  function drawParticles() {
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const a = col("colA"), b = col("colB");
    const grad = $("gradient").checked;
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      ctx.globalAlpha = p.life;
      ctx.fillStyle = i % 2 && grad ? b : a;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = makeFill(cx - 60 * K, cy - 60 * K, cx + 60 * K, cy + 60 * K);
    ctx.beginPath();
    ctx.arc(cx, cy, (24 + state.bass * 40) * K, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawCover() {
    const img = state.coverImg;
    if (!img) return;
    const W = canvas.width, H = canvas.height, m = Math.min(W, H);
    const size = m * num("coverSize") * (1 + state.bass * num("coverPulse"));
    const pos = val("coverPos");
    const pad = m * 0.05;
    let cx = W / 2, cy = H / 2;
    if (pos === "bl") { cx = pad + size / 2; cy = H - pad - size / 2; }
    else if (pos === "br") { cx = W - pad - size / 2; cy = H - pad - size / 2; }
    else if (pos === "tl") { cx = pad + size / 2; cy = pad + size / 2; }
    else if (pos === "tr") { cx = W - pad - size / 2; cy = pad + size / 2; }
    const x = cx - size / 2, y = cy - size / 2;
    ctx.save();
    const shape = val("coverShape");
    if (shape === "circle") { ctx.beginPath(); ctx.arc(cx, cy, size / 2, 0, Math.PI * 2); ctx.closePath(); }
    else if (shape === "round") roundedPath(x, y, size, size, size * 0.14);
    else { ctx.beginPath(); ctx.rect(x, y, size, size); }
    ctx.clip();
    const s = Math.max(size / img.width, size / img.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, cx - (img.width * s) / 2, cy - (img.height * s) / 2, img.width * s, img.height * s);
    ctx.restore();
    // aro
    ctx.save();
    ctx.lineWidth = Math.max(2, 3 * K);
    ctx.strokeStyle = col("colA");
    ctx.globalAlpha = 0.9;
    if (shape === "circle") { ctx.beginPath(); ctx.arc(cx, cy, size / 2, 0, Math.PI * 2); }
    else if (shape === "round") roundedPath(x, y, size, size, size * 0.14);
    else { ctx.beginPath(); ctx.rect(x, y, size, size); }
    ctx.stroke();
    ctx.restore();
  }

  function drawProgress() {
    if (!$("progShow").checked || !state.curDur) return;
    const W = canvas.width, H = canvas.height;
    const th = num("progThick") * K;
    const padX = W * 0.06;
    const fs = Math.round(Math.min(W, H) * 0.022);
    const showT = $("progTime").checked;
    const y = val("progPos") === "top" ? H * 0.045 : H * 0.945;
    const frac = Math.max(0, Math.min(1, state.curTime / state.curDur));
    const x0 = padX + (showT ? fs * 3.2 : 0), x1 = W - padX - (showT ? fs * 3.2 : 0);
    ctx.save();
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = "#ffffff";
    roundedPath(x0, y - th / 2, x1 - x0, th, th / 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = makeFill(x0, 0, x1, 0);
    if (frac > 0) { roundedPath(x0, y - th / 2, Math.max(th, (x1 - x0) * frac), th, th / 2); ctx.fill(); }
    if (showT) {
      ctx.fillStyle = val("textColor");
      ctx.font = `500 ${fs}px "JetBrains Mono", monospace`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "right";
      ctx.fillText(fmt(state.curTime), x0 - fs * 0.6, y);
      ctx.textAlign = "left";
      ctx.fillText(fmt(state.curDur), x1 + fs * 0.6, y);
    }
    ctx.restore();
  }


  /* ---------- Letra sincronizada (LRC) ---------- */
  function parseLrc(text) {
    const out = [];
    let offset = 0;
    for (const raw of text.split(/\r?\n/)) {
      const off = /^\[offset:\s*(-?\d+)\]/i.exec(raw.trim());
      if (off) { offset = parseInt(off[1], 10) / 1000; continue; }
      const tags = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      if (!tags.length) continue;
      const line = raw.replace(/\[[^\]]*\]/g, "").trim();
      for (const t of tags) out.push({ t: parseInt(t[1], 10) * 60 + parseFloat(t[2].replace(":", ".")) + offset, text: line });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  $("lrcFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    const lines = parseLrc(await f.text());
    if (!lines.length) { toast("No se encontraron líneas con tiempo en ese archivo.", "error"); return; }
    state.lyrics = lines;
    $("lrcOpts").style.display = ""; $("lrcRemove").style.display = "";
    toast(`Letra cargada: ${lines.length} líneas`, "ok");
  });
  $("lrcRemove").addEventListener("click", () => {
    state.lyrics = null;
    $("lrcOpts").style.display = "none"; $("lrcRemove").style.display = "none";
  });
  function drawLyrics() {
    const L = state.lyrics;
    if (!L || !L.length) return;
    const t = (state.curTime || 0) - num("lrcOffset");
    let lo = 0, hi = L.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (L[mid].t <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx < 0) return;
    const W = canvas.width, H = canvas.height;
    const fs = Math.round(Math.min(W, H) * 0.05 * num("lrcSize"));
    const pos = val("lrcPos");
    const y = pos === "top" ? H * 0.16 : pos === "middle" ? H * 0.5 : H * 0.93 - fs * (num("lrcSize") > 0 && $("lrcNext").checked ? 1.3 : 0);
    const fam = `"${val("font")}", sans-serif`;
    const since = t - L[idx].t;
    const fade = Math.min(1, since / 0.25);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 0;
    ctx.fillStyle = val("textColor");
    ctx.globalAlpha = fade;
    ctx.font = `700 ${fs}px ${fam}`;
    if (L[idx].text) ctx.fillText(L[idx].text, W / 2, y + (1 - fade) * fs * 0.25, W * 0.9);
    if ($("lrcNext").checked && idx + 1 < L.length && L[idx + 1].text) {
      ctx.globalAlpha = 0.45;
      ctx.font = `500 ${Math.round(fs * 0.62)}px ${fam}`;
      ctx.fillText(L[idx + 1].text, W / 2, y + fs * 1.05, W * 0.9);
    }
    ctx.restore();
  }

  function drawText() {
    const W = canvas.width, H = canvas.height;
    const title = val("title"), artist = val("artist");
    if (!title && !artist) return;
    const pos = val("textPos");
    const fam = `"${val("font")}", sans-serif`;
    const fs = Math.round(Math.min(W, H) * 0.06 * num("textSize"));
    const y0 = pos === "top" ? H * 0.1 : pos === "middle" ? H * 0.5 - fs * 0.4 : H * 0.88 - (artist ? fs * 0.9 : 0);
    ctx.save();
    ctx.fillStyle = val("textColor");
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    if (title) {
      ctx.font = `700 ${fs}px ${fam}`;
      ctx.fillText(title, W / 2, y0 + fs * 0.4, W * 0.88);
    }
    if (artist) {
      ctx.globalAlpha = 0.7;
      ctx.font = `500 ${Math.round(fs * 0.5)}px ${fam}`;
      ctx.fillText(artist, W / 2, y0 + fs * (title ? 1.3 : 0.4), W * 0.88);
    }
    ctx.restore();
  }

  function render() {
    K = Math.min(canvas.width, canvas.height) / BASE_SHORT;
    analyse();
    ensureLayers();
    ctx = mctx;
    drawBackground();
    drawBgFx();
    if (state.style === "particles") stepParticles();
    else if (state.style === "peaks") stepPeaks();
    const g = num("glow");
    if (g > 0) drawGlow(g);
    ctx = mctx;
    drawStyle();
    drawVignette();
    drawCover();
    drawText();
    drawLyrics();
    drawProgress();
  }

  let lastT = performance.now();
  let frameEma = 16.7, slowFor = 0, previewShort = BASE_SHORT;
  function loop(now) {
    requestAnimationFrame(loop);
    const dtMs = (now || performance.now()) - lastT;
    // Si la vista previa va a menos de ~35 fps de forma sostenida (móviles / equipos lentos), baja su resolución
    if (!state.exporting && state.hasAudio && !audio.paused && dtMs < 250) {
      frameEma = frameEma * 0.9 + dtMs * 0.1;
      slowFor = frameEma > 29 ? slowFor + 1 : 0;
      if (slowFor > 90 && previewShort > 360) {
        previewShort = previewShort > 540 ? 540 : 360; slowFor = 0; frameEma = 16.7;
        setRatio(state.ratio, previewShort);
        toast(`Vista previa a ${previewShort}p para ir más fluida (la exportación no cambia)`);
      }
    }
    state.dt = Math.max(0.3, Math.min(3, dtMs / (1000 / 60)));
    lastT = now || performance.now();
    if (!state.exporting) {
      state.curTime = audio.currentTime || 0;
      state.curDur = audio.duration || 0;
      render();
    }
  }

  /* ---------- Guardado de archivos (web, Android) y pantalla activa ---------- */
  const cap = window.Capacitor;
  const isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const nativePlugin = (n) => (cap && ((cap.Plugins && cap.Plugins[n]) || (cap.registerPlugin ? cap.registerPlugin(n) : null))) || null;
  const MIMES = { mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", opus: "audio/ogg", ogg: "audio/ogg", flac: "audio/flac", wav: "audio/wav", png: "image/png", json: "application/json" };
  // Guarda un archivo. En Android va a carpetas públicas (Películas, Música, Imágenes, Descargas / MusicVisualizer).
  async function saveBlob(blob, name) {
    if (isNative) {
      const b64 = (buf) => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
      const CH = 3 * 1024 * 1024; // múltiplo de 3 -> base64 sin relleno entre trozos
      const MS = nativePlugin("MediaSaver");
      if (MS) {
        try {
          const ext = (name.split(".").pop() || "").toLowerCase();
          const { id, where } = await MS.begin({ name, mime: blob.type || MIMES[ext] || "application/octet-stream" });
          for (let off = 0; off < blob.size; off += CH) await MS.append({ id, data: b64(await blob.slice(off, off + CH).arrayBuffer()) });
          const { uri } = await MS.finish({ id });
          return { where, uri };
        } catch (e) { /* Android antiguo o sin permiso: se usa la carpeta de la app */ }
      }
      const FS = nativePlugin("Filesystem");
      if (FS) {
        const path = `MusicVisualizer/${name}`;
        let uri = null, lastErr = null;
        for (const directory of ["EXTERNAL", "DATA"]) {
          try {
            try { await FS.deleteFile({ path, directory }); } catch (_) {}
            for (let off = 0; off < blob.size; off += CH) {
              const data = b64(await blob.slice(off, off + CH).arrayBuffer());
              if (off === 0) await FS.writeFile({ path, data, directory, recursive: true });
              else await FS.appendFile({ path, data, directory });
            }
            uri = (await FS.getUri({ path, directory })).uri;
            break;
          } catch (e) { lastErr = e; }
        }
        if (!uri) throw lastErr || new Error("no se pudo escribir el archivo");
        const SH = nativePlugin("Share");
        if (SH) { try { await SH.share({ title: name, url: uri, dialogTitle: "Guardar o compartir" }); } catch (_) {} }
        return { where: `Android/data/com.ikerplays.musicvisualizer/files/${path}`, uri };
      }
      throw new Error("el guardado nativo no está disponible");
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return { where: name };
  }
  function showExportError(err) {
    // El diálogo se queda abierto con el error visible (en el móvil un aviso que desaparece no se llega a leer)
    $("xProgressWrap").hidden = true;
    $("exportBody").hidden = false;
    $("xStart").disabled = false;
    $("xStart").textContent = "Reintentar exportación";
    $("xWarn").hidden = false;
    $("xWarn").textContent = "La exportación falló: " + ((err && err.message) || err) + ". Prueba con menos resolución/fps u otro códec.";
    toast("La exportación falló. Mira el aviso del diálogo.", "error");
  }
  window.addEventListener("error", (e) => { try { toast("Error: " + (e.message || e.error), "error"); } catch (_) {} });
  window.addEventListener("unhandledrejection", (e) => { try { toast("Error: " + ((e.reason && e.reason.message) || e.reason), "error"); } catch (_) {} });
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
      else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (_) {}
  }

  /* ---------- Exportación offline (WebCodecs + mediabunny) ---------- */
  // key: códec de mediabunny · container: mp4 | webm
  const CODECS = [
    { id: "h264", key: "avc", label: "MP4 · H.264 (el más compatible)", container: "mp4" },
    { id: "hevc", key: "hevc", label: "MP4 · H.265 / HEVC", container: "mp4" },
    { id: "av1", key: "av1", label: "MP4 · AV1 (más pequeño)", container: "mp4" },
    { id: "vp9", key: "vp9", label: "WebM · VP9", container: "webm" },
    { id: "vp8", key: "vp8", label: "WebM · VP8", container: "webm" },
  ];
  const MAX_BPS = 250e6;
  let MB = null;
  async function loadMB() {
    if (MB) return MB;
    MB = await import("./vendor/mediabunny.min.mjs");
    return MB;
  }
  const hasWebCodecs = () => typeof VideoEncoder !== "undefined";

  function exportParams() {
    const short = parseInt(val("xRes"), 10);
    const fps = parseInt(val("xFps"), 10);
    const [w, h] = dimsFor(state.ratio, short);
    const manual = parseFloat(val("xBitrate"));
    // bits por píxel a 60 fps de referencia; con más fps crece menos que lineal (fotogramas muy parecidos)
    // y los códecs modernos necesitan menos para la misma calidad -> archivos más pequeños.
    const EFF = { h264: 1, hevc: 0.7, av1: 0.6, vp9: 0.75, vp8: 1 };
    const eff = EFF[val("xCodec")] || 1;
    let bps = manual > 0 ? manual * 1e6 : w * h * 60 * Math.pow(fps / 60, 0.7) * parseFloat(val("xQuality")) * eff;
    bps = Math.round(Math.max(1e6, Math.min(MAX_BPS, bps)));
    const range = val("xRange");
    const full = audio.duration || 0;
    const dur = range === "full" ? full : Math.min(full, parseFloat(range));
    const dm = val("xDup");
    const half = dm === "half" || (dm === "auto" && fps >= 90);
    return { short, fps, w, h, bps, dur, half };
  }

  // Tiempo estimado a partir de la velocidad medida en tus exportaciones anteriores (píxeles·fotograma/s)
  const speedKey = (p) => `mvl-speed-wc-${p.half ? "h" : "f"}`;
  function estimateHtml(p) {
    try {
      const sp = parseFloat(localStorage.getItem(speedKey(p)));
      if (!(sp > 0) || !p.dur) return "";
      return `<br>Tiempo estimado: <b>~${fmt((p.dur * p.fps * p.w * p.h) / sp)}</b> <span class="dim">(según tus exportaciones anteriores)</span>`;
    } catch (_) { return ""; }
  }
  function rememberSpeed(p, seconds) {
    try { if (seconds > 1) localStorage.setItem(speedKey(p), String((Math.ceil(p.dur * p.fps) * p.w * p.h) / seconds)); } catch (_) {}
  }

  let sumToken = 0;
  async function updateSummary() {
    if (!state.hasAudio && !$("exportDlg").open) return;
    const token = ++sumToken;
    const p = exportParams();
    const mb = (p.bps * p.dur) / 8 / 1e6;
    const size = mb >= 1000 ? (mb / 1000).toFixed(2) + " GB" : Math.round(mb) + " MB";
    $("xSummary").innerHTML =
      `Salida: <b>${p.w}×${p.h}</b> (${p.w > p.h ? "horizontal" : p.w < p.h ? "vertical" : "cuadrado"}) · <b>${p.fps} fps</b> · <b>${(p.bps / 1e6).toFixed(1)} Mbps</b><br>` +
      `Duración: <b>${fmt(p.dur)}</b> · Tamaño aprox.: <b>${p.dur ? size : "—"}</b>` + estimateHtml(p);

    const warns = [];
    if (desktop) {
      state.autoHw = await hwCodecs(p);
      if (token !== sumToken) return;
    }
    if (!hasWebCodecs()) {
      warns.push("Tu navegador no soporta WebCodecs. Usa Chrome, Edge o Safari actualizados.");
      $("xCodec").innerHTML = "";
      $("xStart").disabled = true;
    } else {
      let enc = [];
      try {
        const m = await loadMB();
        const checks = await Promise.all(CODECS.map((c) =>
          m.canEncodeVideo(c.key, { width: p.w, height: p.h, bitrate: p.bps, frameRate: p.fps }).catch(() => false)));
        enc = CODECS.filter((_, i) => checks[i] && (!hwForced() || state.autoHw.has(_.id)));
      } catch (err) {
        warns.push("No se pudo cargar el codificador (" + ((err && err.message) || err) + "). Si abres el archivo con doble clic no funciona: usa Netlify, un servidor local o la app.");
      }
      if (token !== sumToken) return;
      const sel = $("xCodec");
      const prev = sel.value || state.prefCodec;
      sel.innerHTML = "";
      enc.forEach((c) => { const o = document.createElement("option"); o.value = c.id; o.textContent = c.label; sel.appendChild(o); });
      if (prev && enc.some((c) => c.id === prev)) sel.value = prev;
      $("xStart").disabled = !enc.length;
      if (!enc.length && !warns.length) warns.push(`Tu equipo no puede codificar ${p.w}×${p.h} a ${p.fps} fps con ningún códec. Baja la resolución o los fps.`);
    }
    if (desktop) {
      const names = { h264: "H.264", hevc: "HEVC", av1: "AV1", vp9: "VP9", vp8: "VP8" };
      const g = [...(state.autoHw || [])].map((k) => names[k]).join(", ");
      warns.push(g ? `Codificación por GPU disponible para: ${g}.` : "No se detectó codificación por GPU para estos ajustes: se usará la CPU y será más lento.");
    }
    if (!desktop) {
      const m = /Chrome\/([\d.]+)/.exec(navigator.userAgent);
      warns.push(`Diagnóstico: ${isNative ? "app Android" : "navegador"} · Chrome/WebView ${m ? m[1] : "?"} · VideoEncoder ${typeof VideoEncoder !== "undefined" ? "sí" : "NO"} · AudioEncoder ${typeof AudioEncoder !== "undefined" ? "sí" : "NO"} · códecs de vídeo disponibles: ${$("xCodec").options.length}${isNative ? " · guardado nativo " + (cap.Plugins && cap.Plugins.Filesystem ? "sí" : "NO") : ""}`);
    }
    if (!desktop && typeof AudioEncoder === "undefined") warns.push("Este navegador no puede codificar audio: el vídeo saldrá sin sonido. Actualiza Android System WebView / Chrome.");
    if (p.short >= 4320) warns.push("8K: el soporte depende de tu GPU y navegador. Si ves el códec en la lista, tu equipo puede intentarlo, pero tardará bastante.");
    if (mb > 2000 && !window.showSaveFilePicker) warns.push("El archivo será grande y este navegador lo guarda en memoria al terminar. Usa Chrome o Edge para escribir directo a disco.");
    $("xWarn").hidden = warns.length === 0;
    $("xWarn").innerHTML = warns.join("<br>");
  }
  ["xRes", "xFps", "xQuality", "xBitrate", "xRange", "xDup", "xHw", "xGpu"].forEach((id) => $(id).addEventListener("input", updateSummary));

  // Presets rápidos de exportación
  const XP = {
    yt1080: { res: "1080", fps: "60", ratio: "16:9" },
    yt4k: { res: "2160", fps: "60", ratio: "16:9" },
    "4k120": { res: "2160", fps: "120", ratio: "16:9" },
    fast: { res: "720", fps: "30", ratio: "16:9" },
    short: { res: "1080", fps: "30", ratio: "9:16" },
    ig: { res: "1080", fps: "30", ratio: "4:5" },
  };
  $("xPresets").addEventListener("click", (e) => {
    const b = e.target.closest(".pill");
    if (!b) return;
    const pr = XP[b.dataset.p];
    $("xRes").value = pr.res; $("xFps").value = pr.fps;
    if (pr.ratio) setRatioUI(pr.ratio);
    saveSettings();
    updateSummary();
  });

  /* ---------- Codificación por GPU en la app de escritorio ---------- */
  // Se comprueba qué códecs codifica la GPU de verdad (sin leer píxeles a la CPU) y se usan esos.
  const WC_STR = { h264: "avc1.640034", hevc: "hvc1.1.6.L153.B0", av1: "av01.0.12M.08", vp9: "vp09.00.51.08", vp8: "vp8" };
  async function hwCodecs(p) {
    const ok = new Set();
    if (typeof VideoEncoder === "undefined") return ok;
    await Promise.all(Object.keys(WC_STR).map(async (id) => {
      try {
        const r = await VideoEncoder.isConfigSupported({ codec: WC_STR[id], width: p.w, height: p.h, framerate: p.fps, bitrate: p.bps, hardwareAcceleration: "prefer-hardware" });
        if (r.supported) ok.add(id);
      } catch (_) {}
    }));
    return ok;
  }
  const hwForced = () => !!desktop && !!(state.autoHw && state.autoHw.size) && val("xHw") !== "prefer-software";

  // Regulador de uso: tras cada fotograma espera work*(1/u-1) ms, así la GPU trabaja ~u % del tiempo.
  function makeThrottle() {
    const u = Math.min(1, Math.max(0.3, (parseInt(val("xGpu"), 10) || 100) / 100));
    let last = performance.now();
    return async function throttle() {
      const now = performance.now();
      if (u < 1) {
        const idle = (now - last) * (1 / u - 1);
        if (idle >= 1) await new Promise((r) => setTimeout(r, Math.min(idle, 250)));
      }
      last = performance.now();
    };
  }

  $("xCodec").addEventListener("input", () => { state.prefCodec = val("xCodec"); updateSummary(); });

  function openExport() {
    if (!state.hasAudio || state.exporting) return;
    $("xProgressWrap").hidden = true;
    $("exportBody").hidden = false;
    $("xStart").textContent = "Empezar exportación";
    updateSummary();
    $("exportDlg").showModal();
  }
  $("btnExport").addEventListener("click", openExport);
  $("dlgClose").addEventListener("click", () => closeOrCancel());
  $("xCancel").addEventListener("click", () => closeOrCancel());
  $("exportDlg").addEventListener("cancel", (e) => { if (state.exporting) { e.preventDefault(); closeOrCancel(); } });
  function closeOrCancel() {
    if (state.exporting) { state.cancelled = true; return; }
    $("exportDlg").close();
  }

  const yieldUI = () => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = () => res(); c.port2.postMessage(0); });


  /* ---------- Prueba de rendimiento: dónde está el límite de tu equipo ---------- */
  async function runBench() {
    if (state.exporting || !hasWebCodecs()) return;
    const out = $("xBenchOut"), btn = $("xBench");
    const p = exportParams();
    const codec = CODECS.find((c) => c.id === val("xCodec"));
    if (!codec) { toast("Elige un códec disponible.", "error"); return; }
    out.hidden = false; btn.disabled = true; $("xStart").disabled = true;
    state.exporting = true; state.offline = true; state.curTime = 1; state.curDur = 10;
    const sr = 48000, mono = new Float32Array(sr * 4);
    for (let i = 0; i < mono.length; i++) mono[i] = 0.4 * Math.sin(i * 0.05) + 0.3 * Math.sin(i * 0.31) * Math.sin(i * 0.0004);
    state.dt = (p.half ? 2 : 1) * 60 / p.fps;
    const N = 60;
    let enc = null;
    try {
      setRatio(state.ratio, p.short);
      const cfg = { codec: WC_STR[codec.id], width: p.w, height: p.h, bitrate: p.bps, framerate: p.fps, latencyMode: val("xLat") === "realtime" ? "realtime" : "quality", hardwareAcceleration: hwForced() ? "prefer-hardware" : val("xHw") };
      const sup = await VideoEncoder.isConfigSupported(cfg);
      if (!sup.supported) throw new Error("tu equipo no puede codificar con estos ajustes");
      const frame = (i) => { offlineFrame(mono, sr, 1 + i / p.fps, state.dt); state.curTime = 1 + i / p.fps; render(); };
      for (let i = 0; i < 6; i++) frame(i); // calentamiento
      const flushGpu = () => { const v = new VideoFrame(canvas, { timestamp: 0 }); v.close(); };

      out.textContent = "Midiendo dibujo…";
      await yieldUI();
      let t = performance.now();
      for (let i = 0; i < N; i++) { frame(i); flushGpu(); if (i % 8 === 7) await yieldUI(); }
      const drawMs = (performance.now() - t) / N;

      out.textContent = "Midiendo codificador…";
      await yieldUI();
      let encErr = null;
      enc = new VideoEncoder({ output: () => {}, error: (e) => { encErr = e; } });
      enc.configure(cfg);
      frame(0);
      const ts = (i) => Math.round((i * 1e6) / p.fps);
      const pump = async (n, each) => {
        for (let i = 0; i < n; i++) {
          if (encErr) throw encErr;
          if (each) frame(i);
          const vf = new VideoFrame(canvas, { timestamp: ts(i) });
          enc.encode(vf, { keyFrame: i % (p.fps * 2) === 0 });
          vf.close();
          while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
        }
        await enc.flush();
      };
      t = performance.now();
      await pump(N, false);
      const encMs = (performance.now() - t) / N;
      enc.close(); enc = null;

      out.textContent = "Midiendo todo junto…";
      await yieldUI();
      enc = new VideoEncoder({ output: () => {}, error: (e) => { encErr = e; } });
      enc.configure(cfg);
      t = performance.now();
      await pump(N, true);
      const allMs = (performance.now() - t) / N;
      enc.close(); enc = null;

      const mult = p.half ? 2 : 1;
      const f = (ms) => (1000 / ms).toFixed(0);
      const bottleneck = drawMs > encMs * 1.15 ? "el dibujo (tu CPU/GPU dibujando el canvas)" : encMs > drawMs * 1.15 ? "el codificador de vídeo" : "ambos están igualados";
      out.innerHTML = `<b>Resultado a ${p.w}×${p.h}</b> (${codec.id.toUpperCase()}, ${hwForced() ? "GPU" : "codificador del sistema"})<br>` +
        `Solo dibujar: <b>${drawMs.toFixed(1)} ms</b> (${f(drawMs)} fps) · Solo codificar: <b>${encMs.toFixed(1)} ms</b> (${f(encMs)} fps)<br>` +
        `Todo junto: <b>${allMs.toFixed(1)} ms</b> → <b>${(Number(f(allMs)) * mult).toFixed(0)} fps</b> de vídeo${mult > 1 ? " (con fotogramas repetidos)" : ""} · ${(Number(f(allMs)) * mult / p.fps).toFixed(2)}× tiempo real<br>` +
        `Límite: <b>${bottleneck}</b>.` +
        (Number(f(allMs)) * mult < p.fps ? `<br>Con estos ajustes no llegas a ${p.fps} fps estables: baja resolución o fps, o prueba «Velocidad máxima».` : `<br>Llegas a ${p.fps} fps con margen.`);
    } catch (err) {
      out.textContent = "No se pudo medir: " + ((err && err.message) || err);
    }
    try { if (enc) enc.close(); } catch (_) { /* ya cerrado */ }
    state.offline = false; state.exporting = false; state.dt = 1;
    setRatio(state.ratio); state.smoothed = null;
    btn.disabled = false; $("xStart").disabled = false;
  }
  $("xBench").addEventListener("click", runBench);

  async function decodeSong() {
    if (!state.fileBuf) throw new Error("El audio aún se está leyendo; espera un segundo y reintenta.");
    return await state.audioCtx.decodeAudioData(state.fileBuf.slice(0));
  }

  // "Manejador de archivo" para la app de escritorio: createWritable() devuelve un WritableStream que escribe en disco.
  function desktopFileHandle(outPath) {
    let id = null;
    return {
      name: outPath.replace(/^.*[\\/]/, ""),
      path: outPath,
      async createWritable() {
        const r = await desktop.fileOpen(outPath);
        if (!r.ok) throw new Error(r.error || "No se pudo crear el archivo");
        id = r.id;
        return new WritableStream({
          async write(chunk) {
            const w = await desktop.fileWrite(id, chunk.position, chunk.data);
            if (!w.ok) throw new Error(w.error || "Error escribiendo en disco");
          },
          async close() { const c = await desktop.fileClose(id, false); id = null; if (!c.ok) throw new Error(c.error || "Error cerrando el archivo"); },
          async abort() { if (id != null) { const k = id; id = null; await desktop.fileClose(k, true); } },
        });
      },
      async discard() { if (id != null) { const k = id; id = null; try { await desktop.fileClose(k, true); } catch (_) {} } },
    };
  }

  async function runExport() {
    state.exportResult = "cancel";
    if (state.exporting) return;
    const p = exportParams();
    const codec = CODECS.find((c) => c.id === val("xCodec"));
    if (!codec) { toast("Elige un códec disponible.", "error"); return; }
    if (!p.dur) { toast("No se pudo leer la duración del audio.", "error"); return; }
    // 1) Destino del archivo (hay que pedirlo en el gesto del usuario)
    const ext = codec.container;
    const fileName = `${safeName()}_${p.w}x${p.h}_${p.fps}fps.${ext}`;
    let fileHandle = null;
    if (desktop) {
      // Escritorio: se escribe directo a disco por IPC (sin cargar el vídeo entero en memoria)
      let outPath;
      if (state.batchRun && state.batchDir) outPath = state.batchDir + (state.batchDir.includes("\\") ? "\\" : "/") + fileName;
      else outPath = await desktop.pickSavePath({ defaultName: fileName, ext });
      if (!outPath) return;
      if (state.batchRun && !state.batchDir) state.batchDir = outPath.replace(/[\\/][^\\/]*$/, "");
      fileHandle = desktopFileHandle(outPath);
    } else if (window.showSaveFilePicker && !isNative && !state.batchRun) {
      try {
        fileHandle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: ext === "mp4" ? "Vídeo MP4" : "Vídeo WebM", accept: { [ext === "mp4" ? "video/mp4" : "video/webm"]: ["." + ext] } }],
        });
      } catch (err) {
        if (err && err.name === "AbortError") return;
        fileHandle = null; // sin permiso: caemos a descarga en memoria
      }
    }

    state.exporting = true;
    if (!isNative) document.body.classList.add("exporting"); keepAwake(true);
    state.cancelled = false;
    $("exportBody").hidden = true;
    $("xProgressWrap").hidden = false;
    $("xStart").disabled = true;
    $("xCancel").textContent = "Cancelar exportación";
    $("btnExport").disabled = true;
    audio.pause();
    const bar = $("xBar"), txt = $("xProgTxt");
    bar.style.width = "0%";
    txt.textContent = "Cargando codificador y decodificando audio…";

    const prevCanvas = [canvas.width, canvas.height];
    let output = null, writable = null, failed = null, stage = "inicio";
    try {
      stage = "cargar el codificador (mediabunny)";
      const m = await loadMB();
      stage = "decodificar el audio";
      const song = await decodeSong();
      const sr = song.sampleRate;
      const nCh = Math.min(2, song.numberOfChannels);
      const totalSamples = Math.min(song.length, Math.ceil(p.dur * sr));

      // mezcla mono para el análisis
      const mono = new Float32Array(totalSamples);
      for (let c = 0; c < song.numberOfChannels; c++) {
        const d = song.getChannelData(c);
        for (let i = 0; i < totalSamples; i++) mono[i] += d[i] / song.numberOfChannels;
      }

      stage = "preparar el archivo de salida";
      let target;
      if (fileHandle) {
        writable = await fileHandle.createWritable();
        target = new m.StreamTarget(writable, { chunked: true });
      } else {
        target = new m.BufferTarget();
      }
      const format = ext === "mp4" ? new m.Mp4OutputFormat() : new m.WebMOutputFormat();
      output = new m.Output({ format, target });

      stage = "crear el codificador de vídeo";
      const video = new m.CanvasSource(canvas, { codec: codec.key, bitrate: p.bps, keyFrameInterval: 2, latencyMode: val("xLat") === "realtime" ? "realtime" : "quality", hardwareAcceleration: hwForced() ? "prefer-hardware" : val("xHw") });
      output.addVideoTrack(video, { frameRate: p.fps });

      stage = "crear el codificador de audio";
      const audioCodec = await m.getFirstEncodableAudioCodec(format.getSupportedAudioCodecs(), { numberOfChannels: nCh, sampleRate: sr });
      let asrc = null;
      if (audioCodec) {
        asrc = new m.AudioBufferSource({ codec: audioCodec, bitrate: 192000 });
        output.addAudioTrack(asrc);
      }

      // Render a la resolución de exportación
      setRatio(state.ratio, p.short);
      state.smoothed = null;
      state.offline = true;
      state.dt = (p.half ? 2 : 1) * 60 / p.fps;
      smoothMag.fill(0);
      state.bassFlash = 0;

      stage = "iniciar la salida";
      await output.start();
      stage = "renderizar y codificar fotogramas";

      const totalFrames = Math.ceil(p.dur * p.fps);
      const t0 = performance.now();
      let audioFed = 0, lastUI = 0, rollT = t0, rollI = 0, rollFps = 0;
      const feedAudio = async (untilSec) => {
        while (asrc && audioFed < untilSec && audioFed * sr < totalSamples) {
          const s0 = Math.floor(audioFed * sr);
          const len = Math.min(sr, totalSamples - s0);
          const buf = new AudioBuffer({ length: len, numberOfChannels: nCh, sampleRate: sr });
          for (let c = 0; c < nCh; c++) buf.copyToChannel(song.getChannelData(c).subarray(s0, s0 + len), c);
          await asrc.add(buf);
          audioFed += 1;
        }
      };

      const pends = [], DEPTH = p.w * p.h > 3840 * 2160 * 1.01 ? 2 : 4; let tDraw = 0, tEnc = 0;
      const throttle = makeThrottle();
      for (let i = 0; i < totalFrames; i++) {
        if (state.cancelled) break;
        const t = i / p.fps;
        await throttle();
        const a0 = performance.now();
        await feedAudio(t + 1);
        if (!(p.half && (i & 1))) { // en modo mitad, los fotogramas impares repiten el anterior
          offlineFrame(mono, sr, t, state.dt);
          state.curTime = t; state.curDur = p.dur;
          render();
        }
        const a1 = performance.now();
        // add() captura el canvas al instante; así el siguiente fotograma se dibuja mientras éste se codifica
        pends.push(video.add(t, 1 / p.fps));
        if (pends.length >= DEPTH) await pends.shift();
        tDraw += a1 - a0; tEnc += performance.now() - a1;

        const now = performance.now();
        if (now - lastUI > 150) {
          lastUI = now;
          const el = (now - t0) / 1000;
          const done = (i + 1) / totalFrames;
          const dtR = (now - rollT) / 1000;
          if (dtR >= 1) { rollFps = (i + 1 - rollI) / dtR; rollT = now; rollI = i + 1; }
          const cur = rollFps || (i + 1) / Math.max(el, 0.001);
          const eta = (totalFrames - i - 1) / Math.max(cur, 0.01);
          bar.style.width = (done * 100).toFixed(1) + "%";
          txt.textContent = `${hwForced() ? "GPU" : "Codificador"} ${codec.id.toUpperCase()} · ${(done * 100).toFixed(0)}% · fotograma ${i + 1}/${totalFrames} · ${cur.toFixed(1)} fps · ×${(cur / p.fps).toFixed(2)} tiempo real · quedan ~${fmt(eta)} · dibujo ${(tDraw / (i + 1)).toFixed(0)} ms, codificación ${(tEnc / (i + 1)).toFixed(0)} ms`;
          await yieldUI();
        }
      }
      await Promise.all(pends);

      if (state.cancelled) {
        await output.cancel();
        if (writable) { try { await writable.abort(); } catch (_) {} }
        if (fileHandle && fileHandle.discard) await fileHandle.discard();
      } else {
        txt.textContent = "Finalizando archivo…";
        stage = "finalizar el archivo";
        await feedAudio(Infinity);
        video.close();
        if (asrc) asrc.close();
        await output.finalize();
        if (!fileHandle) {
          const blob = new Blob([target.buffer], { type: ext === "mp4" ? "video/mp4" : "video/webm" });
          stage = "guardar el archivo";
          const saved = await saveBlob(blob, fileName);
          rememberSpeed(p, (performance.now() - t0) / 1000);
          toast(isNative ? `Vídeo guardado (${(blob.size / 1e6).toFixed(1)} MB) en ${saved.where}` : `Vídeo exportado (${(blob.size / 1e6).toFixed(1)} MB) en ${((performance.now() - t0) / 1000).toFixed(1)} s`, "ok");
        } else {
          rememberSpeed(p, (performance.now() - t0) / 1000);
          toast(`Vídeo guardado: ${fileHandle.name} (${((performance.now() - t0) / 1000).toFixed(1)} s)`, "ok");
          if (desktop && fileHandle.path) desktop.showItem(fileHandle.path);
        }
      }
    } catch (err) {
      failed = new Error(`falló al ${stage}: ${(err && err.message) || err}`);
      try { if (output) await output.cancel(); } catch (_) {}
      if (writable) { try { await writable.abort(); } catch (_) {} }
      if (fileHandle && fileHandle.discard) await fileHandle.discard();
    }

    // Restaurar vista previa
    state.offline = false;
    state.exporting = false;
    document.body.classList.remove("exporting"); keepAwake(false);
    state.dt = 1;
    setRatio(state.ratio);
    state.smoothed = null;
    audio.currentTime = 0;
    $("btnExport").disabled = false;
    $("xCancel").textContent = "Cancelar";
    state.exportResult = failed ? "fail" : state.cancelled ? "cancel" : "ok";
    if (failed) showExportError(failed);
    else if (!state.batchRun || state.cancelled) { $("exportDlg").close(); if (state.cancelled) toast("Exportación cancelada."); }
  }

  $("xStart").addEventListener("click", async () => {
    if (state.exporting || state.batchRun) return;
    const files = state.batch;
    if (!(files && files.length > 1)) return runExport();
    let origT = null, origA = null;
    try {
      if (val("xBatch") === "merge") {
        $("batchTag").hidden = false; $("batchTag").textContent = "Uniendo audios…";
        $("exportBody").hidden = true; $("xProgressWrap").hidden = false;
        const merged = await mergeBatch(files);
        origT = $("title").value; origA = $("artist").value; const tm = val("xBatchText");
        $("title").value = tm === "none" ? "" : tm === "keep" ? origT : "Lote";
        if (tm === "none") $("artist").value = "";
        state.outName = "Lote";
        await loadAudio(merged, true); await waitReady();
        $("batchTag").hidden = true; $("xProgressWrap").hidden = true; $("exportBody").hidden = false;
        state.batch = [];
        try { await runExport(); } finally { state.outName = null; $("title").value = origT; $("artist").value = origA; origT = null; }
        return;
      }
      state.batchRun = { i: 0, n: files.length }; state.batchDir = null;
      let okN = 0;
      origT = $("title").value; origA = $("artist").value; const tm = val("xBatchText");
      for (let i = 0; i < files.length; i++) {
        state.batchRun.i = i;
        const base = files[i].name.replace(/\.[^.]+$/, "");
        state.outName = base;
        $("title").value = tm === "none" ? "" : tm === "keep" ? origT : base;
        $("artist").value = tm === "none" ? "" : origA;
        await loadAudio(files[i], true); await waitReady();
        $("batchTag").hidden = false; $("batchTag").textContent = `Lote ${i + 1}/${files.length} · ${files[i].name}`;
        await runExport();
        if (state.exportResult !== "ok") break;
        okN++;
      }
      state.batchRun = null; state.outName = null; $("title").value = origT; $("artist").value = origA; $("batchTag").hidden = true;
      if (state.exportResult !== "fail" && $("exportDlg").open) $("exportDlg").close();
      if (okN === files.length) toast(`Lote completado: ${okN} vídeos exportados.`, "ok");
      else if (!state.cancelled && state.exportResult !== "fail") toast(`Lote detenido tras ${okN} de ${files.length}.`);
    } catch (err) {
      state.batchRun = null; state.outName = null; $("batchTag").hidden = true;
      if (origT !== null) { $("title").value = origT; $("artist").value = origA; }
      $("xProgressWrap").hidden = true; $("exportBody").hidden = false;
      showExportError(err);
    }
  });

  /* ---------- Imagen central ---------- */
  $("coverImage").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => { state.coverImg = img; $("coverOpts").style.display = ""; $("coverRemove").style.display = ""; };
    img.src = URL.createObjectURL(f);
  });
  $("coverRemove").addEventListener("click", () => {
    state.coverImg = null;
    $("coverOpts").style.display = "none";
    $("coverRemove").style.display = "none";
    $("coverImage").value = "";
  });

  /* ---------- Pestañas ---------- */
  function showView(v) {
    document.querySelectorAll(".view").forEach((el) => { el.hidden = el.id !== "view-" + v; });
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === v));
    $("vizActions").style.visibility = v === "visualizer" ? "visible" : "hidden";
    if (v !== "visualizer" && !audio.paused) audio.pause();
    document.dispatchEvent(new CustomEvent("mvl:view", { detail: v }));
  }
  $("tabs").addEventListener("click", (e) => {
    const t = e.target.closest(".tab");
    if (t) showView(t.dataset.view);
  });
  $("btnToStudio").addEventListener("click", () => {
    showView("studio");
    if (state.file) document.dispatchEvent(new CustomEvent("mvl:to-studio", { detail: state.file }));
  });

  window.MVL = {
    state, toast, showView, desktop,
    loadAudio: (f) => { showView("visualizer"); return loadAudio(f); },
    getMB: () => loadMB(),
    _prof: { render, setRatio, ensureLayers, offline: (st, i) => { if (!window.__mono) window.__mono = new Float32Array(48000 * 6).map((_, k) => Math.sin(k * 0.05) * 0.5); offlineFrame(window.__mono, 48000, 1 + i / 60, 1); } },
    saveBlob, isNative,
  };


  /* ---------- Versión y aviso de actualización (apps de escritorio y Android) ---------- */
  const APP_VER = window.MVL_VERSION || "dev";
  if (APP_VER !== "dev") { $("appVer").hidden = false; $("appVer").textContent = "v" + APP_VER; }
  async function checkUpdate() {
    if (APP_VER === "dev" || !isNative) return; // en escritorio actualiza el propio proceso principal (electron-updater)
    try {
      const r = await fetch("https://api.github.com/repos/IkerPlays/MusicVisualizer/releases/latest", { headers: { Accept: "application/vnd.github+json" } });
      if (!r.ok) return;
      const rel = await r.json();
      const n = (v) => parseInt(String(v).split(".").pop(), 10) || 0;
      if (n(rel.tag_name) <= n(APP_VER)) return;
      const asset = (rel.assets || []).find((a) => (isNative ? /\.apk$/i : /Setup\.exe$|\.dmg$|\.AppImage$/i).test(a.name)) || null;
      $("updateTxt").textContent = `Hay una versión nueva: ${rel.tag_name} (tienes v${APP_VER})`;
      $("updateLink").href = asset ? asset.browser_download_url : rel.html_url;
      $("updateBar").hidden = false;
    } catch (_) {}
  }
  $("updateLink").addEventListener("click", (e) => {
    if (isNative && cap.Plugins && cap.Plugins.Browser) { e.preventDefault(); cap.Plugins.Browser.open({ url: $("updateLink").href }); }
  });
  $("updateClose").addEventListener("click", () => { $("updateBar").hidden = true; });
  if (desktop && desktop.onUpdate) {
    let updReady = false;
    $("appVer").style.cursor = "pointer";
    $("appVer").title = "Buscar actualizaciones";
    $("appVer").addEventListener("click", () => { toast("Buscando actualizaciones…"); desktop.updateCheck(); });
    $("appVer").title = "Clic: buscar actualizaciones";
    const vb = document.createElement("button");
    vb.className = "btn btn-sm"; vb.textContent = "Versiones"; vb.style.marginLeft = "8px";
    vb.title = "Instalar una versión más nueva o más vieja";
    $("appVer").insertAdjacentElement("afterend", vb);
    const platRe = desktop.platform === "win32" ? /Setup\.exe$/i : desktop.platform === "darwin" ? /\.dmg$/i : /\.AppImage$/i;
    async function loadVersions() {
      $("verStatus").textContent = "Cargando versiones…"; $("verList").innerHTML = "";
      try {
        const r = await fetch("https://api.github.com/repos/IkerPlays/MusicVisualizer/releases?per_page=40", { headers: { Accept: "application/vnd.github+json" } });
        if (!r.ok) throw new Error("GitHub respondió " + r.status);
        const rels = await r.json();
        const n = (v) => parseInt(String(v).split(".").pop(), 10) || 0;
        let shown = 0;
        rels.forEach((rel) => {
          const asset = (rel.assets || []).find((x) => platRe.test(x.name) && (desktop.platform !== "darwin" || x.name.includes(desktop.arch === "arm64" ? "arm64" : "x64")));
          if (!asset) return;
          shown++;
          const row = document.createElement("div");
          row.style.cssText = "display:flex;align-items:center;gap:10px;justify-content:space-between;padding:8px 10px;border:1px solid var(--border);border-radius:8px";
          const cur = n(rel.tag_name) === n(APP_VER);
          const rel_ = n(rel.tag_name) > n(APP_VER) ? "más nueva" : cur ? "instalada" : "más vieja";
          row.innerHTML = `<div><b>${rel.tag_name}</b> <span class="dim" style="font-size:12px">· ${new Date(rel.published_at).toLocaleDateString()} · ${rel_} · ${(asset.size / 1e6).toFixed(0)} MB</span></div>`;
          const b = document.createElement("button");
          b.className = "btn btn-sm" + (rel_ === "más nueva" ? " btn-primary" : ""); b.textContent = cur ? "Reinstalar" : "Instalar";
          b.addEventListener("click", async () => {
            if (state.exporting) { toast("Espera a que termine la exportación.", "error"); return; }
            if (!window.confirm(`Se descargará e instalará ${rel.tag_name}. La app se cerrará al abrir el instalador. ¿Continuar?`)) return;
            document.querySelectorAll("#verList button").forEach((x) => (x.disabled = true));
            $("verStatus").textContent = `Descargando ${rel.tag_name}…`;
            const res = await desktop.installVersion(asset.browser_download_url, asset.name);
            if (!res.ok) { $("verStatus").textContent = "Error: " + res.error; document.querySelectorAll("#verList button").forEach((x) => (x.disabled = false)); }
            else $("verStatus").textContent = res.opened ? "Abierto en el navegador." : "Instalador abierto.";
          });
          row.appendChild(b);
          $("verList").appendChild(row);
        });
        $("verStatus").textContent = shown ? `${shown} versiones disponibles para tu sistema.` : "No hay versiones publicadas para tu sistema.";
      } catch (err) { $("verStatus").textContent = "No se pudo cargar la lista: " + ((err && err.message) || err); }
    }
    vb.addEventListener("click", () => { $("verDlg").showModal(); loadVersions(); });
    $("verClose").addEventListener("click", () => $("verDlg").close());
    $("verRefresh").addEventListener("click", loadVersions);
    if (desktop.onInstallProgress) desktop.onInstallProgress((pc) => { $("verStatus").textContent = `Descargando… ${pc}%`; });
    $("updateLink").addEventListener("click", (e) => {
      if (!updReady) return;
      e.preventDefault();
      if (state.exporting) { toast("Espera a que termine la exportación para reiniciar.", "error"); return; }
      desktop.updateInstall();
    });
    desktop.onUpdate((m) => {
      const bar = $("updateBar"), link = $("updateLink");
      if (m.state === "downloading") {
        bar.hidden = false; link.hidden = true; updReady = false;
        $("updateTxt").textContent = `Descargando la versión nueva${m.version ? " " + m.version : ""}… ${m.percent || 0}%`;
      } else if (m.state === "ready") {
        bar.hidden = false; link.hidden = false; updReady = true;
        link.removeAttribute("target"); link.href = "#"; link.textContent = "Reiniciar y actualizar";
        $("updateTxt").textContent = `Versión ${m.version} lista. Se instalará sola al cerrar la app.`;
      } else if (m.state === "none") {
        toast(m.dev ? "Las actualizaciones solo funcionan en la app instalada." : `Estás al día (v${APP_VER}).`, "ok");
      } else if (m.state === "manual") {
        bar.hidden = false; link.hidden = false; updReady = false;
        link.href = m.url; link.textContent = "Descargar";
        $("updateTxt").textContent = `Hay una versión nueva: ${m.version} (tienes v${APP_VER})`;
      }
    });
  }
  setTimeout(checkUpdate, 2500);


  // Botón "atrás" de Android: cierra el diálogo, vuelve al visualizador o minimiza la app
  if (isNative) {
    const AppP = nativePlugin("App");
    if (AppP && AppP.addListener) {
      AppP.addListener("backButton", () => {
        if ($("exportDlg").open) { closeOrCancel(); return; }
        const active = document.querySelector(".view:not([hidden])");
        if (active && active.id !== "view-visualizer") { showView("visualizer"); return; }
        if (AppP.minimizeApp) AppP.minimizeApp();
      });
    }
  }

  /* ---------- Init ---------- */
  setRatio("16:9");
  loadSettings();
  refreshVals();
  requestAnimationFrame(loop);

  if (isNative) {
    document.body.classList.add("is-android");
    $("tabDownload").hidden = true;
  }
  if (desktop) {
    document.body.classList.add("is-desktop");
    $("tabDownload").hidden = true;
    $("xNote").textContent = "Se codifica con el hardware de tu GPU (NVENC, Quick Sync, AMF, VideoToolbox) y se guarda directo en la ruta que elijas.";
  }
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !isNative) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
