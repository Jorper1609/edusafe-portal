from fastapi import FastAPI, HTTPException, Request, Form
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse, Response, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask
import httpx
import asyncio
import os
import re
import secrets
import time
from contextvars import ContextVar

app = FastAPI(title="EduSafe Portal")

JELLYFIN_URL = os.getenv("JELLYFIN_URL", "http://192.168.1.157:8096").rstrip("/")
TIMEOUT = httpx.Timeout(connect=15.0, read=None, write=30.0, pool=15.0)

COOKIE_NAME = "edusafe_session"
SESSION_TTL = int(os.getenv("SESSION_TTL", "604800"))
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"

SESSIONS = {}
GUIÑOS_EDUCATIVOS = {}
current_jf_token = ContextVar("current_jf_token", default=None)
current_user_id = ContextVar("current_user_id", default=None)

JF_CLIENT_HEADER = (
    'MediaBrowser Client="EduSafe Portal", '
    'Device="Edusafe", '
    'DeviceId="edusafe-web-client", '
    'Version="3.0.0"'
)
    
async def register_jellyfin_icon(token: str, request: Request | None = None):
    url = f"{JELLYFIN_URL}/Sessions/Capabilities/Full"

    capabilities = {
        "PlayableMediaTypes": [],
        "SupportedCommands": [],
        "SupportsMediaControl": False,
        "SupportsPersistentIdentifier": True,
        "IconUrl": "https://raw.githubusercontent.com/Jorper1609/Servidor-Lagelia4/refs/heads/main/favicon-edusafe.ico"
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                url,
                headers=headers_for_token(token, request),
                json=capabilities
            )

        if response.status_code == 204:
            print("[EduSafe] Icono de Jellyfin registrado correctamente.")
        else:
            print(f"[EduSafe] No se pudo registrar el icono: HTTP {response.status_code}")

    except httpx.RequestError as exc:
        print(f"[EduSafe] Error registrando el icono: {exc}")


def get_jellyfin_headers():
    token = current_jf_token.get()
    if not token: raise HTTPException(status_code=401, detail="No autenticado.")
    return headers_for_token(token)

def get_current_user_id():
    user_id = current_user_id.get()
    if not user_id: raise HTTPException(status_code=401, detail="No autenticado.")
    return user_id


def get_request_identity(request: Request) -> dict:
    """Devuelve la identidad estable del usuario de la sesión actual."""
    session = get_session(request.cookies.get(COOKIE_NAME)) or {}
    user_id = str(session.get("user_id") or "anonymous")
    user_name = str(session.get("user_name") or "Usuario").strip() or "Usuario"
    return {
        "user_id": user_id,
        "user_name": user_name,
        "user_key": user_id,
    }

def get_session(sid: str | None):
    if not sid: return None
    session = SESSIONS.get(sid)
    if not session or session["expires"] < time.time():
        SESSIONS.pop(sid, None)
        return None
    return session

async def validate_session_with_jellyfin(session, request: Request | None = None):
    now = time.time()
    if now < session.get("next_check", 0):
        return True
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(
                f"{JELLYFIN_URL}/Users/Me",
                headers=headers_for_token(session["access_token"], request)
            )
        if resp.status_code in (401, 403):
            return False
        session["next_check"] = now + 300
        return True
    except httpx.RequestError:
        session["next_check"] = now + 60
        return True

@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path
    public_paths = {"/login", "/api/login", "/api/debug-ip", "/logout", "/static/output.css", "/favicon.ico", "/web", "/moonfin"}
    if path in public_paths or path.startswith("/static/"):
        ip_ctx = current_ip_headers.set(proxy_headers_for_request(request))
        try:
            return await call_next(request)
        finally:
            current_ip_headers.reset(ip_ctx)

    sid = request.cookies.get(COOKIE_NAME)
    session = get_session(sid)
    if session and not await validate_session_with_jellyfin(session, request):
        SESSIONS.pop(sid, None)
        session = None

    if not session:
        if path.startswith("/api/"):
            return JSONResponse(content={"detail": "No autenticado."}, status_code=401)
        return RedirectResponse("/login", status_code=302)

    req_ip_headers = proxy_headers_for_request(request)
    if req_ip_headers:
        session["ip_headers"] = req_ip_headers

    token_ctx = current_jf_token.set(session["access_token"])
    user_ctx = current_user_id.set(session["user_id"])
    ip_ctx = current_ip_headers.set(session.get("ip_headers") or {})
    try:
        response = await call_next(request)
        response.headers["Cache-Control"] = "private, no-store"
        return response
    finally:
        current_ip_headers.reset(ip_ctx)
        current_user_id.reset(user_ctx)
        current_jf_token.reset(token_ctx)

def validar_item_id(item_id: str):
    if not re.fullmatch(r"[a-fA-F0-9-]{32,36}", item_id) and not item_id.startswith("fake_"):
        raise HTTPException(status_code=400, detail="ID no válido")

def comprobar_respuesta(resp: httpx.Response):
    if resp.status_code == 404: raise HTTPException(404, "Material no encontrado")
    if resp.status_code in (401, 403): raise HTTPException(502, "Error de autenticación")
    if resp.status_code >= 400: raise HTTPException(502, f"Error del servidor: {resp.status_code}")

current_ip_headers = ContextVar("current_ip_headers", default={})


def get_client_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    for header_name in ("cf-connecting-ip", "true-client-ip", "x-real-ip"):
        val = (request.headers.get(header_name) or "").strip()
        if val:
            return val
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        first_ip = xff.split(",")[0].strip()
        if first_ip:
            return first_ip
    return request.client.host if request.client else None


def proxy_headers_for_request(request: Request | None) -> dict[str, str]:
    client_ip = get_client_ip(request)
    if not client_ip:
        return {}
    existing_xff = (request.headers.get("x-forwarded-for") or "").strip() if request else ""
    xff_value = (
        f"{existing_xff}, {client_ip}"
        if existing_xff and client_ip not in existing_xff
        else (existing_xff or client_ip)
    )
    return {
        "X-Forwarded-For": xff_value,
        "X-Real-IP": client_ip,
    }

def headers_for_token(token: str | None = None, request: Request | None = None):
    value = JF_CLIENT_HEADER
    if token:
        value += f', Token="{token}"'
    hdrs = {
        "Authorization": value,
        "X-Emby-Authorization": value,
        "Accept": "application/json",
    }
    ip_hdrs = proxy_headers_for_request(request) if request else current_ip_headers.get()
    if ip_hdrs:
        hdrs.update(ip_hdrs)
    return hdrs

