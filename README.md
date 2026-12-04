# NùN — memoria oceánica

Cartografía oceánica de arte digital centrada en el mar de Arica.
Sitio: https://nnunn.netlify.app

## Páginas

| Archivo | Qué es |
|---|---|
| `index.html` | Superficie y mapa rizomático de nodos (Supabase) con capas de datos en vivo |
| `trayectoria.html` | Lienzo de datos: AIS, Movebank, sismos USGS, avistamientos OBIS, vientos |
| `costa.html` | Costa de Arica (Morro–Lluta). Espera `data/costa-arica.geojson`; batimetría pendiente en `data/isobatas-arica.geojson` |
| `vientos.js` | Módulo IIFE de partículas de viento (Open-Meteo). API: `init`, `draw`, `toggle` |

## Funciones Netlify (`netlify/functions/`)

| Función | Fuente | Notas |
|---|---|---|
| `movebank.js` | Movebank direct-read | Requiere variables `MB_USER` y `MB_PASS`. Solo acepta los estudios de la lista `ESTUDIOS_PERMITIDOS`. Devuelve `[{ id, puntos:[[lat,lon]], ultima }]` |
| `cables.js` | submarinecablemap.com | GeoJSON de cables submarinos, caché 24 h |

## Fuentes de datos

- **AIS** · aisstream.io (WebSocket, key en el cliente)
- **Migración** · Movebank (estudios listados en `movebank.js`)
- **Sismos** · USGS, M2.5+ última semana
- **Avistamientos** · OBIS (Cetacea)
- **Viento** · Open-Meteo
- **Cables** · TeleGeography / submarinecablemap.com
- **Nodos, conexiones, fragmentos, narrativas** · Supabase (`nodos`, `conexiones`, `fragmentos`, `narrativas`, `narrativa_nodos`), bucket `nun-media`

Pendiente: página de créditos con atribución de cada fuente.

## Principios

- Arte primero: los datos son materia prima sensorial.
- No se inventan datos: ninguna coordenada, geometría ni valor sin fuente.
- Cambios quirúrgicos: tocar solo lo necesario.

## Despliegue

Netlify publica desde la rama `main`. Los cambios entran por pull request.
