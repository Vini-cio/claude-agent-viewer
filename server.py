#!/usr/bin/env python3
"""Visor gráfico de agentes de Claude Code.

Lanza `claude -p ... --output-format stream-json`, reenvía cada evento JSON
al navegador por Server-Sent Events, y la página dibuja el árbol agente → subagentes → herramientas.

Uso:
    python3 server.py [--port 8765] [--cwd /ruta/del/proyecto]
Luego abre http://localhost:8765
Solo usa la librería estándar (Python 3.8+).
"""
import argparse
import glob
import json
import os
import shutil
import subprocess
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent

# Herramientas permitidas sin preguntar (en modo -p no hay quien apruebe).
# Solo lectura por defecto; amplíalo con --allowed-tools si lo necesitas.
DEFAULT_TOOLS = "Agent,Task,Read,Glob,Grep,Bash(ls:*),Bash(cat:*),Bash(find:*)"


def find_claude():
    if os.environ.get("CLAUDE_BIN"):
        return os.environ["CLAUDE_BIN"]
    on_path = shutil.which("claude")
    if on_path:
        return on_path
    # Binario que trae la extensión de VS Code
    hits = sorted(glob.glob(os.path.expanduser(
        "~/.vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude")))
    if hits:
        return hits[-1]
    sys.exit("No encuentro el binario `claude`. Define CLAUDE_BIN=/ruta/a/claude")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # silencio

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        if url.path == "/":
            body = (HERE / "index.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif url.path == "/run":
            prompt = urllib.parse.parse_qs(url.query).get("prompt", [""])[0].strip()
            self.stream_run(prompt)
        else:
            self.send_error(404)

    def sse(self, obj):
        self.wfile.write(b"data: " + json.dumps(obj).encode() + b"\n\n")
        self.wfile.flush()

    def stream_run(self, prompt):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if not prompt:
            self.sse({"type": "viewer_error", "error": "Prompt vacío"})
            return

        cmd = [CFG.claude, "-p", prompt,
               "--output-format", "stream-json", "--verbose",
               "--allowedTools", CFG.allowed_tools]
        proc = subprocess.Popen(cmd, cwd=CFG.cwd, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, bufsize=1)
        try:
            for line in proc.stdout:
                line = line.strip()
                if not line:
                    continue
                try:
                    self.sse(json.loads(line))
                except json.JSONDecodeError:
                    self.sse({"type": "viewer_log", "text": line})
            proc.wait()
            self.sse({"type": "viewer_done", "exit_code": proc.returncode})
        except (BrokenPipeError, ConnectionResetError):
            proc.kill()  # el navegador cerró la pestaña o pulsó "Detener"


def main():
    global CFG
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--cwd", default=os.getcwd(), help="Directorio donde trabaja el agente")
    ap.add_argument("--allowed-tools", default=DEFAULT_TOOLS)
    CFG = ap.parse_args()
    CFG.claude = find_claude()
    print(f"claude: {CFG.claude}\ncwd:    {CFG.cwd}\n→ http://localhost:{CFG.port}")
    ThreadingHTTPServer(("127.0.0.1", CFG.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
