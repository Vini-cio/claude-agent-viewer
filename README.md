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
- **⏱ Timeline** (hidden until you open it): a panel on the right with one lane per agent, so more agents simply add more lanes. **◀ ▶** moves between the turns of the chat; while you look at an earlier turn, live activity waits and **● Live** brings you back.
- **Your last message** stays pinned at the top.
- **▶ Repeat** (in the timeline panel) replays the turn like a video at 1×–8×. **Save** and **Open** export and import a run as `.jsonl`, to share or review it without spending tokens.
- **🏢 Office**: the same live scene, but each agent sits at its own desk; its monitor shows the tool it is using. Claude has the main desk and subagents sit in rows below; results fly back to whoever asked for them. Pick a style from the selector at the top left: 🌙 Dark, 🎨 Colorful, 🤍 White, 🏙️ Building, 🏡 Home or 🕹️ Cybercafé.
- **📁 Files**: a folder tree of the files Claude read (👁), edited (✏️) or created (➕), how many times and by which agent, for this turn or the whole chat. The file being touched right now is highlighted; click to open it.
- **📊 Usage**: chat cost, tokens generated, current context size and plan limits; tokens generated and context size per turn (click a bar to see that turn); a table per agent and per model.
- **📜 History** shows the whole chat turn by turn (your message, tools, subagents and how long it took); earlier turns are folded.
- **Review or undo a turn**: turns where Claude edited files get **🔍 Changes** (every diff of the turn side by side) and **↩ Undo** (puts those files back as they were before the turn, after a confirmation; files changed later are flagged and kept unless you choose otherwise). Changes Claude made with terminal commands aren't recorded, so they can't be shown or undone.
- **Sounds**: a chime when Claude starts, when it stops because it needs you (a permission or a question) and when it finishes. **🔊/🔇** in the top bar mutes them.

<p align="center"><img src="media/office.png" alt="Office view" width="900"><br><sub>🏢 Office: Claude splits the work among three subagents; each monitor shows the tool in use.</sub></p>
<p align="center"><img src="media/office-styles.png" alt="Office styles" width="900"><br><sub>The same office in the 🕹️ Cybercafé style (there are 6 styles).</sub></p>
<p align="center"><img src="media/files.png" alt="Files view" width="900"><br><sub>📁 Files: what Claude read, edited or created, and what is being touched right now.</sub></p>
<p align="center"><img src="media/usage.png" alt="Usage view" width="900"><br><sub>📊 Usage: cost, tokens, context and plan limits, turn by turn.</sub></p>

- The top bar keeps only **🗂️ Chats**, **💬 Conversation**, **🟢 Odoo** and **🗄️ Databases** (Odoo), **⏱**, **🤖 Scene · 🏢 Office · 📁 Files · 📊 Usage · 📜 History** and **⋯**. The chat button shows the chat's title. The **⋯** menu has New chat, Center, Save, Open, Tests, Map, Connect, the usage panel and the guide.

### 2. Manage your chats (🗂️)
The **🗂️ ‹current chat› ▾** button opens the list of chats for the project, with a search box and a project picker.
- Click a chat to watch it in the viewer, **⌨️** to continue it in the terminal, or **🗑️** to delete it.
- Tick several chats to delete them at once.
- Deleting moves the chat (`.jsonl`) and its subagents folder to the **trash**, after a VS Code confirmation. The chat Claude is answering can't be deleted, and you get a warning if a chat changed less than a minute ago. If you delete the chat you're watching, the viewer jumps to the most recent one.
- **🔄 Follow the most recent** goes back to following your latest session automatically.
- The **Chats by project** tree in the Claude panel also has **Delete chat** (trash icon, multi-select supported).

