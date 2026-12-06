// Prueba del módulo de exportación sin Electron: genera fotogramas sintéticos y comprueba el MP4 resultante.
// Uso: MVL_FFMPEG=/ruta/a/ffmpeg node test/ffmpeg-test.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { probeEncoders, Exporter, ffmpegPath } = require("../ffmpeg-export");

(async () => {
  const probe = await probeEncoders();
  console.log("FFmpeg", probe.version, JSON.stringify(Object.fromEntries(Object.entries(probe.encoders).map(([k, v]) => [k, v.map((e) => e.name)]))));
  const enc = probe.encoders.h264[0];
  if (!enc) throw new Error("sin encoder h264");

  const W = +process.env.W || 640, H = +process.env.H || 360, FPS = +process.env.FPS || 60, DUR = +process.env.DUR || 2;
  const wav = path.join(os.tmpdir(), "mvl-test.wav");
  execFileSync(ffmpegPath(), ["-y", "-v", "error", "-f", "lavfi", "-i", `sine=frequency=440:duration=${DUR}`, wav]);
  const out = path.join(os.tmpdir(), "mvl-test-out.mp4");
  const ex = new Exporter({ path: out, w: W, h: H, fps: FPS, dur: DUR, encoder: enc.name, bitrate: 8e6, audio: fs.readFileSync(wav) });
  await ex.start();
  const frame = Buffer.alloc(W * H * 4);
  const n = DUR * FPS;
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    for (let p = 0; p < frame.length; p += 4) { frame[p] = (i * 4) & 255; frame[p + 1] = ((p / 4) % W) & 255; frame[p + 2] = 120; frame[p + 3] = 255; }
    await ex.write(frame);
  }
  await ex.finish();
  console.log(`Escritos ${n} fotogramas ${W}x${H}@${FPS} con ${enc.name} en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const info = execFileSync(process.env.MVL_FFPROBE || "ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height,avg_frame_rate,nb_frames", "-of", "compact", out]).toString();
  console.log(info.trim());
  if (!/nb_frames=\d+/.test(info) || !info.includes(`width=${W}`)) throw new Error("salida inesperada");
  console.log("OK");
})().catch((e) => { console.error("FALLO:", e.message); process.exit(1); });
