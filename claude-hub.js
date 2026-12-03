'use strict';
const { t: _t } = require('./i18n');
// Panel "Claude" de Agent Viewer: chats por proyecto, agentes y automatizaciones, consumo y límites,
// y hablar con Claude desde el visor (en el chat de VS Code o directo, continuando la sesión).
// Todo se lee de los archivos locales de Claude Code (~/.claude); no usa ninguna API en la nube.
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const PROJECTS = path.join(HOME, 'projects');
const cache = new Map();  // archivo de sesión → {mtime, info}

// ---------- Lectura de sesiones ----------
function sessionInfo(file) {
  let st; try { st = fs.statSync(file); } catch (_) { return null; }
  const c = cache.get(file);
  if (c && c.mtime === st.mtimeMs) return c.info;
  const info = { file, id: path.basename(file, '.jsonl'), mtime: st.mtimeMs, size: st.size, title: null, prompt: null, cwd: null, cost: 0, models: {}, added: 0, removed: 0, start: null };
  let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  for (const line of text.split('\n')) {
    if (!line) continue;
    const isTitle = line.includes('"ai-title"'), isCost = line.includes('"cost-state"');
    const isUser = !info.prompt && line.includes('"type":"user"');
    if (!isTitle && !isCost && !isUser && info.cwd) continue;
    let e; try { e = JSON.parse(line); } catch (_) { continue; }
    if (!info.cwd && e.cwd) info.cwd = e.cwd;
    if (!info.start && e.timestamp) info.start = Date.parse(e.timestamp);
    if (e.type === 'ai-title' && e.aiTitle) info.title = e.aiTitle;
    if (e.type === 'cost-state' && +e.totalCostUSD >= info.cost) {
      info.cost = +e.totalCostUSD || 0; info.models = e.modelUsage || {}; info.added = +e.totalLinesAdded || 0; info.removed = +e.totalLinesRemoved || 0;
    }
    if (isUser && e.type === 'user' && !e.isMeta && !e.isSidechain && e.message) {
      const c2 = e.message.content, t = typeof c2 === 'string' ? c2 : Array.isArray(c2) && !c2.some(b => b.type === 'tool_result') ? c2.filter(b => b.type === 'text').map(b => b.text).join(' ') : '';
      const clean = String(t || '').replace(/<(ide_selection|ide_opened_file|system-reminder)[^>]*>[\s\S]*?<\/\1>/g, '').trim();
      if (clean && !/^\s*(<|Caveat:)/.test(clean)) info.prompt = clean.replace(/\s+/g, ' ').slice(0, 300);
    }
  }
  cache.set(file, { mtime: st.mtimeMs, info });
  return info;
}

// ¿Qué otro proceso de Claude Code tiene abierta esta sesión? Claude Code anota cada proceso vivo en
// ~/.claude/sessions/<pid>.json (sessionId, status busy/idle, entrypoint). Dos procesos escribiendo en la
// misma sesión la mezclan y el visor se queda esperando una respuesta que no llega.
function liveOwner(sessionId, exceptPid) {
  if (!sessionId) return null;
  const dir = path.join(HOME, 'sessions');
  let files = []; try { files = fs.readdirSync(dir).filter(f => /^\d+\.json$/.test(f)); } catch (_) { return null; }
  for (const f of files) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { continue; }
    if (!j || j.sessionId !== sessionId || !j.pid || j.pid === exceptPid) continue;
    try { process.kill(j.pid, 0); } catch (err) { if (err.code === 'ESRCH') continue; }  // el proceso ya no existe
    const where = j.entrypoint === 'claude-vscode' ? 'vscode' : j.entrypoint === 'cli' ? 'terminal' : (j.entrypoint || 'otro');
    return { pid: j.pid, where, busy: j.status === 'busy', status: j.status || null };
  }
  return null;
}

function projects() {
  let dirs = []; try { dirs = fs.readdirSync(PROJECTS); } catch (_) { return []; }
  const out = [];
  for (const d of dirs) {
    const dir = path.join(PROJECTS, d);
    let files = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).map(f => path.join(dir, f)); } catch (_) { continue; }
    const sessions = files.map(sessionInfo).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
    if (!sessions.length) continue;
    const cwd = (sessions.find(s => s.cwd) || {}).cwd || d;
    out.push({ dir, cwd, name: path.basename(cwd), sessions, mtime: sessions[0].mtime, cost: sessions.reduce((s, x) => s + x.cost, 0) });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? _t('ahora') : s < 3600 ? _t`hace ${Math.round(s / 60)} min` : s < 86400 ? _t`hace ${Math.round(s / 3600)} h` : _t`hace ${Math.round(s / 86400)} d`; };
