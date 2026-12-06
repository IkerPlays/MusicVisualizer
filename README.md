# Music Visualizer

Editor de visualizadores de música en el navegador (HTML/CSS/JS puro, sin build).

- Sube una canción, elige estilo (barras, espejo, onda, circular, puntos, partículas)
- Colores, degradado, fondo con imagen, sensibilidad, suavizado, glow, texto
- Formatos 16:9, 9:16, 1:1 y 4:5
- Exporta vídeo con el audio incluido: resolución 480p–8K, 24–120 fps, calidad/bitrate manual y códec (H.264, HEVC, VP9, AV1, VP8 según navegador)
- Temas de color, efectos (glow, viñeta, pulso, flash), texto con fuente/posición, captura PNG, pantalla completa, atajos y ajustes guardados

## Despliegue en Netlify

1. Netlify → *Add new site* → *Import from Git* → este repo
2. Build command: vacío · Publish directory: `.`
3. Deploy

## Local

Abre `index.html` con cualquier servidor estático (`npx serve .`).