def traductor_academico(item):
    nombre_original = item.get("Name", "Material de Consulta")
    tipo_jf = item.get("Type", "Item")
    numero = item.get("IndexNumber", "")
    
    # Detectar si es una carpeta navegable
    es_carpeta = tipo_jf in ["Folder", "CollectionFolder", "BoxSet", "MusicArtist", "MusicAlbum"]
    es_reproducible = tipo_jf in ["Movie", "Episode", "Video", "Audio"] and not es_carpeta

    nombre_camuflado = GUIÑOS_EDUCATIVOS.get(nombre_original)
    tipo_camuflado = "Material Didáctico"
    
    if not nombre_camuflado:
        if tipo_jf == "Series": nombre_camuflado, tipo_camuflado = f"Programa de Estudios: {nombre_original}", "Programa de Estudios"
        elif tipo_jf == "Season": nombre_camuflado, tipo_camuflado = f"Unidad Temática {numero}: {nombre_original}", "Unidad Temática"
        elif tipo_jf == "Episode": nombre_camuflado, tipo_camuflado = f"Lección {numero}: {nombre_original}", "Lección Individual"
        elif tipo_jf == "Movie": nombre_camuflado, tipo_camuflado = f"Seminario Fílmico: {nombre_original}", "Seminario Fílmico"
        elif tipo_jf == "Audio": nombre_camuflado, tipo_camuflado = f"Pieza Musical: {nombre_original}", "Audio Académico"
        elif tipo_jf == "MusicAlbum": nombre_camuflado, tipo_camuflado = f"Álbum de Estudio: {nombre_original}", "Colección Musical"
        elif tipo_jf == "MusicArtist": nombre_camuflado, tipo_camuflado = f"Artista de Referencia: {nombre_original}", "Artista"
        elif tipo_jf == "BoxSet": nombre_camuflado, tipo_camuflado = f"Colección Completa: {nombre_original}", "Colección"
        elif es_carpeta: nombre_camuflado, tipo_camuflado = f"Colección: {nombre_original}", "Carpeta"
        else: nombre_camuflado, tipo_camuflado = f"Recurso Documental: {nombre_original}", "Recurso Documental"

    sinopsis_orig = item.get("Overview", "Material de apoyo curricular.")
    versiones = []
    
    if es_reproducible:
        for ms in item.get("MediaSources", []):
            ms_nombre = ms.get("Name", "Versión Estándar")
            contenedor = ms.get("Container", "mp4").lower()
            audio_streams, subtitle_streams = [], []
            for stream in ms.get("MediaStreams", []):
                if stream.get("Type") == "Audio":
                    audio_streams.append({"index": stream.get("Index"), "idioma": stream.get("Language", "Desconocido"), "titulo": stream.get("Title", f"Pista {stream.get('Index')}"), "codec": stream.get("Codec", "unknown")})
                elif stream.get("Type") == "Subtitle":
                    subtitle_streams.append({"index": stream.get("Index"), "idioma": stream.get("Language", "Desconocido"), "titulo": stream.get("Title", f"Subtítulo {stream.get('Index')}"), "es_forzado": stream.get("IsForced", False)})
            versiones.append({
                "media_source_id": ms["Id"], "nombre_version": f"Versión: {ms_nombre} ({contenedor.upper()})",
                "contenedor": contenedor, "audio_streams": audio_streams, "subtitle_streams": subtitle_streams
            })

    return {
        "id": item.get("Id"), "nombre": nombre_camuflado, "tipo": tipo_camuflado,
        "es_reproducible": es_reproducible, "es_carpeta": es_carpeta,
        "descripcion": f"DESCRIPCIÓN ACADÉMICA: {sinopsis_orig}",
        "imagen": f"/api/imagen/{item.get('Id')}",
        "duracion_min": int(item.get("RunTimeTicks", 0) / 600000000) if item.get("RunTimeTicks") else 0,
        "versiones": versiones if es_reproducible else [], "tipo_original": tipo_jf
    }

_catalogo_cache: dict[str, dict] = {}
CATALOGO_TTL = 120.0


@app.get("/api/catalogo")
async def get_catalogo():
    ahora = time.monotonic()
    user_id = get_current_user_id()
    cached = _catalogo_cache.get(user_id)
    if cached is not None and ahora < cached["expires"]:
        return JSONResponse(content=cached["data"])

    ids_bibliotecas = [
        "668b9033-0b80-f6ca-35e4-6d3761644139",  # Animovies
        "2871c18b-c23f-1572-c2fb-02ba9cabac5f",  # Aniseries
        "f137a2dd-21bb-c1b9-9aa5-c0f6bf02a805",  # Movies
        "767bffe4-f11c-93ef-34b8-05451a696a4e",  # TV Shows
        "67499a86-c1bf-6666-8db9-a0eb82be2539",  # Deportes
        "1c3856d9-c271-6885-d171-862220a45818",  # Documentales
        "7e64e319-657a-9516-ec78-490da03edccb",  # Música
        "ddb2bb02ef627bc7aba27c2133fa15a0",      # Star Wars
    ]
    headers = get_jellyfin_headers()

    async def cargar_biblioteca(client: httpx.AsyncClient, lib_id: str):
        lib_resp, items_resp = await asyncio.gather(
            client.get(
                f"{JELLYFIN_URL}/Items/{lib_id}",
                headers=headers,
                params={"userId": user_id},
            ),
            client.get(
                f"{JELLYFIN_URL}/Users/{user_id}/Items",
                headers=headers,
                params={
                    "ParentId": lib_id,
                    "Recursive": "false",
                    "Fields": "Overview,RunTimeTicks,MediaSources",
                },
            ),
        )
        comprobar_respuesta(lib_resp)
        comprobar_respuesta(items_resp)

        nombre_lib = lib_resp.json().get("Name", "Asignatura")
        items_educativos = [
            traductor_academico(item)
            for item in items_resp.json().get("Items", [])
        ]
        items_educativos.sort(key=lambda x: x["nombre"].casefold())

        return {
            "id_asignatura": lib_id,
            "nombre": f"Departamento de {nombre_lib}",
            "materiales": items_educativos,
        }

    limits = httpx.Limits(max_connections=50, max_keepalive_connections=10)
    try:
        async with httpx.AsyncClient(
            timeout=TIMEOUT, follow_redirects=True, limits=limits
        ) as client:
            asignaturas = await asyncio.gather(
                *(cargar_biblioteca(client, lib_id) for lib_id in ids_bibliotecas)
            )
    except httpx.RequestError as exc:
        raise HTTPException(502, f"Error de conexión: {exc}")

    resultado = {"asignaturas": list(asignaturas)}
    _catalogo_cache[user_id] = {
        "data": resultado,
        "expires": ahora + CATALOGO_TTL,
    }
    # Mantiene acotada la memoria si hay muchos usuarios en la misma instancia.
    if len(_catalogo_cache) > 32:
        for cache_user_id in list(_catalogo_cache.keys())[:-16]:
            _catalogo_cache.pop(cache_user_id, None)
    return JSONResponse(content=resultado)

