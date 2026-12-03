'use strict';
const { t: _t } = require('./i18n');
// Herramientas de Odoo de Agent Viewer. Solo se activan si el workspace tiene módulos de Odoo.
// Este archivo las conecta entre sí y con el visor animado:
//   - avisos del revisor en el panel Problems (al abrir/guardar y cuando Claude edita un archivo)
//   - ejecutor de tests/actualizaciones (odoo-runner.js), ayudante OCA (odoo-oca.js), mapa (odoo-map.js)
//   - conexión de Claude con tu Odoo (servidor MCP del plugin odoo-kit)
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const U = require('./odoo-util');

const MARKETPLACE = 'Vini-cio/claude-agent-viewer';
const PLUGIN = 'odoo-kit@odoo-claude-tools';
const SKIP_DIRS = new Set(['static', 'migrations', 'upgrades', 'node_modules', '__pycache__', 'i18n', 'i18n_extra', '.git']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

let diag = null, checker = null, viewerApi = null, isOdoo = false, map = null, context = null, dbs = null, server = null, schema = null;
const tracked = new Map();  // tool_use_id de una edición de Claude → archivo
let queue = Promise.resolve();

const hub = { viewer: msg => { if (viewerApi) viewerApi.post(msg); } };
const isTarget = f => /\.(py|xml)$/.test(f) || path.basename(f) === 'ir.model.access.csv';

async function activate(ctx, viewer) {
  context = ctx; viewerApi = viewer;
  // estos comandos existen siempre (para que no fallen si se invocan); en el menú solo se ven en proyectos Odoo
  context.subscriptions.push(
    vscode.commands.registerCommand('odooKit.installClaudePlugin', installClaudePlugin),
    vscode.commands.registerCommand('odooKit.connect', connect),
    vscode.commands.registerCommand('odooKit.checkModule', checkModule),
    vscode.commands.registerCommand('odooKit.databases', () => isOdoo ? viewerApi.showDatabases() : vscode.window.showWarningMessage(_t('Odoo: este workspace no tiene módulos de Odoo.'))),
  );
  // si se recarga la ventana con el mapa abierto, VS Code lo devuelve aquí para redibujarlo
  let restoreMap = null;
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('odooKitMap', {
    async deserializeWebviewPanel(p) { if (map) map.restore(p); else restoreMap = p; },
  }));
  const restoreSchema = [];
  context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('odooKitSchema', {
    async deserializeWebviewPanel(p, state) { if (schema) schema.restore(p, state); else restoreSchema.push([p, state]); },
  }));
  context.subscriptions.push(vscode.commands.registerCommand('odooKit.schema', viewDatabase));
  const found = await vscode.workspace.findFiles('**/__manifest__.py', '{**/node_modules/**,**/.git/**}', 1);
  if (!found.length) { if (restoreMap) restoreMap.dispose(); restoreSchema.forEach(([p]) => p.dispose()); return; }
  isOdoo = true;
  vscode.commands.executeCommand('setContext', 'claudeAgentViewer.odoo', true);
  checker = U.scriptPath(context, 'check_odoo.py');
  diag = vscode.languages.createDiagnosticCollection('odoo-kit');
  context.subscriptions.push(
    diag,
    vscode.workspace.onDidSaveTextDocument(checkDocument),
    vscode.workspace.onDidOpenTextDocument(checkDocument),
    vscode.workspace.onDidCloseTextDocument(doc => diag.delete(doc.uri)),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('odooKit.checkOnSave') && !U.cfg().get('checkOnSave')) diag.clear(); }),
  );
  vscode.workspace.textDocuments.forEach(checkDocument);
  require('./odoo-fixes').activate(context);
  require('./odoo-runner').activate(context, hub);
  require('./odoo-oca').activate(context, hub);
  map = require('./odoo-map').activate(context, () => server);
  dbs = require('./odoo-db').activate(context, hub);
  server = require('./odoo-server').activate(context, hub);
  schema = require('./odoo-schema').activate(context, () => server, () => require('./odoo-db').serverUrl());
  if (restoreMap) map.restore(restoreMap);
  restoreSchema.forEach(([p, s]) => schema.restore(p, s));
  hub.viewer({ type: 'odooMode', on: true });
}

