# Music Visualizer Lab

Editor de visualizadores de música: web + app de escritorio.

- **Visualizer**: 8 estilos, colores/temas, fondo, imagen central/logo, barra de progreso, texto, glow, viñeta…
- **Exportación offline** (sin tiempo real, sin frames perdidos): 480p–8K, 24–120 fps, calidad/bitrate manual, códec y aceleración GPU/CPU. Presets para YouTube 1080p60, 4K60, **4K 120 fps**, Shorts/TikTok e Instagram.
- **Audio Studio**: sube varios archivos y edita nombre, etiquetas (título, artista, álbum, año, género, pista, BPM, comentario, portada), formato (MP3, AAC/M4A, Opus, FLAC, WAV), bitrate hasta **320 kbps**, frecuencia (22,05 / 32 / 44,1 / 48 / 96 kHz…), canales, ganancia, normalizado, fundidos y recorte con forma de onda. Todo local.
- **App de escritorio** (Windows, macOS, Linux) con **FFmpeg nativo** y encoders de GPU autodetectados (NVENC, Quick Sync, AMF, VideoToolbox) o CPU (x264/x265/SVT-AV1/VP9).
- **PWA**: instalable desde Chrome/Edge y funciona sin conexión.

## Web (Netlify)

1. Netlify → *Add new site* → *Import from Git* → este repo
2. Build command: vacío · Publish directory: `.`

Abre la web desde Netlify o un servidor local (`npx serve .`), no con doble clic: usa módulos ES.

## App de escritorio

```bash
cd desktop
npm install
npm start          # desarrollo
npm run dist       # instalador para tu sistema (carpeta desktop/dist)
npm test           # prueba del exportador FFmpeg (necesita ffprobe en el PATH)
```

Los instaladores se generan solos con GitHub Actions en cada push a `main`: compila Windows, macOS (Apple Silicon e Intel) y Linux, y publica una release `v1.0.<n>` con los archivos.

La pestaña **Descargar app** de la web enlaza con la última release.

Notas:
- Los instaladores no están firmados. En Windows, SmartScreen avisará (*Más información → Ejecutar de todas formas*). En macOS: clic derecho → *Abrir*, o `xattr -cr "/Applications/Music Visualizer Lab.app"`.
- El motor FFmpeg nativo transfiere cada fotograma sin comprimir (4K ≈ 33 MB por frame); para 4K a 120 fps el límite suele ser el encoder, no la app.

## Licencias de terceros

`vendor/` incluye [mediabunny](https://mediabunny.dev) y sus extensiones de encoders MP3, AAC y FLAC (MPL-2.0; el encoder MP3 incorpora LAME, LGPL). Ver `vendor/mediabunny.LICENSE`. El escritorio usa `ffmpeg-static` (binarios de FFmpeg, GPL/LGPL según compilación).
