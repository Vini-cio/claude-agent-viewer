'use strict';
const { t: _t } = require('./i18n');
// Bases de datos de Odoo desde el visor (panel 🗄️ Bases): listar, crear, duplicar, renombrar,
// copia de seguridad, restaurar y eliminar, con el servicio "db" de Odoo (JSON-RPC en {url}/jsonrpc)
// y las rutas /web/database/backup y /web/database/restore.
const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const U = require('./odoo-util');

const CONN_FILE = path.join(os.homedir(), '.config', 'odoo-kit', 'connections.json');
const NAME_RE = /^[\w.-]+$/;

function connections() { try { return JSON.parse(fs.readFileSync(CONN_FILE, 'utf8')); } catch (_) { return {}; } }
function connection() { const ws = U.workspaceRoot(); return (ws && connections()[ws]) || null; }

// URL del servidor: ajuste odooKit.serverUrl → connections.json → http_port del .conf
function serverUrl() {
  const set = (U.cfg().get('serverUrl') || '').trim();
  if (set) return set.replace(/\/+$/, '');
  const c = connection();
  if (c && c.url) return String(c.url).replace(/\/+$/, '');
  const conf = U.odooConfig();
  return `http://localhost:${(conf && conf.httpPort) || 8069}`;
}

// admin_passwd del .conf, solo si está en texto plano (Odoo la guarda hasheada como $pbkdf2-sha512$…)
function confMasterPassword() {
  const conf = U.odooConfig(); if (!conf) return null;
  let text = ''; try { text = fs.readFileSync(conf.file, 'utf8'); } catch (_) { return null; }
  const m = text.match(/^\s*admin_passwd\s*=\s*(.*)$/m);
  const v = m && m[1].trim();
  return v && !/^\$[\w-]+\$/.test(v) ? v : null;
}

class OdooError extends Error {
  constructor(msg, kind) { super(msg); this.kind = kind; }
}

async function rpc(url, method, args) {
  let res;
  try {
    res = await fetch(url + '/jsonrpc', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service: 'db', method, args }, id: Date.now() }),
      signal: AbortSignal.timeout(method === 'list' || method === 'server_version' ? 8000 : 15 * 60 * 1000),
    });
  } catch (err) {
    throw new OdooError(_t`El servidor de Odoo no responde en ${url}. ¿Está arrancado? (${(err.cause && err.cause.code) || err.message})`, 'down');
  }
  let body; try { body = await res.json(); } catch (_) { throw new OdooError(_t`${url} respondió algo que no es Odoo (HTTP ${res.status}).`, 'down'); }
  if (body.error) {
    const d = body.error.data || {}, msg = d.message || body.error.message || _t('error desconocido');
    const kind = /AccessDenied|Access Denied|Acceso denegado/i.test((d.name || '') + ' ' + msg) ? 'denied' : 'error';
    throw new OdooError(msg, kind);
  }
  return body.result;
}