// ---------- Revisión de archivos ----------
function runChecker(file) {
  return new Promise(resolve => {
    const python = U.cfg().get('pythonPath') || 'python3';
    cp.execFile(python, [checker, '--json', file], { timeout: 60000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ODOO_KIT_LANG: require('./i18n').current() } }, (err, stdout) => {
      if (err && !stdout) {
        if (err.code === 'ENOENT') vscode.window.showWarningMessage(_t`Odoo: no encontré "${python}". Configura odooKit.pythonPath.`);
        return resolve([]);
      }
      try { resolve(JSON.parse(stdout || '[]')); } catch (_) { resolve([]); }
    });
  });
}

function toDiagnostic(p, doc) {
  const line = Math.max(0, (p.line || 1) - 1);
  let range;
  if (doc && line < doc.lineCount) {
    const l = doc.lineAt(line);
    range = new vscode.Range(line, l.firstNonWhitespaceCharacterIndex, line, l.range.end.character);
  } else range = new vscode.Range(line, 0, line, 200);
  const severe = /^(Error de sintaxis|XML mal formado|.*no está importado|.*no existe|.*no está en 'data'|La carpeta)/.test(p.message);
  const d = new vscode.Diagnostic(range, p.message, severe ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
  d.source = 'odoo-kit';
  return d;
}

async function checkDocument(doc) {
  if (!checker || doc.uri.scheme !== 'file' || !isTarget(doc.fileName) || !U.cfg().get('checkOnSave', true)) return;
  if (!U.moduleRoot(doc.fileName)) return;
  const problems = await runChecker(doc.fileName);
  diag.set(doc.uri, problems.map(p => toDiagnostic(p, doc)));
}

function moduleFiles(root) {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); }
      else if (isTarget(e.name)) out.push(path.join(dir, e.name));
    }
  })(root);
  return out;
}

async function checkModule(uri) {
  if (!checker) return vscode.window.showWarningMessage(_t('Odoo: este workspace no tiene módulos de Odoo.'));
  let root = (uri && uri.fsPath && U.moduleRoot(uri.fsPath)) || (vscode.window.activeTextEditor && U.moduleRoot(vscode.window.activeTextEditor.document.fileName));
  if (!root) { const picked = await U.pickModules(_t('Revisar módulo de Odoo'), false); root = picked && picked[0].path; }
  if (!root) return;
  const files = moduleFiles(root);
  let total = 0, withProblems = 0;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: _t`Odoo: revisando ${path.basename(root)}`, cancellable: true },
    async (progress, token) => {
      for (let i = 0; i < files.length && !token.isCancellationRequested; i++) {
        progress.report({ message: path.relative(root, files[i]), increment: 100 / files.length });
        const doc = vscode.workspace.textDocuments.find(d => d.uri.fsPath === files[i]);
        const problems = await runChecker(files[i]);
        diag.set(vscode.Uri.file(files[i]), problems.map(p => toDiagnostic(p, doc)));
        total += problems.length; if (problems.length) withProblems++;
      }
    });
  hub.viewer({ type: 'odooNote', icon: total ? '🟠' : '🟢', text: _t`Revisión de ${path.basename(root)}: ${total} aviso(s) en ${files.length} archivos` });
  if (total) {
    vscode.commands.executeCommand('workbench.actions.view.problems');
    vscode.window.showWarningMessage(_t`Odoo: ${total} aviso(s) en ${withProblems} de ${files.length} archivos de ${path.basename(root)}.`);
  } else vscode.window.showInformationMessage(_t`Odoo: ${path.basename(root)} sin avisos (${files.length} archivos revisados).`);
}

