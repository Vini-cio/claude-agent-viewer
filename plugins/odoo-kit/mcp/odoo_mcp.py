#!/usr/bin/env python3
"""Servidor MCP (stdio) de odoo-kit: deja que Claude consulte tu Odoo en ejecución y controle tu servidor LOCAL.

Herramientas de lectura: odoo_version, odoo_models, odoo_fields, odoo_view, odoo_search_read, odoo_modules, odoo_log.
Solo llaman a métodos de lectura (search_read, fields_get, get_views, search_count); nunca escriben en la base.

odoo_server (estado, iniciar, detener, reiniciar, reiniciar con -u/-i): no toca Odoo directamente; se lo pide a
la extensión Agent Viewer de VS Code (que es quien arranca odoo-bin con tu .conf) por archivos en
~/.config/odoo-kit/run/requests y espera el resultado: si arrancó bien, los errores del log y las últimas líneas.

Conexión: ~/.config/odoo-kit/connections.json (la crea el comando de VS Code "Odoo: conectar Claude con
mi Odoo"), con una entrada por carpeta de proyecto:
  {"/ruta/proyecto": {"url": "http://localhost:8069", "db": "...", "login": "...", "password": "...", "logfile": "..."}}
También acepta variables de entorno ODOO_URL, ODOO_DB, ODOO_LOGIN, ODOO_PASSWORD (y ODOO_LOGFILE).

Prueba rápida: odoo_mcp.py --check
Solo usa la librería estándar de Python 3.8+.
"""
import hashlib
import json
import os
import sys
import time
import uuid
import xmlrpc.client

CONFIG = os.path.join(os.path.expanduser("~"), ".config", "odoo-kit", "connections.json")
RUN_DIR = os.path.join(os.path.expanduser("~"), ".config", "odoo-kit", "run")
REQ_DIR = os.path.join(RUN_DIR, "requests")
PROTOCOL = "2025-06-18"
MAX_ROWS = 100


def load_connection():
    if os.environ.get("ODOO_URL"):
        return {"url": os.environ["ODOO_URL"], "db": os.environ.get("ODOO_DB", ""), "login": os.environ.get("ODOO_LOGIN", "admin"),
                "password": os.environ.get("ODOO_PASSWORD", ""), "logfile": os.environ.get("ODOO_LOGFILE", "")}, "variables de entorno"
    try:
        conns = json.load(open(CONFIG, encoding="utf-8"))
    except FileNotFoundError:
        raise RuntimeError("No hay conexión configurada. En VS Code ejecuta \"Agent Viewer: Odoo: conectar Claude con mi Odoo\".")
    here = os.path.realpath(os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd())
    best = None
    for folder, c in conns.items():
        f = os.path.realpath(folder)
        if (here == f or here.startswith(f + os.sep)) and (best is None or len(f) > len(best[0])):
            best = (f, c)
    if best:
        return best[1], best[0]
    if len(conns) == 1:
        folder, c = next(iter(conns.items()))
        return c, folder
    raise RuntimeError(f"No hay conexión para {here}. Configuradas: {', '.join(conns)}")


class Odoo:
    def __init__(self):
        self.conf, self.source = load_connection()
        url = self.conf["url"].rstrip("/")
        self.common = xmlrpc.client.ServerProxy(url + "/xmlrpc/2/common", allow_none=True)
        self.object = xmlrpc.client.ServerProxy(url + "/xmlrpc/2/object", allow_none=True)
        self.uid = None

    def call(self, model, method, args=None, kw=None):
        if self.uid is None:
            self.uid = self.common.authenticate(self.conf["db"], self.conf["login"], self.conf["password"], {})
            if not self.uid:
                raise RuntimeError("Odoo rechazó el usuario o la contraseña (o la base de datos no existe).")
        return self.object.execute_kw(self.conf["db"], self.uid, self.conf["password"], model, method, args or [], kw or {})