### 3. Talk to Claude from the viewer
The bottom bar has two ways to send a message:
- The **send button** (paper-plane icon, or just **Enter**) continues the **same** chat the viewer is showing, so you watch the robots work live. **Shift+Enter** adds a new line. While Claude answers, the button turns into a **■ stop** button.
  - You can type while Claude answers: with text in the box the button sends and the message is **queued** (Claude reads it when it finishes what it is doing); with an empty box the button **stops** the answer.
  - In 🚀 Auto mode there are no prompts: Claude just does it.
  - Claude keeps the full context, so you can keep answering with the send button.
  - If that chat is also open in the Claude Code panel (or a terminal), a banner says so. Sending then lets you choose: **send it in Claude Code** (copies it and focuses its input) or **continue here in a copy** (`--fork-session`, same context, the original stays untouched). Two processes on one chat would step on each other.
  - Its full replies appear in **💬 Conversation**, the conversation window with the whole chat history.
  - Each reply has a copy button (whole reply), and each code block has its own copy button.
  - The Claude Code chat panel in VS Code doesn't show messages sent with the send button, so read them in 💬 Conversation.
- **Attachments.** Paste images (Cmd/Ctrl+V), drag files onto the viewer (from the VS Code explorer, hold **Shift** while dropping) or use **📎**. You see thumbnails with ✕ before sending, and the attachments show up in 💬 Conversation. PNG/JPEG/GIF/WebP images up to 5 MB are sent as images; other files are sent by path (folders outside the workspace are added with `--add-dir`).
- **Mode** (selector next to the text box, setting `agentViewer.mode`):
  - **📝 Manual**: Claude only plans. When you approve its plan, it continues with approval.
  - **✋ With approval** (default): every edit or command is asked first.
  - **🚀 Auto**: Claude edits and runs commands without asking (only its own questions still reach you).
- **Approvals with the robot.** When Claude needs permission, the robot that asks raises two clickable signs, **✓ Yes** and **✗ No**, with a bubble saying what it wants to do ("Apply this change to sale.py?", "Run this command? …"). Click the robot to see the diff, command or plan, with **Yes**, **Yes, don't ask again** and **No**. Several requests queue up with a counter. Claude's multiple-choice questions show their options as buttons. If the viewer isn't visible, the request also arrives as a VS Code notification.
- When Claude's last message ends with a question, the robot shows **Yes / No** signs that answer "Sí, adelante." / "No, déjalo así." with the send button.

The **💬 New chat** item in the **⋯** menu opens a new Claude Code chat.

<p align="center"><img src="media/conversation.png" alt="Conversation window" width="900"><br><sub>The 💬 Conversation window keeps the whole chat, with Claude's full replies.</sub></p>


### 4. Claude panel
Open it from the **chat-bubble icon** in the activity bar, or with **⋯ → 📊 Usage panel** in the viewer. If you can't see the icon, it may be hidden in the activity bar's **"…"** menu. It is built from your local Claude Code data (`~/.claude`); nothing is sent anywhere.
- **Chats by project.** All your Claude Code chats, with title, how long ago and estimated cost. Click a chat to watch it in the viewer, or use **▶** to continue it in the terminal.
- **Agents & automations.** Subagents, skills (`/` commands), hooks, MCP servers, plugins and background agents. Click an item to open its definition.
- **Usage & limits.**
  - Spend today, over 7 days and over 30 days, by project and by model. These are API-equivalent estimates: Pro/Max plans aren't billed this way.
  - Your **plan limits** (5-hour window and weekly) appear after you send a message from the viewer once, because Claude Code only reports them while it answers.
- Claude.ai **web** projects, chats and artifacts live in the cloud and aren't available locally, so they are not shown.

### 5. Odoo tools (only in Odoo projects)
They turn on when the workspace contains `__manifest__.py`. In other projects nothing shows up.

