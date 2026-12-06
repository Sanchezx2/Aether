# Arquitectura de Aether — Fase 1 (Cimientos)

## 1. Visión general y reparto de responsabilidades

Aether divide sus responsabilidades en tres capas desacopladas para combinar velocidad nativa, flexibilidad de scraping/extracción y una UI fluida:

```text
+-----------------------------------------------------------------------+
|                         Capa UI (/ui)                                 |
|   HTML5 + CSS3 + JS Vanilla (ES Modules) alojado en WebView2          |
|   - Audio HTML5 -> http://127.0.0.1:<cpp_port>/media/track/<id>       |
|   - Comandos/Eventos -> window.chrome.webview (fallback POST /api/rpc)|
+-----------------------------------+-----------------------------------+
                                    |
                                    | IPC JSON / HTTP Loopback
                                    v
+-----------------------------------------------------------------------+
|                     Núcleo Nativo (/core-cpp)                         |
|   C++20 + Win32 + WebView2 + WinSock2                                 |
|   - Ventana nativa, barra oscura, diálogo de carpeta (IFileOpenDialog)|
|   - Escáner local ultrarrápido + lectura de cabeceras (ID3/FLAC/OGG)  |
|   - Persistencia segura (%APPDATA%\Aether\config.json / playlists)    |
|   - Servidor HTTP/1.1 127.0.0.1:0 (UI + audio 206 Partial Content)    |
|   - Supervisión del proceso Python (Windows Job Object)               |
+-----------------------------------+-----------------------------------+
                                    |
                                    | HTTP Loopback + X-Aether-Token
                                    v
+-----------------------------------------------------------------------+
|                   Motor Auxiliar (/engine-python)                     |
|   Python 3.12+ (stdlib puro en Fase 1)                                |
|   - Arranque inteligente: yt-dlp -U en paralelo con timeout (6s)      |
|   - Micro-servidor HTTP 127.0.0.1:<py_port>                           |
|   - Fase 2: ytmusicapi + yt-dlp (búsqueda, stream URL, descarga)      |
+-----------------------------------------------------------------------+
```

---

## 2. Protocolo de comunicación

### 2.1 UI <-> Núcleo C++ (Canal Dual)

1. **Canal de Control (WebView2 IPC JSON)**:
   - Transporte principal dentro de la app de escritorio: `window.chrome.webview.postMessage(json)` (UI -> C++) y `ICoreWebView2::PostWebMessageAsJson(json)` (C++ -> UI).
   - Fallback transparente para depuración en navegador externo: `POST http://127.0.0.1:<cpp_port>/api/rpc` con cabecera `X-Aether-Token: <session_token>`.

   **Formato de sobre (Envelope):**
   - Petición (`request`):
     ```json
     {
       "id": "req-1",
       "type": "request",
       "method": "library.scan",
       "params": { "folder": "C:\\Users\\Carlos\\Music" }
     }
     ```
   - Respuesta (`response`):
     ```json
     {
       "id": "req-1",
       "type": "response",
       "ok": true,
       "result": { "tracks": [], "count": 0 }
     }
     ```
     En caso de error: `{ "id": "req-1", "type": "response", "ok": false, "error": { "code": "...", "message": "..." } }`.
   - Evento asíncrono (`event` C++ -> UI):
     ```json
     {
       "type": "event",
       "event": "updater.status",
       "payload": { "status": "up_to_date", "message": "..." }
     }
     ```

   **Métodos RPC de Fase 1:**
   - `app.info` — versión, rutas de usuario, URL base de streaming, token de sesión y estado del motor.
   - `config.get` / `config.update` — lectura y guardado de `musicFolder`, `volume`, `shuffle`, `repeatMode`, `autoUpdateYtDlp`, `updateTimeoutSec`.
   - `library.list` / `library.scan` — lista la biblioteca actual o escanea recursivamente `.mp3`, `.m4a`, `.flac`, `.ogg`.
   - `library.pickFolder` — abre el selector nativo de carpetas de Windows en el hilo UI (sin bloquear el callback IPC).
   - `playlists.list` / `playlists.create` / `playlists.update` / `playlists.delete` — CRUD de playlists en `%APPDATA%\Aether\playlists.json`.
   - `engine.status` / `engine.checkUpdate` — consulta estado del motor Python o relanza la comprobación de `yt-dlp`.

2. **Canal de Datos y Media (HTTP/1.1 Loopback `127.0.0.1:<cpp_port>`)**:
   - `GET /`, `/styles/*`, `/js/*` — sirve la UI estática con protección anti *path-traversal*.
   - `GET /media/track/<trackId>?token=<session_token>` — sirve pistas locales con `Accept-Ranges: bytes` y respuestas `206 Partial Content` para permitir *seeking* instantáneo en `<audio>` sin cargar archivos enteros en memoria.
   - `trackId` es un hash FNV-1a de 64 bits de la ruta normalizada; la UI nunca manipula rutas brutas en URLs ni accede directamente a `file://`.

### 2.2 Núcleo C++ <-> Motor Python

- **Arranque y ciclo de vida**:
  - `core-cpp` genera un `AETHER_ENGINE_TOKEN` aleatorio por sesión y lanza `python engine-python/run_engine.py --mode server --port 0 --port-file <temp_file> --update-on-start --timeout <sec>`.
  - El proceso hijo se asocia a un **Windows Job Object** (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) y bandera `CREATE_NO_WINDOW`, garantizando que no queden procesos Python huérfanos si Aether se cierra o falla.
  - Al iniciar en paralelo, el motor ejecuta `yt-dlp -U` en un hilo de fondo con timeout estricto (por defecto 6 segundos). Si tarda más o no hay red, termina el subproceso de actualización y marca estado `timeout` / `offline` sin impedir que el usuario reproduzca su música local al instante.

- **Endpoints del motor (`127.0.0.1:<py_port>`, cabecera `X-Aether-Token`)**:
  - `GET /health` — estado de vida y versión del motor.
  - `GET /updater/status` — estado actual de la auto-actualización (`pending`, `running`, `updated`, `up_to_date`, `managed_externally`, `timeout`, `offline`, `not_found`, `skipped`, `error`).
  - `POST /updater/check` — dispara una comprobación manual bajo demanda.
  - `GET /remote/search`, `POST /remote/stream`, `POST /remote/download` — contratos JSON preparados (responden `501 not_implemented_phase1` en Fase 1, listos para Fase 2).

---

## 3. Seguridad e higiene para repositorio público

- Todos los puertos se enlazan estrictamente a `127.0.0.1` (nunca `0.0.0.0`) usando puertos efímeros (`:0`).
- Todas las rutas sensibles exigen token de sesión aleatorio por arranque.
- Los archivos binarios externos (`WebView2.h`, `WebView2Loader.dll`) se obtienen mediante `scripts/bootstrap-deps.ps1` en `.deps/` (ignorado por Git).
- Ningún archivo de audio ni configuración personal se guarda en el repositorio.
