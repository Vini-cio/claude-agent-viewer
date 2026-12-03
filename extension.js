'use strict';
const i18n = require('./i18n');
const { t: _t } = i18n;
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SessionWatcher, projectDirFor, listSessions, describeSession, readConversation } = require('./watcher');
const odoo = require('./odoo');  // herramientas de Odoo (solo en workspaces con módulos de Odoo)

let panel = null;     // la pestaña del visor
let watcher = null;   // sesión que se está escuchando
let pinned = false;   // true si el usuario eligió una sesión a mano (no seguir la más reciente)
let followTimer = null;
let pendingSession = null;  // sesión a mostrar cuando el visor termine de cargar
let claude = null;          // panel "Claude": chats, agentes, consumo, hablar con Claude
let turnsApi = null;        // ver / deshacer los cambios de un turno (claude-turns.js)

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('claudeAgentViewer.open', () => open(context)),
    vscode.commands.registerCommand('claudeAgentViewer.pickSession', () => pickSession(context)),
    vscode.commands.registerCommand('claudeAgentViewer.guide', () => openGuide(context)),
    vscode.commands.registerCommand('claudeAgentViewer.claudePanel', () => vscode.commands.executeCommand('workbench.view.extension.agentViewerClaude')),
  );
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  item.text = '$(type-hierarchy) ' + _t('Agentes');
  item.tooltip = _t('Abrir Agent Viewer');
  item.command = 'claudeAgentViewer.open';
  item.show();
  context.subscriptions.push(item, { dispose: stopWatching });
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
    if (claude && (e.affectsConfiguration('agentViewer.mode') || e.affectsConfiguration('agentViewer.askPermissionMode'))) post({ type: 'mode', mode: claude.currentMode() });
    // idioma: se vuelven a dibujar el visor, el mapa, las bases y los paneles con el idioma nuevo
    if (e.affectsConfiguration('agentViewer.language')) {
      i18n.resolve();
      item.text = '$(type-hierarchy) ' + _t('Agentes'); item.tooltip = _t('Abrir Agent Viewer');
      if (panel) { if (watcher) { pendingSession = watcher.file; } panel.webview.html = html(context, panel.webview); }
      if (claude) claude.refresh();
      odoo.languageChanged();
    }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('agentViewer.language', pickLanguage));
  // Al recargar la ventana, VS Code nos devuelve la pestaña del visor para que la volvamos a dibujar
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('claudeAgentViewer', {
    async deserializeWebviewPanel(restored, state) {
      if (panel) { restored.dispose(); return; }
      if (state && state.session && fs.existsSync(state.session) && state.pinned) { pinned = true; pendingSession = state.session; }
      setupPanel(context, restored);
    },
  }));
  odoo.activate(context, { post, showDatabases: () => showDatabases(context) }).catch(err => console.error('[claude-agent-viewer] odoo', err));
  turnsApi = require('./claude-turns').activate(context);
  claude = require('./claude-hub').activate(context, {
    post, openSession: file => openSession(context, file),
    visible: () => !!(panel && panel.visible), reveal: () => open(context), onDeleted,
  }, odoo.claudeBinary);
}

let pendingDbs = false;  // abrir el panel 🗄️ Bases cuando el visor termine de cargar
function showDatabases(context) {
  if (panel) { panel.reveal(vscode.ViewColumn.Beside); post({ type: 'openDbs' }); }
  else { pendingDbs = true; open(context); }
}

// Se eliminaron chats: si era el que se está viendo, salta al más reciente
function onDeleted(files) {
  if (watcher && files.includes(watcher.file)) {
    pinned = false;
    const latest = listSessions(projectDir())[0];
    if (latest) watch(latest.file);
    else { stopWatching(false); post({ type: 'session', file: null, title: 'Chats', pinned: false }); }
  }
  post({ type: 'chatsChanged' });
}

function deactivate() { stopWatching(); }

const workspaceFolder = () => (vscode.workspace.workspaceFolders || [])[0]?.uri.fsPath;
const projectDir = () => projectDirFor(workspaceFolder());   // null → todas las carpetas de proyectos

function open(context) {
  if (panel) { panel.reveal(vscode.ViewColumn.Beside); return; }
  setupPanel(context, vscode.window.createWebviewPanel('claudeAgentViewer', _t('Agentes'), vscode.ViewColumn.Beside,
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }));
}

// Prepara una pestaña del visor (nueva o restaurada tras recargar la ventana)
function setupPanel(context, p) {
  panel = p;
  panel.webview.options = { enableScripts: true, localResourceRoots: [] };
  panel.iconPath = new vscode.ThemeIcon('type-hierarchy');
  panel.webview.html = html(context, panel.webview);
  panel.onDidDispose(() => { panel = null; stopWatching(); }, null, context.subscriptions);
  panel.webview.onDidReceiveMessage(m => onMessage(context, m), null, context.subscriptions);
}