**Odoo server (🟢 Odoo in the viewer, or the *Odoo* item in the status bar).** Start, stop and restart your local `odoo-bin` with its `.conf`, also **restarting with `-u`** of the modules you pick.
- The first time it finds how you run Odoo: the Odoo already running in a terminal (exact `python`, `odoo-bin` and `.conf`) or an `odoo-bin` + `.conf` in the workspace.
- If an Odoo started in a terminal is using the port, it asks before stopping it so VS Code can manage it.
- It waits until the database loads and tells you whether it started cleanly; errors link to the file and line, with **Send to Claude**.
- The log goes to `~/.config/odoo-kit/run/`, shows up in the **Odoo · servidor** output, and Claude reads it with `odoo_log`.
- Odoo runs on its own: **Reload Window** doesn't stop it, and VS Code picks it up again.
- **🐞 Start in debug mode**: starts Odoo under `debugpy` (the one from the *Python Debugger* extension) and attaches VS Code, so your breakpoints work. It uses a single process (`--workers=0`) and stays on across restarts, including Claude's, until you stop the server.
- **Claude can do it too**: the `odoo_server` tool of the odoo-kit plugin (status, start, stop, restart with `update`/`install`) asks VS Code to restart Odoo and returns whether it loaded, the errors and the last log lines. So after changing a module Claude restarts with `-u` and checks the result itself. Claude Code asks for your permission the first time.

<p align="center"><img src="media/odoo-server.png" alt="Odoo server" width="900"><br><sub>The 🟢 Odoo panel: start, stop, restart (also with <code>-u</code>), the log and the exact command. Claude does the same with <code>odoo_server</code>.</sub></p>


**Databases (🗄️ in the viewer, or *Odoo: bases de datos*).** Lists the databases of your Odoo server and lets you **create**, **duplicate** (optionally neutralized), **rename**, **back up** (`.zip` with filestore or `.dump`), **restore** and **delete** them (you type the name to confirm). Each database is tagged 🧪 test database, 🔌 connected to Claude or ⚙️ `db_name` of the `.conf`, and has **Use for tests**, **Connect Claude** and **Open in browser**.
- The server URL comes from `odooKit.serverUrl`, the Claude connection or `http_port` in the `.conf`.
- The master password is taken from `admin_passwd` in the `.conf` when it isn't hashed; otherwise you're asked once and it's stored encrypted in VS Code.
- If the server is down, or `list_db = False`, the panel says so.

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


**See a database** (**🗄️ Databases → 👁 View**). An interactive diagram of a real database: models, tables, fields and relations.
- **🎯 Relations**: one model in the middle with all its fields; on the left, the models that point to it; on the right, the models it points to. Click a field or a card to move to that model.
- **🧩 Module**: every model of a module and how they connect (models it extends have a dashed border).
- Search models, tables and fields; a detail panel with three tabs:
  - **Fields**: type, required, computed, which module adds it, ondelete; `‹›` opens the line of code that defines it (or double-click a field in the diagram).
  - **Data**: the table's rows (read-only), with search, sorting, column picker and paging; click a related value to jump to that record. Passwords and tokens are hidden.
  - **Code**: the class that defines the model and every module that extends it, with file and line.
- **Code ↔ database**: compares the installed modules' code (same `addons_path` as Odoo) with the database. Fields that are in the code but not yet in the database show up dashed in orange ("needs updating"), with an **🔄 Update** button that restarts Odoo with `-u`; fields still in the database but gone from the code are crossed out.

<p align="center"><img src="media/en-db-schema.png" alt="Database viewer: relations" width="900"><br><sub>A model in the middle with everything related to it. The orange field is in the code but not yet in the database.</sub></p>

<p align="center"><img src="media/en-db-data.png" alt="Database viewer: data" width="900"><br><sub>The table's rows, read-only. Click a related value to jump to that record.</sub></p>

<p align="center"><img src="media/en-db-module.png" alt="Database viewer: module" width="900"><br><sub>Every model of a module and how they connect.</sub></p>
- Read straight from PostgreSQL, read-only, with the Python of your Odoo environment and the `db_*` settings of your `.conf`: no master password or Odoo user needed, and Odoo doesn't have to be running.

