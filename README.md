# Music Visualizer

Editor de visualizadores de música en el navegador (HTML/CSS/JS puro, sin build).

- Sube una canción, elige estilo (barras, espejo, onda, circular, puntos, partículas)
- Colores, degradado, fondo con imagen, sensibilidad, suavizado, glow, texto
- Formatos 16:9, 9:16, 1:1 y 4:5
- Exporta vídeo con render offline (WebCodecs + [mediabunny](https://mediabunny.dev), vendorizado en `vendor/`): fotograma a fotograma, sin tiempo real ni frames perdidos
- 480p–8K, 24–120 fps, calidad/bitrate manual y códec (H.264, HEVC, AV1, VP9, VP8 según tu equipo); en Chrome/Edge escribe directo a disco
- Temas de color, efectos (glow, viñeta, pulso, flash), texto con fuente/posición, captura PNG, pantalla completa, atajos y ajustes guardados

## Despliegue en Netlify

1. Netlify → *Add new site* → *Import from Git* → este repo
2. Build command: vacío · Publish directory: `.`
3. Deploy

## Local

Abre `index.html` con cualquier servidor estático (`npx serve .`).

## Notas

- La app usa un módulo ES para exportar: ábrela desde Netlify o con un servidor local, no con doble clic en `index.html`.
- `vendor/mediabunny.min.mjs` está bajo licencia MPL-2.0 (ver `vendor/mediabunny.LICENSE`).