const money = v => v >= 100 ? `$${v.toFixed(0)}` : `$${v.toFixed(2)}`;
const tok = v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'k' : String(v | 0);

// ---------- Árbol: chats ----------
class ChatsTree {
  constructor() { this._ev = new vscode.EventEmitter(); this.onDidChangeTreeData = this._ev.event; }
  refresh() { this._ev.fire(); }
  getTreeItem(e) { return e.item; }
  getChildren(e) {
    const ws = (vscode.workspace.workspaceFolders || [])[0];
    if (!e) return projects().map(p => {
      const it = new vscode.TreeItem(p.name, ws && p.cwd === ws.uri.fsPath ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
      it.description = `${p.sessions.length} chats · ${money(p.cost)}`; it.tooltip = p.cwd; it.iconPath = new vscode.ThemeIcon('folder');
      it.contextValue = 'claudeProject';
      return { project: p, item: it };
    });
    if (e.project) return e.project.sessions.map(s => {
      const it = new vscode.TreeItem(s.title || (s.prompt || s.id).slice(0, 70));
      it.description = `${ago(s.mtime)} · ${money(s.cost)}`;
      it.tooltip = new vscode.MarkdownString(`**${s.title || 'Chat'}**\n\n${s.prompt ? '> ' + s.prompt.slice(0, 280) + '\n\n' : ''}` +
        _t`${new Date(s.mtime).toLocaleString()} · costo estimado ${money(s.cost)} · +${s.added}/−${s.removed} líneas\n\n\`${s.id}\``);
      it.iconPath = new vscode.ThemeIcon('comment-discussion');
      it.contextValue = 'claudeSession';
      it.command = { command: 'agentViewer.openSession', title: _t('Ver en el visor'), arguments: [{ session: s, project: e.project }] };
      return { session: s, project: e.project, item: it };
    });
    return [];
  }
}

// ---------- Árbol: agentes y automatizaciones ----------
function frontmatter(file) {
  try {
    const m = fs.readFileSync(file, 'utf8').match(/^---\n([\s\S]*?)\n---/);
    const o = {}; if (m) for (const l of m[1].split('\n')) { const r = l.match(/^(\w[\w-]*):\s*(.*)$/); if (r) o[r[1]] = r[2].trim(); }
    return o;
  } catch (_) { return {}; }
}
function listMd(dir, pattern) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => pattern === 'skill' ? (e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md')) ? [path.join(dir, e.name, 'SKILL.md')] : [])
    : (e.isFile() && e.name.endsWith('.md') ? [path.join(dir, e.name)] : [])); } catch (_) { return []; }
}
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }

class AutomationsTree {
  constructor(claudeBinary) { this.bin = claudeBinary; this._ev = new vscode.EventEmitter(); this.onDidChangeTreeData = this._ev.event; this.data = null; }
  refresh() { this.data = null; this._ev.fire(); }
  load() {
    const ws = ((vscode.workspace.workspaceFolders || [])[0] || {}).uri;
    const wsDir = ws && ws.fsPath;
    let plugins = [];
    const bin = this.bin();
    if (bin) { try { plugins = JSON.parse(cp.execFileSync(bin, ['plugin', 'list', '--json'], { encoding: 'utf8', timeout: 15000 })) || []; } catch (_) { plugins = []; } }
    const groups = { agents: [], skills: [], hooks: [], mcp: [], plugins: [] };
    const src = (dir, origin) => {
      for (const f of listMd(path.join(dir, 'agents'))) { const fm = frontmatter(f); groups.agents.push({ label: fm.name || path.basename(f, '.md'), desc: origin, tip: fm.description, file: f }); }
      for (const f of listMd(path.join(dir, 'skills'), 'skill')) { const fm = frontmatter(f); groups.skills.push({ label: '/' + (origin.startsWith('plugin ') ? origin.slice(7) + ':' : '') + path.basename(path.dirname(f)), desc: origin, tip: fm.description, file: f }); }
    };
    src(HOME, 'usuario');
    if (wsDir) src(path.join(wsDir, '.claude'), 'proyecto');
    for (const p of plugins) {
      const name = String(p.id || '').split('@')[0], dir = p.installPath || p.readFromFolder;
      groups.plugins.push({ label: p.id, desc: `${p.version || ''}${p.enabled === false ? _t(' · desactivado') : ''}`, tip: dir, file: dir && path.join(dir, '.claude-plugin', 'plugin.json') });
      if (!dir || p.enabled === false) continue;
      src(dir, 'plugin ' + name);
      const hooks = readJson(path.join(dir, 'hooks', 'hooks.json'));
      for (const [ev, arr] of Object.entries((hooks && hooks.hooks) || {})) for (const h of arr) for (const x of h.hooks || [])
        groups.hooks.push({ label: `${ev}${h.matcher ? ' · ' + h.matcher : ''}`, desc: 'plugin ' + name, tip: x.command, file: path.join(dir, 'hooks', 'hooks.json') });
      for (const [n, m] of Object.entries(p.mcpServers || {})) groups.mcp.push({ label: n, desc: 'plugin ' + name, tip: `${m.command || m.url || ''} ${(m.args || []).join(' ')}`, file: path.join(dir, '.mcp.json') });
    }
    const settings = [[path.join(HOME, 'settings.json'), 'usuario']];
    if (wsDir) settings.push([path.join(wsDir, '.claude', 'settings.json'), 'proyecto'], [path.join(wsDir, '.claude', 'settings.local.json'), _t('proyecto (local)')]);
    for (const [f, origin] of settings) {
      const s = readJson(f); if (!s) continue;
      for (const [ev, arr] of Object.entries(s.hooks || {})) for (const h of arr) for (const x of h.hooks || [])
        groups.hooks.push({ label: `${ev}${h.matcher ? ' · ' + h.matcher : ''}`, desc: origin, tip: x.command, file: f });
    }
    const userCfg = readJson(path.join(os.homedir(), '.claude.json'));
    for (const [n, m] of Object.entries((userCfg && userCfg.mcpServers) || {})) groups.mcp.push({ label: n, desc: 'usuario', tip: m.command || m.url || '', file: path.join(os.homedir(), '.claude.json') });
    if (wsDir) for (const [n, m] of Object.entries(((readJson(path.join(wsDir, '.mcp.json')) || {}).mcpServers) || {})) groups.mcp.push({ label: n, desc: 'proyecto', tip: m.command || m.url || '', file: path.join(wsDir, '.mcp.json') });
    let bg = [];
    if (bin) { try { const j = JSON.parse(cp.execFileSync(bin, ['agents', '--json', '--all'], { encoding: 'utf8', timeout: 15000 })); bg = Array.isArray(j) ? j : (j.sessions || j.agents || []); } catch (_) { bg = []; } }
    groups.background = bg.map(b => ({ label: b.name || b.title || b.id || _t('sesión'), desc: b.status || b.state || '', tip: JSON.stringify(b).slice(0, 400) }));
    this.data = groups;
  }
  getTreeItem(e) { return e.item; }
  getChildren(e) {
    if (!this.data) this.load();
    const G = [['agents', _t('Subagentes'), 'hubot'], ['skills', _t('Skills (comandos /)'), 'symbol-event'], ['hooks', _t('Hooks (automatizaciones)'), 'zap'],
               ['mcp', _t('Servidores MCP'), 'plug'], ['plugins', 'Plugins', 'extensions'], ['background', _t('Agentes en segundo plano'), 'server-process']];
    if (!e) return G.map(([k, label, icon]) => {
      const list = this.data[k] || [];
      const it = new vscode.TreeItem(label, list.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
      it.description = String(list.length); it.iconPath = new vscode.ThemeIcon(icon);
      return { group: k, item: it };
    });
    if (e.group) return (this.data[e.group] || []).map(x => {
      const it = new vscode.TreeItem(x.label); it.description = x.desc; it.tooltip = x.tip || undefined;
      if (x.file && fs.existsSync(x.file)) it.command = { command: 'vscode.open', title: _t('Abrir'), arguments: [vscode.Uri.file(x.file)] };
      return { item: it };
    });
    return [];
  }
}

// ---------- Árbol: consumo y límites ----------
class UsageTree {
  constructor(state) { this.state = state; this._ev = new vscode.EventEmitter(); this.onDidChangeTreeData = this._ev.event; }
  refresh() { this._ev.fire(); }
  getTreeItem(e) { return e.item; }
  getChildren(e) {
    const ps = projects(), all = ps.flatMap(p => p.sessions.map(s => ({ ...s, project: p.name })));
    const now = Date.now(), day = 86400000, startOfDay = new Date().setHours(0, 0, 0, 0);
    const sum = list => list.reduce((acc, s) => {
      acc.cost += s.cost;
      for (const m of Object.values(s.models || {})) { acc.inp += (m.inputTokens || 0) + (m.cacheCreationInputTokens || 0); acc.cache += m.cacheReadInputTokens || 0; acc.out += m.outputTokens || 0; }
      return acc;
    }, { cost: 0, inp: 0, cache: 0, out: 0 });
    const item = (label, desc, icon, tip, kids) => { const it = new vscode.TreeItem(label, kids ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None); it.description = desc; if (icon) it.iconPath = new vscode.ThemeIcon(icon); if (tip) it.tooltip = tip; return { item: it, kids }; };
    const TIP = _t('Costo equivalente en precios de la API, calculado por Claude Code. Si usas un plan Pro/Max no se te cobra así: sirve para comparar consumo.');
    if (!e) {
      const periods = [[_t('Hoy'), all.filter(s => s.mtime >= startOfDay)], [_t('Últimos 7 días'), all.filter(s => s.mtime >= now - 7 * day)], [_t('Últimos 30 días'), all.filter(s => s.mtime >= now - 30 * day)]];
      const out = periods.map(([l, list]) => { const t = sum(list); return item(l, _t`${money(t.cost)} · ${tok(t.out)} generados · ${list.length} chats`, 'graph', _t`${TIP}\n\nEntrada: ${tok(t.inp)} · caché: ${tok(t.cache)} · salida: ${tok(t.out)}`); });
      const last30 = all.filter(s => s.mtime >= now - 30 * day);
      const byProj = {}; for (const s of last30) byProj[s.project] = (byProj[s.project] || 0) + s.cost;
      out.push(item(_t('Por proyecto (30 días)'), '', 'folder', null, Object.entries(byProj).sort((a, b) => b[1] - a[1]).map(([p, c]) => item(p, money(c)))));
      const byModel = {}; for (const s of last30) for (const [m, u] of Object.entries(s.models || {})) { const x = byModel[m] = byModel[m] || { cost: 0, out: 0 }; x.cost += u.costUSD || 0; x.out += u.outputTokens || 0; }
      out.push(item(_t('Por modelo (30 días)'), '', 'symbol-class', null, Object.entries(byModel).sort((a, b) => b[1].cost - a[1].cost).map(([m, x]) => item(m, _t`${money(x.cost)} · ${tok(x.out)} generados`))));
      const lim = this.state.get('agentViewer.limits');
      if (lim && lim.windows) {
        const names = { five_hour: _t('Ventana de 5 h'), seven_day: _t('Semanal'), seven_day_opus: _t('Semanal (Opus)') };
        out.push(item(_t('Límites del plan'), _t`actualizado ${ago(lim.at)}`, 'dashboard', _t('Se actualizan cada vez que le escribes a Claude desde el visor.'),
          Object.entries(lim.windows).map(([k, w]) => item(names[k] || k, _t`${Math.round((w.utilization || 0) * 100)}% usado${w.resetsAt ? _t(' · se reinicia ') + new Date(w.resetsAt * 1000).toLocaleString() : ''}`, (w.utilization || 0) > .8 ? 'warning' : 'pass'))));
      } else out.push(item(_t('Límites del plan'), _t('sin datos todavía'), 'dashboard', _t('Claude Code solo informa los límites mientras responde. Escríbele desde el visor y aparecerán aquí.')));
      return out;
    }
    return e.kids || [];
  }
}

// ---------- Hablar con Claude ----------
const { ask } = require('./claude-ask');
const MODES = { manual: 'plan', approve: 'default', auto: 'acceptEdits' };
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const IMG_MIME = new Set(Object.values(IMG));
const MAX_IMG = 5 * 1024 * 1024;

// Mensaje del usuario → bloques para Claude. Imágenes ≤ 5 MB van en base64; el resto, por su ruta
function buildContent(text, atts, wsDir) {
  const images = [], paths = [], dirs = new Set(), tmp = path.join(os.tmpdir(), 'claude-agent-viewer');
  for (const a of atts) {
    if (a.kind === 'image' && IMG_MIME.has(a.mime) && a.data && a.data.length * 3 / 4 <= MAX_IMG) {
      images.push({ type: 'image', source: { type: 'base64', media_type: a.mime, data: a.data } }); continue;
    }
    let file = a.path;
    if (!file && a.data) {  // pegado desde el portapapeles: se guarda en una carpeta temporal
      fs.mkdirSync(tmp, { recursive: true });
      file = path.join(tmp, `${Date.now()}-${String(a.name || 'adjunto').replace(/[^\w.-]+/g, '_')}`);
      fs.writeFileSync(file, Buffer.from(a.data, 'base64'));
    }
    let st; try { st = fs.statSync(file); } catch (_) { continue; }
    const mime = IMG[path.extname(file).toLowerCase()];
    if (mime && st.isFile() && st.size <= MAX_IMG) { images.push({ type: 'image', source: { type: 'base64', media_type: mime, data: fs.readFileSync(file).toString('base64') } }); continue; }
    paths.push(file);
    const dir = st.isDirectory() ? file : path.dirname(file);
    if (!wsDir || !(dir + path.sep).startsWith(wsDir + path.sep)) dirs.add(dir);
  }
  let t = String(text || '').trim() || (images.length || paths.length ? _t('Mira lo que te adjunto.') : '');
  if (paths.length) t += _t('\n\nArchivos adjuntos (léelos antes de responder):\n') + paths.map(p => '- ' + p).join('\n');
  return { content: [{ type: 'text', text: t }, ...images], addDirs: [...dirs] };
}

// Frase corta para un pedido de permiso (notificaciones y toasts)
function describe(req) {
  const i = req.input || {}, file = i.file_path || i.notebook_path, base = file ? path.basename(file) : '';
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(req.tool)) return _t`¿Aplico este cambio en ${base}?`;
  if (req.tool === 'Write') return _t`¿Escribo ${base}?`;
  if (req.tool === 'Bash') return _t`¿Ejecuto este comando? ${String(i.command || '').replace(/\s+/g, ' ').slice(0, 80)}`;
  if (req.tool === 'ExitPlanMode') return _t('¿Sigo con este plan?');
  if (req.tool === 'AskUserQuestion') return ((i.questions || [])[0] || {}).question || _t('Tengo una pregunta');
  if (req.tool === 'WebFetch') return _t`¿Abro ${i.url}?`;
  if (req.tool === 'WebSearch') return _t`¿Busco "${i.query}"?`;
  return _t`¿Uso ${req.tool}?`;
}