// ---------- Integración con el visor: lo que Claude edita en módulos de Odoo ----------
function onEvents(events) {
  if (!isOdoo) return;
  for (const ev of events) {
    const content = ev.message && Array.isArray(ev.message.content) ? ev.message.content : [];
    if (ev.type === 'assistant') {
      for (const b of content) {
        if (b.type !== 'tool_use' || !EDIT_TOOLS.has(b.name)) continue;
        const file = b.input && (b.input.file_path || b.input.notebook_path);
        const root = file && U.moduleRoot(file);
        if (!root) continue;
        const category = U.categoryOf(file, root), cat = U.CATEGORIES[category];
        tracked.set(b.id, file);
        hub.viewer({ type: 'odooTouch', id: b.id, file, module: path.basename(root), category, icon: cat.icon, label: _t(cat.label), update: cat.update });
      }
    }
    if (ev.type === 'user') {
      for (const b of content) {
        if (b.type !== 'tool_result' || !tracked.has(b.tool_use_id)) continue;
        const file = tracked.get(b.tool_use_id), id = b.tool_use_id;
        tracked.delete(id);
        if (!checker || !isTarget(file) || !U.exists(file)) continue;
        queue = queue.then(async () => {
          const problems = await runChecker(file);
          const doc = vscode.workspace.textDocuments.find(d => d.uri.fsPath === file);
          diag.set(vscode.Uri.file(file), problems.map(p => toDiagnostic(p, doc)));
          hub.viewer({ type: 'odooCheck', id, file, problems });
        });
      }
    }
  }
}

// Mensajes que manda el visor (botones dentro de la escena)
function onViewerMessage(m) {
  if (m.cmd === 'odooRun' && ['update', 'install', 'test'].includes(m.action)) vscode.commands.executeCommand('odooKit.' + m.action, m.modules);
  if (m.cmd === 'odooSend') U.sendToClaude(m.text, m.what || _t('el pedido'));
  if (m.cmd === 'odooMap' && map) map.open(m.model);
  if (m.cmd === 'odooCommand' && /^odooKit\.\w+$/.test(m.command)) vscode.commands.executeCommand(m.command);
  if (m.cmd === 'odooDbList' && dbs) dbs.refresh();
  if (m.cmd === 'odooDbAction' && m.action === 'view') { if (schema) schema.open(m.name); }
  else if (m.cmd === 'odooDbAction' && dbs) dbs.action(m, connect);
  if (m.cmd === 'odooDb' && dbs) dbs.action(m.action, m.name);
  if (m.cmd === 'odooServer' && server) server.run(m.action);
}

// 👁 Ver base: elige una de las del servidor (o la conectada / la del .conf si el servidor no deja listarlas)
async function viewDatabase(name) {
  if (!isOdoo || !schema) return vscode.window.showWarningMessage(_t('Odoo: este workspace no tiene módulos de Odoo.'));
  if (typeof name === 'string' && name) return schema.open(name);
  const info = dbs ? await dbs.list() : { dbs: [] };
  const names = [...new Set([...(info.dbs || []), info.connected, info.confDb, info.test].filter(Boolean))];
  const pick = names.length === 1 ? names[0] : await vscode.window.showQuickPick(names.length ? names : [], { title: _t('Ver la base de datos'), placeHolder: names.length ? _t('Elige la base') : _t('No encontré bases: escribe el nombre') })
    || (!names.length && await vscode.window.showInputBox({ title: _t('Ver la base de datos'), prompt: _t('Nombre de la base') }));
  if (pick) schema.open(pick);
}

// el usuario cambió el idioma: se vuelven a dibujar el mapa y las bases abiertas
function languageChanged() {
  if (map && map.render) map.render();
  if (schema && schema.render) schema.render();
  if (server) server.publish();
}

function viewerReady() { if (isOdoo) hub.viewer({ type: 'odooMode', on: true }); if (server) server.publish(); }

