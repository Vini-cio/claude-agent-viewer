'use strict';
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

const ago = t => { const s = (Date.now() - t) / 1000; return s < 60 ? 'ahora' : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : `hace ${Math.round(s / 86400)} d`; };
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
        `${new Date(s.mtime).toLocaleString()} · costo estimado ${money(s.cost)} · +${s.added}/−${s.removed} líneas\n\n\`${s.id}\``);
      it.iconPath = new vscode.ThemeIcon('comment-discussion');
      it.contextValue = 'claudeSession';
      it.command = { command: 'agentViewer.openSession', title: 'Ver en el visor', arguments: [{ session: s, project: e.project }] };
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
      groups.plugins.push({ label: p.id, desc: `${p.version || ''}${p.enabled === false ? ' · desactivado' : ''}`, tip: dir, file: dir && path.join(dir, '.claude-plugin', 'plugin.json') });
      if (!dir || p.enabled === false) continue;
      src(dir, 'plugin ' + name);
      const hooks = readJson(path.join(dir, 'hooks', 'hooks.json'));
      for (const [ev, arr] of Object.entries((hooks && hooks.hooks) || {})) for (const h of arr) for (const x of h.hooks || [])
        groups.hooks.push({ label: `${ev}${h.matcher ? ' · ' + h.matcher : ''}`, desc: 'plugin ' + name, tip: x.command, file: path.join(dir, 'hooks', 'hooks.json') });
      for (const [n, m] of Object.entries(p.mcpServers || {})) groups.mcp.push({ label: n, desc: 'plugin ' + name, tip: `${m.command || m.url || ''} ${(m.args || []).join(' ')}`, file: path.join(dir, '.mcp.json') });
    }
    const settings = [[path.join(HOME, 'settings.json'), 'usuario']];
    if (wsDir) settings.push([path.join(wsDir, '.claude', 'settings.json'), 'proyecto'], [path.join(wsDir, '.claude', 'settings.local.json'), 'proyecto (local)']);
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
    groups.background = bg.map(b => ({ label: b.name || b.title || b.id || 'sesión', desc: b.status || b.state || '', tip: JSON.stringify(b).slice(0, 400) }));
    this.data = groups;
  }
  getTreeItem(e) { return e.item; }
  getChildren(e) {
    if (!this.data) this.load();
    const G = [['agents', 'Subagentes', 'hubot'], ['skills', 'Skills (comandos /)', 'symbol-event'], ['hooks', 'Hooks (automatizaciones)', 'zap'],
               ['mcp', 'Servidores MCP', 'plug'], ['plugins', 'Plugins', 'extensions'], ['background', 'Agentes en segundo plano', 'server-process']];
    if (!e) return G.map(([k, label, icon]) => {
      const list = this.data[k] || [];
      const it = new vscode.TreeItem(label, list.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
      it.description = String(list.length); it.iconPath = new vscode.ThemeIcon(icon);
      return { group: k, item: it };
    });
    if (e.group) return (this.data[e.group] || []).map(x => {
      const it = new vscode.TreeItem(x.label); it.description = x.desc; it.tooltip = x.tip || undefined;
      if (x.file && fs.existsSync(x.file)) it.command = { command: 'vscode.open', title: 'Abrir', arguments: [vscode.Uri.file(x.file)] };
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
    const TIP = 'Costo equivalente en precios de la API, calculado por Claude Code. Si usas un plan Pro/Max no se te cobra así: sirve para comparar consumo.';
    if (!e) {
      const periods = [['Hoy', all.filter(s => s.mtime >= startOfDay)], ['Últimos 7 días', all.filter(s => s.mtime >= now - 7 * day)], ['Últimos 30 días', all.filter(s => s.mtime >= now - 30 * day)]];
      const out = periods.map(([l, list]) => { const t = sum(list); return item(l, `${money(t.cost)} · ${tok(t.out)} generados · ${list.length} chats`, 'graph', `${TIP}\n\nEntrada: ${tok(t.inp)} · caché: ${tok(t.cache)} · salida: ${tok(t.out)}`); });
      const last30 = all.filter(s => s.mtime >= now - 30 * day);
      const byProj = {}; for (const s of last30) byProj[s.project] = (byProj[s.project] || 0) + s.cost;
      out.push(item('Por proyecto (30 días)', '', 'folder', null, Object.entries(byProj).sort((a, b) => b[1] - a[1]).map(([p, c]) => item(p, money(c)))));
      const byModel = {}; for (const s of last30) for (const [m, u] of Object.entries(s.models || {})) { const x = byModel[m] = byModel[m] || { cost: 0, out: 0 }; x.cost += u.costUSD || 0; x.out += u.outputTokens || 0; }
      out.push(item('Por modelo (30 días)', '', 'symbol-class', null, Object.entries(byModel).sort((a, b) => b[1].cost - a[1].cost).map(([m, x]) => item(m, `${money(x.cost)} · ${tok(x.out)} generados`))));
      const lim = this.state.get('agentViewer.limits');
      if (lim && lim.windows) {
        const names = { five_hour: 'Ventana de 5 h', seven_day: 'Semanal', seven_day_opus: 'Semanal (Opus)' };
        out.push(item('Límites del plan', `actualizado ${ago(lim.at)}`, 'dashboard', 'Se actualizan cada vez que le escribes a Claude desde el visor (⚡ Aquí).',
          Object.entries(lim.windows).map(([k, w]) => item(names[k] || k, `${Math.round((w.utilization || 0) * 100)}% usado${w.resetsAt ? ' · se reinicia ' + new Date(w.resetsAt * 1000).toLocaleString() : ''}`, (w.utilization || 0) > .8 ? 'warning' : 'pass'))));
      } else out.push(item('Límites del plan', 'sin datos todavía', 'dashboard', 'Claude Code solo informa los límites mientras responde. Escríbele desde el visor con ⚡ Aquí y aparecerán aquí.'));
      return out;
    }
    return e.kids || [];
  }
}

// ---------- Hablar con Claude ----------
function activate(context, viewer, claudeBinary) {
  const chats = new ChatsTree(), autos = new AutomationsTree(claudeBinary), usage = new UsageTree(context.globalState);
  let asking = null;
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('agentViewer.chats', chats),
    vscode.window.registerTreeDataProvider('agentViewer.automations', autos),
    vscode.window.registerTreeDataProvider('agentViewer.usage', usage),
  );
  const timer = setInterval(() => { chats.refresh(); usage.refresh(); }, 60000);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });

  async function newChat() {
    for (const c of ['claude-vscode.newConversation', 'claude-vscode.editor.open', 'claude-vscode.sidebar.open']) {
      try { await vscode.commands.executeCommand(c); return; } catch (_) { /* siguiente */ }
    }
    const pick = await vscode.window.showWarningMessage('No encontré la extensión de Claude Code.', 'Instalar Claude Code', 'Nuevo chat en terminal');
    if (pick === 'Instalar Claude Code') installClaude();
    if (pick === 'Nuevo chat en terminal') terminal(null);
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
      vscode.window.showInformationMessage('Claude Code instalado. Ábrelo desde la barra lateral, inicia sesión y escríbele: el visor mostrará la sesión al momento.', 'Abrir Claude Code')
        .then(c => c && newChat());
    } catch (_) { vscode.commands.executeCommand('workbench.extensions.search', 'anthropic.claude-code'); }
  }

  // ⚡ Aquí: continúa la sesión que muestra el visor con `claude -p --resume`, y el visor la anima en vivo
  function askHere(text, sessionFile) {
    if (asking) return vscode.window.showWarningMessage('Claude ya está respondiendo un mensaje enviado desde el visor.');
    const bin = claudeBinary();
    if (!bin) return installClaude();
    const ws = ((vscode.workspace.workspaceFolders || [])[0] || {}).uri;
    const mode = vscode.workspace.getConfiguration('agentViewer').get('askPermissionMode', 'default');
    const args = ['-p', text, '--output-format', 'stream-json', '--verbose', '--permission-mode', mode];
    if (sessionFile) args.push('--resume', path.basename(sessionFile, '.jsonl'));
    asking = cp.spawn(bin, args, { cwd: ws ? ws.fsPath : undefined });
    viewer.post({ type: 'askState', running: true });
    let buf = '', result = null;
    asking.stdout.on('data', d => {
      buf += d.toString(); const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        let e; try { e = JSON.parse(l); } catch (_) { continue; }
        if (e.type === 'rate_limit_event' && e.rate_limit_info) {
          context.globalState.update('agentViewer.limits', { at: Date.now(), windows: e.rate_limit_info.unifiedWindows || { [e.rate_limit_info.rateLimitType || 'actual']: e.rate_limit_info } });
          usage.refresh();
          viewer.post({ type: 'limits', windows: e.rate_limit_info.unifiedWindows || {} });
        }
        if (e.type === 'result') result = e;
      }
    });
    asking.on('close', code => {
      asking = null; chats.refresh(); usage.refresh();
      viewer.post({ type: 'askState', running: false, ok: code === 0 && result && !result.is_error, cost: result && result.total_cost_usd, denied: result && result.permission_denials && result.permission_denials.length });
    });
  }
  function askInChat(text) {
    vscode.env.clipboard.writeText(text).then(() => newChat()).then(() =>
      vscode.window.showInformationMessage(`Mensaje copiado: pégalo en el chat de Claude con ${process.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+V.`));
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('agentViewer.newChat', newChat),
    vscode.commands.registerCommand('agentViewer.newChatTerminal', () => terminal(null)),
    vscode.commands.registerCommand('agentViewer.installClaude', installClaude),
    vscode.commands.registerCommand('agentViewer.refreshClaude', () => { chats.refresh(); autos.refresh(); usage.refresh(); }),
    vscode.commands.registerCommand('agentViewer.resumeInTerminal', el => el && el.session && terminal(el.session, el.project && el.project.cwd)),
    vscode.commands.registerCommand('agentViewer.openSession', el => el && el.session && viewer.openSession(el.session.file)),
  );
  return { askHere, askInChat, newChat, installClaude, hasClaudeExtension: () => !!vscode.extensions.getExtension('anthropic.claude-code'), refresh: () => { chats.refresh(); usage.refresh(); } };
}

module.exports = { activate, projects, sessionInfo };