TOOLS = [
    {"name": "odoo_version", "description": "Versión del servidor Odoo conectado y a qué base de datos apunta.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "odoo_models", "description": "Busca modelos instalados por nombre técnico o descripción (por ejemplo 'sale.order' o 'factura'). Devuelve el modelo, su nombre y los módulos que lo definen o extienden.",
     "inputSchema": {"type": "object", "properties": {"search": {"type": "string", "description": "Texto a buscar"}}, "required": ["search"]}},
    {"name": "odoo_fields", "description": "Campos REALES de un modelo en la base de datos (incluye los que agregan todos los módulos instalados): tipo, etiqueta, relación, requerido, solo lectura, almacenado, relacionado, selección. Úsalo antes de escribir código que use campos para no adivinar nombres.",
     "inputSchema": {"type": "object", "properties": {"model": {"type": "string"}, "filter": {"type": "string", "description": "Opcional: solo campos cuyo nombre o etiqueta contenga este texto"}}, "required": ["model"]}},
    {"name": "odoo_view", "description": "Arquitectura FINAL de una vista (form, list, kanban, search…) ya combinada con todas las herencias instaladas. Úsalo antes de escribir un xpath para saber qué nodos existen realmente.",
     "inputSchema": {"type": "object", "properties": {"model": {"type": "string"}, "view_type": {"type": "string", "default": "form"}, "view_id": {"type": "integer", "description": "Opcional: id de una vista concreta"}}, "required": ["model"]}},
    {"name": "odoo_search_read", "description": "Lee registros (solo lectura) de un modelo con un dominio de Odoo. Máximo 100 filas.",
     "inputSchema": {"type": "object", "properties": {"model": {"type": "string"}, "domain": {"type": "array", "default": []},
                     "fields": {"type": "array", "items": {"type": "string"}, "default": []}, "limit": {"type": "integer", "default": 20},
                     "order": {"type": "string"}}, "required": ["model"]}},
    {"name": "odoo_modules", "description": "Módulos de la base de datos con su estado (installed, to upgrade, uninstalled…) y versión instalada. Útil para saber si un módulo está instalado o pendiente de actualizar.",
     "inputSchema": {"type": "object", "properties": {"search": {"type": "string", "description": "Opcional: filtra por nombre técnico"}, "state": {"type": "string", "description": "Opcional: installed, uninstalled, to upgrade…"}}}},
    {"name": "odoo_server", "description": "Controla el servidor Odoo LOCAL de desarrollo a través de VS Code (Agent Viewer): status, start, stop o restart. "
     "Con restart/start puedes pasar update (módulos para -u) o install (para -i): así aplicas tus cambios de Python, XML o datos. "
     "Espera a que Odoo arranque y devuelve si cargó bien, los errores del log (con archivo y línea) y las últimas líneas. "
     "Úsalo después de cambiar código de un módulo para comprobar que carga sin errores. Requiere VS Code abierto con el proyecto.",
     "inputSchema": {"type": "object", "properties": {
         "action": {"type": "string", "enum": ["status", "start", "stop", "restart"]},
         "update": {"type": "array", "items": {"type": "string"}, "description": "Módulos a actualizar (-u) al iniciar/reiniciar"},
         "install": {"type": "array", "items": {"type": "string"}, "description": "Módulos a instalar (-i) al iniciar/reiniciar"}},
         "required": ["action"]}},
    {"name": "odoo_log", "description": "Últimas líneas del log del servidor Odoo (el 'logfile' del .conf o, si lo arranca VS Code, su log). Útil para ver tracebacks recientes.",
     "inputSchema": {"type": "object", "properties": {"lines": {"type": "integer", "default": 120}, "filter": {"type": "string", "description": "Opcional: solo líneas que contengan este texto (por ejemplo ERROR)"}}}},
]


def server_request(folder, a):
    """Pide a la extensión de VS Code que arranque/detenga/reinicie Odoo y espera el resultado."""
    action = a.get("action") or "status"
    if action not in ("status", "start", "stop", "restart"):
        raise RuntimeError("action debe ser status, start, stop o restart")
    os.makedirs(REQ_DIR, exist_ok=True)
    rid = uuid.uuid4().hex[:12]
    base = os.path.join(REQ_DIR, rid)
    req = {"id": rid, "folder": folder, "action": action, "update": [m for m in a.get("update") or [] if m],
           "install": [m for m in a.get("install") or [] if m], "at": int(time.time() * 1000)}
    with open(base + ".tmp", "w", encoding="utf-8") as f:
        json.dump(req, f)
    os.replace(base + ".tmp", base + ".json")
    try:
        t0 = time.time()
        while not os.path.exists(base + ".ack"):
            if time.time() - t0 > 8:
                raise RuntimeError("Ninguna ventana de VS Code atendió el pedido. Abre VS Code con este proyecto y la extensión "
                                   "Agent Viewer (0.10 o más nueva); o arranca Odoo tú mismo.")
            time.sleep(0.25)
        while not os.path.exists(base + ".result.json"):
            if time.time() - t0 > 600:
                raise RuntimeError("Odoo tardó más de 10 minutos en responder; mira el log con odoo_log.")
            time.sleep(0.5)
        res = json.load(open(base + ".result.json", encoding="utf-8"))
    finally:
        for ext in (".json", ".ack", ".result.json"):
            try:
                os.remove(base + ext)
            except OSError:
                pass
    keep = ("ok", "state", "text", "error", "secs", "db", "port", "pid", "conf", "lastExit", "errors", "tail")
    return {k: res[k] for k in keep if k in res and res[k] not in (None, "", [])}


def connection_folder():
    return load_connection()[1]


def run_log_file(folder):
    return os.path.join(RUN_DIR, hashlib.sha1(folder.encode()).hexdigest()[:12] + ".log")