**Connect Claude to your Odoo** (**🔌 Connect**; reading the database is read-only). Claude can look up real fields, final views after inheritance, installed modules and the server log in your test database. The connection is stored only on your computer, with permissions 600.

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
| `agentViewer.language` | `auto` | Language of the extension: `es` (Español), `en` (English) or `auto` (follows VS Code). Also in the viewer's **⋯ → 🌐 Idioma / Language** |
| `agentViewer.mode` | `approve` | What Claude may do with the send button: `manual` (plan), `approve` (asks for each edit/command), `auto` (no questions) |
| `odooKit.serverUrl` | empty | Odoo server for 🗄️ Databases (empty = Claude connection or `.conf`) |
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
- **⏱ Línea de tiempo** (oculta hasta que la abres): un panel a la derecha con un carril por agente; si se lanzan más agentes, aparecen más carriles. **◀ ▶** cambia de turno; mientras miras un turno anterior, lo que pasa en vivo espera y **● En vivo** te devuelve.
- **Tu último mensaje** queda fijo arriba.
- **▶ Repetir** (en el panel de la línea de tiempo) reproduce el turno como video, de 1× a 8×. **Guardar** y **Abrir** exportan e importan la sesión como `.jsonl`, para compartirla o revisarla sin gastar tokens.
- **🏢 Oficina**: la misma escena en vivo, pero cada agente en su escritorio; su monitor muestra la herramienta que usa. Claude tiene la mesa principal y los subagentes se sientan en filas debajo; los resultados vuelan hasta quien los pidió. Elige el estilo en el selector de arriba a la izquierda: 🌙 Oscura, 🎨 Colorida, 🤍 Blanca, 🏙️ Edificio, 🏡 Casa o 🕹️ Cibercafé.
- **📁 Archivos**: un árbol de carpetas con los archivos que Claude leyó (👁), editó (✏️) o creó (➕), cuántas veces y qué agente, en este turno o en todo el chat. El que se está tocando en ese momento se resalta; clic para abrirlo.
- **📊 Consumo**: coste del chat, tokens generados, tamaño del contexto y límites del plan; tokens generados y contexto por turno (clic en una barra para ver ese turno); una tabla por agente y por modelo.
- **📜 Historial** muestra todo el chat turno a turno (tu mensaje, herramientas, subagentes y cuánto tardó); los turnos anteriores quedan plegados.
- **Ver o deshacer un turno**: los turnos en los que Claude editó archivos tienen **🔍 Cambios** (todas las diferencias del turno juntas) y **↩ Deshacer** (devuelve esos archivos a como estaban antes del turno, tras confirmar; los que cambiaron después se marcan y no se tocan salvo que lo elijas). Lo que Claude cambia con comandos de terminal no queda registrado, así que no se ve ni se deshace.
- **Sonidos**: al empezar, cuando Claude se para porque te necesita (un permiso o una pregunta) y al terminar. **🔊/🔇** en la barra superior los silencia.

<p align="center"><img src="media/office.png" alt="Vista oficina" width="900"><br><sub>🏢 Oficina: Claude reparte el trabajo entre tres subagentes; cada monitor muestra la herramienta que usa.</sub></p>
<p align="center"><img src="media/office-styles.png" alt="Estilos de oficina" width="900"><br><sub>La misma oficina con el estilo 🕹️ Cibercafé (hay 6 estilos).</sub></p>
<p align="center"><img src="media/files.png" alt="Vista archivos" width="900"><br><sub>📁 Archivos: qué leyó, editó o creó Claude, y qué se está tocando ahora.</sub></p>
<p align="center"><img src="media/usage.png" alt="Vista consumo" width="900"><br><sub>📊 Consumo: coste, tokens, contexto y límites del plan, turno a turno.</sub></p>

- La barra superior deja a la vista solo **🗂️ Chats**, **💬 Conversación**, **🟢 Odoo** y **🗄️ Bases** (Odoo), **⏱**, **🤖 Escena · 🏢 Oficina · 📁 Archivos · 📊 Consumo · 📜 Historial** y **⋯**. El botón de chats muestra el título del chat. El menú **⋯** tiene Nuevo chat, Centrar, Guardar, Abrir, Tests, Mapa, Conectar, el panel de consumo y la guía.