@app.get("/api/episodios/{serie_id}")
async def get_episodios(serie_id: str):
    validar_item_id(serie_id)
    headers = get_jellyfin_headers()

    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.get(
            f"{JELLYFIN_URL}/Users/{get_current_user_id()}/Items",
            headers=headers,
            params={
                "ParentId": serie_id,
                "IncludeItemTypes": "Episode",
                "Recursive": "true",
                "Fields": "Overview,RunTimeTicks,IndexNumber,ParentIndexNumber,MediaSources",
                "SortBy": "ParentIndexNumber,IndexNumber",
                "SortOrder": "Ascending"
            }
        )
        comprobar_respuesta(resp)

    items = resp.json().get("Items", [])

    # Ordenación por temporada y número de episodio de Jellyfin.
    items.sort(key=lambda item: (
        item.get("ParentIndexNumber") or 0,
        item.get("IndexNumber") or 0,
        item.get("Name", "").casefold()
    ))

    temporadas_dict = {}
    episodios_absolutos = []

    for numero_absoluto, item in enumerate(items, start=1):
        episodio = traductor_academico(item)
        episodio["numero_absoluto"] = numero_absoluto
        episodio["serie_id"] = serie_id
        episodio["numero_temporada"] = item.get("ParentIndexNumber", 0)
        episodio["numero_episodio"] = item.get("IndexNumber", 0)

        season_num = item.get("ParentIndexNumber", 0)

        if season_num not in temporadas_dict:
            temporadas_dict[season_num] = {
                "numero": season_num,
                "nombre": (
                    f"Unidad Temática {season_num}"
                    if season_num > 0
                    else "Unidad Temática: Especiales"
                ),
                "episodios": []
            }

        temporadas_dict[season_num]["episodios"].append(episodio)
        episodios_absolutos.append(episodio)

    return JSONResponse(content={
        "temporadas": sorted(
            temporadas_dict.values(),
            key=lambda x: x["numero"]
        ),
        "episodios_absolutos": episodios_absolutos
    })

@app.get("/api/carpeta/{folder_id}")
async def get_carpeta(folder_id: str):
    """Devuelve el contenido de una carpeta específica (no recursivo)"""
    validar_item_id(folder_id)
    headers = get_jellyfin_headers()
    user_id = get_current_user_id()
    
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.get(
            f"{JELLYFIN_URL}/Users/{user_id}/Items",
            headers=headers,
            params={
                "ParentId": folder_id,
                "Recursive": "false",
                "Fields": "Overview,RunTimeTicks,MediaSources",
                "SortBy": "SortName",
                "SortOrder": "Ascending"
            }
        )
        comprobar_respuesta(resp)
        
        items = [traductor_academico(item) for item in resp.json().get("Items", [])]
        return JSONResponse(content={"contenido": items})

@app.get("/api/imagen/{item_id}")
async def proxy_imagen(item_id: str):
    if item_id.startswith("fake_"): return Response(content=b"", media_type="image/png") 
    validar_item_id(item_id)
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.get(f"{JELLYFIN_URL}/Items/{item_id}/Images/Primary?quality=80", headers=get_jellyfin_headers())
        comprobar_respuesta(resp)
        return Response(content=resp.content, media_type=resp.headers.get("content-type", "image/jpeg"), headers={"Cache-Control": "public, max-age=86400"})

@app.get("/api/stream/{item_id}/{media_source_id}/{contenedor}")
async def proxy_stream_directo(item_id: str, media_source_id: str, contenedor: str, request: Request):
    validar_item_id(item_id)
    headers = get_jellyfin_headers()
    for header in ("range", "if-range"):
        if request.headers.get(header): headers[header] = request.headers.get(header)

    audio_index = request.query_params.get("audio_index")
    if audio_index:
        url = f"{JELLYFIN_URL}/Videos/{item_id}/stream.{contenedor}?MediaSourceId={media_source_id}&VideoCodec=copy&AudioCodec=copy&AudioStreamIndex={audio_index}"
    else:
        url = f"{JELLYFIN_URL}/Videos/{item_id}/stream.{contenedor}?MediaSourceId={media_source_id}&static=true"
    
    client = httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=True)
    try:
        resp = await client.send(client.build_request("GET", url, headers=headers), stream=True)
        if resp.status_code >= 400: comprobar_respuesta(resp)
        response_headers = {k: v for k, v in resp.headers.items() if k.lower() in ("content-type", "content-length", "content-range", "accept-ranges", "last-modified", "etag")}
        
        async def cleanup():
            await resp.aclose()
            await client.aclose()
            
        return StreamingResponse(resp.aiter_bytes(), status_code=resp.status_code, headers=response_headers, background=BackgroundTask(cleanup))
    except Exception:
        await client.aclose()
        raise

@app.post("/api/report")
async def report_playback(payload: dict):
    headers = get_jellyfin_headers()
    event = payload.get("Event", "start")
    
    if event == "start": url = f"{JELLYFIN_URL}/Sessions/Playing"
    elif event == "timeupdate": url = f"{JELLYFIN_URL}/Sessions/Playing/Progress"
    else: url = f"{JELLYFIN_URL}/Sessions/Playing/Stopped"
    
    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            await client.post(url, headers=headers, json=payload)
        except Exception:
            pass
    return JSONResponse(content={"status": "ok"})

@app.get("/api/subtitulo/{item_id}/{media_source_id}/{sub_index}")
async def proxy_subtitulo(item_id: str, media_source_id: str, sub_index: str):
    validar_item_id(item_id)
    headers = get_jellyfin_headers()
    url = f"{JELLYFIN_URL}/Videos/{item_id}/{media_source_id}/Subtitles/{sub_index}/0/Stream.vtt"
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.get(url, headers=headers)
        comprobar_respuesta(resp)
        return Response(content=resp.text, media_type="text/vtt", headers={"Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*"})

from urllib.parse import quote

@app.get("/api/descargar/{item_id}/{media_source_id}")
async def descargar_material(item_id: str, media_source_id: str):
    validar_item_id(item_id)

    headers = get_jellyfin_headers()
    user_id = get_current_user_id()

    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        meta_resp = await client.get(
            f"{JELLYFIN_URL}/Users/{user_id}/Items/{item_id}",
            headers=headers
        )
        comprobar_respuesta(meta_resp)

        item_data = meta_resp.json()
        media_source = next(
            (
                ms for ms in item_data.get("MediaSources", [])
                if ms.get("Id") == media_source_id
            ),
            None
        )

        if not media_source:
            raise HTTPException(404, "Versión del archivo no encontrada.")

        extension = media_source.get("Container", "mp4").lower()
        nombre_base = item_data.get("Name", "Material")
        nombre_base = re.sub(r'[\\/:*?"<>|]', "_", nombre_base)
        nombre_archivo = f"{nombre_base}.{extension}"

    url = (
        f"{JELLYFIN_URL}/Videos/{item_id}/stream.{extension}"
        f"?MediaSourceId={media_source_id}&static=true"
    )

    client = httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=True)

    try:
        resp = await client.send(
            client.build_request("GET", url, headers=headers),
            stream=True
        )

        if resp.status_code >= 400:
            await resp.aread()
            comprobar_respuesta(resp)

        response_headers = {
            "Content-Disposition": (
                f'attachment; filename="material.{extension}"; '
                f"filename*=UTF-8''{quote(nombre_archivo)}"
            ),
            "Cache-Control": "private, no-store"
        }

        for key in ("content-type", "content-length", "content-range"):
            if key in resp.headers:
                response_headers[key] = resp.headers[key]

        async def cleanup():
            await resp.aclose()
            await client.aclose()

        return StreamingResponse(
            resp.aiter_bytes(),
            status_code=resp.status_code,
            headers=response_headers,
            background=BackgroundTask(cleanup)
        )

    except Exception:
        await client.aclose()
        raise