function activate(context, hub) {
  const secretKey = url => 'odooKit.masterPwd:' + url;

  async function masterPassword(url, again) {
    if (!again) {
      const saved = await context.secrets.get(secretKey(url));
      if (saved) return saved;
      const plain = confMasterPassword();
      if (plain) return plain;
    }
    const pwd = await vscode.window.showInputBox({
      title: _t`Contraseña maestra de Odoo (${url})`, password: true, ignoreFocusOut: true,
      prompt: again ? _t('La contraseña no es correcta. Vuelve a escribirla.') : _t('Es la "Master Password" del gestor de bases (admin_passwd del .conf). Se guarda cifrada en VS Code.'),
    });
    if (!pwd) return null;
    await context.secrets.store(secretKey(url), pwd);
    return pwd;
  }

  // Ejecuta una llamada que necesita la contraseña maestra; si es incorrecta, la vuelve a pedir una vez
  async function withMaster(url, fn) {
    let pwd = await masterPassword(url, false); if (!pwd) return undefined;
    try { return await fn(pwd); }
    catch (err) {
      if (err.kind !== 'denied') throw err;
      await context.secrets.delete(secretKey(url));
      pwd = await masterPassword(url, true); if (!pwd) return undefined;
      return fn(pwd);
    }
  }

  async function list() {
    const url = serverUrl(), conf = U.odooConfig(), c = connection();
    const out = { url, ok: false, dbs: [], test: context.workspaceState.get('odooKit.db') || '', connected: (c && c.db) || '', confDb: (conf && conf.dbName) || '' };
    try { out.version = await rpc(url, 'server_version', []); }
    catch (err) { out.error = err.message; return out; }
    try { out.dbs = (await rpc(url, 'list', [])) || []; out.ok = true; }
    catch (err) {
      out.error = err.kind === 'denied'
        ? _t`Odoo ${out.version} no deja listar las bases (list_db = False en el .conf). Pon list_db = True para gestionarlas desde aquí.`
        : err.message;
    }
    return out;
  }

  async function refresh() { hub.viewer({ type: 'dbs', ...(await list()) }); }

  const ask = (title, extra = {}) => vscode.window.showInputBox({ title, ignoreFocusOut: true,
    validateInput: v => NAME_RE.test(v) ? null : _t('Solo letras, números, punto, guion y guion bajo'), ...extra });
  const progress = (title, fn) => vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, fn);
  const done = (icon, text) => { hub.viewer({ type: 'odooNote', icon, text }); vscode.window.showInformationMessage(text); };

  async function create(url) {
    const name = await ask(_t('Nueva base de datos: nombre')); if (!name) return;
    const login = await vscode.window.showInputBox({ title: _t`Nueva base "${name}": usuario administrador`, value: 'admin', ignoreFocusOut: true }); if (!login) return;
    const pass = await vscode.window.showInputBox({ title: _t`Nueva base "${name}": contraseña de ${login}`, value: 'admin', password: true, ignoreFocusOut: true }); if (!pass) return;
    const lang = await vscode.window.showQuickPick([{ label: 'es_ES', description: _t('Español') }, { label: 'en_US', description: 'English' }, { label: 'pt_BR' }, { label: 'fr_FR' }],
      { title: _t`Nueva base "${name}": idioma` }); if (!lang) return;
    const demo = await vscode.window.showQuickPick([{ label: _t('Sin datos de demostración'), demo: false }, { label: _t('Con datos de demostración'), demo: true }], { title: _t`Nueva base "${name}"` }); if (!demo) return;
    await progress(_t`Odoo: creando la base ${name}…`, () => withMaster(url, pwd => rpc(url, 'create_database', [pwd, name, demo.demo, lang.label, pass, login])));
    done('🗄️', _t`Base ${name} creada.`);
  }

  async function duplicate(url, src) {
    const name = await ask(_t`Duplicar "${src}": nombre de la copia`, { value: _t`${src}_copia` }); if (!name) return;
    const neu = await vscode.window.showQuickPick([
      { label: _t('Neutralizar la copia'), description: _t('desactiva correos salientes, crons, pagos… (recomendado para pruebas)'), n: true },
      { label: _t('Copia exacta'), n: false }], { title: _t`Duplicar "${src}" como "${name}"` });
    if (!neu) return;
    await progress(_t`Odoo: duplicando ${src} → ${name}…`, () => withMaster(url, async pwd => {
      try { return await rpc(url, 'duplicate_database', [pwd, src, name, neu.n]); }
      catch (err) {
        if (err.kind === 'denied' || err.kind === 'down') throw err;
        if (neu.n) vscode.window.showWarningMessage(_t('Este Odoo no admite neutralizar al duplicar: se hace una copia exacta.'));
        return rpc(url, 'duplicate_database', [pwd, src, name]);  // Odoo ≤ 15: 3 argumentos
      }
    }));
    done('🗄️', _t`Base ${src} duplicada como ${name}.`);
  }

  async function rename(url, src) {
    const name = await ask(_t`Renombrar "${src}"`, { value: src }); if (!name || name === src) return;
    await progress(_t`Odoo: renombrando ${src} → ${name}…`, () => withMaster(url, pwd => rpc(url, 'rename', [pwd, src, name])));
    if (context.workspaceState.get('odooKit.db') === src) await context.workspaceState.update('odooKit.db', name);
    done('🗄️', _t`Base ${src} renombrada a ${name}.`);
  }

  async function drop(url, name) {
    const typed = await vscode.window.showInputBox({ title: _t`Eliminar la base "${name}"`, ignoreFocusOut: true,
      prompt: _t`Se borra para siempre. Escribe ${name} para confirmar.`, validateInput: v => v === name ? null : _t`Escribe exactamente: ${name}` });
    if (typed !== name) return;
    await progress(_t`Odoo: eliminando ${name}…`, () => withMaster(url, pwd => rpc(url, 'drop', [pwd, name])));
    if (context.workspaceState.get('odooKit.db') === name) await context.workspaceState.update('odooKit.db', undefined);
    done('🗑️', _t`Base ${name} eliminada.`);
  }

  async function backup(url, name) {
    const fmt = await vscode.window.showQuickPick([{ label: 'zip', description: _t('base + filestore (recomendado)') }, { label: 'dump', description: _t('solo la base (pg_dump)') }], { title: _t`Copia de seguridad de "${name}"` });
    if (!fmt) return;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(os.homedir(), `${name}_${stamp}.${fmt.label}`)), filters: { 'Copia de Odoo': [fmt.label] } });
    if (!uri) return;
    const { Readable } = require('stream'), { pipeline } = require('stream/promises');
    await progress(_t`Odoo: copia de seguridad de ${name}…`, () => withMaster(url, async pwd => {
      let res;
      try {
        res = await fetch(url + '/web/database/backup', { method: 'POST', body: new URLSearchParams({ master_pwd: pwd, name, backup_format: fmt.label }) });
      } catch (err) { throw new OdooError(_t`El servidor de Odoo no responde en ${url}.`, 'down'); }
      const type = res.headers.get('content-type') || '';
      if (!res.ok || /text\/html/.test(type)) {
        const html = await res.text().catch(() => '');
        throw new OdooError(/Access Denied|AccessDenied/i.test(html) ? 'Access Denied' : _t`Odoo no devolvió la copia (HTTP ${res.status}).`, /Access Denied|AccessDenied/i.test(html) ? 'denied' : 'error');
      }
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(uri.fsPath));
    }));
    if (fs.existsSync(uri.fsPath)) {
      const mb = (fs.statSync(uri.fsPath).size / 1048576).toFixed(1);
      vscode.window.showInformationMessage(_t`Copia de ${name} guardada (${mb} MB).`, _t('Mostrar en Finder')).then(c => c && vscode.commands.executeCommand('revealFileInOS', uri));
      hub.viewer({ type: 'odooNote', icon: '💾', text: _t`Copia de ${name} guardada (${mb} MB)` });
    }
  }

  async function restore(url) {
    const [file] = await vscode.window.showOpenDialog({ canSelectMany: false, title: _t('Copia de Odoo a restaurar'), filters: { 'Copia de Odoo': ['zip', 'dump', 'sql'] } }) || [];
    if (!file) return;
    const name = await ask(_t('Restaurar como (nombre de la base nueva)'), { value: path.basename(file.fsPath).replace(/(_\d{4}-\d\d-\d\d-\d\d-\d\d)?\.(zip|dump|sql)$/, '') + '_rest' }); if (!name) return;
    const copy = await vscode.window.showQuickPick([
      { label: _t('Es una copia'), description: _t('Odoo le da un identificador nuevo (recomendado para pruebas)'), copy: true },
      { label: _t('Es la original (traslado)'), copy: false }], { title: _t`Restaurar ${path.basename(file.fsPath)} como ${name}` });
    if (!copy) return;
    await progress(_t`Odoo: restaurando ${name}…`, () => withMaster(url, async pwd => {
      const blob = fs.openAsBlob ? await fs.openAsBlob(file.fsPath) : new Blob([fs.readFileSync(file.fsPath)]);
      const form = new FormData();
      form.append('master_pwd', pwd); form.append('name', name); form.append('copy', copy.copy ? 'true' : 'false');
      form.append('backup_file', blob, path.basename(file.fsPath));
      let res;
      try { res = await fetch(url + '/web/database/restore', { method: 'POST', body: form, redirect: 'manual' }); }
      catch (err) { throw new OdooError(_t`El servidor de Odoo no responde en ${url}.`, 'down'); }
      if (res.status >= 300 && res.status < 400) return;  // Odoo redirige a /web/database/manager si salió bien
      const html = await res.text().catch(() => '');
      if (/Access Denied|AccessDenied/i.test(html)) throw new OdooError('Access Denied', 'denied');
      const m = html.match(/alert-danger[^>]*>([\s\S]*?)<\//);
      throw new OdooError(m ? m[1].replace(/<[^>]+>/g, '').trim() : _t`Odoo no pudo restaurar la copia (HTTP ${res.status}).`, 'error');
    }));
    done('🗄️', _t`Copia restaurada como ${name}.`);
  }

  async function action(m, connect) {
    const url = serverUrl(), name = m.name;
    if (name && !NAME_RE.test(name)) return;
    try {
      if (m.action === 'test') { await context.workspaceState.update('odooKit.db', name); hub.viewer({ type: 'odooNote', icon: '🧪', text: _t`Base de pruebas: ${name}` }); }
      if (m.action === 'connect') await connect(name);
      if (m.action === 'browser') vscode.env.openExternal(vscode.Uri.parse(`${url}/web/login?db=${encodeURIComponent(name)}`));
      if (m.action === 'create') await create(url);
      if (m.action === 'duplicate') await duplicate(url, name);
      if (m.action === 'rename') await rename(url, name);
      if (m.action === 'backup') await backup(url, name);
      if (m.action === 'restore') await restore(url);
      if (m.action === 'drop') await drop(url, name);
      if (m.action === 'forget') { await context.secrets.delete(secretKey(url)); vscode.window.showInformationMessage(_t('Olvidé la contraseña maestra guardada.')); }
    } catch (err) {
      vscode.window.showErrorMessage(`Odoo: ${err.kind === 'denied' ? _t('contraseña maestra incorrecta') : err.message}`);
    }
    await refresh();
  }

  return { list, refresh, action, serverUrl };
}

module.exports = { activate, serverUrl, rpc };
