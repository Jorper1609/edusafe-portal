# Edusafe-Portal
EduSafe Forum es una plataforma web de aprendizaje y comunidad que integra un reproductor multimedia avanzado con funcionalidades de Watch Party sincronizado, chat en tiempo real, y asistencia por IA. El proyecto utiliza una interfaz "académica" que camufla contenido multimedia (series, películas, documentales) como material educativo.

## Requisitos

- Docker y Docker Compose, o
- Python 3.11+ para ejecutar la aplicación directamente
- Una instancia accesible de Jellyfin
- (Opcional) una clave de NVIDIA API para las funciones de IA

## Configuración

Crea tu archivo local de entorno desde la plantilla:

```bash
cp env.example .env
```

Edita `.env` antes de iniciar:

| Variable | Descripción |
| --- | --- |
| `JELLYFIN_URL` | URL base de tu servidor Jellyfin, por ejemplo `http://192.168.1.10:8096` |
| `SESSION_TTL` | Duración de la sesión de portal en segundos (`604800` = 7 días) |
| `COOKIE_SECURE` | Usa `true` únicamente cuando la aplicación se sirve por HTTPS |
| `NVIDIA_API_KEY` | Clave API para EduIA; puede quedar vacía si no se usa la IA |
| `NVIDIA_MODEL` | Modelo NVIDIA utilizado por la API de chat |
| `NVIDIA_TIMEOUT` | Tiempo máximo de espera de una petición de IA en segundos |

## Ejecutar con Docker Compose

```bash
docker compose up --build
```

La aplicación estará disponible en `http://localhost:8055`. El puerto también está disponible en `8055/tcp`; si lo cambias en `docker-compose.yml`, usa el nuevo puerto en el navegador.

## Ejecutar localmente

```bash
python -m venv .venv
source .venv/bin/activate
pip install fastapi uvicorn httpx python-multipart
```

Carga las variables de `.env` antes de iniciar Uvicorn:

```bash
set -a
source .env
set +a
uvicorn app:app --host 0.0.0.0 --port 8055 --reload
```

El inicio de sesión usa las cuentas existentes de Jellyfin.
