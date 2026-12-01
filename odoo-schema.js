'use strict';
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
    cp.execFile(python, args, { timeout: 120000, maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!panels.has(db)) return;
      let data = null; try { data = JSON.parse(stdout); } catch (_) { /* abajo */ }
      if (!data) {
        const why = err && err.code === 'ENOENT' ? `No encontré ${python}. Configura odooKit.odooPython con el Python de tu entorno de Odoo.`
          : ((stderr || (err && err.message) || 'sin respuesta').trim().split('\n').slice(-4).join('\n'));
        return panel.webview.postMessage({ type: 'error', text: why });
      }
      if (data.error) {
        const hint = data.error === 'connect' ? `\n\nUso los datos db_host/db_port/db_user/db_password de ${conf ? path.basename(conf) : '(sin .conf)'}.` : '';
        return panel.webview.postMessage({ type: 'error', title: data.error === 'connect' ? 'No pude conectar con PostgreSQL' : 'No pude leer la base', text: data.message + hint });
      }
      panel.webview.postMessage({ type: 'data', data, url: serverUrl(), model });
    });
  }

  function setup(panel, db) {
    panels.set(db, panel);
    panel.title = `Base ${db}`;
    panel.iconPath = new vscode.ThemeIcon('database');
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    const nonce = crypto.randomBytes(16).toString('base64');
    panel.webview.html = fs.readFileSync(path.join(context.extensionPath, 'schema.html'), 'utf8')
      .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">`)
      .replace('<script>', `<script nonce="${nonce}">`)
      .replace('acquireVsCodeApi();', `acquireVsCodeApi(); VS.setState({ ...(VS.getState() || {}), db: ${JSON.stringify(db)} });`);
    panel.onDidDispose(() => { if (panels.get(db) === panel) panels.delete(db); });
    panel.webview.onDidReceiveMessage(m => {
      if (m.cmd === 'ready' || m.cmd === 'refresh') load(panel, db, panel._model);
      if (m.cmd === 'ask') U.sendToClaude(m.text, 'el contexto del modelo');
      if (m.cmd === 'copy') { vscode.env.clipboard.writeText(String(m.text)); vscode.window.setStatusBarMessage(`Copiado: ${m.text}`, 2500); }
      if (m.cmd === 'browser' && /^[\w.]+$/.test(m.model))
        vscode.env.openExternal(vscode.Uri.parse(`${serverUrl()}/web?db=${encodeURIComponent(db)}#model=${m.model}&view_type=list`));
    });
  }

  function open(db, model) {
    if (!db || !NAME_RE.test(db)) return;
    const old = panels.get(db);
    if (old) { old.reveal(); if (model) old.webview.postMessage({ type: 'focus', model }); return; }
    const panel = vscode.window.createWebviewPanel('odooKitSchema', `Base ${db}`, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
    panel._model = model;
    setup(panel, db);
  }

  // si se recarga la ventana con la pestaña abierta, VS Code la devuelve con su estado
  function restore(panel, state) {
    const db = state && state.db;
    if (!db || !NAME_RE.test(db) || panels.has(db)) { panel.dispose(); return; }
    setup(panel, db);
  }

  return { open, restore };
}

module.exports = { activate };
