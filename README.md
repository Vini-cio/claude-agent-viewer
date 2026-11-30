<p align="center"><img src="images/icon.png" width="128" alt="Agent Viewer logo"></p>

# Agent Viewer for Claude Code + Odoo

**[English](#english)** · **[Español](#español)**

> Community project, not affiliated with or endorsed by Anthropic or Odoo S.A. "Claude" is a trademark of Anthropic.
> Proyecto comunitario, sin afiliación con Anthropic ni con Odoo S.A.

<p align="center"><img src="media/demo.gif" alt="Agent Viewer demo" width="900"><br><sub>Claude gets a task, launches two subagents, the Odoo checker catches a mistake, Claude fixes it and the tests pass.<br>Claude recibe una tarea, lanza dos subagentes, el revisor de Odoo detecta un error, Claude lo corrige y los tests pasan.</sub></p>

---

## English

Watch [Claude Code](https://code.claude.com) work, live and animated. Every agent is a robot, every tool call is a card, and subagents report back with an envelope. The extension also lets you talk to Claude, browse all your chats, check usage and limits, and, in **Odoo** projects, catch module mistakes, run tests and map your modules.

### Requirements
- **Claude Code** for the viewer and the Claude panel, as the VS Code extension or the `claude` CLI. If it's missing, the viewer offers an **Install Claude Code** button.
- **Python 3.8+** for the Odoo tools. These work **without Claude**.

### Install
- From the VS Code Marketplace: search for **Agent Viewer for Claude Code + Odoo**.
- Or download the `.vsix` from the [latest release](https://github.com/Vini-cio/claude-agent-viewer/releases/latest), then open the Extensions view → **⋯ → Install from VSIX…** and reload the window.
- If you use VS Code profiles, install it in the profile you work in.

### 1. Animated viewer
Open it with the **Agentes** button in the status bar, or with *Agent Viewer: Abrir visor de agentes*.

<p align="center"><img src="media/viewer-odoo-alert.png" alt="Animated viewer" width="900"><br><sub>Claude (center) is alarmed by an Odoo warning while two Explore subagents read files. Below: chips, turn summary and timeline.</sub></p>

- **Robots.** Each agent is a robot at its own station. It blinks, follows your mouse, raises its arm when it uses a tool, thinks with a cloud, talks with a speech bubble, and celebrates when it's done. Double-click a robot to zoom in.
- **Tool calls.** Each call pops out of the robot's hand as a card with an icon (📖 read, ✏️ edit, ⌨️ terminal, 🔎 search, 🌐 web…). When it finishes, it flies back to a shelf of chips. Hover any item for a tooltip, click it for details: a diff for edits, the command for Bash, and **Open in editor**.
- **Subagents.** They fly out to their own station and send an ✉️ back to their parent when they finish.
- **Video-style timeline** with one lane per agent.
- **Your last message** stays pinned at the top.
- **Repeat** replays the run like a video at 1×–8×. **Save** and **Open** export and import a run as `.jsonl`, to share or review it without spending tokens.
- **Tree view** shows the same run as a collapsible list.
- The viewer follows your most recent Claude session automatically. Use **Session…** to pick another.

### 2. Talk to Claude from the viewer
The bottom bar has two ways to send a message:
- **💬 Chat** copies your message and opens the Claude Code chat, where you paste it.
- **⚡ Here** continues the **same** chat the viewer is showing (`claude --resume`), so you watch the robots work live.
  - Claude keeps the full context, so you can keep answering with ⚡ Here.
  - Its full replies appear in **💬 Conversation**, the conversation window with the whole chat history.
  - ⚡ Here has no window for approving actions. The `agentViewer.askPermissionMode` setting controls what Claude may do: `default` only proposes, `acceptEdits` may edit files, `plan` only plans.
  - The Claude Code chat panel in VS Code doesn't show messages sent with ⚡ Here, so read them in 💬 Conversation.

The **💬 New chat** button opens a new Claude Code chat.

<p align="center"><img src="media/conversation.png" alt="Conversation window" width="900"><br><sub>The 💬 Conversation window keeps the whole chat, with Claude's full replies.</sub></p>


### 3. Claude panel
Open it from the **chat-bubble icon** in the activity bar, or with the **🗂️ Chats** button in the viewer. If you can't see the icon, it may be hidden in the activity bar's **"…"** menu. It is built from your local Claude Code data (`~/.claude`); nothing is sent anywhere.
- **Chats by project.** All your Claude Code chats, with title, how long ago and estimated cost. Click a chat to watch it in the viewer, or use **▶** to continue it in the terminal.
- **Agents & automations.** Subagents, skills (`/` commands), hooks, MCP servers, plugins and background agents. Click an item to open its definition.
- **Usage & limits.**
  - Spend today, over 7 days and over 30 days, by project and by model. These are API-equivalent estimates: Pro/Max plans aren't billed this way.
  - Your **plan limits** (5-hour window and weekly) appear after you use ⚡ Here once, because Claude Code only reports them while it answers.
- Claude.ai **web** projects, chats and artifacts live in the cloud and aren't available locally, so they are not shown.

### 4. Odoo tools (only in Odoo projects)
They turn on when the workspace contains `__manifest__.py`. In other projects nothing shows up.

**Module checks.** Each `.py`, `.xml` and `ir.model.access.csv` is checked when you open or save it, and problems are underlined in the **Problems** panel:
- a file that isn't imported in its `__init__.py`;
- data files missing from the manifest;
- `attrs`/`states` in 17+, and `<tree>`/`view_mode tree` in 18+;
- duplicate ids;
- manifest errors and access CSV errors.

On about 1,800 Odoo 18 files, the checks raised 5 warnings, and each one pointed to something real.

**Quick fixes (💡 / Cmd+.).** On a warning, the lightbulb offers a fix:
- add the import;
- create `__init__.py`;
- add the file to the manifest's `data`;
- `<tree>` → `<list>`;
- `view_mode` → `list`;
- fix the CSV header;
- set the license.

Every warning also offers **💬 Ask Claude to fix it**.

**Tests & logs** (the **robot** icon in the activity bar).
- **Run tests**, **Update (-u)** or **Install (-i)** a module on your **test database**, which you choose once per workspace.
- Failing tests and tracebacks are clickable and take you to **your** file and line. **Send to Claude** passes the error along.
- In the viewer, an **"Odoo" robot** 🧪 shows each run live.

<p align="center"><img src="media/viewer-tests-robot.png" alt="Odoo tests robot" width="900"><br><sub>The "Odoo" robot runs the module tests and reports back to Claude.</sub></p>


**Odoo-aware robots.**
- When Claude edits a file with problems, its robot panics (red **!**) and the chip turns red.
- Security 🛡️, manifest 📦 and migration 🔁 files get badges.
- Under Claude, a turn summary lists the changed modules, with **🔄 Update** and **🧪 Tests** buttons.

**OCA helper** (right-click a module folder):
- a module check graded as error, warning or recommendation;
- `pre-commit`, which asks first because it modifies files;
- `readme/` fragments;
- a migration checklist that follows the OCA process.

**Module & model map** (**🗺️ Map**).
- A dependency graph of your modules.
- For each model: who defines it, and what every module adds in fields and methods.

<p align="center"><img src="media/map-modules.png" alt="Module map" width="900"><br><sub>Hover a module: green = what it depends on, orange = who uses it.</sub></p>


<p align="center"><img src="media/map-models.png" alt="Model map" width="900"><br><sub>For each model: who defines it and what every module adds.</sub></p>


**Connect Claude to your Odoo** (**🔌 Connect**, read-only). Claude can look up real fields, final views after inheritance, installed modules and the server log in your test database. The connection is stored only on your computer, with permissions 600.

**Claude Code plugin `odoo-kit`**, installable from the extension:
- the same checks right after Claude edits a file;
- project context at session start;
- subagents `odoo-reviewer`, `odoo-migrator` and `odoo-test-writer`;
- skills `/odoo-kit:new-module`, `/odoo-kit:init` and `/odoo-kit:oca-check`.

Or install it by hand:

```bash
claude plugin marketplace add Vini-cio/claude-agent-viewer
claude plugin install odoo-kit@odoo-claude-tools
```

### Settings
| Setting | Default | |
|---|---|---|
| `agentViewer.askPermissionMode` | `default` | What Claude may do with ⚡ Here (`default`, `acceptEdits`, `plan`) |
| `odooKit.checkOnSave` | `true` | Check Odoo files on open/save |
| `odooKit.pythonPath` | `python3` | Python for the checks and the map |
| `odooKit.odooBin`, `odooKit.odooPython`, `odooKit.odooConfig` | auto | How to run your Odoo (empty = detected) |

### Privacy
Everything runs on your computer. The extension reads Claude Code's local files (`~/.claude`) and your project, and only talks to your own Odoo server when you connect it. Nothing is sent to third parties.

---

## Español

Mira a [Claude Code](https://code.claude.com) trabajar, en vivo y animado. Cada agente es un robot, cada herramienta es una tarjeta, y los subagentes devuelven su resultado con un sobre. Además puedes hablar con Claude, ver todos tus chats, el consumo y los límites, y, en proyectos **Odoo**, detectar errores de módulos, ejecutar tests y ver el mapa de tus módulos.

### Requisitos
- **Claude Code** para el visor y el panel Claude, como extensión de VS Code o como CLI `claude`. Si no lo tienes, el visor te ofrece un botón **Instalar Claude Code**.
- **Python 3.8+** para las herramientas de Odoo. Estas funcionan **sin Claude**.

### Instalación
- Desde el VS Code Marketplace: busca **Agent Viewer for Claude Code + Odoo**.
- O descarga el `.vsix` del [último release](https://github.com/Vini-cio/claude-agent-viewer/releases/latest), luego ve a Extensiones → **⋯ → Install from VSIX…** y recarga la ventana.
- Si usas perfiles de VS Code, instálala en el perfil en el que trabajas.

### 1. Visor animado
Ábrelo con el botón **Agentes** de la barra de estado, o con *Agent Viewer: Abrir visor de agentes*.

<p align="center"><img src="media/viewer-odoo-alert.png" alt="Visor animado" width="900"><br><sub>Claude (al centro) se alarma por un aviso de Odoo mientras dos subagentes Explore leen archivos. Abajo: fichas, resumen del turno y línea de tiempo.</sub></p>

- **Robots.** Cada agente es un robot en su estación. Parpadea, te sigue con los ojos, levanta el brazo al usar una herramienta, piensa con una nube, habla con un globo que sale de su boca y celebra al terminar. Doble clic en un robot para acercarte.
- **Herramientas.** Cada una sale de la mano del robot como una tarjeta con icono (📖 leer, ✏️ editar, ⌨️ terminal, 🔎 buscar, 🌐 web…). Al terminar, vuela a un estante de fichas. Pasa el mouse sobre cualquier elemento para ver un tooltip y haz clic para ver el detalle: el diff de una edición, el comando de Bash y **Abrir en el editor**.
- **Subagentes.** Salen volando a su propia estación y devuelven un ✉️ al terminar.
- **Línea de tiempo** tipo editor de video, con un carril por agente.
- **Tu último mensaje** queda fijo arriba.
- **Repetir** reproduce la sesión como video, de 1× a 8×. **Guardar** y **Abrir** exportan e importan la sesión como `.jsonl`, para compartirla o revisarla sin gastar tokens.
- La vista **Árbol** muestra lo mismo como una lista desplegable.
- El visor sigue solo tu sesión de Claude más reciente. Usa **Sesión…** para elegir otra.

### 2. Hablar con Claude desde el visor
La barra de abajo tiene dos formas de enviar un mensaje:
- **💬 Chat** copia tu mensaje y abre el chat de Claude Code, donde lo pegas.
- **⚡ Aquí** continúa **el mismo** chat que muestra el visor (`claude --resume`), y ves a los robots trabajar en vivo.
  - Claude conserva todo el contexto, así que puedes seguir respondiendo con ⚡ Aquí.
  - Sus respuestas completas salen en **💬 Conversación**, la ventana con todo el historial del chat.
  - ⚡ Aquí no tiene ventana para aprobar acciones. El ajuste `agentViewer.askPermissionMode` decide qué puede hacer Claude: `default` solo propone, `acceptEdits` puede editar archivos, `plan` solo planifica.
  - El chat de Claude Code en VS Code no muestra los mensajes enviados con ⚡ Aquí, así que léelos en 💬 Conversación.

El botón **💬 Nuevo chat** abre un chat nuevo de Claude Code.

<p align="center"><img src="media/conversation.png" alt="Ventana de conversación" width="900"><br><sub>La ventana 💬 Conversación guarda todo el chat, con las respuestas completas de Claude.</sub></p>


### 3. Panel Claude
Ábrelo con el **icono de burbuja** de la barra de actividades, o con el botón **🗂️ Chats** del visor. Si no ves el icono, puede estar escondido en el menú **"…"** de esa barra. Se construye con los datos locales de Claude Code (`~/.claude`); no se envía nada a ningún sitio.
- **Chats por proyecto.** Todos tus chats de Claude Code, con su título, cuándo fueron y su costo estimado. Haz clic en uno para verlo en el visor, o usa **▶** para continuarlo en la terminal.
- **Agentes y automatizaciones.** Subagentes, skills (comandos `/`), hooks, servidores MCP, plugins y agentes en segundo plano. Haz clic en uno para abrir su definición.
- **Consumo y límites.**
  - Gasto de hoy, 7 días y 30 días, por proyecto y por modelo. Es una estimación en precio de la API: los planes Pro/Max no se cobran así.
  - Los **límites de tu plan** (ventana de 5 h y semanal) aparecen después de usar ⚡ Aquí una vez, porque Claude Code solo los informa mientras responde.
- Los proyectos, chats y artefactos de **claude.ai (la web)** viven en la nube y no están disponibles en tu equipo, así que no se muestran.

### 4. Herramientas de Odoo (solo en proyectos Odoo)
Se activan si el workspace tiene `__manifest__.py`. En otros proyectos no aparece nada.

**Revisión de módulos.** Cada `.py`, `.xml` e `ir.model.access.csv` se revisa al abrirlo o guardarlo, y los errores se subrayan en el panel **Problems**:
- archivo que no está importado en su `__init__.py`;
- archivos de datos que faltan en el manifest;
- `attrs`/`states` en 17+, y `<tree>`/`view_mode tree` en 18+;
- IDs duplicados;
- errores del manifest y del CSV de permisos.

En unos 1.800 archivos de Odoo 18, la revisión dio 5 avisos, y cada uno señalaba algo real.

**Correcciones rápidas (💡 / Cmd+.).** Sobre un aviso, la bombilla ofrece el arreglo:
- agregar el import;
- crear `__init__.py`;
- agregar el archivo al `data` del manifest;
- `<tree>` → `<list>`;
- `view_mode` → `list`;
- corregir la cabecera del CSV;
- poner la licencia.

Todos los avisos ofrecen además **💬 Pedir a Claude que lo corrija**.

**Pruebas y logs** (icono del **robot** en la barra de actividades).
- **Ejecutar tests**, **Actualizar (-u)** o **Instalar (-i)** un módulo en tu **base de pruebas**, que eliges una vez por workspace.
- Los tests fallidos y los tracebacks se pueden pulsar y te llevan a **tu** archivo y línea. **Enviar a Claude** le pasa el error.
- En el visor, un **robot "Odoo"** 🧪 muestra cada ejecución en vivo.

<p align="center"><img src="media/viewer-tests-robot.png" alt="Robot de tests de Odoo" width="900"><br><sub>El robot "Odoo" ejecuta los tests del módulo y le avisa a Claude.</sub></p>


**Robots que entienden Odoo.**
- Si Claude edita un archivo con problemas, su robot se alarma (un **!** rojo) y la ficha se pone roja.
- Los archivos de seguridad 🛡️, manifest 📦 y migraciones 🔁 llevan insignias.
- Bajo Claude, un resumen del turno lista los módulos cambiados, con botones **🔄 Actualizar** y **🧪 Tests**.

**Ayudante OCA** (clic derecho sobre la carpeta de un módulo):
- revisión con tres niveles: error, aviso y recomendación;
- `pre-commit`, que pregunta antes porque modifica archivos;
- fragmentos de `readme/`;
- checklist de migración que sigue el proceso de la OCA.

**Mapa de módulos y modelos** (**🗺️ Mapa**).
- Grafo de dependencias de tus módulos.
- Para cada modelo: quién lo define y qué campos y métodos agrega cada módulo.

<p align="center"><img src="media/map-modules.png" alt="Mapa de módulos" width="900"><br><sub>Pasa el mouse por un módulo: verde = de qué depende, naranja = quién lo usa.</sub></p>


<p align="center"><img src="media/map-models.png" alt="Mapa de modelos" width="900"><br><sub>Para cada modelo: quién lo define y qué agrega cada módulo.</sub></p>


**Conectar Claude con tu Odoo** (**🔌 Conectar**, solo lectura). Claude puede consultar los campos reales, la vista final después de todas las herencias, los módulos instalados y el log de tu base de pruebas. La conexión se guarda solo en tu equipo, con permisos 600.

**Plugin `odoo-kit` para Claude Code**, instalable desde la extensión:
- las mismas revisiones justo después de que Claude edita un archivo;
- contexto del proyecto al iniciar la sesión;
- subagentes `odoo-reviewer`, `odoo-migrator` y `odoo-test-writer`;
- skills `/odoo-kit:new-module`, `/odoo-kit:init` y `/odoo-kit:oca-check`.

También puedes instalarlo a mano:

```bash
claude plugin marketplace add Vini-cio/claude-agent-viewer
claude plugin install odoo-kit@odoo-claude-tools
```

### Ajustes
| Ajuste | Por defecto | |
|---|---|---|
| `agentViewer.askPermissionMode` | `default` | Qué puede hacer Claude con ⚡ Aquí (`default`, `acceptEdits`, `plan`) |
| `odooKit.checkOnSave` | `true` | Revisar los archivos de Odoo al abrir/guardar |
| `odooKit.pythonPath` | `python3` | Python para la revisión y el mapa |
| `odooKit.odooBin`, `odooKit.odooPython`, `odooKit.odooConfig` | auto | Cómo ejecutar tu Odoo (vacío = se detecta) |

### Privacidad
Todo se ejecuta en tu equipo. La extensión lee los archivos locales de Claude Code (`~/.claude`) y tu proyecto, y solo habla con tu propio servidor Odoo cuando lo conectas. No envía nada a terceros.

---

## Development / Desarrollo
- The screenshots and the GIF use a demo scene with made-up data (`media/`). / Las capturas y el GIF usan una escena de demostración con datos inventados (`media/`).
- `extension.js` (viewer), `claude-hub.js` (Claude panel), `odoo*.js` (Odoo tools), `index.html` (animated scene), `map.html` (map), `watcher.js` (reads sessions), `plugins/odoo-kit/` (Claude Code plugin).
- No build step: `npx @vscode/vsce package`, then install the `.vsix`.
- Standalone browser mode (no VS Code): `python3 server.py --cwd /path/to/project` and open http://localhost:8765.

Issues and pull requests are welcome. / Issues y pull requests bienvenidos.

## License / Licencia
MIT
