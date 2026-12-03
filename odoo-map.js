'use strict';
const { t: _t } = require('./i18n');
// Mapa visual de Odoo: dependencias entre módulos y cadena de herencia de cada modelo.
const vscode = require('vscode');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const U = require('./odoo-util');

function activate(context, getServer) {
  let panel = null;

  // el Python del entorno de Odoo: el del sistema puede ser más antiguo y no entender la sintaxis de Odoo (ast.parse falla)
  async function load() {
    const ws = U.workspaceRoot();
    let prof = null; try { const s = getServer && getServer(); prof = s && s.profile ? await s.profile() : null; } catch (_) { /* sin perfil */ }
    const python = U.cfg().get('pythonPath') || (prof && prof.python) || U.odooPython();
    cp.execFile(python, [U.scriptPath(context, 'odoo_map.py'), ws], { timeout: 180000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!panel) return;
      try { panel.webview.postMessage({ type: 'data', data: JSON.parse(stdout) }); }
      catch (_) { panel.webview.postMessage({ type: 'error', text: _t('No pude analizar el proyecto: ') + ((stderr || (err && err.message) || '').slice(-300)) }); }
    });
  }

  function open(focusModel) {
    if (panel) { panel.reveal(); if (focusModel) panel.webview.postMessage({ type: 'focusModel', model: focusModel }); return; }
    setup(vscode.window.createWebviewPanel('odooKitMap', _t('Mapa de Odoo'), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }));
    if (focusModel) setTimeout(() => panel && panel.webview.postMessage({ type: 'focusModel', model: focusModel }), 2500);
  }

  function render() {
    if (!panel) return;
    const nonce = crypto.randomBytes(16).toString('base64');
    panel.title = _t('Mapa de Odoo');
    panel.webview.html = fs.readFileSync(path.join(context.extensionPath, 'map.html'), 'utf8')
      .replace('/*__I18N__*/', () => require('./i18n').webPrelude())
      .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">`)
      .replace('<script>', `<script nonce="${nonce}">`);
  }

  // Prepara la pestaña del mapa (nueva o restaurada tras recargar la ventana)
  function setup(p) {
    panel = p;
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    panel.iconPath = new vscode.ThemeIcon('type-hierarchy-sub');
    render();
    panel.onDidDispose(() => { panel = null; });
    panel.webview.onDidReceiveMessage(m => {
      if (m.cmd === 'ready' || m.cmd === 'refresh') load();
      if (m.cmd === 'openFile') vscode.window.showTextDocument(vscode.Uri.file(m.path), { viewColumn: vscode.ViewColumn.Beside, preview: true,
        selection: m.line ? new vscode.Range(m.line - 1, 0, m.line - 1, 0) : undefined });
      if (m.cmd === 'ask') U.sendToClaude(m.text, _t('la pregunta'));
    });
  }

  context.subscriptions.push(vscode.commands.registerCommand('odooKit.map', () => open()));
  return { open, restore: p => { if (panel) { p.dispose(); return; } setup(p); }, render };
}

module.exports = { activate };