// ---------- Conectar Claude con tu Odoo (servidor MCP del plugin) ----------
async function connect(presetDb) {
  if (typeof presetDb !== 'string') presetDb = null;
  const ws = U.workspaceRoot();
  if (!ws) return;
  const conf = U.odooConfig();
  const file = path.join(os.homedir(), '.config', 'odoo-kit', 'connections.json');
  let all = {}; try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* primera vez */ }
  const prev = all[ws] || {};
  const ask = (title, value, extra = {}) => vscode.window.showInputBox({ title: _t`Conectar Claude con Odoo · ${title}`, value, ignoreFocusOut: true, ...extra });
  const url = await ask(_t('URL del servidor'), prev.url || require('./odoo-db').serverUrl()); if (!url) return;
  const db = presetDb || await ask(_t('Base de datos (de PRUEBAS)'), prev.db || context.workspaceState.get('odooKit.db') || (conf && conf.dbName) || ''); if (!db) return;
  const login = await ask(_t('Usuario'), prev.login || 'admin'); if (!login) return;
  const password = await ask(_t('Contraseña o API key'), prev.password || '', {
    password: true, prompt: _t('Mejor una API key de un usuario de pruebas. Se guarda solo en tu equipo (~/.config/odoo-kit/connections.json, permisos 600) y Claude solo podrá LEER.'),
  });
  if (password === undefined) return;
  const logfile = conf && conf.logfile ? path.resolve(path.dirname(conf.file), conf.logfile) : '';
  all[ws] = { url, db, login, password, logfile };
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  const mcp = U.scriptPath(context, 'odoo_mcp.py');
  cp.execFile('python3', [mcp, '--check'], { env: { ...process.env, CLAUDE_PROJECT_DIR: ws }, timeout: 30000 }, (err, stdout) => {
    let r = {}; try { r = JSON.parse(stdout); } catch (_) { r = { ok: false, error: (err && err.message) || _t('sin respuesta') }; }
    if (r.ok) {
      hub.viewer({ type: 'odooNote', icon: '🔌', text: _t`Claude conectado a Odoo ${r.server_version} (${db}): ${r.models} modelos` });
      if (dbs) dbs.refresh();
      vscode.window.showInformationMessage(_t`Conectado a Odoo ${r.server_version} (${db}, ${r.models} modelos). Claude tendrá las herramientas odoo_* en su próxima sesión, si tiene el plugin odoo-kit.`, _t('Instalar/actualizar plugin'))
        .then(c => c && installClaudePlugin());
    } else vscode.window.showErrorMessage(_t`No pude conectar con Odoo: ${r.error}. ¿Está corriendo el servidor en ${url}?`);
  });
}

// ---------- Instalar el plugin en Claude Code ----------
function claudeBinary() {
  try {
    const found = cp.execSync(process.platform === 'win32' ? 'where claude' : 'command -v claude', { encoding: 'utf8', shell: process.platform === 'win32' ? undefined : '/bin/sh' }).trim().split(/\r?\n/)[0];
    if (found) return found;
  } catch (_) { /* no está en el PATH */ }
  const ext = vscode.extensions.getExtension('anthropic.claude-code');
  if (ext) {
    const bin = path.join(ext.extensionPath, 'resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

async function installClaudePlugin() {
  const bin = claudeBinary();
  if (!bin) return vscode.window.showErrorMessage(_t('Odoo: no encontré Claude Code. Instala la extensión de Claude Code o el CLI `claude`.'));
  const q = s => `"${s}"`;
  const term = vscode.window.createTerminal({ name: _t('Odoo: plugin de Claude') });
  term.show();
  term.sendText(`${q(bin)} plugin marketplace add ${MARKETPLACE} ; ${q(bin)} plugin install ${PLUGIN} ; ${q(bin)} plugin marketplace update odoo-claude-tools`);
  vscode.window.showInformationMessage(_t('Odoo: instalando el plugin en Claude Code. Cuando termine, abre una sesión nueva de Claude.'));
}

module.exports = { activate, onEvents, onViewerMessage, viewerReady, claudeBinary, languageChanged };