LOGIN_HTML = """
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>EduSafe Forum — Acceso</title>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@700;800&display=swap" rel="stylesheet">
    <link rel="icon" type="image/png" href="/static/favicon.ico">
    <style>
        :root { color-scheme:dark; --bg:#090b10; --surface:#11141c; --surface2:#171b25; --text:#f4f5f7; --muted:#8d93a2; --border:rgba(255,255,255,.09); }
        body { font-family: 'DM Sans', system-ui, sans-serif; background: radial-gradient(circle at 18% 10%, rgba(139,92,246,.22), transparent 35%), radial-gradient(circle at 85% 90%, rgba(6,182,212,.12), transparent 30%), var(--bg); background-attachment: fixed; color: var(--text); margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
        .login-panel { background: rgba(17,20,28,.9); backdrop-filter: blur(20px); border: 1px solid var(--border); box-shadow: 0 30px 90px rgba(0,0,0,.42); border-radius: 24px; padding: 42px; width: 100%; max-width: 430px; }
        .login-header { display: flex; align-items: center; gap: 16px; margin-bottom: 32px; }
        .login-icon { width: 50px; height: 50px; border-radius: 14px; background: linear-gradient(145deg, #8b5cf6, #4f46e5); display: flex; align-items: center; justify-content: center; font-size: 24px; font-weight: 700; color: white; box-shadow: 0 5px 25px rgba(124,58,237,.3); }
        .login-title { font-size: 24px; font-weight: 700; color: white; margin: 0; letter-spacing: -0.5px; }
        .login-subtitle { font-size: 14px; color: #94a3b8; margin: 4px 0 0 0; }
        .form-group { margin-bottom: 20px; }
        .form-label { display: block; font-size: 13px; font-weight: 600; color: #cbd5e1; margin-bottom: 8px; }
        .form-input { width: 100%; background: rgba(8,13,25,.6); border: 1px solid var(--border); border-radius: 10px; padding: 12px 16px; color: white; font-size: 15px; transition: all 0.2s; outline: none; }
        .form-input:focus { border-color: #a78bfa; box-shadow: 0 0 0 3px rgba(167,139,250,.15); }
        .btn-submit { width: 100%; background: linear-gradient(145deg, #8b5cf6, #4f46e5); color: white; font-weight: 600; font-size: 15px; padding: 14px; border: none; border-radius: 10px; cursor: pointer; transition: transform 0.2s, box-shadow 0.2s; margin-top: 10px; }
        .btn-submit:hover { transform: translateY(-2px); box-shadow: 0 8px 25px rgba(124,58,237,.3); }
        .error-msg { background: rgba(239,68,68,.1); border: 1px solid rgba(239,68,68,.3); color: #fca5a5; padding: 12px; border-radius: 10px; font-size: 13px; margin-bottom: 20px; text-align: center; }
    </style>
</head>
<body>
    <div class="login-panel">
        <div class="login-header">
            <div class="login-icon">E</div>
            <div><h1 class="login-title">EduSafe</h1><p class="login-subtitle">Plataforma de Aprendizaje</p></div>
        </div>
        <form method="post" action="/api/login">
            <div class="form-group"><label class="form-label">Usuario</label><input name="username" type="text" required autocomplete="username" class="form-input"></div>
            <div class="form-group"><label class="form-label">Contraseña</label><input name="password" type="password" required autocomplete="current-password" class="form-input"></div>
            <button type="submit" class="btn-submit">Acceder al Aula</button>
        </form>
    </div>
</body>
</html>
"""

@app.get("/login", response_class=HTMLResponse)
async def login_page(request: Request):
    if get_session(request.cookies.get(COOKIE_NAME)): return RedirectResponse("/", status_code=302)
    return HTMLResponse(LOGIN_HTML)

@app.post("/api/login")
async def login(request: Request, username: str = Form(...), password: str = Form(...)):
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{JELLYFIN_URL}/Users/AuthenticateByName",
                headers=headers_for_token(request=request),
                json={"Username": username, "Pw": password}
            )
    except httpx.RequestError:
        return HTMLResponse(
            LOGIN_HTML.replace("<form", '<div class="error-msg">No se ha podido conectar con el servidor.</div><form', 1),
            status_code=502
        )

    if resp.status_code in (401, 403):
        return HTMLResponse(
            LOGIN_HTML.replace("<form", '<div class="error-msg">Usuario o contraseña incorrectos.</div><form', 1),
            status_code=401
        )

    if resp.status_code >= 400:
        return HTMLResponse(
            LOGIN_HTML.replace("<form", f'<div class="error-msg">Error del servidor: HTTP {resp.status_code}</div><form', 1),
            status_code=502
        )

    data = resp.json() if resp.content else {}
    access_token = data.get("AccessToken")
    user_id = (data.get("User") or {}).get("Id")

    if not access_token or not user_id:
        return HTMLResponse(
            LOGIN_HTML.replace("<form", '<div class="error-msg">Respuesta de autenticación incompleta.</div><form', 1),
            status_code=502
        )

    await register_jellyfin_icon(access_token, request)

    sid = secrets.token_urlsafe(32)
    now = time.time()
    SESSIONS[sid] = {
        "access_token": access_token,
        "user_id": user_id,
        "user_name": (data.get("User") or {}).get("Name", username),
        "ip_headers": proxy_headers_for_request(request),
        "expires": now + SESSION_TTL,
        "next_check": now + 300
    }

    response = RedirectResponse("/", status_code=303)
    response.set_cookie(
        key=COOKIE_NAME,
        value=sid,
        max_age=SESSION_TTL,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        path="/"
    )
    return response

@app.get("/api/me")
async def get_me(request: Request):
    session = get_session(request.cookies.get(COOKIE_NAME))
    if not session:
        raise HTTPException(status_code=401, detail="No autenticado.")

    return JSONResponse(content={
        "username": session.get("user_name", "Usuario"),
        "user_id": session.get("user_id", "")
    })

