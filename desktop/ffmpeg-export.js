"use strict";
// Exportación de vídeo con FFmpeg nativo. No depende de Electron (se puede probar con Node).
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

function ffmpegPath() {
  if (process.env.MVL_FFMPEG) return process.env.MVL_FFMPEG;
  try {
    let p = require("ffmpeg-static");
    if (p && p.includes("app.asar" + path.sep)) p = p.replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
    if (p && fs.existsSync(p)) return p;
  } catch (_) { /* sin ffmpeg-static */ }
  return "ffmpeg"; // el del sistema
}

// Orden de preferencia: GPU primero, CPU al final
const CANDIDATES = {
  h264: [["h264_nvenc", 1], ["h264_qsv", 1], ["h264_amf", 1], ["h264_videotoolbox", 1], ["libx264", 0]],
  hevc: [["hevc_nvenc", 1], ["hevc_qsv", 1], ["hevc_amf", 1], ["hevc_videotoolbox", 1], ["libx265", 0]],
  av1: [["av1_nvenc", 1], ["av1_qsv", 1], ["av1_amf", 1], ["libsvtav1", 0], ["libaom-av1", 0]],
  vp9: [["libvpx-vp9", 0]],
};

function run(args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(ffmpegPath(), args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr) }));
  });
}

let probeCache = null;
async function probeEncoders(force) {
  if (probeCache && !force) return probeCache;
  const ver = await run(["-version"]);
  if (!ver.ok) throw new Error("No se pudo ejecutar FFmpeg");
  const version = (ver.stdout.match(/ffmpeg version (\S+)/) || [])[1] || "?";
  const list = await run(["-hide_banner", "-encoders"]);
  const present = new Set([...list.stdout.matchAll(/^\s*V\S*\s+(\S+)/gm)].map((m) => m[1]));

  const encoders = {};
  await Promise.all(Object.keys(CANDIDATES).map(async (codec) => {
    const tested = await Promise.all(CANDIDATES[codec].filter(([n]) => present.has(n)).map(async ([name, hw]) => {
      // prueba real: los encoders de GPU aparecen en la lista aunque no haya GPU
      const t = await run(["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=320x240:r=30:d=0.2", "-frames:v", "3", "-c:v", name, "-pix_fmt", "yuv420p", "-f", "null", "-"], 12000);
      return t.ok ? { name, hw: !!hw } : null;
    }));
    encoders[codec] = tested.filter(Boolean);
  }));
  probeCache = { version, encoders };
  return probeCache;
}

function encoderArgs(name, bps, fps, container) {
  const b = String(Math.round(bps));
  const max = String(Math.round(bps * 1.5)), buf = String(Math.round(bps * 2));
  const gop = String(Math.max(1, Math.round(fps * 2)));
  const a = ["-c:v", name];
  if (name.endsWith("_nvenc")) a.push("-preset", "p5", "-rc", "vbr", "-b:v", b, "-maxrate", max, "-bufsize", buf);
  else if (name.endsWith("_qsv")) a.push("-preset", "medium", "-b:v", b, "-maxrate", max);
  else if (name.endsWith("_amf")) a.push("-quality", "quality", "-rc", "vbr_peak", "-b:v", b, "-maxrate", max);
  else if (name.endsWith("_videotoolbox")) a.push("-b:v", b);
  else if (name === "libx264") a.push("-preset", "veryfast", "-b:v", b, "-maxrate", max, "-bufsize", buf);
  else if (name === "libx265") a.push("-preset", "veryfast", "-b:v", b, "-maxrate", max, "-bufsize", buf);
  else if (name === "libsvtav1") a.push("-preset", "8", "-b:v", b);
  else if (name === "libaom-av1") a.push("-cpu-used", "8", "-row-mt", "1", "-b:v", b);
  else if (name === "libvpx-vp9") a.push("-deadline", "realtime", "-cpu-used", "5", "-row-mt", "1", "-b:v", b);
  else a.push("-b:v", b);
  a.push("-g", gop);
  if (name.includes("hevc") || name === "libx265") { if (container === "mp4") a.push("-tag:v", "hvc1"); }
  return a;
}

class Exporter {
  constructor(o) { this.o = o; this.err = null; this.tail = ""; this.audioPath = null; this.done = null; }

  async start() {
    const o = this.o;
    const container = path.extname(o.path).slice(1).toLowerCase() || "mp4";
    const args = ["-y", "-hide_banner", "-loglevel", "error",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${o.w}x${o.h}`, "-framerate", String(o.fps), "-i", "pipe:0"];
    if (o.audio && o.audio.byteLength) {
      this.audioPath = path.join(os.tmpdir(), `mvl-audio-${process.pid}-${Date.now()}.bin`);
      fs.writeFileSync(this.audioPath, Buffer.from(o.audio.buffer ? o.audio.buffer : o.audio, o.audio.byteOffset || 0, o.audio.byteLength));
      args.push("-i", this.audioPath, "-map", "0:v:0", "-map", "1:a:0?");
    }
    args.push("-sws_flags", "fast_bilinear", ...encoderArgs(o.encoder, o.bitrate, o.fps, container), "-pix_fmt", "yuv420p");
    if (this.audioPath) args.push(...(container === "webm" ? ["-c:a", "libopus", "-b:a", "160k"] : ["-c:a", "aac", "-b:a", "192k"]));
    if (container === "mp4") args.push("-movflags", "+faststart");
    args.push("-t", String(o.dur), o.path);

    this.proc = spawn(ffmpegPath(), args, { stdio: ["pipe", "ignore", "pipe"] });
    this.proc.stderr.on("data", (d) => { this.tail = (this.tail + d.toString()).slice(-4000); });
    this.proc.stdin.on("error", (e) => { this.err = this.err || new Error("FFmpeg cerró la entrada: " + e.message); });
    this.done = new Promise((resolve) => {
      this.proc.on("error", (e) => { this.err = e; resolve(); });
      this.proc.on("close", (code) => { this.code = code; resolve(); });
    });
    // esperamos un instante para detectar fallos inmediatos (encoder no disponible, ruta inválida…)
    await new Promise((r) => setTimeout(r, 150));
    if (this.err || this.code != null) throw new Error(this.tail.trim() || (this.err && this.err.message) || "FFmpeg no arrancó");
  }

  write(chunk) {
    return new Promise((resolve, reject) => {
      if (this.err) return reject(this.err);
      if (this.code != null) return reject(new Error(this.tail.trim() || "FFmpeg terminó antes de tiempo"));
      const ok = this.proc.stdin.write(chunk, (e) => { if (e) reject(e); });
      if (ok) resolve(); else this.proc.stdin.once("drain", resolve);
    });
  }

  async finish() {
    this.proc.stdin.end();
    await this.done;
    this.cleanup();
    if (this.err) throw this.err;
    if (this.code !== 0) throw new Error(this.tail.trim() || `FFmpeg terminó con código ${this.code}`);
  }

  async cancel() {
    try { this.proc && this.proc.kill("SIGKILL"); } catch (_) {}
    if (this.done) await this.done;
    this.cleanup();
    try { fs.unlinkSync(this.o.path); } catch (_) {}
  }

  cleanup() { if (this.audioPath) { try { fs.unlinkSync(this.audioPath); } catch (_) {} this.audioPath = null; } }
}

module.exports = { probeEncoders, Exporter, ffmpegPath };
