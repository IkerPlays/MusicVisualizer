(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const canvas = $("canvas");
  const ctx = canvas.getContext("2d");
  const audio = $("audio");

  const state = {
    style: "bars",
    ratio: "16:9",
    bgImg: null,
    audioCtx: null,
    analyser: null,
    srcNode: null,
    destNode: null,
    freq: null,
    time: null,
    smoothed: null,
    particles: [],
    recording: false,
    cancelled: false,
    hasAudio: false,
    bass: 0,
    bassFlash: 0,
  };

  // Resolución base de vista previa (lado corto = 720)
  const RATIOS = {
    "16:9": [16, 9],
    "9:16": [9, 16],
    "1:1": [1, 1],
    "4:5": [4, 5],
  };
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
  let K = 1; // factor de escala respecto a la vista previa

  function toast(msg, type = "") {
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.textContent = msg;
    $("toasts").appendChild(t);
    setTimeout(() => t.remove(), 4500);
  }

  function setRatio(r, short = BASE_SHORT) {
    state.ratio = r;
    const [w, h] = dimsFor(r, short);
    canvas.width = w;
    canvas.height = h;
    state.particles = [];
    updateBadge();
  }
  function updateBadge() {
    $("badge").textContent = `${canvas.width}×${canvas.height}`;
  }

  /* ---------- Ajustes persistentes ---------- */
  const SAVE_IDS = ["colA", "colB", "gradient", "bgColor", "sens", "smooth", "count", "thick", "glow",
    "vignette", "bgPulse", "flash", "bgDim", "title", "artist", "font", "textPos", "textSize", "textColor",
    "xRes", "xFps", "xQuality", "xCodec", "xBitrate", "xRange", "vol"];
  const LS_KEY = "mvl-settings-v2";
  const DEFAULTS = {};
  SAVE_IDS.forEach((id) => {
    const el = $(id);
    DEFAULTS[id] = el.type === "checkbox" ? el.checked : el.value;
  });
  DEFAULTS.style = "bars";
  DEFAULTS.ratio = "16:9";

  function saveSettings() {
    try {
      const o = { style: state.style, ratio: state.ratio };
      SAVE_IDS.forEach((id) => { const el = $(id); o[id] = el.type === "checkbox" ? el.checked : el.value; });
      localStorage.setItem(LS_KEY, JSON.stringify(o));
    } catch (_) { /* almacenamiento no disponible */ }
  }
  function applySettings(o) {
    SAVE_IDS.forEach((id) => {
      if (!(id in o)) return;
      const el = $(id);
      if (el.type === "checkbox") el.checked = !!o[id]; else el.value = o[id];
    });
    if (o.style) setStyle(o.style);
    if (o.ratio && RATIOS[o.ratio]) setRatioUI(o.ratio);
    audio.volume = num("vol");
    refreshVals();
  }
  function loadSettings() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) applySettings(JSON.parse(raw));
    } catch (_) { /* ignorar */ }
  }

  function refreshVals() {
    document.querySelectorAll(".val").forEach((s) => {
      const el = $(s.dataset.for);
      s.textContent = el ? (+el.value).toFixed(el.step && el.step.includes(".") ? (el.step.split(".")[1].length) : 0) : "";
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
    state.destNode = state.audioCtx.createMediaStreamDestination();
    state.srcNode.connect(state.analyser);
    state.analyser.connect(state.audioCtx.destination);
    state.analyser.connect(state.destNode);
    state.freq = new Uint8Array(state.analyser.frequencyBinCount);
    state.time = new Uint8Array(state.analyser.fftSize);
  }

  function loadAudio(file) {
    if (!file) return;
    if (!file.type.startsWith("audio") && !/\.(mp3|wav|ogg|m4a|flac|aac|opus|webm)$/i.test(file.name)) {
      toast("Ese archivo no parece ser audio.", "error");
      return;
    }
    initAudio();
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.src = URL.createObjectURL(file);
    audio.load();
    $("dzText").textContent = file.name;
    if (!$("title").value) $("title").value = file.name.replace(/\.[^.]+$/, "");
    state.hasAudio = true;
    ["btnPlay", "seek", "btnExport", "btnSnap"].forEach((id) => ($(id).disabled = false));
    $("emptyHint").classList.add("hidden");
    toast("Audio cargado", "ok");
    saveSettings();
  }

  $("audioFile").addEventListener("change", (e) => loadAudio(e.target.files[0]));
  const dz = $("dropzone");
  ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); }));
  dz.addEventListener("drop", (e) => loadAudio(e.dataTransfer.files[0]));
  // soltar audio en cualquier parte de la página
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.target.closest && e.target.closest("#dropzone")) return;
    const f = e.dataTransfer.files[0];
    if (f) loadAudio(f);
  });

  /* ---------- Transporte ---------- */
  function togglePlay() {
    if (!state.hasAudio || state.recording) return;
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
  }
  function setRatioUI(r) {
    document.querySelectorAll(".seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.ratio === r));
    setRatio(r);
  }
  $("styleGrid").addEventListener("click", (e) => {
    const b = e.target.closest(".style-btn");
    if (!b) return;
    setStyle(b.dataset.style);
    saveSettings();
  });
  $("ratioSeg").addEventListener("click", (e) => {
    const b = e.target.closest(".seg-btn");
    if (!b || state.recording) return;
    setRatioUI(b.dataset.ratio);
    updateSummary();
    saveSettings();
  });

  // presets de color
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

  $("btnSnap").addEventListener("click", () => {
    canvas.toBlob((b) => {
      if (!b) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `${safeName()}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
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

  const safeName = () => (val("title") || "visualizer").replace(/[^\w\- ]+/g, "").trim() || "visualizer";

  /* ---------- Análisis ---------- */
  function analyse() {
    const n = Math.round(num("count"));
    if (!state.smoothed || state.smoothed.length !== n) state.smoothed = new Float32Array(n);
    const sens = num("sens");
    const smooth = num("smooth");

    if (state.analyser && state.hasAudio) {
      state.analyser.getByteFrequencyData(state.freq);
      state.analyser.getByteTimeDomainData(state.time);
    } else if (state.freq) {
      state.freq.fill(0);
      state.time.fill(128);
    }

    const usable = Math.floor(state.freq ? state.freq.length * 0.75 : 0);
    for (let i = 0; i < n; i++) {
      let v = 0;
      if (state.freq) {
        const a = Math.floor(Math.pow(i / n, 2) * usable);
        const b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / n, 2) * usable));
        let sum = 0;
        for (let k = a; k < b; k++) sum += state.freq[k];
        v = (sum / (b - a) / 255) * sens;
        v *= 0.8 + (i / n) * 0.9;
      }
      v = Math.min(1, v);
      state.smoothed[i] = state.smoothed[i] * smooth + v * (1 - smooth);
    }

    let bass = 0;
    if (state.freq) {
      for (let i = 1; i < 12; i++) bass += state.freq[i];
      bass = (bass / 11 / 255) * sens;
    }
    state.bass = Math.min(1, bass);
    state.bassFlash = Math.max(state.bassFlash * 0.85, Math.max(0, state.bass - 0.55) * 2.2);
  }

  /* ---------- Dibujo ---------- */
  function makeFill(x0, y0, x1, y1) {
    const a = val("colA"), b = val("colB");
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
      ctx.drawImage(state.bgImg, (W - w) / 2, (H - h) / 2, w, h);
      ctx.fillStyle = `rgba(0,0,0,${num("bgDim")})`;
      ctx.fillRect(0, 0, W, H);
    }
    const fl = num("flash");
    if (fl > 0 && state.bassFlash > 0.01) {
      ctx.globalAlpha = Math.min(0.35, state.bassFlash * fl * 0.25);
      ctx.fillStyle = val("colA");
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  function drawVignette() {
    const v = num("vignette");
    if (v <= 0) return;
    const W = canvas.width, H = canvas.height;
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${v})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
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
      roundRect(x, base - h, bw, h, Math.min(bw / 2, 6 * K));
      if (mirror) roundRect(x, base, bw, h, Math.min(bw / 2, 6 * K));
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
    g.addColorStop(0, val("colA"));
    g.addColorStop(1, $("gradient").checked ? val("colB") : val("colA"));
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
      const j = Math.floor((i % N) / N * (t.length / 2));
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

  function drawParticles() {
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const spawn = Math.floor(state.bass * 8) + 1;
    for (let i = 0; i < spawn; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = (1.5 + Math.random() * 3 + state.bass * 6) * K;
      state.particles.push({
        x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life: 1, size: (1 + Math.random() * num("thick") * 0.5) * K,
      });
    }
    if (state.particles.length > 1500) state.particles.splice(0, state.particles.length - 1500);
    const a = val("colA"), b = val("colB");
    const grad = $("gradient").checked;
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx; p.y += p.vy; p.life -= 0.012;
      if (p.life <= 0) { state.particles.splice(i, 1); continue; }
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

  function drawText() {
    const W = canvas.width, H = canvas.height;
    const title = val("title"), artist = val("artist");
    if (!title && !artist) return;
    const pos = val("textPos");
    const fam = `"${val("font")}", sans-serif`;
    const fs = Math.round(Math.min(W, H) * 0.06 * num("textSize"));
    const y0 = pos === "top" ? H * 0.1 : pos === "middle" ? H * 0.5 - fs * 0.4 : H * 0.88 - (artist ? fs * 0.9 : 0);
    ctx.save();
    ctx.shadowBlur = 0;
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
    drawBackground();
    ctx.save();
    ctx.shadowBlur = num("glow") * K;
    ctx.shadowColor = val("colA");
    switch (state.style) {
      case "bars": drawBars(false); break;
      case "mirror": drawBars(true); break;
      case "area": drawArea(); break;
      case "wave": drawWave(); break;
      case "circle": drawCircle(); break;
      case "ring": drawRing(); break;
      case "dots": drawDots(); break;
      case "particles": drawParticles(); break;
    }
    ctx.restore();
    drawVignette();
    drawText();
  }

  function loop() {
    requestAnimationFrame(loop);
    if (!state.recording) render();
  }

  /* ---------- Exportación ---------- */
  const CODECS = [
    { id: "h264", label: "MP4 · H.264 (el más compatible)", mimes: ["video/mp4;codecs=avc1.640034,mp4a.40.2", "video/mp4;codecs=avc1.640033,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1", "video/mp4"] },
    { id: "hevc", label: "MP4 · H.265 / HEVC", mimes: ["video/mp4;codecs=hvc1,mp4a.40.2", "video/mp4;codecs=hev1,mp4a.40.2", "video/mp4;codecs=hvc1"] },
    { id: "vp9", label: "WebM · VP9", mimes: ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp9"] },
    { id: "av1", label: "WebM · AV1 (más pequeño, lento)", mimes: ["video/webm;codecs=av1,opus", "video/webm;codecs=av01,opus"] },
    { id: "vp8", label: "WebM · VP8", mimes: ["video/webm;codecs=vp8,opus", "video/webm"] },
  ];
  const codecMime = {};
  function fillCodecs() {
    const sel = $("xCodec");
    const prev = sel.value;
    sel.innerHTML = "";
    if (!window.MediaRecorder) return;
    CODECS.forEach((c) => {
      const m = c.mimes.find((x) => MediaRecorder.isTypeSupported(x));
      if (!m) return;
      codecMime[c.id] = m;
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = c.label;
      sel.appendChild(o);
    });
    if (prev && codecMime[prev]) sel.value = prev;
  }

  const MAX_BPS = 250e6;
  function exportParams() {
    const short = parseInt(val("xRes"), 10);
    const fps = parseInt(val("xFps"), 10);
    const [w, h] = dimsFor(state.ratio, short);
    const manual = parseFloat(val("xBitrate"));
    let bps = manual > 0 ? manual * 1e6 : w * h * fps * parseFloat(val("xQuality"));
    bps = Math.max(1e6, Math.min(MAX_BPS, bps));
    const range = val("xRange");
    const full = audio.duration || 0;
    const dur = range === "full" ? full : Math.min(full, parseFloat(range));
    return { short, fps, w, h, bps, dur, codec: val("xCodec") };
  }

  function updateSummary() {
    if (!$("exportDlg").open && !state.hasAudio) return;
    const p = exportParams();
    const mb = (p.bps * p.dur) / 8 / 1e6;
    const size = mb >= 1000 ? (mb / 1000).toFixed(2) + " GB" : Math.round(mb) + " MB";
    $("xSummary").innerHTML =
      `Salida: <b>${p.w}×${p.h}</b> · <b>${p.fps} fps</b> · <b>${(p.bps / 1e6).toFixed(1)} Mbps</b><br>` +
      `Duración: <b>${fmt(p.dur)}</b> · Tamaño aprox.: <b>${p.dur ? size : "—"}</b>`;
    const warns = [];
    const load = p.w * p.h * p.fps;
    if (p.short >= 4320) warns.push("8K: la mayoría de navegadores y equipos no pueden codificar 8K en tiempo real. Si falla o sale a saltos, usa 4K.");
    else if (p.short >= 2160 && p.fps > 60) warns.push("4K a más de 60 fps es muy exigente: es probable que se pierdan fotogramas.");
    else if (load > 1920 * 1080 * 60 * 1.5) warns.push("Ajuste exigente: si ves saltos, baja la resolución o los fps.");
    if (p.fps > 60) warns.push("Más de 60 fps solo aporta si tu equipo renderiza y codifica a esa velocidad.");
    if (!window.MediaRecorder) warns.push("Este navegador no soporta exportar vídeo. Usa Chrome, Edge o Firefox actualizados.");
    $("xWarn").hidden = warns.length === 0;
    $("xWarn").innerHTML = warns.join("<br>");
  }
  ["xRes", "xFps", "xQuality", "xCodec", "xBitrate", "xRange"].forEach((id) => $(id).addEventListener("input", updateSummary));

  function openExport() {
    if (!state.hasAudio || state.recording) return;
    fillCodecs();
    $("xProgressWrap").hidden = true;
    $("exportBody").hidden = false;
    $("xStart").disabled = !$("xCodec").options.length;
    $("xStart").textContent = "Empezar exportación";
    updateSummary();
    $("exportDlg").showModal();
  }
  $("btnExport").addEventListener("click", openExport);
  $("dlgClose").addEventListener("click", () => closeOrCancel());
  $("xCancel").addEventListener("click", () => closeOrCancel());
  $("exportDlg").addEventListener("cancel", (e) => { if (state.recording) { e.preventDefault(); closeOrCancel(); } });
  function closeOrCancel() {
    if (state.recording) { state.cancelled = true; return; }
    $("exportDlg").close();
  }

  $("xStart").addEventListener("click", async () => {
    if (state.recording) return;
    const p = exportParams();
    const mime = codecMime[p.codec];
    if (!mime || !window.MediaRecorder) { toast("Códec no disponible en este navegador.", "error"); return; }
    if (!p.dur) { toast("No se pudo leer la duración del audio.", "error"); return; }
    if (state.audioCtx.state === "suspended") await state.audioCtx.resume();

    state.recording = true;
    state.cancelled = false;
    $("exportBody").hidden = true;
    $("xProgressWrap").hidden = false;
    $("xStart").disabled = true;
    $("xCancel").textContent = "Cancelar exportación";
    $("btnExport").disabled = true;
    const bar = $("xBar"), txt = $("xProgTxt");
    bar.style.width = "0%";
    txt.textContent = `Preparando ${p.w}×${p.h} @ ${p.fps} fps…`;

    const wasLoop = audio.loop;
    audio.loop = false;
    audio.pause();
    audio.currentTime = 0;

    // Render a la resolución de exportación
    setRatio(state.ratio, p.short);
    state.smoothed = null;

    let stream = canvas.captureStream(0);
    let track = stream.getVideoTracks()[0];
    const manualFrames = !!(track && track.requestFrame);
    if (!manualFrames) { stream = canvas.captureStream(p.fps); track = stream.getVideoTracks()[0]; }
    state.destNode.stream.getAudioTracks().forEach((t) => stream.addTrack(t));

    let rec, failed = null;
    const chunks = [];
    try {
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.round(p.bps), audioBitsPerSecond: 192000 });
    } catch (err) {
      failed = err;
    }

    if (!failed) {
      rec.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
      rec.onerror = (e) => { failed = e.error || new Error("Error del codificador"); };
      const stopped = new Promise((res) => (rec.onstop = res));
      try {
        rec.start(1000);
        await audio.play();
      } catch (err) { failed = err; }

      if (!failed) {
        const t0 = performance.now();
        let n = 0, frames = 0;
        await new Promise((resolve) => {
          const step = () => {
            const el = (performance.now() - t0) / 1000;
            const done = state.cancelled || failed || audio.ended || audio.currentTime >= p.dur - 0.02 || el > p.dur + 5;
            if (done) return resolve();
            render();
            if (manualFrames) track.requestFrame();
            frames++;
            const pct = Math.min(100, (audio.currentTime / p.dur) * 100);
            bar.style.width = pct.toFixed(1) + "%";
            txt.textContent = `Grabando ${fmt(audio.currentTime)} / ${fmt(p.dur)} · ${pct.toFixed(0)}% · ${(frames / Math.max(el, 0.001)).toFixed(0)} fps reales`;
            n = Math.max(n + 1, Math.floor(el * p.fps) + 1); // si va tarde, salta en vez de acumular
            setTimeout(step, Math.max(0, t0 + (n * 1000) / p.fps - performance.now()));
          };
          step();
        });
      }
      audio.pause();
      if (rec.state !== "inactive") rec.stop();
      await stopped;
    }

    // Restaurar vista previa
    stream.getTracks().forEach((t) => t.stop());
    setRatio(state.ratio);
    state.smoothed = null;
    audio.loop = wasLoop;
    audio.currentTime = 0;
    state.recording = false;
    $("btnExport").disabled = false;
    $("xCancel").textContent = "Cancelar";
    $("exportDlg").close();

    if (failed) {
      toast("La exportación falló: " + (failed.message || failed) + ". Prueba con menos resolución/fps u otro códec.", "error");
      return;
    }
    if (state.cancelled) { toast("Exportación cancelada."); return; }
    if (!chunks.length) { toast("No se generó ningún dato. Prueba con otra configuración.", "error"); return; }

    const ext = mime.includes("mp4") ? "mp4" : "webm";
    const blob = new Blob(chunks, { type: mime.split(";")[0] });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${safeName()}_${p.w}x${p.h}_${p.fps}fps.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`Vídeo exportado (${(blob.size / 1e6).toFixed(1)} MB)`, "ok");
  });

  /* ---------- Init ---------- */
  setRatio("16:9");
  fillCodecs();
  loadSettings();
  refreshVals();
  loop();
})();