@app.get("/logout")
async def logout(request: Request):
    sid = request.cookies.get(COOKIE_NAME)
    if sid: SESSIONS.pop(sid, None)
    response = RedirectResponse("/login", status_code=302)
    response.delete_cookie(key=COOKIE_NAME, path="/")
    return response

@app.get("/web")
async def redirect_web(request: Request):
    return RedirectResponse(f"{request.url.scheme}://{request.url.netloc}/web", status_code=302)

@app.get("/moonfin")
async def redirect_moonfin(request: Request):
    return RedirectResponse(f"{request.url.scheme}://{request.url.netloc}/moonfin", status_code=302)
    
@app.get("/api/debug-ip")
async def debug_ip(request: Request):
    return {
        "client": request.client.host if request.client else None,
        "x_real_ip": request.headers.get("x-real-ip"),
        "x_forwarded_for": request.headers.get("x-forwarded-for"),
        "x_forwarded_proto": request.headers.get("x-forwarded-proto")
    }


# =========================================
# COMUNIDAD Y WATCH PARTY (JELLYFIN SOLO COMO FUENTE)
# =========================================
WP_ROOMS: dict[str, dict] = {}
CHAT_MESSAGES: list[dict] = []
CHAT_SEQUENCE = 0
CHAT_RATE_LIMITS: dict[str, list[float]] = {}
CHAT_PARTICIPANTS: dict[str, dict] = {}


def _clean_chat_text(value, limit: int = 500) -> str:
    """Normaliza texto de chat sin interpretar HTML."""
    if not isinstance(value, str):
        return ""
    text = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F]", "", value)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def _append_chat_message(room: dict, identity: dict, text: str, kind: str = "text") -> dict:
    global CHAT_SEQUENCE
    room.setdefault("message_seq", 0)
    room["message_seq"] = int(room.get("message_seq") or 0) + 1
    message = {
        "id": f"wp-{room['room_id']}-{room['message_seq']}",
        "user": identity["user_name"],
        "user_id": identity["user_id"],
        "text": text,
        "kind": kind,
        "ts": time.time(),
    }
    room.setdefault("messages", []).append(message)
    room["messages"] = room["messages"][-120:]
    return message


def _chat_rate_allowed(user_id: str, limit: int = 12, window_seconds: float = 10.0) -> bool:
    """Limita ráfagas de mensajes sin bloquear la interacción normal."""
    now = time.monotonic()
    recent = [stamp for stamp in CHAT_RATE_LIMITS.get(user_id, []) if now - stamp < window_seconds]
    if len(recent) >= limit:
        CHAT_RATE_LIMITS[user_id] = recent
        return False
    recent.append(now)
    CHAT_RATE_LIMITS[user_id] = recent
    return True


def _current_wp_position(room: dict, now: float) -> float:
    base_pos = float(room.get("position_sec") or 0.0)
    if room.get("is_playing"):
        elapsed = max(0.0, now - float(room.get("updated_at") or now))
        return round(base_pos + elapsed, 3)
    return round(base_pos, 3)


def _serialize_room(room: dict, now: float | None = None, include_messages: bool = True) -> dict:
    ts = now if now is not None else time.time()
    parts = room.get("participants", {})
    active_parts = {
        user_key: participant
        for user_key, participant in parts.items()
        if ts - float(participant.get("last_seen") or 0) <= 45.0
    }
    participant_details = [
        {
            "user_id": participant.get("user_id") or user_key,
            "user": participant.get("user") or "Usuario",
            "last_seen": participant.get("last_seen") or ts,
            "is_host": (participant.get("user_id") or user_key) == room.get("host_user_id"),
        }
        for user_key, participant in active_parts.items()
    ]
    participant_details.sort(key=lambda item: (not item["is_host"], item["user"].casefold()))
    return {
        "room_id": room["room_id"],
        "host_user": room["host_user"],
        "host_user_id": room.get("host_user_id"),
        "media": room.get("media"),
        "is_playing": bool(room.get("is_playing", False)),
        "position_sec": _current_wp_position(room, ts),
        "updated_at": float(room.get("updated_at") or ts),
        "seek_seq": int(room.get("seek_seq") or 0),
        "action_seq": int(room.get("action_seq") or 0),
        "last_action": room.get("last_action"),
        "control_mode": room.get("control_mode", "host"),
        "server_time": ts,
        "participants": [item["user"] for item in participant_details],
        "participant_details": participant_details,
        "messages": room.get("messages", [])[-120:] if include_messages else [],
    }


@app.get("/api/watchparty/salas")
async def watchparty_salas(request: Request):
    now = time.time()
    salas = []
    for room_id, room in list(WP_ROOMS.items()):
        parts = room.get("participants", {})
        active = {
            user_key: participant
            for user_key, participant in parts.items()
            if now - float(participant.get("last_seen") or 0) <= 45.0
        }
        room["participants"] = active
        if not active and (now - float(room.get("updated_at") or now) > 300.0):
            WP_ROOMS.pop(room_id, None)
            continue
        salas.append(_serialize_room(room, now, include_messages=False))
    return JSONResponse(content={"salas": salas})


@app.post("/api/watchparty/crear")
async def watchparty_crear(request: Request):
    identity = get_request_identity(request)
    user_name = identity["user_name"]
    body = await request.json() if request.headers.get("content-type", "").startswith("application/json") else {}

    for existing_id, existing_room in list(WP_ROOMS.items()):
        if existing_room.get("host_user_id") == identity["user_id"]:
            WP_ROOMS.pop(existing_id, None)

    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    room_id = "".join(secrets.choice(alphabet) for _ in range(6))
    while room_id in WP_ROOMS:
        room_id = "".join(secrets.choice(alphabet) for _ in range(6))

    now = time.time()
    media = body.get("media") if isinstance(body.get("media"), dict) else None
    control_mode = body.get("control_mode") if body.get("control_mode") in ("host", "participants") else "host"
    room = {
        "room_id": room_id,
        "host_user": user_name,
        "host_user_id": identity["user_id"],
        "media": media,
        "is_playing": False,
        "position_sec": float(body.get("position_sec") or 0.0),
        "updated_at": now,
        "seek_seq": 0,
        "action_seq": 0,
        "message_seq": 0,
        "last_action": None,
        "control_mode": control_mode,
        "participants": {
            identity["user_id"]: {
                "user_id": identity["user_id"],
                "user": user_name,
                "last_seen": now,
            }
        },
        "messages": [],
    }
    WP_ROOMS[room_id] = room
    return JSONResponse(content=_serialize_room(room, now))


