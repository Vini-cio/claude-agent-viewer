# Claude Agent Viewer

Live, in-browser view of what [Claude Code](https://code.claude.com) is doing: the main agent, the subagents it spawns, and every tool call they make.

- **Graph view:** animated node graph. Agents are glowing hexagons, tool calls are cards that spring out of the agent that made them, and particles travel along the connections (outgoing while a call runs, a green or red one back when it finishes). Drag to pan, scroll to zoom, click any node for its input, result or messages.
- **Tree view:** the same run as a collapsible tree.
- **Replay:** re-watch the last run like a video at 1×–8×, save it as `.jsonl`, and open saved runs later.

*Visor en vivo, en el navegador, de lo que hace Claude Code: el agente principal, los subagentes que lanza y cada herramienta que usan. (Español abajo.)*

## How it works

1. `server.py` runs `claude -p "<prompt>" --output-format stream-json --verbose` and forwards each JSON event to the browser over Server-Sent Events.
2. `index.html` builds the tree with one rule:
   - an `Agent`/`Task` `tool_use` block creates an agent node keyed by its `id`;
   - every message whose `parent_tool_use_id` equals that `id` is drawn inside it;
   - the `tool_result` with the same `tool_use_id` marks the node as finished.

No dependencies: Python standard library (3.8+) and plain HTML/JS.

## Usage

```bash
python3 server.py --cwd /path/to/your/project
# open http://localhost:8765
```

| Option | Default | |
|---|---|---|
| `--cwd` | current dir | Directory the agent works in |
| `--port` | `8765` | |
| `--allowed-tools` | read-only set | Tools Claude may use without asking. In `-p` mode nobody can approve prompts, so anything not listed is denied. |
| `CLAUDE_BIN` env | `claude` on PATH, else the binary bundled with the VS Code extension | |

Example to let the agent edit files:

```bash
python3 server.py --cwd ~/project --allowed-tools "Agent,Read,Grep,Glob,Edit,Bash"
```

Each run uses your Claude Code account and costs real tokens. The server listens on `127.0.0.1` only.

---

## Español

**Vistas:** grafo animado (agentes como hexágonos, herramientas como tarjetas, partículas en las conexiones) o árbol. Puedes repetir la última ejecución como video, guardarla en `.jsonl` y abrirla después.

**Cómo funciona:** `server.py` ejecuta `claude -p` con salida `stream-json` y manda cada evento al navegador. La página agrupa los mensajes por `parent_tool_use_id` para saber qué pertenece a cada subagente.

**Uso:** `python3 server.py --cwd /ruta/al/proyecto` y abre http://localhost:8765. Por defecto solo permite herramientas de lectura; amplíalas con `--allowed-tools`. Cada ejecución consume tokens de tu cuenta.

## License

MIT