def run_tool(odoo, name, a):
    if name == "odoo_version":
        v = odoo.common.version()
        return {"server_version": v.get("server_version"), "url": odoo.conf["url"], "db": odoo.conf["db"], "config": odoo.source}
    if name == "odoo_models":
        s = a["search"]
        rows = odoo.call("ir.model", "search_read", [["|", ["model", "ilike", s], ["name", "ilike", s]]],
                         {"fields": ["model", "name", "modules", "transient"], "limit": 50, "order": "model"})
        return [{k: r[k] for k in ("model", "name", "modules", "transient")} for r in rows]
    if name == "odoo_fields":
        attrs = ["string", "type", "relation", "required", "readonly", "store", "related", "selection", "help"]
        res = odoo.call(a["model"], "fields_get", [], {"attributes": attrs})
        f = (a.get("filter") or "").lower()
        out = {}
        for k, v in sorted(res.items()):
            if f and f not in k.lower() and f not in str(v.get("string", "")).lower():
                continue
            out[k] = {x: v[x] for x in attrs if v.get(x) not in (None, False, "", [])}
        return out
    if name == "odoo_view":
        vt = a.get("view_type") or "form"
        try:
            res = odoo.call(a["model"], "get_views", [[[a.get("view_id") or False, vt]]], {})
            return {"arch": res["views"][vt]["arch"], "view_id": res["views"][vt].get("id")}
        except xmlrpc.client.Fault as e:
            if "get_views" not in str(e):
                raise
            res = odoo.call(a["model"], "fields_view_get", [], {"view_id": a.get("view_id") or False, "view_type": vt})
            return {"arch": res["arch"], "view_id": res.get("view_id")}
    if name == "odoo_search_read":
        kw = {"fields": a.get("fields") or [], "limit": max(1, min(int(a.get("limit") or 20), MAX_ROWS))}
        if a.get("order"):
            kw["order"] = a["order"]
        return odoo.call(a["model"], "search_read", [a.get("domain") or []], kw)
    if name == "odoo_modules":
        dom = []
        if a.get("search"):
            dom.append(["name", "ilike", a["search"]])
        if a.get("state"):
            dom.append(["state", "=", a["state"]])
        return odoo.call("ir.module.module", "search_read", [dom],
                         {"fields": ["name", "state", "latest_version", "installed_version", "shortdesc"], "limit": 200, "order": "name"})
    if name == "odoo_log":
        lf = odoo.conf.get("logfile")
        if not lf or not os.path.isfile(lf):
            lf = run_log_file(odoo.source)  # el log del Odoo que arranca VS Code
        if not os.path.isfile(lf):
            raise RuntimeError("No hay archivo de log: arranca Odoo desde VS Code (Odoo: iniciar servidor, o la herramienta odoo_server) "
                               "o agrega 'logfile = /ruta/odoo.log' al .conf.")
        lines = open(lf, encoding="utf-8", errors="ignore").read().splitlines()
        f = a.get("filter")
        if f:
            lines = [l for l in lines if f in l]
        return "\n".join(lines[-max(1, min(int(a.get("lines") or 120), 1000)):])
    raise RuntimeError(f"Herramienta desconocida: {name}")


def reply(id_, result=None, error=None):
    msg = {"jsonrpc": "2.0", "id": id_}
    if error:
        msg["error"] = error
    else:
        msg["result"] = result
    sys.stdout.write(json.dumps(msg, ensure_ascii=False, default=str) + "\n")
    sys.stdout.flush()


def serve():
    odoo = None
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        method, id_ = msg.get("method"), msg.get("id")
        if id_ is None:
            continue  # notificación (initialized, cancelled…)
        if method == "initialize":
            client = (msg.get("params") or {}).get("protocolVersion") or PROTOCOL
            reply(id_, {"protocolVersion": client, "capabilities": {"tools": {}},
                        "serverInfo": {"name": "odoo-kit", "version": "0.3.0"},
                        "instructions": "Consultas de solo lectura a la base Odoo del proyecto (confirma campos, vistas finales y módulos instalados antes de escribir código) "
                                        "y control del servidor Odoo local con odoo_server: después de cambiar un módulo, reinícialo con update=[módulo] y revisa los errores que devuelve."})
        elif method == "ping":
            reply(id_, {})
        elif method == "tools/list":
            reply(id_, {"tools": TOOLS})
        elif method == "tools/call":
            p = msg.get("params") or {}
            try:
                if p.get("name") == "odoo_server":  # no necesita la conexión XML-RPC (Odoo puede estar apagado)
                    data = server_request(connection_folder(), p.get("arguments") or {})
                else:
                    odoo = odoo or Odoo()
                    data = run_tool(odoo, p.get("name"), p.get("arguments") or {})
                text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=1, default=str)
                reply(id_, {"content": [{"type": "text", "text": text[:200000]}], "isError": False})
            except xmlrpc.client.Fault as e:
                reply(id_, {"content": [{"type": "text", "text": "Odoo devolvió un error: " + str(e.faultString)[-3000:]}], "isError": True})
            except Exception as e:
                odoo = None if isinstance(e, (ConnectionError, OSError)) else odoo
                reply(id_, {"content": [{"type": "text", "text": f"{type(e).__name__}: {e}"}], "isError": True})
        else:
            reply(id_, error={"code": -32601, "message": f"Método no soportado: {method}"})


def check():
    try:
        odoo = Odoo()
        v = odoo.common.version()
        n = odoo.call("ir.model", "search_count", [[]])
        print(json.dumps({"ok": True, "server_version": v.get("server_version"), "models": n, "config": odoo.source}))
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}, ensure_ascii=False))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(check() if "--check" in sys.argv else serve() or 0)