@app.delete("/api/watchparty/{room_id}")
@app.post("/api/watchparty/{room_id}/borrar")
async def watchparty_borrar(room_id: str, request: Request):
    room = WP_ROOMS.get(room_id)
    if not room:
        raise HTTPException(status_code=404, detail="Sala no encontrada.")
    identity = get_request_identity(request)
    if identity["user_id"] != room.get("host_user_id"):
        raise HTTPException(status_code=403, detail="Solo el creador puede borrar la sala.")
    WP_ROOMS.pop(room_id, None)
    return JSONResponse(content={"deleted": True, "room_id": room_id})


@app.get("/api/watchparty/{room_id}/estado")
async def watchparty_estado(room_id: str, request: Request):
    room = WP_ROOMS.get(room_id)
    if not room:
        raise HTTPException(status_code=404, detail="Sala de Watch Party no encontrada.")

    identity = get_request_identity(request)
    now = time.time()
    room.setdefault("participants", {})[identity["user_id"]] = {
        "user_id": identity["user_id"],
        "user": identity["user_name"],
        "last_seen": now,
    }

    return JSONResponse(content=_serialize_room(room, now))


@app.post("/api/watchparty/{room_id}/salir")
async def watchparty_salir(room_id: str, request: Request):
    """Elimina de inmediato la presencia de un usuario que abandona la sala."""
    room = WP_ROOMS.get(room_id)
    if not room:
        return JSONResponse(content={"left": True, "room_id": room_id})
    identity = get_request_identity(request)
    room.setdefault("participants", {}).pop(identity["user_id"], None)
    return JSONResponse(content={"left": True, "room_id": room_id})


@app.post("/api/watchparty/{room_id}/accion")
async def watchparty_accion(room_id: str, request: Request):
    room = WP_ROOMS.get(room_id)
    if not room:
        raise HTTPException(status_code=404, detail="Sala de Watch Party no encontrada.")

    identity = get_request_identity(request)
    user_name = identity["user_name"]
    is_host = (identity["user_id"] == room.get("host_user_id"))
    can_control = is_host or room.get("control_mode", "host") == "participants"
    payload = await request.json()
    action = (payload.get("action") or "").strip().lower()
    now = time.time()
    room.setdefault("participants", {})[identity["user_id"]] = {
        "user_id": identity["user_id"],
        "user": user_name,
        "last_seen": now,
    }

    if action in ("pause", "play", "seek", "set_media") and not can_control:
        raise HTTPException(status_code=403, detail="Solo el anfitrión puede controlar la reproducción.")

    if action == "pause":
        if "position_sec" in payload and payload["position_sec"] is not None:
            room["position_sec"] = max(0.0, float(payload["position_sec"]))
        else:
            room["position_sec"] = _current_wp_position(room, now)
        room["is_playing"] = False
        room["updated_at"] = now
        room["action_seq"] = int(room.get("action_seq") or 0) + 1
        room["last_action"] = {
            "id": f"{now}-pause-{user_name}",
            "user": user_name,
            "type": "pause",
            "position_sec": room["position_sec"],
        }

    elif action == "play":
        if "position_sec" in payload and payload["position_sec"] is not None:
            room["position_sec"] = max(0.0, float(payload["position_sec"]))
        else:
            room["position_sec"] = _current_wp_position(room, now)
        room["is_playing"] = True
        room["updated_at"] = now
        room["action_seq"] = int(room.get("action_seq") or 0) + 1
        room["last_action"] = {
            "id": f"{now}-play-{user_name}",
            "user": user_name,
            "type": "play",
            "position_sec": room["position_sec"],
        }

    elif action == "seek":
        old_pos = _current_wp_position(room, now)
        new_pos = max(0.0, float(payload.get("position_sec") or 0.0))
        was_playing = bool(room.get("is_playing"))
        room["position_sec"] = new_pos
        room["updated_at"] = now
        room["seek_seq"] = int(room.get("seek_seq") or 0) + 1
        room["action_seq"] = int(room.get("action_seq") or 0) + 1
        room["is_playing"] = was_playing
        direction = "adelantó" if new_pos >= old_pos else "atrasó"
        room["last_action"] = {
            "id": f"{now}-seek-{user_name}-{room['seek_seq']}",
            "user": user_name,
            "type": direction,
            "position_sec": new_pos,
            "resume": was_playing,
        }

    elif action == "set_media":
        if not is_host:
            return JSONResponse(content=_serialize_room(room, now), status_code=200)
        media = payload.get("media")
        if not isinstance(media, dict) or not media.get("item_id"):
            raise HTTPException(status_code=400, detail="Datos de material inválidos.")
        room["media"] = media
        room["position_sec"] = max(0.0, float(payload.get("position_sec") or 0.0))
        room["is_playing"] = False
        room["updated_at"] = now
        room["action_seq"] = int(room.get("action_seq") or 0) + 1
        room["last_action"] = {
            "id": f"{now}-media-{user_name}",
            "user": user_name,
            "type": "media",
            "position_sec": room["position_sec"],
            "title": media.get("nombre") or "vídeo",
        }

    elif action == "reaction":
        emoji = _clean_chat_text(payload.get("emoji"), 8)
        label = _clean_chat_text(payload.get("label"), 30) or "Reacción"
        if emoji:
            room["action_seq"] = int(room.get("action_seq") or 0) + 1
            room["last_action"] = {
                "id": f"{now}-reaction-{user_name}",
                "user": user_name,
                "type": "reaction",
                "emoji": emoji[:8],
                "label": label[:30],
                "position_sec": _current_wp_position(room, now),
            }
            _append_chat_message(room, identity, f"{emoji} ({label})", "reaction")

    elif action == "chat":
        texto = _clean_chat_text(payload.get("text"), 500)
        if texto:
            if not _chat_rate_allowed(identity["user_id"]):
                raise HTTPException(status_code=429, detail="Demasiados mensajes. Espera unos segundos.")
            _append_chat_message(room, identity, texto, "text")

    else:
        raise HTTPException(status_code=400, detail="Acción de Watch Party no válida.")

    return JSONResponse(content=_serialize_room(room, now))


# =========================================
# CHAT GENERAL DE LA COMUNIDAD
# =========================================

@app.get("/api/chat/mensajes")
async def chat_mensajes(request: Request):
    global CHAT_MESSAGES, CHAT_PARTICIPANTS
    identity = get_request_identity(request)
    now = time.time()
    CHAT_PARTICIPANTS[identity["user_id"]] = {
        "user": identity["user_name"],
        "last_seen": now,
    }
    try:
        after = max(0, int(request.query_params.get("after", 0)))
    except (TypeError, ValueError):
        after = 0
    try:
        limit = min(100, max(1, int(request.query_params.get("limit", 60))))
    except (TypeError, ValueError):
        limit = 60
    messages = [message for message in CHAT_MESSAGES if int(message.get("id", 0)) > after][-limit:]
    participants = [
        {"user_id": user_id, "user": participant["user"]}
        for user_id, participant in CHAT_PARTICIPANTS.items()
        if now - float(participant.get("last_seen") or 0) <= 45.0
    ]
    participants.sort(key=lambda item: item["user"].casefold())
    return JSONResponse(content={
        "messages": messages,
        "sequence": CHAT_SEQUENCE,
        "participants": participants,
        "server_time": now,
    })