### 2. Gestionar tus chats (🗂️)
El botón **🗂️ ‹chat actual› ▾** abre la lista de chats del proyecto, con buscador y selector de proyecto.
- Haz clic en un chat para verlo en el visor, en **⌨️** para continuarlo en la terminal o en **🗑️** para eliminarlo.
- Marca varios chats con las casillas para eliminarlos a la vez.
- Eliminar mueve el chat (`.jsonl`) y la carpeta de sus subagentes a la **papelera**, después de confirmarlo en VS Code. El chat que Claude está respondiendo no se puede eliminar, y te avisa si un chat se modificó hace menos de un minuto. Si eliminas el chat que estás viendo, el visor salta al más reciente.
- **🔄 Seguir el más reciente** vuelve a seguir tu última sesión automáticamente.
- El árbol **Chats por proyecto** del panel Claude también tiene **Eliminar chat** (icono de papelera, admite selección múltiple).

### 3. Hablar con Claude desde el visor
La barra de abajo tiene dos formas de enviar un mensaje:
- El **botón de enviar** (icono de avión de papel, o simplemente **Enter**) continúa **el mismo** chat que muestra el visor, y ves a los robots trabajar en vivo. **Shift+Enter** hace un salto de línea. Mientras Claude responde, el botón pasa a **■ detener**.
  - Puedes escribir mientras Claude responde: con texto escrito el botón envía y el mensaje queda **en cola** (Claude lo lee al terminar lo que está haciendo); con el cuadro vacío, el botón **detiene** la respuesta.
  - En modo 🚀 Auto no hay avisos: Claude lo hace directamente.
  - Claude conserva todo el contexto, así que puedes seguir respondiendo con el botón de enviar.
  - Si ese chat también está abierto en el panel de Claude Code (o en una terminal), un aviso lo indica. Al enviar puedes elegir: **enviarlo en Claude Code** (lo copia y enfoca su cuadro de texto) o **seguir aquí en una copia** (`--fork-session`, mismo contexto, el original queda intacto). Dos procesos sobre el mismo chat se pisan.
  - Sus respuestas completas salen en **💬 Conversación**, la ventana con todo el historial del chat.
  - Cada respuesta tiene un botón para copiarla entera, y cada bloque de código tiene el suyo.
  - El chat de Claude Code en VS Code no muestra los mensajes enviados con el botón de enviar, así que léelos en 💬 Conversación.
- **Adjuntos.** Pega imágenes (Cmd/Ctrl+V), arrastra archivos al visor (desde el explorador de VS Code, mantén **Shift** al soltar) o usa **📎**. Antes de enviar ves las miniaturas con ✕, y los adjuntos aparecen en 💬 Conversación. Las imágenes PNG/JPEG/GIF/WebP de hasta 5 MB se envían como imagen; el resto de archivos se envía por su ruta (las carpetas fuera del workspace se añaden con `--add-dir`).
- **Modo** (selector junto al cuadro de texto, ajuste `agentViewer.mode`):
  - **📝 Manual**: Claude solo planifica. Cuando apruebas su plan, sigue con aprobación.
  - **✋ Con aprobación** (por defecto): cada edición o comando te lo pregunta antes.
  - **🚀 Auto**: Claude edita y ejecuta comandos sin preguntar (solo te llegan sus propias preguntas).
- **Aprobaciones con el robot.** Cuando Claude necesita permiso, el robot que lo pide levanta dos carteles clicables, **✓ Sí** y **✗ No**, con un globo que dice qué quiere hacer ("¿Aplico este cambio en sale.py?", "¿Ejecuto este comando? …"). Haz clic en el robot para ver el diff, el comando o el plan, con **Sí**, **Sí, no volver a preguntar** y **No**. Si hay varios pedidos, van en cola con un contador. Las preguntas de opción múltiple de Claude muestran sus opciones como botones. Si el visor no está a la vista, el pedido también llega como notificación de VS Code.
- Cuando el último mensaje de Claude termina en pregunta, el robot muestra los carteles **Sí / No**, que responden "Sí, adelante." / "No, déjalo así." con el botón de enviar.

