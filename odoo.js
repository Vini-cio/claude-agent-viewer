'use strict';
// Herramientas de Odoo de Claude Agent Viewer. Solo se activan si el workspace tiene módulos de Odoo.
// Muestran en VS Code los mismos avisos que el plugin odoo-kit le da a Claude, y permiten
// instalar ese plugin en Claude Code con un clic.
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const MARKETPLACE = 'Vini-cio/claude-agent-viewer';
const PLUGIN = 'odoo-kit@odoo-claude-tools';
const SKIP_DIRS = new Set(['static', 'migrations', 'upgrades', 'node_modules', '__pycache__', 'i18n', 'i18n_extra', '.git']);

let diag, checker;

const cfg = () => vscode.workspace.getConfiguration('odooKit');
const isTarget = f => /\.(py|xml)$/.test(f) || path.basename(f) === 'ir.model.access.csv';

async function activate(context) {
  // los comandos se registran siempre (para que no fallen si se invocan), pero solo se muestran en proyectos Odoo
  context.subscriptions.push(
    vscode.commands.registerCommand('odooKit.checkModule', checkModule),
    vscode.commands.registerCommand('odooKit.installClaudePlugin', installClaudePlugin),
  );
  const found = await vscode.workspace.findFiles('**/__manifest__.py', '{**/node_modules/**,**/.git/**}', 1);
  if (!found.length) return;
  vscode.commands.executeCommand('setContext', 'claudeAgentViewer.odoo', true);
  checker = path.join(context.extensionPath, 'plugins', 'odoo-kit', 'scripts', 'check_odoo.py');
  diag = vscode.languages.createDiagnosticCollection('odoo-kit');
  context.subscriptions.push(
    diag,
    vscode.workspace.onDidSaveTextDocument(checkDocument),
    vscode.workspace.onDidOpenTextDocument(checkDocument),
    vscode.workspace.onDidCloseTextDocument(doc => diag.delete(doc.uri)),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('odooKit.checkOnSave') && !cfg().get('checkOnSave')) diag.clear(); }),
  );
  vscode.workspace.textDocuments.forEach(checkDocument);
}

function deactivate() {}

// ---------- Revisión ----------
function runChecker(file) {
  return new Promise(resolve => {
    const python = cfg().get('pythonPath') || 'python3';
    cp.execFile(python, [checker, '--json', file], { timeout: 60000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) {
        if (err.code === 'ENOENT') vscode.window.showWarningMessage(`Odoo Kit: no encontré "${python}". Configura odooKit.pythonPath.`);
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
  } else {
    range = new vscode.Range(line, 0, line, 200);
  }
  const severe = /^(Error de sintaxis|XML mal formado|.*no está importado|.*no existe|.*no está en 'data'|La carpeta)/.test(p.message);
  const d = new vscode.Diagnostic(range, p.message, severe ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
  d.source = 'odoo-kit';
  return d;
}

async function checkDocument(doc) {
  if (!checker || doc.uri.scheme !== 'file' || !isTarget(doc.fileName) || !cfg().get('checkOnSave', true)) return;
  if (!moduleRoot(doc.fileName)) return;
  const problems = await runChecker(doc.fileName);
  diag.set(doc.uri, problems.map(p => toDiagnostic(p, doc)));
}

function moduleRoot(file) {
  let dir = fs.existsSync(file) && fs.statSync(file).isDirectory() ? file : path.dirname(file);
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, '__manifest__.py'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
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
  if (!checker) return vscode.window.showWarningMessage('Odoo Kit: este workspace no tiene módulos de Odoo.');
  const start = (uri && uri.fsPath) || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.fileName);
  let root = start && moduleRoot(start);
  if (!root) {
    const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Revisar este módulo' });
    root = picked && moduleRoot(picked[0].fsPath);
    if (!root) return vscode.window.showWarningMessage('Odoo Kit: esa carpeta no es un módulo de Odoo (no tiene __manifest__.py).');
  }
  const files = moduleFiles(root);
  let total = 0, withProblems = 0;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Odoo Kit: revisando ${path.basename(root)}`, cancellable: true },
    async (progress, token) => {
      for (let i = 0; i < files.length && !token.isCancellationRequested; i++) {
        progress.report({ message: path.relative(root, files[i]), increment: 100 / files.length });
        const uri = vscode.Uri.file(files[i]);
        const doc = vscode.workspace.textDocuments.find(d => d.uri.fsPath === files[i]);
        const problems = await runChecker(files[i]);
        diag.set(uri, problems.map(p => toDiagnostic(p, doc)));
        total += problems.length; if (problems.length) withProblems++;
      }
    });
  if (total) {
    vscode.commands.executeCommand('workbench.actions.view.problems');
    vscode.window.showWarningMessage(`Odoo Kit: ${total} aviso(s) en ${withProblems} de ${files.length} archivos de ${path.basename(root)}.`);
  } else {
    vscode.window.showInformationMessage(`Odoo Kit: ${path.basename(root)} sin avisos (${files.length} archivos revisados).`);
  }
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
  if (!bin) {
    return vscode.window.showErrorMessage('Odoo Kit: no encontré Claude Code. Instala la extensión de Claude Code o el CLI `claude` y vuelve a intentarlo.');
  }
  const q = s => `"${s}"`;
  const term = vscode.window.createTerminal({ name: 'Odoo Kit: instalar plugin' });
  term.show();
  term.sendText(`${q(bin)} plugin marketplace add ${MARKETPLACE} ; ${q(bin)} plugin install ${PLUGIN}`);
  vscode.window.showInformationMessage('Odoo Kit: instalando el plugin en Claude Code. Cuando termine, abre una sesión nueva de Claude para que se active.');
}

module.exports = { activate, deactivate };