@app.post("/api/chat/mensajes")
async def chat_enviar(request: Request):
    global CHAT_SEQUENCE, CHAT_MESSAGES, CHAT_PARTICIPANTS
    identity = get_request_identity(request)
    CHAT_PARTICIPANTS[identity["user_id"]] = {
        "user": identity["user_name"],
        "last_seen": time.time(),
    }
    payload = await request.json()
    text = _clean_chat_text(payload.get("text"), 500)
    if not text:
        raise HTTPException(status_code=400, detail="El mensaje está vacío.")
    if not _chat_rate_allowed(identity["user_id"]):
        raise HTTPException(status_code=429, detail="Demasiados mensajes. Espera unos segundos.")

    CHAT_SEQUENCE += 1
    message = {
        "id": CHAT_SEQUENCE,
        "user": identity["user_name"],
        "user_id": identity["user_id"],
        "text": text,
        "kind": "text",
        "ts": time.time(),
    }
    CHAT_MESSAGES.append(message)
    CHAT_MESSAGES = CHAT_MESSAGES[-250:]
    return JSONResponse(content=message, status_code=201)

# =========================================
# IA (NVIDIA NIM) — CHAT GENERAL Y WATCH PARTY
# =========================================
NVIDIA_API_KEY = os.getenv("NVIDIA_API_KEY", "").strip()
NVIDIA_MODEL = os.getenv("NVIDIA_MODEL", "minimax/minimax-m3-1-flash")
NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
NVIDIA_TIMEOUT = float(os.getenv("NVIDIA_TIMEOUT", "25"))
IA_CONTEXT_MAX_INPUT = 600
IA_CONTEXT_WINDOW = 14
IA_CONTEXT_TTL = 1800.0
IA_RATE_LIMIT: dict[str, list[float]] = {}
IA_RATE_LIMIT_MAX_KEYS = 1000
IA_CONTEXT: dict[str, dict] = {}
IA_CONTEXT_GLOBAL: dict[str, dict] = {}  # user_id -> {"expires": float, "messages": [...]}
IA_LOCKS: dict[str, asyncio.Lock] = {}
IA_LOCKS_GLOBAL: dict[str, asyncio.Lock] = {}

IA_SYSTEM_PROMPT = (
    "Eres EduIA, el asistente virtual de EduSafe Forum, una plataforma académica. "
    "Responde siempre en español, de forma breve (máx. 3-4 frases), amable y útil. "
    "Si te preguntan quién eres, di que eres la IA oficial de EduSafe."
)