// 🌐 Idioma: Español / English (ajuste agentViewer.language)
async function pickLanguage() {
  const cur = vscode.workspace.getConfiguration('agentViewer').get('language') || 'auto';
  const items = [
    { label: _t('Español'), description: cur === 'es' ? '✓' : '', v: 'es' },
    { label: 'English', description: cur === 'en' ? '✓' : '', v: 'en' },
    { label: _t('Automático (idioma de VS Code)'), description: cur === 'auto' ? '✓' : '', v: 'auto' },
  ];
  const it = await vscode.window.showQuickPick(items, { title: '🌐 Idioma / Language' });
  if (it) await vscode.workspace.getConfiguration('agentViewer').update('language', it.v, vscode.ConfigurationTarget.Global);
}

function openGuide(context) {
  const f = ['README.md', 'readme.md'].map(n => path.join(context.extensionPath, n)).find(p => fs.existsSync(p));
  if (f) vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(f));
}

function openSession(context, file) {
  pinned = true;
  if (panel) { panel.reveal(vscode.ViewColumn.Beside); watch(file); }
  else { pendingSession = file; open(context); }
}

function html(context, webview) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const csp = `default-src 'none'; style-src 'unsafe-inline' ${webview.cspSource}; `
            + `script-src 'nonce-${nonce}'; img-src data: blob:;`;
  return fs.readFileSync(path.join(context.extensionPath, 'index.html'), 'utf8')
    .replace('/*__I18N__*/', () => i18n.webPrelude())
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`)
    .replace('<script>', `<script nonce="${nonce}">`);
}

async function onMessage(context, m) {
  if (m.cmd === 'ready') {
    const latest = listSessions(projectDir())[0];
    if (pendingSession) { watch(pendingSession); pendingSession = null; }
    else if (latest) watch(latest.file);
    else if (!claude.hasClaudeExtension() && !odoo.claudeBinary()) post({ type: 'status', text: _t('Para ver a tus agentes necesitas Claude Code. Instálalo, inicia sesión y escríbele: aquí aparecerá al momento.'),
      actions: [{ label: _t('⬇️ Instalar Claude Code'), cmd: 'installClaude' }] });
    else post({ type: 'status', text: _t('Todavía no hay chats de Claude en este proyecto. Abre uno y escríbele: aquí aparecerá cada agente como un robot.'),
      actions: [{ label: _t('💬 Nuevo chat de Claude'), cmd: 'newChat' }] });
    startFollowing();
    odoo.viewerReady();
    post({ type: 'mode', mode: claude.currentMode() });
    post({ type: 'askState', running: claude.isAsking(), quiet: true });
    for (const req of claude.pendingApprovals()) post({ type: 'approval', req });
    if (pendingDbs) { pendingDbs = false; post({ type: 'openDbs' }); }
  }
  if (m.cmd === 'stopAsk') claude.stopAsk();
  if (m.cmd === 'language') pickLanguage();
  if ((m.cmd === 'turnShow' || m.cmd === 'turnUndo') && watcher && typeof m.ts === 'number') {
    const title = String(m.title || '').slice(0, 200);
    if (m.cmd === 'turnShow') turnsApi.show(watcher.file, m.ts, title);
    else { let recent = false; try { recent = Date.now() - fs.statSync(watcher.file).mtimeMs < 8000; } catch (_) { /* nada */ } turnsApi.undo(watcher.file, m.ts, title, claude.isAsking() || recent); }
  }
  if (m.cmd === 'copy' && typeof m.text === 'string') { await vscode.env.clipboard.writeText(m.text); vscode.window.setStatusBarMessage(_t('$(check) Copiado al portapapeles'), 2000); }
  if (m.cmd === 'approve') claude.respond(m);
  if (m.cmd === 'setMode') claude.setMode(m.mode);
  if (m.cmd === 'listChats') post({ type: 'chats', ...claude.chatList(m.dir), viewing: watcher && watcher.file });
  if (m.cmd === 'openChat' && m.file) openSession(context, m.file);
  if (m.cmd === 'followLatest') { pinned = false; const latest = listSessions(projectDir())[0]; if (latest) watch(latest.file); }
  if (m.cmd === 'resumeChat' && m.file) claude.resumeFile(m.file, m.cwd);
  if (m.cmd === 'deleteChats' && Array.isArray(m.files)) await claude.deleteChats(m.files);
  if (m.cmd === 'attachPaths' && Array.isArray(m.paths)) post({ type: 'attachments', items: claude.describeAttachments(m.paths) });
  if (m.cmd === 'pickAttach') post({ type: 'attachments', items: await claude.pickAttachments() });
  if (m.cmd && m.cmd.startsWith('odoo')) odoo.onViewerMessage(m);
  if (m.cmd === 'pick') pickSession(context);
  if (m.cmd === 'newChat') claude.newChat();
  if (m.cmd === 'claudePanel') vscode.commands.executeCommand('workbench.view.extension.agentViewerClaude');
  if (m.cmd === 'guide') openGuide(context);
  if (m.cmd === 'installClaude') claude.installClaude();
  if (m.cmd === 'askClaude' && (m.text || (m.attachments || []).length))
    m.mode === 'here' ? claude.askHere({ text: m.text, attachments: m.attachments }, watcher && watcher.file, { fork: !!m.fork }) : claude.askInChat(m.text);
  if (m.cmd === 'sendToClaudeCode') claude.sendToClaudeCode(m.text);
  if (m.cmd === 'openFile' && m.path) {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(m.path));
      const line = Math.max(0, (m.line || 1) - 1), pos = new vscode.Position(line, 0);
      await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: true, selection: new vscode.Range(pos, pos) });
    } catch (err) { vscode.window.showWarningMessage(_t('No pude abrir ') + m.path + ': ' + err.message); }
  }
  if (m.cmd === 'save') {
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(workspaceFolder() || require('os').homedir(), m.name)),
      filters: { 'Ejecución de Claude': ['jsonl'] },
    });
    if (uri) fs.writeFileSync(uri.fsPath, m.content);
  }
  if (m.cmd === 'open') {
    const [uri] = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Ejecución de Claude': ['jsonl', 'json', 'txt'] } }) || [];
    if (uri) post({ type: 'loadFile', name: path.basename(uri.fsPath), text: fs.readFileSync(uri.fsPath, 'utf8') });
  }
}

function post(msg) { if (panel) panel.webview.postMessage(msg); }

function watch(file) {
  stopWatching(false);
  post({ type: 'session', file, title: chatName(file), pinned });
  lastTitle = chatName(file); titleTick = 0; sendCost(file, true);
  watcher = new SessionWatcher(file, (events, initial) => { post({ type: 'batch', events, initial }); odoo.onEvents(events); });
  post({ type: 'history', items: readConversation(file) });  // conversación completa para la ventana 💬
  lastOwner = ''; checkOwner();
}

// Nombre del chat para el botón: el título que le pone Claude o, mientras no exista, el inicio de tu primer mensaje
function chatName(file) {
  const { title, prompt } = describeSession(file);
  if (title) return title;
  const p = String(prompt || '').replace(/\s+/g, ' ').trim();
  return p ? (p.length > 40 ? p.slice(0, 40) + '…' : p) : path.basename(file, '.jsonl').slice(0, 8);
}
let lastTitle = '', titleTick = 0, lastCost = null;
// coste y uso por modelo del chat (lo anota Claude Code en el transcript), para la vista 📊 Consumo
function sendCost(file, force) {
  const info = require('./claude-hub').sessionInfo(file);
  if (!info) return;
  if (!force && info.cost === lastCost) return;
  lastCost = info.cost; post({ type: 'sessionCost', cost: info.cost, models: info.models || {} });
}

// Avisa al visor si el chat que muestra está abierto en Claude Code (panel de VS Code o terminal)
let ownerTimer = null, lastOwner = '';
function checkOwner() {
  if (!panel || !claude) return;
  if (watcher && watcher.file && ++titleTick % 5 === 0) {  // el título lo pone Claude al rato: se revisa cada 10 s
    const t = chatName(watcher.file);
    if (t !== lastTitle) { lastTitle = t; post({ type: 'sessionTitle', title: t }); }
    sendCost(watcher.file);
  }
  const id = watcher && watcher.file ? path.basename(watcher.file, '.jsonl') : null;
  const owner = id && !claude.isAsking() ? claude.liveOwner(id) : null;
  const key = JSON.stringify(owner);
  if (key !== lastOwner) { lastOwner = key; post({ type: 'sessionOwner', owner }); }
}

function stopWatching(all = true) {
  if (watcher) { watcher.dispose(); watcher = null; }
  if (all && followTimer) { clearInterval(followTimer); followTimer = null; }
  if (all && ownerTimer) { clearInterval(ownerTimer); ownerTimer = null; }
}

// Si no hay sesión fijada, salta a la sesión que se modificó más recientemente
function startFollowing() {
  if (!ownerTimer) ownerTimer = setInterval(checkOwner, 2000);
  if (followTimer) return;
  followTimer = setInterval(() => {
    if (pinned || !panel) return;
    const latest = listSessions(projectDir())[0];
    if (!latest || (watcher && latest.file === watcher.file)) return;
    let cur = 0; try { cur = watcher ? fs.statSync(watcher.file).mtimeMs : 0; } catch (_) { /* borrada */ }
    if (latest.mtime > cur + 2000) watch(latest.file);
  }, 2000);
}

async function pickSession(context) {
  const sessions = listSessions(projectDir()).slice(0, 30);
  const items = [{ label: _t('$(sync) Seguir siempre la sesión más reciente'), file: null }].concat(sessions.map(s => {
    const d = describeSession(s.file);
    return {
      label: d.title || (d.prompt || '').slice(0, 60) || path.basename(s.file),
      description: new Date(s.mtime).toLocaleString(),
      detail: d.prompt ? d.prompt.replace(/\s+/g, ' ').slice(0, 120) : undefined,
      file: s.file,
    };
  }));
  const pick = await vscode.window.showQuickPick(items, { placeHolder: _t('Sesión de Claude Code a visualizar'), matchOnDetail: true });
  if (!pick) return;
  if (!panel) open(context);
  pinned = !!pick.file;
  const target = pick.file || (listSessions(projectDir())[0] || {}).file;
  if (target) watch(target);
}

module.exports = { activate, deactivate };
