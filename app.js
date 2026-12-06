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
    hasAudio: false,
    bass: 0,
  };

  const RATIOS = {
    "16:9": [1280, 720],
    "9:16": [720, 1280],
    "1:1": [1000, 1000],
    "4:5": [864, 1080],
  };

  /* ---------- Utilidades ---------- */
  const fmt = (s) => {
    if (!isFinite(s)) return "0:00";
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60).toString().padStart(2, "0");
    return `${m}:${r}`;
  };
  const val = (id) => $(id).value;
  const num = (id) => parseFloat($(id).value);

  function setRatio(r) {
    state.ratio = r;
    const [w, h] = RATIOS[r];
    canvas.width = w;
    canvas.height = h;
    state.particles = [];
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
    initAudio();
    if (audio.src) URL.revokeObjectURL(audio.src);
    audio.src = URL.createObjectURL(file);
    audio.load();
    $("dzText").textContent = file.name;
    if (!$("title").value) $("title").value = file.name.replace(/\.[^.]+$/, "");
    state.hasAudio = true;
    $("btnPlay").disabled = false;
    $("seek").disabled = false;
    $("btnExport").disabled = false;
    $("emptyHint").classList.add("hidden");
  }

  $("audioFile").addEventListener("change", (e) => loadAudio(e.target.files[0]));
  const dz = $("dropzone");
  ["dragenter", "dragover"].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); })
  );
  ["dragleave", "drop"].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); })
  );
  dz.addEventListener("drop", (e) => {
    const f = e.dataTransfer.files[0];
    if (f && f.type.startsWith("audio")) loadAudio(f);
  });

  /* ---------- Transporte ---------- */
  function togglePlay() {
    if (!state.hasAudio) return;
    if (state.audioCtx.state === "suspended") state.audioCtx.resume();
    if (audio.paused) audio.play(); else audio.pause();
  }
  $("btnPlay").addEventListener("click", togglePlay);
  audio.addEventListener("play", () => { $("icoPlay").style.display = "none"; $("icoPause").style.display = ""; });
  audio.addEventListener("pause", () => { $("icoPlay").style.display = ""; $("icoPause").style.display = "none"; });
  audio.addEventListener("loadedmetadata", () => { $("tDur").textContent = fmt(audio.duration); });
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
  document.addEventListener("keydown", (e) => {
    if (e.code === "Space" && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault(); togglePlay();
    }
  });

  /* ---------- Controles ---------- */
  $("styleGrid").addEventListener("click", (e) => {
    const b = e.target.closest(".style-btn");
    if (!b) return;
    document.querySelectorAll(".style-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    state.style = b.dataset.style;
  });
  $("ratioSeg").addEventListener("click", (e) => {
    const b = e.target.closest(".seg-btn");
    if (!b) return;
    document.querySelectorAll(".seg-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    setRatio(b.dataset.ratio);
  });
  $("bgImage").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => { state.bgImg = img; $("rowBgClear").style.display = ""; };
    img.src = URL.createObjectURL(f);
  });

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

    // Mapeo logarítmico de bins -> n barras (más resolución en graves)
    const usable = Math.floor(state.freq ? state.freq.length * 0.75 : 0);
    for (let i = 0; i < n; i++) {
      let v = 0;
      if (state.freq) {
        const a = Math.floor(Math.pow(i / n, 2) * usable);
        const b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / n, 2) * usable));
        let sum = 0;
        for (let k = a; k < b; k++) sum += state.freq[k];
        v = (sum / (b - a) / 255) * sens;
        // compensación de agudos
        v *= 0.8 + (i / n) * 0.9;
      }
      v = Math.min(1, v);
      state.smoothed[i] = state.smoothed[i] * smooth + v * (1 - smooth);
    }

    // Graves para pulso/partículas
    let bass = 0;
    if (state.freq) {
      for (let i = 1; i < 12; i++) bass += state.freq[i];
      bass = (bass / 11 / 255) * sens;
    }
    state.bass = Math.min(1, bass);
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
      const s = Math.max(W / iw, H / ih) * (1 + state.bass * 0.03);
      const w = iw * s, h = ih * s;
      ctx.drawImage(state.bgImg, (W - w) / 2, (H - h) / 2, w, h);
      ctx.fillStyle = `rgba(0,0,0,${num("bgDim")})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawBars(mirror) {
    const W = canvas.width, H = canvas.height;
    const n = state.smoothed.length;
    const pad = W * 0.08;
    const gap = Math.max(2, num("thick") * 0.4);
    const bw = (W - pad * 2 - gap * (n - 1)) / n;
    const base = mirror ? H * 0.5 : H * 0.78;
    const maxH = mirror ? H * 0.32 : H * 0.5;
    ctx.fillStyle = makeFill(0, base - maxH, 0, base + (mirror ? maxH : 0));
    for (let i = 0; i < n; i++) {
      const h = Math.max(3, state.smoothed[i] * maxH);
      const x = pad + i * (bw + gap);
      roundRect(x, base - h, bw, h, Math.min(bw / 2, 6));
      if (mirror) roundRect(x, base, bw, h, Math.min(bw / 2, 6));
    }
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

  function drawWave() {
    const W = canvas.width, H = canvas.height;
    const t = state.time;
    ctx.lineWidth = num("thick");
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = makeFill(0, 0, W, 0);
    ctx.beginPath();
    const step = Math.max(1, Math.floor(t.length / 512));
    const amp = H * 0.28 * num("sens");
    for (let i = 0, x = 0; i < t.length; i += step, x++) {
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
    ctx.lineWidth = Math.max(2, num("thick") * 0.6);
    ctx.lineCap = "round";
    ctx.strokeStyle = makeFill(cx - R, cy - R, cx + R, cy + R);
    for (let i = 0; i < n; i++) {
      // simétrico para que sea continuo
      const idx = i < n / 2 ? i : n - 1 - i;
      const v = state.smoothed[Math.floor(idx * 2) % n];
      const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
      const l = 4 + v * maxL;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R);
      ctx.lineTo(cx + Math.cos(ang) * (R + l), cy + Math.sin(ang) * (R + l));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.96, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawDots() {
    const W = canvas.width, H = canvas.height;
    const n = state.smoothed.length;
    const pad = W * 0.08;
    const col = (W - pad * 2) / n;
    const rows = 14;
    const maxH = H * 0.5;
    const base = H * 0.78;
    const r = Math.max(2, Math.min(col * 0.38, num("thick") * 0.9));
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
      const sp = 1.5 + Math.random() * 3 + state.bass * 6;
      state.particles.push({
        x: cx, y: cy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life: 1, size: 1 + Math.random() * num("thick") * 0.5,
      });
    }
    if (state.particles.length > 1500) state.particles.splice(0, state.particles.length - 1500);
    const a = val("colA"), b = val("colB");
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx; p.y += p.vy; p.life -= 0.012;
      if (p.life <= 0) { state.particles.splice(i, 1); continue; }
      ctx.globalAlpha = p.life;
      ctx.fillStyle = (i % 2 && $("gradient").checked) ? b : a;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // núcleo pulsante
    ctx.fillStyle = makeFill(cx - 60, cy - 60, cx + 60, cy + 60);
    ctx.beginPath();
    ctx.arc(cx, cy, 24 + state.bass * 40, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawText() {
    const W = canvas.width, H = canvas.height;
    const title = val("title"), artist = val("artist");
    if (!title && !artist) return;
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.fillStyle = val("textColor");
    ctx.textAlign = "center";
    const fs = Math.round(Math.min(W, H) * 0.06);
    if (title) {
      ctx.font = `700 ${fs}px Inter, sans-serif`;
      ctx.fillText(title, W / 2, H * 0.12 + fs * 0.4, W * 0.88);
    }
    if (artist) {
      ctx.globalAlpha = 0.7;
      ctx.font = `500 ${Math.round(fs * 0.5)}px Inter, sans-serif`;
      ctx.fillText(artist, W / 2, H * 0.12 + fs * 1.3, W * 0.88);
    }
    ctx.restore();
  }

  function frame() {
    requestAnimationFrame(frame);
    analyse();
    drawBackground();

    ctx.save();
    const glow = num("glow");
    ctx.shadowBlur = glow;
    ctx.shadowColor = val("colA");
    switch (state.style) {
      case "bars": drawBars(false); break;
      case "mirror": drawBars(true); break;
      case "wave": drawWave(); break;
      case "circle": drawCircle(); break;
      case "dots": drawDots(); break;
      case "particles": drawParticles(); break;
    }
    ctx.restore();
    drawText();
  }

  /* ---------- Exportar vídeo ---------- */
  $("btnExport").addEventListener("click", async () => {
    if (!state.hasAudio || state.recording) return;
    if (state.audioCtx.state === "suspended") await state.audioCtx.resume();

    const mimeCandidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ];
    const mime = mimeCandidates.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
    if (!mime) { alert("Tu navegador no soporta la exportación de vídeo. Prueba con Chrome o Edge."); return; }

    const stream = canvas.captureStream(30);
    state.destNode.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    state.recording = true;
    $("btnExport").disabled = true;
    const label = $("exportLabel");

    const done = new Promise((res) => (rec.onstop = res));
    audio.pause();
    audio.currentTime = 0;
    rec.start(250);
    await audio.play();

    const tick = setInterval(() => {
      const pct = audio.duration ? Math.floor((audio.currentTime / audio.duration) * 100) : 0;
      label.textContent = `Grabando… ${pct}%`;
    }, 300);

    audio.onended = () => { audio.onended = null; rec.stop(); };
    await done;
    clearInterval(tick);

    const ext = mime.includes("mp4") ? "mp4" : "webm";
    const blob = new Blob(chunks, { type: mime.split(";")[0] });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(val("title") || "visualizer").replace(/[^\w\- ]+/g, "")}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();

    label.textContent = "Exportar vídeo";
    $("btnExport").disabled = false;
    state.recording = false;
  });

  /* ---------- Init ---------- */
  setRatio("16:9");
  frame();
})();