def _ia_rate_allowed(key: str, limit: int = 6, window: float = 30.0) -> bool:
    now = time.monotonic()
    if len(IA_RATE_LIMIT) > IA_RATE_LIMIT_MAX_KEYS:
        ordered = sorted(
            IA_RATE_LIMIT.items(),
            key=lambda kv: max(kv[1]) if kv[1] else 0.0,
        )
        for k, _ in ordered[: len(ordered) // 2]:
            IA_RATE_LIMIT.pop(k, None)

    recent = [t for t in IA_RATE_LIMIT.get(key, []) if now - t < window]
    if len(recent) >= limit:
        IA_RATE_LIMIT[key] = recent
        return False
    recent.append(now)
    IA_RATE_LIMIT[key] = recent
    return True


def _ia_strip_mention(text: str) -> str:
    return re.sub(r"^@\s*(ia|IA)\s+", "", text, flags=re.IGNORECASE).strip()


def _ia_touch_bucket(room_id: str) -> dict:
    now = time.time()
    bucket = IA_CONTEXT.get(room_id)
    if not bucket or bucket.get("expires", 0) < now:
        bucket = {"expires": now + IA_CONTEXT_TTL, "messages": []}
        IA_CONTEXT[room_id] = bucket
    else:
        bucket["expires"] = now + IA_CONTEXT_TTL
    return bucket


def _ia_build_messages(room_id: str, user_msg: str) -> list[dict]:
    bucket = _ia_touch_bucket(room_id)
    bucket["messages"].append({"role": "user", "content": user_msg})
    if len(bucket["messages"]) > IA_CONTEXT_WINDOW:
        bucket["messages"] = bucket["messages"][-IA_CONTEXT_WINDOW:]
    return list(bucket["messages"])


def _ia_push_assistant(room_id: str, reply: str) -> None:
    bucket = IA_CONTEXT.get(room_id)
    if not bucket:
        return
    bucket["messages"].append({"role": "assistant", "content": reply})
    if len(bucket["messages"]) > IA_CONTEXT_WINDOW:
        bucket["messages"] = bucket["messages"][-IA_CONTEXT_WINDOW:]


def _ia_get_context_global(user_id: str) -> list[dict]:
    """Devuelve el contexto vivo del usuario en el chat global."""
    now = time.time()
    bucket = IA_CONTEXT_GLOBAL.get(user_id)
    if not bucket or bucket.get("expires", 0) < now:
        IA_CONTEXT_GLOBAL.pop(user_id, None)
        return []
    return list(bucket.get("messages", []))


def _ia_build_messages_global(user_id: str, user_msg: str) -> list[dict]:
    """Añade el turno del usuario al contexto global y devuelve la ventana."""
    now = time.time()
    bucket = IA_CONTEXT_GLOBAL.setdefault(user_id, {"expires": now + IA_CONTEXT_TTL, "messages": []})
    bucket["expires"] = now + IA_CONTEXT_TTL
    bucket["messages"].append({"role": "user", "content": user_msg})
    if len(bucket["messages"]) > IA_CONTEXT_WINDOW:
        bucket["messages"] = bucket["messages"][-IA_CONTEXT_WINDOW:]
    return list(bucket["messages"])


def _ia_push_assistant_global(user_id: str, reply: str) -> None:
    """Añade la respuesta de la IA al contexto global del usuario."""
    bucket = IA_CONTEXT_GLOBAL.get(user_id)
    if not bucket:
        return
    bucket["messages"].append({"role": "assistant", "content": reply})
    if len(bucket["messages"]) > IA_CONTEXT_WINDOW:
        bucket["messages"] = bucket["messages"][-IA_CONTEXT_WINDOW:]


async def _ia_call_nvidia(messages: list[dict]) -> tuple[str, int | None]:
    if not NVIDIA_API_KEY:
        return "⚠️ La IA no está configurada (falta NVIDIA_API_KEY).", 503
    payload = {
        "model": NVIDIA_MODEL,
        "messages": [{"role": "system", "content": IA_SYSTEM_PROMPT}, *messages],
        "temperature": 0.7,
        "top_p": 0.9,
        "max_tokens": 512,
        "stream": False,
    }
    headers = {
        "Authorization": f"Bearer {NVIDIA_API_KEY}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(NVIDIA_TIMEOUT)) as client:
            resp = await client.post(NVIDIA_ENDPOINT, headers=headers, json=payload)
    except httpx.TimeoutException:
        return "⚠️ La IA tardó demasiado en responder.", 504
    except httpx.RequestError as exc:
        return f"⚠️ No se pudo contactar con la IA: {exc}", 502

    if resp.status_code == 200:
        try:
            data = resp.json()
        except Exception:
            return "⚠️ Respuesta inválida de la IA.", 502
        content = (
            data.get("choices", [{}])[0]
            .get("message", {})
            .get("content", "")
            .strip()
        )
        return (content or "Sin respuesta."), None

    if resp.status_code in (404, 422):
        return (
            f"⚠️ Modelo no disponible o parámetros no soportados "
            f"(HTTP {resp.status_code}). Revisa NVIDIA_MODEL en .env.",
            resp.status_code,
        )
    if resp.status_code in (401, 403):
        return "⚠️ Clave de NVIDIA inválida o sin permisos.", 401
    if resp.status_code == 429:
        return "⚠️ La IA está saturada. Inténtalo en unos segundos.", 429
    return f"⚠️ Error de la IA (HTTP {resp.status_code}).", resp.status_code


@app.post("/api/chat/ia")
async def chat_ia(request: Request):
    global CHAT_SEQUENCE, CHAT_MESSAGES
    identity = get_request_identity(request)
    user_id = identity["user_id"]

    rate_key = f"global:{user_id}"
    if not _ia_rate_allowed(rate_key):
        raise HTTPException(429, "Demasiadas preguntas a la IA. Espera unos segundos.")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(400, "JSON inválido.")
    raw_text = _clean_chat_text(payload.get("text", ""), IA_CONTEXT_MAX_INPUT)
    if not raw_text:
        raise HTTPException(400, "Mensaje vacío.")

    user_msg = _ia_strip_mention(raw_text)
    if not user_msg:
        raise HTTPException(400, "Mensaje vacío tras quitar la mención.")

    CHAT_SEQUENCE += 1
    question_msg = {
        "id": CHAT_SEQUENCE,
        "user": identity["user_name"],
        "user_id": user_id,
        "text": raw_text,
        "kind": "ia-ask",
        "ts": time.time(),
    }
    CHAT_MESSAGES.append(question_msg)
    CHAT_MESSAGES = CHAT_MESSAGES[-250:]

    lock = IA_LOCKS_GLOBAL.setdefault(user_id, asyncio.Lock())
    async with lock:
        history = _ia_build_messages_global(user_id, user_msg)
        reply, err_code = await _ia_call_nvidia(history)
        if err_code is None:
            _ia_push_assistant_global(user_id, reply)
        else:
            bucket = IA_CONTEXT_GLOBAL.get(user_id)
            if bucket and bucket.get("messages"):
                bucket["messages"].pop()

    CHAT_SEQUENCE += 1
    reply_msg = {
        "id": CHAT_SEQUENCE,
        "user": "EduIA",
        "user_id": "ia-bot",
        "text": reply,
        "kind": "ia",
        "ts": time.time(),
    }
    CHAT_MESSAGES.append(reply_msg)
    CHAT_MESSAGES = CHAT_MESSAGES[-250:]

    return JSONResponse(
        content={
            "question": question_msg,
            "answer": reply_msg,
            "error": err_code,
        },
        status_code=201,
    )


@app.post("/api/watchparty/{room_id}/ia")
async def watchparty_ia(room_id: str, request: Request):
    room = WP_ROOMS.get(room_id)
    if not room:
        raise HTTPException(404, "Sala no encontrada.")
    identity = get_request_identity(request)
    user_id = identity["user_id"]

    if not _ia_rate_allowed(f"{room_id}:{user_id}"):
        raise HTTPException(429, "Demasiadas preguntas a la IA. Espera unos segundos.")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(400, "JSON inválido.")
    raw_text = _clean_chat_text(payload.get("text", ""), IA_CONTEXT_MAX_INPUT)
    if not raw_text:
        raise HTTPException(400, "Mensaje vacío.")

    user_msg = _ia_strip_mention(raw_text)
    if not user_msg:
        raise HTTPException(400, "Mensaje vacío tras quitar la mención.")

    question_msg = _append_chat_message(room, identity, raw_text, kind="ia-ask")

    lock = IA_LOCKS.setdefault(room_id, asyncio.Lock())
    async with lock:
        history = _ia_build_messages(room_id, user_msg)
        reply, err_code = await _ia_call_nvidia(history)
        if err_code is None:
            _ia_push_assistant(room_id, reply)

    ia_identity = {"user_id": "ia-bot", "user_name": "EduIA", "user_key": "ia-bot"}
    reply_msg = _append_chat_message(room, ia_identity, reply, kind="ia")

    return JSONResponse(
        content={"question": question_msg, "answer": reply_msg, "error": err_code},
        status_code=201,
    )


@app.on_event("startup")
async def _ia_cleanup_loop():
    async def _loop():
        while True:
            await asyncio.sleep(300)
            try:
                now = time.time()
                now_mono = time.monotonic()

                for room_id in list(IA_CONTEXT.keys()):
                    bucket = IA_CONTEXT.get(room_id)
                    if not isinstance(bucket, dict) or bucket.get("expires", 0) <= now or room_id not in WP_ROOMS:
                        IA_CONTEXT.pop(room_id, None)

                for user_id in list(IA_CONTEXT_GLOBAL.keys()):
                    bucket = IA_CONTEXT_GLOBAL.get(user_id)
                    if not isinstance(bucket, dict) or bucket.get("expires", 0) <= now:
                        IA_CONTEXT_GLOBAL.pop(user_id, None)

                for key in list(IA_RATE_LIMIT.keys()):
                    timestamps = IA_RATE_LIMIT.get(key)
                    if not isinstance(timestamps, list):
                        IA_RATE_LIMIT.pop(key, None)
                        continue
                    filtered = [t for t in timestamps if now_mono - t < 60.0]
                    if filtered:
                        IA_RATE_LIMIT[key] = filtered
                    else:
                        IA_RATE_LIMIT.pop(key, None)
            except asyncio.CancelledError:
                raise
            except Exception:
                # Evita que un fallo puntual mate el bucle de limpieza
                pass

    asyncio.create_task(_loop())

app.mount("/static", StaticFiles(directory="static"), name="static")

@app.get("/", response_class=HTMLResponse)
async def read_root():
    try:
        with open("static/index.html", "r", encoding="utf-8") as f: return f.read()
    except FileNotFoundError: raise HTTPException(500, "No se encuentra static/index.html")