La opción **💬 Nuevo chat** del menú **⋯** abre un chat nuevo de Claude Code.

<p align="center"><img src="media/conversation.png" alt="Ventana de conversación" width="900"><br><sub>La ventana 💬 Conversación guarda todo el chat, con las respuestas completas de Claude.</sub></p>


### 4. Panel Claude
Ábrelo con el **icono de burbuja** de la barra de actividades, o con **⋯ → 📊 Panel de consumo** en el visor. Si no ves el icono, puede estar escondido en el menú **"…"** de esa barra. Se construye con los datos locales de Claude Code (`~/.claude`); no se envía nada a ningún sitio.
- **Chats por proyecto.** Todos tus chats de Claude Code, con su título, cuándo fueron y su costo estimado. Haz clic en uno para verlo en el visor, o usa **▶** para continuarlo en la terminal.
- **Agentes y automatizaciones.** Subagentes, skills (comandos `/`), hooks, servidores MCP, plugins y agentes en segundo plano. Haz clic en uno para abrir su definición.
- **Consumo y límites.**
  - Gasto de hoy, 7 días y 30 días, por proyecto y por modelo. Es una estimación en precio de la API: los planes Pro/Max no se cobran así.
  - Los **límites de tu plan** (ventana de 5 h y semanal) aparecen después de enviar un mensaje desde el visor una vez, porque Claude Code solo los informa mientras responde.
- Los proyectos, chats y artefactos de **claude.ai (la web)** viven en la nube y no están disponibles en tu equipo, así que no se muestran.

### 5. Herramientas de Odoo (solo en proyectos Odoo)
Se activan si el workspace tiene `__manifest__.py`. En otros proyectos no aparece nada.

**Servidor de Odoo (🟢 Odoo en el visor, o el elemento *Odoo* de la barra de estado).** Inicia, detén y reinicia tu `odoo-bin` local con su `.conf`, también **reiniciando con `-u`** de los módulos que elijas.
- La primera vez descubre cómo arrancas Odoo: el que ya corre en una terminal (el `python`, `odoo-bin` y `.conf` exactos) o un `odoo-bin` + `.conf` del workspace.
- Si un Odoo abierto en una terminal ocupa el puerto, te pregunta antes de detenerlo para que lo gestione VS Code.
- Espera a que la base cargue y te dice si arrancó bien; los errores llevan al archivo y la línea, con **Enviar a Claude**.
- El log se guarda en `~/.config/odoo-kit/run/`, se ve en la salida **Odoo · servidor** y Claude lo lee con `odoo_log`.
- Odoo corre por su cuenta: **Reload Window** no lo detiene y VS Code lo vuelve a encontrar.
- **🐞 Iniciar en depuración**: arranca Odoo con `debugpy` (el de la extensión *Python Debugger*) y conecta VS Code, así que tus puntos de parada funcionan. Usa un solo proceso (`--workers=0`) y se mantiene en los reinicios, también los de Claude, hasta que detengas el servidor.
- **Claude también puede hacerlo**: la herramienta `odoo_server` del plugin odoo-kit (estado, iniciar, detener, reiniciar con `update`/`install`) le pide a VS Code que reinicie Odoo y devuelve si cargó, los errores y las últimas líneas del log. Así, después de cambiar un módulo, Claude reinicia con `-u` y comprueba el resultado él mismo. Claude Code te pide permiso la primera vez.

<p align="center"><img src="media/odoo-server.png" alt="Servidor de Odoo" width="900"><br><sub>El panel 🟢 Odoo: iniciar, detener, reiniciar (también con <code>-u</code>), el log y cómo se arranca. Claude hace lo mismo con <code>odoo_server</code>.</sub></p>


