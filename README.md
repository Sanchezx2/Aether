# Aether

Reproductor de música híbrido de escritorio para Windows (biblioteca local y fuentes remotas configurables), diseñado con arquitectura modular limpia y compilación nativa con fines educativos y de exploración técnica.

---

## Características principales

- **Núcleo nativo ligero (C++20 + Win32 + WebView2)**:
  - Arranque directo maximizado dentro del área útil de escritorio, con barra de título sin marco e integración nativa de controles de ventana.
  - Servidor HTTP/1.1 loopback local (`127.0.0.1`) con soporte `206 Partial Content` (*Byte-Range*), escáner rápido de biblioteca en segundo plano y lectura de etiquetas básicas (`.mp3`, `.m4a`, `.flac`, `.ogg`).
  - Interruptor nativo **Iniciar con Windows** (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, sin requerir administrador).
- **Motor auxiliar Python (`engine-python`)**:
  - Búsqueda instantánea al escribir con sugerencias, ranking por relevancia/popularidad, perfiles completos de artista (canciones populares y álbumes) y recomendaciones temáticas mediante consultas a metadatos públicos (`ytmusicapi`).
  - Resolución de streams bajo demanda mediante herramientas externas del usuario (`yt-dlp`), proxy de carátulas con caché en memoria y disco (`%LOCALAPPDATA%\Aether\remote-cache.json`), letras sincronizadas/progresivas y guardado local opcional.
  - Actualización auxiliar no bloqueante de dependencias CLI con control único en interfaz y timeout estricto.
- **Interfaz Glassmorphism (`ui`)**:
  - Fondo atmosférico dinámico extraído de la carátula activa, vista `Principal` en dos columnas (carátula + cola/letra/similares) e inicio limpio con artistas y recomendaciones.
- **Instalador nativo directo (`installaether.exe`)**:
  - Emite un único ejecutable oscuro y minimalista que instala Aether en `%LOCALAPPDATA%\Programs\Aether` y crea el acceso directo en el Escritorio.

---

## Arquitectura del repositorio

```text
Proyecto Aether/
├── core-cpp/                  # Núcleo nativo Windows (C++20, Win32, WebView2, WinSock2)
│   ├── include/aether/        # Cabeceras públicas y módulos del núcleo
│   ├── resources/             # Icono multi-resolución (aether.ico) y manifiesto de recursos
│   ├── src/                   # Implementación (ventana, IPC, escáner, registro, HTTP, Python)
│   ├── CMakeLists.txt         # Build portable con CMake (MSVC / Ninja / MinGW)
│   └── Makefile               # Build directo con MSYS2 UCRT64 (mingw32-make)
├── engine-python/             # Motor auxiliar de automatización y audio remoto
│   ├── aether_engine/         # Paquete Python (búsqueda, streaming, letras, caché, updater)
│   ├── run_engine.py          # Punto de entrada CLI / servidor loopback autenticado
│   ├── pyproject.toml
│   └── requirements.txt       # Dependencias runtime (ytmusicapi)
├── ui/                        # Interfaz web moderna (HTML5, CSS3, ES Modules vanilla)
│   ├── assets/                # Identidad visual SVG (aether-logo.svg, aether-icon.svg)
│   ├── styles/                # Tokens de diseño, layout y componentes glassmorphism
│   └── js/                    # Bridge IPC, estado reactivo, reproductor y vistas
├── installer/                 # Código fuente del instalador nativo installaether.exe
├── docs/
│   └── ARCHITECTURE.md        # Diseño detallado y protocolo UI <-> C++ <-> Python
└── scripts/
    ├── bootstrap-deps.ps1     # Descarga WebView2 SDK (.deps/) y crea engine-python/.venv
    ├── build.ps1              # Compila core-cpp en build/aether.exe
    ├── build-installer.ps1    # Empaqueta y compila dist/installaether.exe
    ├── package-release.ps1    # Genera carpeta y ZIP portátil en dist/
    ├── generate-icon.ps1      # Regenera core-cpp/resources/aether.ico
    └── run-dev.ps1            # Compila si hace falta y arranca Aether