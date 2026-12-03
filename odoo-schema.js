'use strict';
const { t: _t } = require('./i18n');
// 👁 Ver una base de datos de Odoo: diagrama interactivo de modelos, tablas, campos y relaciones (schema.html).
// El esquema se lee de PostgreSQL con plugins/odoo-kit/scripts/odoo_schema.py, usando el Python del entorno de Odoo
// (tiene psycopg2) y los datos db_* del .conf: no hace falta la contraseña maestra ni un usuario de Odoo.
const vscode = require('vscode');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const U = require('./odoo-util');

const NAME_RE = /^[\w.-]+$/;

// panels: base → pestaña abierta
function activate(context, getServer, serverUrl) {
  const panels = new Map();

  // Python y .conf: los del perfil del servidor (odoo-server.js) y, si no hay, los que se encuentren en el workspace
  async function profile() {
    let p = null;
    try { const s = getServer(); p = s && s.profile ? await s.profile() : null; } catch (_) { /* sin perfil */ }
    const conf = (p && p.conf) || (U.odooConfig() || {}).file || null;
    return { python: (p && p.python) || U.odooPython(), conf };
  }

  async function load(panel, db, model) {
    panel.webview.postMessage({ type: 'loading', db });
    const { python, conf } = await profile();
    const args = [U.scriptPath(context, 'odoo_schema.py'), '--db', db];
    if (conf) args.push('--conf', conf);
    cp.execFile(python, args, { timeout: 120000, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ODOO_KIT_LANG: require('./i18n').current() } }, (err, stdout, stderr) => {
      if (!panels.has(db)) return;
      let data = null; try { data = JSON.parse(stdout); } catch (_) { /* abajo */ }
      if (!data) {
        const why = err && err.code === 'ENOENT' ? _t`No encontré ${python}. Configura odooKit.odooPython con el Python de tu entorno de Odoo.`
          : ((stderr || (err && err.message) || _t('sin respuesta')).trim().split('\n').slice(-4).join('\n'));
        return panel.webview.postMessage({ type: 'error', text: why });
      }
      if (data.error) {
        const hint = data.error === 'connect' ? _t`\n\nUso los datos db_host/db_port/db_user/db_password de ${conf ? path.basename(conf) : _t('(sin .conf)')}.` : '';
        return panel.webview.postMessage({ type: 'error', title: data.error === 'connect' ? _t('No pude conectar con PostgreSQL') : _t('No pude leer la base'), text: data.message + hint });
      }
      panel.webview.postMessage({ type: 'data', data, url: serverUrl(), model });
      loadCode(panel, db, python, conf, data.installed || []);
    });
  }

  // 2 y 3: el código de los módulos instalados (mismo addons_path que Odoo) para saltar a él y compararlo con la base
  function loadCode(panel, db, python, conf, installed) {
    const ws = U.workspaceRoot(); if (!ws || !installed.length) return;
    const args = [U.scriptPath(context, 'odoo_map.py'), ws, '--scan', installed.join(',')];
    if (conf) args.push('--conf', conf);
    cp.execFile(python, args, { timeout: 180000, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ODOO_KIT_LANG: require('./i18n').current() } }, (err, stdout) => {
      if (panels.get(db) !== panel) return;
      let code = null; try { code = JSON.parse(stdout); } catch (_) { /* sin código */ }
      if (!code) return panel.webview.postMessage({ type: 'code', error: _t('No pude analizar el código de los módulos.') });
      const slim = {};
      for (const [model, entries] of Object.entries(code.models)) slim[model] = entries.map(e => ({ module: e.module, kind: e.kind, file: e.file, line: e.line, cls: e.cls,
        fields: e.fields, methods: (e.methods || []).length, mixins: e.mixins, inherits: e.inherits }));
      panel.webview.postMessage({ type: 'code', models: slim, scanned: code.scanned, root: ws,
        paths: Object.fromEntries(Object.entries(code.modules).filter(([k]) => code.scanned.includes(k)).map(([k, v]) => [k, v.path])) });
    });
  }

  // 1: filas de una tabla (solo lectura)
  async function rows(panel, db, m) {
    const { python, conf } = await profile();
    const args = [U.scriptPath(context, 'odoo_schema.py'), '--db', db, '--rows', String(m.model || ''), '--q', String(m.q || ''),
      '--offset', String(m.offset | 0), '--limit', String(m.limit | 0 || 50), '--order', String(m.order || ''), '--cols', (m.cols || []).join(',')];
    if (conf) args.push('--conf', conf);
    cp.execFile(python, args, { timeout: 60000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ODOO_KIT_LANG: require('./i18n').current() } }, (err, stdout, stderr) => {
      let r = null; try { r = JSON.parse(stdout); } catch (_) { r = { error: 'run', message: (stderr || (err && err.message) || _t('sin respuesta')).trim().split('\n').slice(-3).join('\n') }; }
      panel.webview.postMessage({ type: 'rows', req: m.req, ...r });
    });
  }

  // 3: reiniciar Odoo actualizando los módulos (solo si el servidor del visor usa esta misma base)
  async function update(panel, db, modules) {
    const s = getServer(); modules = (modules || []).filter(x => NAME_RE.test(x));
    if (!s || !modules.length) return;
    const snap = s.snapshot ? s.snapshot() : {};
    if (snap.db && snap.db !== db) {
      vscode.window.showWarningMessage(_t`El servidor de Odoo del visor usa la base "${snap.db}", no "${db}". Cámbiala en 🟢 Odoo → Cambiar base de datos, o actualiza a mano con -d ${db} -u ${modules.join(',')}.`);
      return;
    }
    const ok = await vscode.window.showInformationMessage(_t`¿Reiniciar Odoo actualizando ${modules.join(', ')} en la base ${db}?`, { modal: true }, _t('Reiniciar y actualizar'));
    if (!ok) return;
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: _t`Odoo: actualizando ${modules.join(', ')}…` }, () => s.restart({ update: modules }));
    if (r && r.ok) { vscode.window.showInformationMessage(_t`Odoo actualizó ${modules.join(', ')}.`); load(panel, db); }
    else vscode.window.showErrorMessage(_t`Odoo: ${(r && (r.error || (r.errors && r.errors[0] && r.errors[0].title))) || _t('la actualización falló')}. Mira el log en 🟢 Odoo.`);
  }

  function render(panel, db) {
    const nonce = crypto.randomBytes(16).toString('base64');
    panel.title = _t`Base ${db}`;
    panel.webview.html = fs.readFileSync(path.join(context.extensionPath, 'schema.html'), 'utf8')
      .replace('/*__I18N__*/', () => require('./i18n').webPrelude())
      .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">`)
      .replace('<script>', `<script nonce="${nonce}">`)
      .replace('acquireVsCodeApi();', `acquireVsCodeApi(); VS.setState({ ...(VS.getState() || {}), db: ${JSON.stringify(db)} });`);
  }

  function setup(panel, db) {
    panels.set(db, panel);
    panel.title = _t`Base ${db}`;
    panel.iconPath = new vscode.ThemeIcon('database');
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    render(panel, db);
    panel.onDidDispose(() => { if (panels.get(db) === panel) panels.delete(db); });
    panel.webview.onDidReceiveMessage(m => {
      if (m.cmd === 'ready' || m.cmd === 'refresh') load(panel, db, panel._model);
      if (m.cmd === 'rows') rows(panel, db, m);
      if (m.cmd === 'update') update(panel, db, m.modules);
      if (m.cmd === 'openCode' && typeof m.file === 'string' && /\.py$/.test(m.file) && fs.existsSync(m.file))
        vscode.window.showTextDocument(vscode.Uri.file(m.file), { viewColumn: vscode.ViewColumn.Beside, preview: true,
          selection: m.line ? new vscode.Range(m.line - 1, 0, m.line - 1, 0) : undefined });
      if (m.cmd === 'ask') U.sendToClaude(m.text, _t('el contexto del modelo'));
      if (m.cmd === 'copy') { vscode.env.clipboard.writeText(String(m.text)); vscode.window.setStatusBarMessage(_t`Copiado: ${m.text}`, 2500); }
      if (m.cmd === 'browser' && /^[\w.]+$/.test(m.model))
        vscode.env.openExternal(vscode.Uri.parse(`${serverUrl()}/web?db=${encodeURIComponent(db)}#model=${m.model}&view_type=list`));
    });
  }

  function open(db, model) {
    if (!db || !NAME_RE.test(db)) return;
    const old = panels.get(db);
    if (old) { old.reveal(); if (model) old.webview.postMessage({ type: 'focus', model }); return; }
    const panel = vscode.window.createWebviewPanel('odooKitSchema', _t`Base ${db}`, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
    panel._model = model;
    setup(panel, db);
  }

  // si se recarga la ventana con la pestaña abierta, VS Code la devuelve con su estado
  function restore(panel, state) {
    const db = state && state.db;
    if (!db || !NAME_RE.test(db) || panels.has(db)) { panel.dispose(); return; }
    setup(panel, db);
  }

  return { open, restore, render: () => panels.forEach((p, db) => render(p, db)) };
}

module.exports = { activate };