function activate(context, viewer, claudeBinary) {
  const chats = new ChatsTree(), autos = new AutomationsTree(claudeBinary), usage = new UsageTree(context.globalState);
  let asking = null, askingFile = null, queuedCount = 0, turnBusy = false;  // turnBusy: Claude está trabajando en un mensaje ahora
  const queue = [];  // mensajes que llegaron justo cuando Claude cerraba
  const pending = new Map();   // permisos que Claude espera: request_id → pedido
  context.subscriptions.push(
    vscode.window.createTreeView('agentViewer.chats', { treeDataProvider: chats, canSelectMany: true }),
    vscode.window.registerTreeDataProvider('agentViewer.automations', autos),
    vscode.window.registerTreeDataProvider('agentViewer.usage', usage),
  );
  const timer = setInterval(() => { chats.refresh(); usage.refresh(); }, 60000);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });

  async function newChat() {
    for (const c of ['claude-vscode.newConversation', 'claude-vscode.editor.open', 'claude-vscode.sidebar.open']) {
      try { await vscode.commands.executeCommand(c); return; } catch (_) { /* siguiente */ }
    }
    const pick = await vscode.window.showWarningMessage(_t('No encontré la extensión de Claude Code.'), _t('Instalar Claude Code'), _t('Nuevo chat en terminal'));
    if (pick === _t('Instalar Claude Code')) installClaude();
    if (pick === _t('Nuevo chat en terminal')) terminal(null);
  }
  function terminal(session, cwd) {
    const bin = claudeBinary();
    if (!bin) return installClaude();
    const t = vscode.window.createTerminal({ name: session ? `Claude: ${(session.title || session.id).slice(0, 30)}` : 'Claude', cwd: cwd || undefined });
    t.show(); t.sendText(`"${bin}"${session ? ' --resume ' + session.id : ''}`);
  }
  async function installClaude() {
    try {
      await vscode.commands.executeCommand('workbench.extensions.installExtension', 'anthropic.claude-code');
      vscode.window.showInformationMessage(_t('Claude Code instalado. Ábrelo desde la barra lateral, inicia sesión y escríbele: el visor mostrará la sesión al momento.'), _t('Abrir Claude Code'))
        .then(c => c && newChat());
    } catch (_) { vscode.commands.executeCommand('workbench.extensions.search', 'anthropic.claude-code'); }
  }

  // ---------- Modo: 📝 Manual (plan) · ✋ Con aprobación (default) · 🚀 Auto (acceptEdits + aprobación automática) ----------
  function currentMode() {
    const c = vscode.workspace.getConfiguration('agentViewer'), i = c.inspect('mode') || {};
    const set = i.workspaceFolderValue || i.workspaceValue || i.globalValue;
    if (MODES[set]) return set;
    const old = c.get('askPermissionMode');  // ajuste de la 0.7
    return old === 'plan' ? 'manual' : old === 'acceptEdits' ? 'auto' : 'approve';
  }
  async function setMode(mode) {
    if (!MODES[mode]) return;
    await vscode.workspace.getConfiguration('agentViewer').update('mode', mode, vscode.ConfigurationTarget.Global);
    viewer.post({ type: 'mode', mode });
  }

  // Botón de enviar del visor: continúa la sesión que muestra el visor; los permisos se aprueban con los carteles del robot
  function askHere(msg, sessionFile, opts = {}) {
    if (asking) {  // Claude está respondiendo: el mensaje queda en cola
      const wsDir0 = (((vscode.workspace.workspaceFolders || [])[0] || {}).uri || {}).fsPath;
      let b0; try { b0 = buildContent(msg.text, msg.attachments || [], wsDir0); } catch (err) { return vscode.window.showErrorMessage(_t('No pude preparar los adjuntos: ') + err.message); }
      if (!opts.fork && asking.send(b0.content)) { turnBusy = true; viewer.post({ type: 'askTurn', busy: true }); viewer.post({ type: 'queued', count: ++queuedCount }); return; }
      queue.push({ msg, sessionFile, opts }); viewer.post({ type: 'queued', count: ++queuedCount });  // está terminando: se envía al cerrar
      return;
    }
    queuedCount = 0;
    const sessionId = sessionFile ? path.basename(sessionFile, '.jsonl') : null;
    const owner = sessionId && !opts.fork ? liveOwner(sessionId) : null;
    if (owner) {  // el chat está abierto en Claude Code: no lo tocamos, el visor ofrece alternativas
      viewer.post({ type: 'sessionBusy', owner, text: msg.text || '', attachments: msg.attachments || [] });
      return;
    }
    const bin = claudeBinary();
    if (!bin) return installClaude();
    const wsDir = (((vscode.workspace.workspaceFolders || [])[0] || {}).uri || {}).fsPath;
    let built;
    try { built = buildContent(msg.text, msg.attachments || [], wsDir); }
    catch (err) { return vscode.window.showErrorMessage(_t('No pude preparar los adjuntos: ') + err.message); }
    const mode = currentMode();
    // la sesión se reanuda desde su propia carpeta; si no, Claude no la encuentra
    const info = sessionFile ? sessionInfo(sessionFile) : null;
    const cwd = info && info.cwd && fs.existsSync(info.cwd) ? info.cwd : wsDir;
    askingFile = opts.fork ? null : sessionFile || null;
    let lastResult = null;
    const handle = ask({
      bin, cwd, mode: MODES[mode], resume: sessionId, fork: !!opts.fork, addDirs: built.addDirs, content: built.content,
      onEvent: e => {
        if (e.type === 'system' && e.subtype === 'init' && e.session_id && !askingFile && cwd) {
          const file = path.join(sessionFile && opts.fork ? path.dirname(sessionFile) : path.join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, '-')), e.session_id + '.jsonl');
          askingFile = file;
          if (opts.fork) {  // el visor pasa a mostrar la copia en cuanto exista el archivo
            let tries = 0;
            const t = setInterval(() => { if (fs.existsSync(file) || ++tries > 40) { clearInterval(t); if (fs.existsSync(file)) viewer.openSession(file); } }, 250);
          }
        }
        if (e.type === 'rate_limit_event' && e.rate_limit_info) {
          context.globalState.update('agentViewer.limits', { at: Date.now(), windows: e.rate_limit_info.unifiedWindows || { [e.rate_limit_info.rateLimitType || 'actual']: e.rate_limit_info } });
          usage.refresh();
          viewer.post({ type: 'limits', windows: e.rate_limit_info.unifiedWindows || {} });
        }
        if (e.type === 'result') { lastResult = e; if (turnBusy) { turnBusy = false; viewer.post({ type: 'askTurn', busy: false }); } }
        else if (!turnBusy && (e.type === 'assistant' || e.type === 'stream_event')) { turnBusy = true; viewer.post({ type: 'askTurn', busy: true }); }
      },
      onPermission: req => {
        if (currentMode() === 'auto' && req.tool !== 'AskUserQuestion') {
          handle.respond(req.id, { behavior: 'allow', updatedInput: req.input });
          return;  // modo Auto: sin avisos, lo hace directamente
        }
        pending.set(req.id, req);
        viewer.post({ type: 'approval', req });
        if (!viewer.visible()) notify(req);
      },
      onCancel: id => { if (pending.delete(id)) viewer.post({ type: 'approvalDone', id }); },
      onClose: ({ code, result, stderr }) => {
        if (asking !== handle) return;
        asking = null; askingFile = null;
        for (const id of pending.keys()) viewer.post({ type: 'approvalDone', id });
        pending.clear();
        chats.refresh(); usage.refresh();
        result = result || lastResult;
        const ok = code === 0 && result && !result.is_error;
        viewer.post({ type: 'askState', running: false, ok, stopped: handle.stopped, cost: result && result.total_cost_usd,
          denied: result && result.permission_denials && result.permission_denials.length,
          error: ok || handle.stopped ? null : (result && result.is_error && typeof result.result === 'string' && result.result) || stderr[stderr.length - 1] || _t`claude terminó con código ${code}` });
        const next = handle.stopped ? null : queue.shift();
        if (handle.stopped) queue.length = 0;
        if (next) setTimeout(() => askHere(next.msg, next.sessionFile || sessionFile, next.opts), 300);
      },
    });
    asking = handle; turnBusy = true;
    viewer.post({ type: 'askState', running: true, mode });
  }
  function stopAsk() { if (asking) { asking.stopped = true; asking.stop(); } }

  // Respuesta del usuario a un pedido de permiso (carteles del robot, panel o notificación)
  function respond(m) {
    const req = pending.get(m.id); if (!req || !asking) return;
    pending.delete(m.id);
    let response;
    if (m.decision === 'no') response = { behavior: 'deny', message: _t('El usuario dijo que no desde Agent Viewer. No lo hagas; pregúntale qué prefiere.') };
    else {
      response = { behavior: 'allow', updatedInput: req.input };
      if (req.tool === 'AskUserQuestion' && m.answers) response.updatedInput = { ...req.input, answers: m.answers };
      const perms = [];
      if (m.decision === 'always' && req.suggestions.length) perms.push(...req.suggestions);
      if (req.tool === 'ExitPlanMode') perms.push({ type: 'setMode', mode: 'default', destination: 'session' });
      if (perms.length) response.updatedPermissions = perms;
    }
    asking.respond(req.id, response);
    viewer.post({ type: 'approvalDone', id: req.id });
  }
  function notify(req) {
    const q = req.tool === 'AskUserQuestion';
    vscode.window.showInformationMessage(`${q ? _t('Claude te pregunta') : _t('Claude pide permiso')}: ${describe(req)}`, ...(q ? [_t('Responder en el visor')] : [_t('Sí'), 'No', _t('Ver detalle')]))
      .then(c => {
        if (!c || !pending.has(req.id)) return;
        if (c === _t('Sí')) respond({ id: req.id, decision: 'yes' });
        else if (c === 'No') respond({ id: req.id, decision: 'no' });
        else viewer.reveal();
      });
  }

  // ---------- Gestionar chats ----------
  function chatList(dir) {
    const ps = projects(), wsDir = (((vscode.workspace.workspaceFolders || [])[0] || {}).uri || {}).fsPath;
    const cur = (dir && ps.find(p => p.dir === dir)) || ps.find(p => p.cwd === wsDir) || ps[0];
    return {
      projects: ps.map(p => ({ dir: p.dir, name: p.name, cwd: p.cwd, count: p.sessions.length })),
      dir: cur ? cur.dir : null, cwd: cur ? cur.cwd : null, asking: askingFile,
      sessions: cur ? cur.sessions.slice(0, 300).map(s => ({ file: s.file, id: s.id, title: s.title, prompt: s.prompt, mtime: s.mtime, cost: s.cost })) : [],
    };
  }
  async function deleteChats(files) {
    files = [...new Set(files || [])].filter(f => typeof f === 'string' && f.endsWith('.jsonl') && f.startsWith(PROJECTS + path.sep));
    if (askingFile && files.includes(askingFile)) {
      vscode.window.showWarningMessage(_t('No elimino el chat que Claude está respondiendo ahora mismo. Espera a que termine o pulsa ■ Detener.'));
      files = files.filter(f => f !== askingFile);
    }
    if (!files.length) return [];
    const name = f => { const s = sessionInfo(f); return (s && (s.title || (s.prompt || '').slice(0, 60))) || path.basename(f, '.jsonl'); };
    const recent = files.filter(f => { try { return Date.now() - fs.statSync(f).mtimeMs < 60000; } catch (_) { return false; } });
    let detail = files.length === 1 ? `"${name(files[0])}"` : files.slice(0, 8).map(f => '• ' + name(f)).join('\n') + (files.length > 8 ? _t`\n… y ${files.length - 8} más` : '');
    detail += _t('\n\nSe mueven a la papelera junto con sus subagentes.');
    if (recent.length) detail += _t`\n\n⚠️ ${files.length === 1 ? _t('Este chat se modificó') : _t`${recent.length} de ellos se modificaron`} hace menos de un minuto: puede que siga abierto en Claude Code.`;
    const ok = await vscode.window.showWarningMessage(files.length === 1 ? _t('¿Eliminar este chat?') : _t`¿Eliminar ${files.length} chats?`, { modal: true, detail }, _t('Eliminar'));
    if (ok !== _t('Eliminar')) return [];
    const deleted = [];
    for (const f of files) {
      try {
        await vscode.workspace.fs.delete(vscode.Uri.file(f), { useTrash: true });
        const dir = f.slice(0, -'.jsonl'.length);
        if (fs.existsSync(dir)) await vscode.workspace.fs.delete(vscode.Uri.file(dir), { recursive: true, useTrash: true });
        cache.delete(f); deleted.push(f);
      } catch (err) { vscode.window.showErrorMessage(_t`No pude eliminar ${path.basename(f)}: ${err.message}`); }
    }
    chats.refresh(); usage.refresh();
    if (deleted.length) viewer.onDeleted(deleted);
    return deleted;
  }
  function resumeFile(file, cwd) {
    const s = sessionInfo(file); if (!s) return;
    terminal(s, cwd || s.cwd);
  }

  // ---------- Adjuntos ----------
  function describeAttachments(paths) {
    const out = [];
    for (const p of paths || []) {
      let st; try { st = fs.statSync(p); } catch (_) { continue; }
      const mime = IMG[path.extname(p).toLowerCase()], item = { kind: 'path', path: p, name: path.basename(p) + (st.isDirectory() ? '/' : '') };
      if (mime && st.isFile() && st.size <= MAX_IMG) item.preview = `data:${mime};base64,` + fs.readFileSync(p).toString('base64');
      out.push(item);
    }
    return out;
  }
  async function pickAttachments() {
    const uris = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFiles: true, canSelectFolders: true, title: _t('Adjuntar para Claude'),
      defaultUri: (vscode.workspace.workspaceFolders || [])[0] && vscode.workspace.workspaceFolders[0].uri });
    return describeAttachments((uris || []).map(u => u.fsPath));
  }
  // Lleva el mensaje al chat de Claude Code que ya tiene abierta la sesión: lo copia y enfoca su cuadro de texto
  async function sendToClaudeCode(text) {
    if (text) await vscode.env.clipboard.writeText(text);
    try { await vscode.commands.executeCommand('claude-vscode.focus'); } catch (_) { await newChat(); }
    if (text) vscode.window.showInformationMessage(_t`Tu mensaje está copiado: pégalo en el chat de Claude Code con ${process.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+V y pulsa Enter.`);
  }
  function askInChat(text) {
    vscode.env.clipboard.writeText(text).then(() => newChat()).then(() =>
      vscode.window.showInformationMessage(_t`Mensaje copiado: pégalo en el chat de Claude con ${process.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+V.`));
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('agentViewer.newChat', newChat),
    vscode.commands.registerCommand('agentViewer.newChatTerminal', () => terminal(null)),
    vscode.commands.registerCommand('agentViewer.installClaude', installClaude),
    vscode.commands.registerCommand('agentViewer.refreshClaude', () => { chats.refresh(); autos.refresh(); usage.refresh(); }),
    vscode.commands.registerCommand('agentViewer.resumeInTerminal', el => el && el.session && terminal(el.session, el.project && el.project.cwd)),
    vscode.commands.registerCommand('agentViewer.openSession', el => el && el.session && viewer.openSession(el.session.file)),
    vscode.commands.registerCommand('agentViewer.deleteChat', (el, els) =>
      deleteChats((els && els.length ? els : [el]).filter(x => x && x.session).map(x => x.session.file))),
  );
  return { askHere, stopAsk, respond, askInChat, sendToClaudeCode, liveOwner: id => liveOwner(id, asking && asking.proc && asking.proc.pid), newChat, installClaude, currentMode, setMode, chatList, deleteChats, resumeFile,
           describeAttachments, pickAttachments, isAsking: () => !!asking, askingFile: () => askingFile,
           pendingApprovals: () => [...pending.values()],
           hasClaudeExtension: () => !!vscode.extensions.getExtension('anthropic.claude-code'), refresh: () => { chats.refresh(); usage.refresh(); } };
}

module.exports = { activate, projects, sessionInfo, buildContent, describe, liveOwner };
