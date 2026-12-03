'use strict';
const { t: _t } = require('./i18n');
// Utilidades compartidas por las herramientas de Odoo de la extensión.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const cfg = () => vscode.workspace.getConfiguration('odooKit');
const exists = p => { try { fs.accessSync(p); return true; } catch (_) { return false; } };

function workspaceRoot() {
  const f = (vscode.workspace.workspaceFolders || [])[0];
  return f ? f.uri.fsPath : null;
}

function moduleRoot(file) {
  if (!file) return null;
  let dir = exists(file) && fs.statSync(file).isDirectory() ? file : path.dirname(file);
  for (let i = 0; i < 8; i++) {
    if (exists(path.join(dir, '__manifest__.py'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

// Carpeta del código fuente de Odoo (la que tiene odoo-bin)
function odooSource() {
  const ws = workspaceRoot();
  const setting = cfg().get('odooBin');
  if (setting) return path.dirname(setting);
  if (!ws) return null;
  for (const rel of ['.', 'odoo', 'odoo-src', 'src/odoo']) {
    if (exists(path.join(ws, rel, 'odoo-bin'))) return fs.realpathSync(path.join(ws, rel));
  }
  return null;
}

function odooPython() {
  const set = cfg().get('odooPython');
  if (set) return set;
  const ws = workspaceRoot(), src = odooSource();
  for (const base of [ws, src && path.dirname(src)].filter(Boolean)) {
    for (const rel of ['venv/bin/python', '.venv/bin/python', 'env/bin/python']) {
      if (exists(path.join(base, rel))) return path.join(base, rel);
    }
  }
  return 'python3';
}

// .conf de Odoo: ruta y opciones útiles (sin contraseñas)
function odooConfig() {
  const ws = workspaceRoot();
  const set = cfg().get('odooConfig');
  const candidates = set ? [set] : (ws ? fs.readdirSync(ws).filter(n => n.endsWith('.conf') || n === '.odoorc').map(n => path.join(ws, n)) : []);
  for (const file of candidates) {
    let text; try { text = fs.readFileSync(file, 'utf8'); } catch (_) { continue; }
    if (!/^\s*\[options\]/m.test(text)) continue;
    const get = k => { const m = text.match(new RegExp('^\\s*' + k + '\\s*=\\s*(.*)$', 'm')); return m ? m[1].trim() : ''; };
    return { file, addonsPath: get('addons_path').split(',').map(s => s.trim()).filter(Boolean), httpPort: get('http_port') || get('xmlrpc_port') || '8069',
             dbName: get('db_name'), logfile: get('logfile') };
  }
  return null;
}

// Módulos del workspace: [{name, path, custom}] (custom = fuera del código fuente de Odoo)
async function workspaceModules() {
  const src = odooSource();
  const uris = await vscode.workspace.findFiles('**/__manifest__.py', '{**/node_modules/**,**/.git/**,**/venv/**,**/.venv/**,**/static/**}', 5000);
  const out = [];
  for (const u of uris) {
    const dir = path.dirname(u.fsPath);
    let real = dir; try { real = fs.realpathSync(dir); } catch (_) { /* nada */ }
    out.push({ name: path.basename(dir), path: dir, custom: !(src && real.startsWith(src + path.sep)), enterprise: /[\\/]enterprise[\\/]/.test(dir) });
  }
  return out.sort((a, b) => (b.custom - a.custom) || (a.enterprise - b.enterprise) || a.name.localeCompare(b.name));
}

// Módulo(s) a usar: el del archivo abierto o los que elija el usuario
async function pickModules(title, many = true) {
  const active = vscode.window.activeTextEditor && moduleRoot(vscode.window.activeTextEditor.document.fileName);
  const mods = (await workspaceModules()).filter(m => m.custom || m.enterprise);
  const items = mods.map(m => ({ label: m.name, description: m.enterprise ? 'enterprise' : vscode.workspace.asRelativePath(path.dirname(m.path)),
                                 picked: active && m.path === active, mod: m }));
  if (active) items.sort((a, b) => b.picked - a.picked);
  const pick = await vscode.window.showQuickPick(items, { title, canPickMany: many, placeHolder: _t('Elige el módulo') + (many ? _t(' (o varios)') : ''), matchOnDescription: true });
  if (!pick) return null;
  const list = Array.isArray(pick) ? pick : [pick];
  return list.length ? list.map(i => i.mod) : null;
}

// Categoría de un archivo dentro de un módulo de Odoo (para el visor y los resúmenes)
const CATEGORIES = {
  manifest: { icon: '📦', label: 'manifest', update: true },
  security: { icon: '🛡️', label: 'seguridad', update: true },
  views: { icon: '🖼️', label: 'vistas', update: true },
  models: { icon: '🧩', label: 'modelos', update: true },
  wizard: { icon: '🪄', label: 'asistentes', update: true },
  data: { icon: '📊', label: 'datos', update: true },
  report: { icon: '🧾', label: 'informes', update: true },
  migration: { icon: '🔁', label: 'migración', update: true },
  controllers: { icon: '🌐', label: 'controladores', update: false },
  tests: { icon: '🧪', label: 'tests', update: false },
  frontend: { icon: '🎨', label: 'frontend', update: true },
  i18n: { icon: '🌍', label: 'traducciones', update: true },
  readme: { icon: '📝', label: 'documentación', update: false },
  other: { icon: '📄', label: 'otros', update: false },
};
function categoryOf(file, root) {
  const rel = path.relative(root, file).split(path.sep), name = path.basename(file), top = rel[0];
  if (name === '__manifest__.py') return 'manifest';
  if (top === 'security' || name === 'ir.model.access.csv' || /security|_rules?\.xml$/.test(name)) return 'security';
  if (top === 'migrations' || top === 'upgrades') return 'migration';
  if (top === 'tests') return 'tests';
  if (top === 'static') return 'frontend';
  if (top === 'i18n' || top === 'i18n_extra') return 'i18n';
  if (top === 'readme' || /^README/.test(name)) return 'readme';
  if (top === 'controllers') return 'controllers';
  if (top === 'wizard' || top === 'wizards') return 'wizard';
  if (top === 'report' || top === 'reports') return 'report';
  if (top === 'views' || /_views?\.xml$|_templates?\.xml$|_menus?\.xml$/.test(name)) return 'views';
  if (top === 'data' || top === 'demo') return 'data';
  if (top === 'models' || name.endsWith('.py')) return 'models';
  return 'other';
}

function scriptPath(context, name) {
  return path.join(context.extensionPath, 'plugins', 'odoo-kit', name.endsWith('odoo_mcp.py') ? 'mcp' : 'scripts', name);
}

// "Enviar a Claude": deja el pedido en el portapapeles y abre el chat de Claude Code
async function sendToClaude(text, what = _t('el error')) {
  await vscode.env.clipboard.writeText(text);
  for (const cmd of ['claude-vscode.focus', 'claude-vscode.sidebar.open', 'claude-vscode.editor.openLast']) {
    try { await vscode.commands.executeCommand(cmd); break; } catch (_) { /* siguiente */ }
  }
  vscode.window.showInformationMessage(_t`Copié ${what} como pedido para Claude: pégalo en el chat con ${process.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+V.`);
}

module.exports = { cfg, exists, workspaceRoot, moduleRoot, odooSource, odooPython, odooConfig, workspaceModules, pickModules,
                   CATEGORIES, categoryOf, scriptPath, sendToClaude };