**Bases de datos (🗄️ en el visor, o *Odoo: bases de datos*).** Lista las bases de tu servidor de Odoo y permite **crear**, **duplicar** (con opción de neutralizar), **renombrar**, hacer **copia de seguridad** (`.zip` con filestore o `.dump`), **restaurar** y **eliminar** (hay que escribir el nombre para confirmar). Cada base lleva sus marcas: 🧪 de pruebas, 🔌 conectada a Claude o ⚙️ `db_name` del `.conf`, y tiene **Usar para pruebas**, **Conectar Claude** y **Abrir en el navegador**.
- La URL del servidor sale de `odooKit.serverUrl`, de la conexión de Claude o del `http_port` del `.conf`.
- La contraseña maestra se toma de `admin_passwd` del `.conf` si no está hasheada; si no, se pide una vez y se guarda cifrada en VS Code.
- Si el servidor no responde, o tiene `list_db = False`, el panel lo explica.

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


**Ver una base de datos** (**🗄️ Bases → 👁 Ver**). Diagrama interactivo de una base real: modelos, tablas, campos y relaciones.
- **🎯 Relaciones**: un modelo en el centro con todos sus campos; a la izquierda, los modelos que le apuntan; a la derecha, a los que apunta. Pulsa un campo o una tarjeta para ir a ese modelo.
- **🧩 Módulo**: todos los modelos de un módulo y cómo se conectan (los que amplía, con borde discontinuo).
- Buscador de modelos, tablas y campos; panel de detalle con tres pestañas:
  - **Campos**: tipo, obligatorio, calculado, qué módulo lo añade, ondelete; `‹›` abre la línea de código que lo define (o doble clic en un campo del diagrama).
  - **Datos**: las filas de la tabla (solo lectura), con búsqueda, orden, selector de columnas y paginación; clic en un valor relacionado para ir a ese registro. Las contraseñas y tokens se ocultan.
  - **Código**: la clase que define el modelo y cada módulo que lo amplía, con archivo y línea.
- **Código ↔ base**: compara el código de los módulos instalados (mismo `addons_path` que Odoo) con la base. Los campos que están en el código pero aún no en la base salen en naranja discontinuo ("falta actualizar"), con un botón **🔄 Actualizar** que reinicia Odoo con `-u`; los que siguen en la base pero ya no están en el código salen tachados.

<p align="center"><img src="media/db-schema.png" alt="Visor de bases: relaciones" width="900"><br><sub>Un modelo en el centro con todo lo que se relaciona con él. El campo naranja está en el código pero aún no en la base.</sub></p>

<p align="center"><img src="media/db-data.png" alt="Visor de bases: datos" width="900"><br><sub>Las filas de la tabla, en solo lectura. Clic en un valor relacionado para ir a ese registro.</sub></p>

<p align="center"><img src="media/db-module.png" alt="Visor de bases: módulo" width="900"><br><sub>Todos los modelos de un módulo y cómo se conectan.</sub></p>
- Se lee directamente de PostgreSQL, solo lectura, con el Python de tu entorno de Odoo y los datos `db_*` de tu `.conf`: no hace falta la contraseña maestra ni un usuario de Odoo, ni que Odoo esté arrancado.

**Conectar Claude con tu Odoo** (**🔌 Conectar**; la base solo se lee). Claude puede consultar los campos reales, la vista final después de todas las herencias, los módulos instalados y el log de tu base de pruebas. La conexión se guarda solo en tu equipo, con permisos 600.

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
| `agentViewer.language` | `auto` | Idioma de la extensión: `es` (Español), `en` (English) o `auto` (sigue a VS Code). También en el menú **⋯ → 🌐 Idioma / Language** del visor |
| `agentViewer.mode` | `approve` | Qué puede hacer Claude con el botón de enviar: `manual` (plan), `approve` (pregunta cada edición/comando), `auto` (sin preguntar) |
| `odooKit.serverUrl` | vacío | Servidor de Odoo para 🗄️ Bases (vacío = conexión de Claude o `.conf`) |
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
