'use strict';
const { t: _t } = require('./i18n');
// Servidor de Odoo de desarrollo gestionado desde VS Code: iniciar, detener, reiniciar y reiniciar actualizando
// módulos (odoo-bin -c <conf> [-d db -u mods]). Guarda el log en un archivo, avisa si arrancó bien o con errores
// y atiende pedidos de Claude (herramienta MCP odoo_server del plugin odoo-kit) por archivos en ~/.config/odoo-kit/run.
//
// Protocolo con el servidor MCP (sin sockets, funciona aunque haya varias ventanas de VS Code):
//   run/requests/<id>.json         {id, folder, action: status|start|stop|restart, update:[], install:[], at}
//   run/requests/<id>.ack          la ventana que tiene ese proyecto lo tomó
//   run/requests/<id>.result.json  {ok, state, ..., errors, tail}
//   run/<clave>.json               estado actual (lo lee odoo_log para encontrar el archivo de log)
const vscode = require('vscode');
const cp = require('child_process');
const net = require('net');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const U = require('./odoo-util');
const { LogParser } = require('./odoo-runner');

const RUN_DIR = path.join(os.homedir(), '.config', 'odoo-kit', 'run');
const REQ_DIR = path.join(RUN_DIR, 'requests');
const CONN_FILE = path.join(os.homedir(), '.config', 'odoo-kit', 'connections.json');
const MAX_LOG = 8 * 1024 * 1024;
const keyOf = folder => crypto.createHash('sha1').update(folder).digest('hex').slice(0, 12);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const exists = p => { try { fs.accessSync(p); return true; } catch (_) { return false; } };
// textos del estado: se traducen al usarlos (el idioma se puede cambiar sin reiniciar)
const STATE_ES = { stopped: 'detenido', starting: 'iniciando…', running: 'en marcha', stopping: 'deteniendo…', error: 'con error', external: 'abierto en una terminal' };
const stateText = s => _t(STATE_ES[s] || s);

// ---------- Detectar cómo se arranca Odoo en este proyecto ----------
function readConf(file) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  if (!/^\s*\[options\]/m.test(text)) return null;
  const get = k => { const m = text.match(new RegExp('^\\s*' + k + '\\s*=\\s*(.*)$', 'm')); return m ? m[1].trim() : ''; };
  const port = get('http_port') || get('xmlrpc_port') || '8069';
  return { file, port: /^\d+$/.test(port) ? +port : 8069, dbName: get('db_name') === 'False' ? '' : get('db_name'), logfile: get('logfile') === 'False' ? '' : get('logfile') };
}
const VENVS = process.platform === 'win32' ? ['venv/Scripts/python.exe', '.venv/Scripts/python.exe', 'env/Scripts/python.exe']
                                           : ['venv/bin/python', '.venv/bin/python', 'env/bin/python', 'venv/bin/python3', '.venv/bin/python3'];
// python de un entorno virtual junto a odoo-bin o hasta 3 carpetas más arriba
function pythonNear(dir) {
  for (let d = dir, i = 0; i < 4; i++, d = path.dirname(d))
    for (const rel of VENVS) if (exists(path.join(d, rel))) return path.join(d, rel);
  return null;
}
function choosePython(binDir, fromProcess) {
  return U.cfg().get('odooPython') || pythonNear(binDir) || (fromProcess && /python/i.test(path.basename(fromProcess)) ? fromProcess : null)
    || (process.platform === 'win32' ? 'python' : 'python3');
}
const workspaceDirs = () => (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
const inside = (f, dir) => !!f && (f === dir || f.startsWith(dir + path.sep));
// .conf candidatos: junto a odoo-bin, en las carpetas de arriba, en el workspace y los sitios estándar de Odoo
function confsNear(odooDir) {
  const out = [], home = os.homedir();
  const dirs = [odooDir, path.dirname(odooDir), path.dirname(path.dirname(odooDir)), ...workspaceDirs()];
  for (const d of dirs) {
    let names = []; try { names = fs.readdirSync(d); } catch (_) { continue; }
    for (const n of names) if (/\.(conf|cfg)$/.test(n) || n === '.odoorc') { const c = readConf(path.join(d, n)); if (c) out.push(c.file); }
    for (const sub of ['conf', 'config', 'etc']) {
      let more = []; try { more = fs.readdirSync(path.join(d, sub)); } catch (_) { continue; }
      for (const n of more) if (/\.(conf|cfg)$/.test(n)) { const c = readConf(path.join(d, sub, n)); if (c) out.push(c.file); }
    }
  }
  for (const f of [path.join(home, '.odoorc'), path.join(home, '.openerp_serverrc'), '/etc/odoo/odoo.conf']) if (readConf(f)) out.push(f);
  return [...new Set(out)];
}
// odoo-bin hasta 3 niveles por debajo de las carpetas del workspace (y 2 por debajo de la carpeta de arriba,
// para quien abre solo su carpeta de módulos)
function findOdooBins() {
  const found = [], skip = new Set(['node_modules', '.git', 'venv', '.venv', 'env', 'addons', '__pycache__', 'static', 'filestore']);
  const walk = (dir, depth, max) => {
    if (exists(path.join(dir, 'odoo-bin'))) { found.push(path.join(dir, 'odoo-bin')); return; }
    if (depth >= max) return;
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) if (e.isDirectory() && !skip.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name), depth + 1, max);
  };
  const set = U.cfg().get('odooBin'); if (set && exists(set)) found.push(set);
  for (const d of workspaceDirs()) walk(d, 0, 3);
  if (!found.length) for (const d of workspaceDirs()) walk(path.dirname(d), 0, 2);
  return [...new Set(found.map(f => { try { return fs.realpathSync(f); } catch (_) { return f; } }))];
}
// opciones de un comando de odoo-bin: lo que hay que repetir al reiniciar (sin -u/-i/--stop-after-init)
function parseArgs(argv, cwd) {
  const res = { conf: null, db: '', port: null, extra: [] };
  const withValue = new Set(['-c', '--config', '-d', '--database', '-u', '--update', '-i', '--init', '-p', '--http-port', '--xmlrpc-port']);
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], v = null;
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    else if (withValue.has(a)) v = argv[++i];
    if (a === '-c' || a === '--config') res.conf = path.resolve(cwd || '/', v || '');
    else if (a === '-d' || a === '--database') res.db = v || '';
    else if (a === '-p' || a === '--http-port' || a === '--xmlrpc-port') res.port = +v || null;
    else if (a === '-u' || a === '--update' || a === '-i' || a === '--init' || a === '--stop-after-init') { /* no se repite */ }
    else res.extra.push(v != null ? `${a}=${v}` : a);
  }
  return res;
}
// Odoo que ya están corriendo (por ejemplo en una terminal): de ahí sale el comando exacto
function runningOdoos() {
  let out = ''; try { out = cp.execSync('ps -axo pid=,command=', { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }); } catch (_) { return []; }
  const res = [];
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(.*odoo-bin.*)$/); if (!m || /grep|--stop-after-init/.test(m[2])) continue;
    const pid = +m[1], argv = m[2].split(/\s+/);
    let cwd = null;
    try { cwd = cp.execSync(`lsof -a -p ${pid} -d cwd -Fn`, { encoding: 'utf8' }).split('\n').find(l => l.startsWith('n')); cwd = cwd ? cwd.slice(1) : null; } catch (_) { /* sin lsof */ }
    const bi = argv.findIndex(a => /odoo-bin$/.test(a)); if (bi < 0) continue;
    const bin = path.resolve(cwd || '/', argv[bi]);
    res.push({ pid, bin, cwd, python: bi > 0 ? argv[0] : null, ...parseArgs(argv.slice(bi + 1), cwd) });
  }
  return res;
}
function portOwner(port) {
  try { return cp.execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -t`, { encoding: 'utf8' }).split('\n').map(Number).filter(Boolean); } catch (_) { return []; }
}
function processAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

function activate(context, hub) {
  const folder = U.workspaceRoot();
  if (!folder) return null;
  const key = keyOf(folder), stateFile = path.join(RUN_DIR, key + '.json'), logFile = path.join(RUN_DIR, key + '.log');
  fs.mkdirSync(REQ_DIR, { recursive: true });
  const output = vscode.window.createOutputChannel(_t('Odoo · servidor'), 'log');
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  bar.command = 'odooKit.server.menu';
  context.subscriptions.push(output, bar);

  // proc = {pid, child?}: Odoo corre separado de VS Code (sobrevive a "Reload Window") y escribe directo al archivo de log;
  // la extensión lee ese archivo. Al volver a abrir VS Code se reengancha al mismo proceso por el pid guardado.
  let proc = null, state = 'stopped', startedAt = null, readyAt = null, parser = null, errors = [], lastExit = null, external = null;
  // 🐞 depuración: Odoo arranca con debugpy y VS Code se conecta. Se mantiene en los reinicios (también los de Claude) hasta Detener.
  let debugOn = false, debugPort = null;
  let busy = Promise.resolve(), runId = null, tailTimer = null, tailPos = 0, tailBuf = '', httpUp = false, exitWait = null;
  let watchFile = logFile;  // archivo que se lee: el nuestro, o el 'logfile' del .conf si lo tiene
  const profileKey = 'odooKit.server.' + key;
  const profile = () => context.globalState.get(profileKey) || null;

  // ---------- Perfil: python + odoo-bin + .conf + base ----------
  // Orden: 1) ajustes odooKit.odooBin/odooConfig/odooPython  2) el Odoo que ya corre (comando exacto, por ejemplo en
  // una terminal)  3) odoo-bin + .conf encontrados en el workspace  4) elegirlos a mano. Sirve para cualquier estructura
  // de carpetas; se guarda por proyecto y se cambia con "Cambiar odoo-bin / .conf".
  async function ensureProfile(interactive, forcePick) {
    const p = profile();
    if (!forcePick && p && exists(p.bin) && (!p.conf || exists(p.conf))) return p;
    const cands = [], ws = workspaceDirs();
    const setBin = U.cfg().get('odooBin'), setConf = U.cfg().get('odooConfig');
    if (setBin && exists(setBin)) cands.push({ bin: setBin, conf: setConf && exists(setConf) ? setConf : (confsNear(path.dirname(setBin))[0] || null), python: choosePython(path.dirname(setBin)), extra: [], from: _t('ajustes odooKit') });
    for (const r of runningOdoos())
      if (!cands.some(c => c.bin === r.bin && c.conf === r.conf))
        cands.push({ bin: r.bin, conf: r.conf && exists(r.conf) ? r.conf : null, python: choosePython(path.dirname(r.bin), r.python), extra: r.extra, db: r.db, port: r.port, from: _t`en marcha ahora (pid ${r.pid})` });
    for (const bin of findOdooBins()) {
      const confs = confsNear(path.dirname(bin));
      for (const conf of confs.length ? confs : [null])
        if (!cands.some(c => c.bin === bin && c.conf === conf)) cands.push({ bin, conf, python: choosePython(path.dirname(bin)), extra: [], from: _t('encontrado en el workspace') });
    }
    // los que tienen algo que ver con este workspace van primero
    const near = c => ws.some(d => inside(c.bin, d) || inside(c.conf, d) || inside(d, path.dirname(path.dirname(c.bin))));
    cands.sort((a, b) => (near(b) - near(a)) || ((b.from === _t('ajustes odooKit')) - (a.from === _t('ajustes odooKit'))));
    let pick = null;
    const nearOnes = cands.filter(near);
    if (!forcePick && (cands.length === 1 || nearOnes.length === 1)) pick = nearOnes[0] || cands[0];
    else if (interactive) {
      const items = cands.map(c => ({ label: c.conf ? path.basename(c.conf) : _t('(sin .conf)'), description: c.from, detail: `${c.python} ${c.bin}${c.conf ? ' -c ' + c.conf : ''}`, c }));
      items.push({ label: _t('$(folder-opened) Elegir odoo-bin y .conf a mano…'), manual: true });
      const it = await vscode.window.showQuickPick(items, { title: _t('¿Con qué Odoo trabajo?'), placeHolder: _t('Así se arrancará Odoo desde VS Code (y cuando Claude lo reinicie)') });
      if (!it) return null;
      pick = it.manual ? await pickByHand() : it.c;
    }
    if (!pick) {
      if (interactive && !cands.length) {
        const c = await vscode.window.showWarningMessage(_t('Odoo: no encontré odoo-bin en este workspace. ¿Lo eliges tú?'), _t('Elegir odoo-bin…'));
        if (c) pick = await pickByHand();
      }
      if (!pick) return null;
    }
    const conf = pick.conf ? readConf(pick.conf) : null;
    const out = { bin: pick.bin, conf: pick.conf || null, python: pick.python, extra: pick.extra || [],
                  db: (conn() || {}).db || pick.db || (conf && conf.dbName) || '', port: pick.port || (conf && conf.port) || 8069 };
    await context.globalState.update(profileKey, out);
    return out;
  }
  async function pickByHand() {
    const [bin] = await vscode.window.showOpenDialog({ title: _t('Elige odoo-bin'), canSelectMany: false, openLabel: _t('Usar este odoo-bin'),
      defaultUri: vscode.Uri.file(workspaceDirs()[0] || os.homedir()) }) || [];
    if (!bin) return null;
    const binPath = bin.fsPath, found = confsNear(path.dirname(binPath));
    const it = await vscode.window.showQuickPick([...found.map(f => ({ label: path.basename(f), detail: f, f })), { label: _t('$(folder-opened) Otro .conf…'), other: true }, { label: _t('Sin .conf'), none: true }], { title: _t('Archivo de configuración de Odoo (.conf)') });
    if (!it) return null;
    let conf = it.f || null;
    if (it.other) { const [u] = await vscode.window.showOpenDialog({ title: _t('Elige el .conf de Odoo'), canSelectMany: false }) || []; if (!u) return null; conf = u.fsPath; }
    return { bin: binPath, conf, python: choosePython(path.dirname(binPath)), extra: [], from: _t('elegido a mano') };
  }
  // si el .conf manda el log a un archivo, Odoo escribe ahí y no en la salida: se lee ese archivo
  function confLogFile(p) {
    const c = p && p.conf ? readConf(p.conf) : null;
    return c && c.logfile ? path.resolve(path.dirname(p.conf), c.logfile) : null;
  }
  function conn() { try { return JSON.parse(fs.readFileSync(CONN_FILE, 'utf8'))[folder] || null; } catch (_) { return null; } }
  // el servidor MCP lee el log desde connections.json (odoo_log): apunta a nuestro archivo si el .conf no tiene logfile
  function linkLog(p) {
    let all = {}; try { all = JSON.parse(fs.readFileSync(CONN_FILE, 'utf8')); } catch (_) { return; }
    const c = all[folder]; if (!c) return;
    const want = confLogFile(p) || logFile;
    if (c.logfile !== want) { c.logfile = want; fs.writeFileSync(CONN_FILE, JSON.stringify(all, null, 2), { mode: 0o600 }); }
  }

  // ---------- Estado compartido (barra, visor, MCP) ----------
  function snapshot() {
    const p = profile() || {};
    return { state, text: stateText(state), pid: proc ? proc.pid : external ? external.pid : null, port: p.port || 8069, db: p.db || '',
             conf: p.conf || '', bin: p.bin || '', python: p.python || '', startedAt, readyAt, lastExit, logFile: watchFile,
             errors: errors.slice(-10).map(e => ({ title: e.title, frame: e.frame, text: e.text.slice(-2500) })), folder,
             debug: !!(debugOn && (proc || state === 'starting')), debugPort };
  }
  function publish() {
    const s = snapshot();
    try { fs.writeFileSync(stateFile, JSON.stringify(s, null, 1)); } catch (_) { /* nada */ }
    const icon = { running: errors.length ? '$(warning)' : '$(pass-filled)', starting: '$(sync~spin)', stopping: '$(sync~spin)', error: '$(error)', stopped: '$(circle-outline)', external: '$(terminal)' }[state];
    bar.text = `${icon} Odoo`; bar.tooltip = _t`Odoo ${s.text}${s.db ? ' · ' + s.db : ''} · :${s.port}\nClic: iniciar, detener, reiniciar…`;
    bar.backgroundColor = state === 'error' ? new vscode.ThemeColor('statusBarItem.errorBackground') : undefined;
    bar.show();
    hub.viewer({ type: 'odooServer', ...s, errors: s.errors.map(e => ({ title: e.title, frame: e.frame })) });
  }
  function setState(s) { state = s; publish(); }

  // ---------- Log: Odoo escribe al archivo; aquí se lee lo nuevo cada 300 ms ----------
  function rotateLog() { try { if (fs.statSync(logFile).size > MAX_LOG) fs.renameSync(logFile, logFile + '.1'); } catch (_) { /* no existe */ } }
  function writeLog(text) { output.append(text); try { fs.appendFileSync(logFile, text); } catch (_) { /* nada */ } if (watchFile === logFile) tailPos += Buffer.byteLength(text); }
  function onLine(l) {
    if (!parser) return;
    const before = parser.cur; parser.push(l);
    if (before && before !== parser.cur) {
      const e = parser.records[parser.records.length - 1];
      if (e && !errors.includes(e)) { errors.push(e); if (runId) hub.viewer({ type: 'odooRun', phase: 'error', id: runId, error: { title: e.title, text: e.text.slice(-3000), frame: e.frame } }); publish(); }
    }
    if (/HTTP service \(werkzeug\) running/.test(l)) httpUp = true;
  }
  function startTail(fromEnd) {
    stopTail();
    try { tailPos = fromEnd ? fs.statSync(watchFile).size : tailPos; } catch (_) { tailPos = 0; }
    tailTimer = setInterval(() => {
      let size; try { size = fs.statSync(watchFile).size; } catch (_) { return; }
      if (size < tailPos) tailPos = 0;  // el archivo se rotó
      if (size === tailPos) return;
      const fd = fs.openSync(watchFile, 'r'), buf = Buffer.alloc(Math.min(size - tailPos, 4 * 1024 * 1024));
      fs.readSync(fd, buf, 0, buf.length, tailPos); fs.closeSync(fd); tailPos += buf.length;
      const text = buf.toString('utf8'); output.append(text);
      tailBuf += text; const lines = tailBuf.split('\n'); tailBuf = lines.pop(); lines.forEach(onLine);
    }, 300);
  }
  function stopTail() { if (tailTimer) { clearInterval(tailTimer); tailTimer = null; } }
  // espera a que el proceso termine (código de salida si lo lanzó esta ventana; si no, sondeo del pid)
  function watchExit(me) {
    exitWait = new Promise(res => {
      const done = code => {
        if (proc !== me) return res(code);
        setTimeout(() => {  // deja que el tail lea las últimas líneas
          if (tailBuf) { onLine(tailBuf); tailBuf = ''; }
          const e = parser && parser.flush(); if (e && !errors.includes(e)) errors.push(e);
          lastExit = { code, at: Date.now() }; stopTail();
          writeLog(_t`\n— Odoo terminó${code != null ? _t(' con código ') + code : ''}\n`);
          proc = null; const was = state; setState(was === 'stopping' ? 'stopped' : 'error');
          if (runId) hub.viewer({ type: 'odooRun', phase: 'end', id: runId, status: was === 'stopping' ? 'stopped' : 'fail', errors: errors.slice(-12).map(x => ({ title: x.title, text: x.text.slice(-3000), frame: x.frame })), secs: (Date.now() - (startedAt || Date.now())) / 1000 });
          runId = null; res(code);
        }, 500);
      };
      if (me.child) me.child.on('exit', code => done(code));
      else { const t = setInterval(() => { if (!processAlive(me.pid)) { clearInterval(t); done(null); } }, 700); }
    });
  }
  function killTree(pid, sig) { try { process.kill(-pid, sig); } catch (_) { try { process.kill(pid, sig); } catch (__) { /* ya terminó */ } } }

  // ---------- Depuración ----------
  function debugpyLibs() {
    const ext = vscode.extensions.getExtension('ms-python.debugpy');
    const libs = ext && path.join(ext.extensionPath, 'bundled', 'libs');
    return libs && exists(path.join(libs, 'debugpy')) ? libs : null;
  }
  function confWorkers(conf) {
    if (!conf) return 0;
    let text = ''; try { text = fs.readFileSync(conf, 'utf8'); } catch (_) { return 0; }
    const m = text.match(/^\s*workers\s*=\s*(\d+)/m); return m ? +m[1] : 0;
  }
  function portFree(port) {
    return new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(port, '127.0.0.1', () => s.close(() => res(true))); });
  }
  async function freePort(from) { for (let p = from; p < from + 50; p++) if (await portFree(p)) return p; return from; }
  const canConnect = port => new Promise(res => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); res(true); }); s.once('error', () => res(false)); });
  async function attachDebugger(port, me) {
    for (let i = 0; i < 60 && proc === me; i++) { if (await canConnect(port)) break; await sleep(250); }
    if (proc !== me) return;
    const folder = (vscode.workspace.workspaceFolders || [])[0];
    const ok = await vscode.debug.startDebugging(folder, { type: 'debugpy', request: 'attach', name: 'Odoo (Agent Viewer)', connect: { host: '127.0.0.1', port }, justMyCode: false, subProcess: false });
    if (!ok) vscode.window.showWarningMessage(_t`No pude conectar el depurador al puerto ${port}. Odoo sigue funcionando normalmente.`);
    else hub.viewer({ type: 'odooNote', icon: '🐞', text: _t('Depurador conectado: pon puntos de parada en tu código.') });
  }

  // ---------- Arrancar ----------
  async function start(opts = {}) {
    if (proc) return { ok: true, already: true, ...snapshot() };
    const p = await ensureProfile(!opts.fromClaude);
    if (!p) return { ok: false, error: _t('No hay configuración de Odoo para este proyecto. Ábrela una vez desde VS Code (Odoo: iniciar servidor).') };
    // ¿el puerto lo tiene otro Odoo (por ejemplo el de la terminal)?
    const owners = portOwner(p.port).filter(pid => pid !== process.pid);
    if (owners.length) {
      const ok = await askTakeover(owners, p, opts);
      if (!ok) { setState('external'); external = { pid: owners[0] }; return { ok: false, state, error: _t`El puerto ${p.port} lo usa otro proceso (pid ${owners.join(', ')}), probablemente Odoo abierto en una terminal. Deténlo o acepta que VS Code lo gestione.` }; }
      for (const pid of owners) try { process.kill(pid, 'SIGTERM'); } catch (_) { /* ya terminó */ }
      for (let i = 0; i < 40 && portOwner(p.port).length; i++) await sleep(250);
      if (portOwner(p.port).length) for (const pid of portOwner(p.port)) try { process.kill(pid, 'SIGKILL'); } catch (_) { /* nada */ }
      await sleep(400);
    }
    external = null;
    const args = [p.bin, ...(p.conf ? ['-c', p.conf] : []), ...(p.extra || [])];
    if (p.port && !(p.conf && readConf(p.conf).port === p.port) && !(p.extra || []).some(a => /^(-p|--http-port)/.test(a))) args.push('--http-port=' + p.port);
    const mods = { u: (opts.update || []).filter(Boolean), i: (opts.install || []).filter(Boolean) };
    if ((mods.u.length || mods.i.length) && !p.db) return { ok: false, error: _t('Para actualizar o instalar módulos necesito la base de datos. Elige una con "Odoo: servidor · base de datos".') };
    if (p.db) args.push('-d', p.db);
    if (mods.u.length) args.push('-u', mods.u.join(','));
    if (mods.i.length) args.push('-i', mods.i.join(','));
    linkLog(p); rotateLog();
    errors = []; lastExit = null; startedAt = Date.now(); readyAt = null; httpUp = false; tailBuf = '';
    parser = new LogParser(f => !/\/odoo\/(addons|odoo)\//.test(f) && f.startsWith(path.dirname(path.dirname(p.bin))));
    const debug = opts.debug != null ? !!opts.debug : debugOn;
    const env = { ...process.env, PYTHONUNBUFFERED: '1' };
    let pyArgs = args;
    if (debug) {
      const libs = debugpyLibs();
      if (!libs) {
        debugOn = false;
        vscode.window.showWarningMessage(_t('Para depurar Odoo necesito la extensión "Python Debugger" de Microsoft.'), _t('Instalarla')).then(c => c && vscode.commands.executeCommand('workbench.extensions.installExtension', 'ms-python.debugpy'));
        return { ok: false, error: _t('Falta la extensión Python Debugger (ms-python.debugpy).') };
      }
      debugPort = await freePort(5678);
      env.PYTHONPATH = libs + (env.PYTHONPATH ? path.delimiter + env.PYTHONPATH : '');
      env.PYDEVD_DISABLE_FILE_VALIDATION = '1';
      // con workers > 0 Odoo usa procesos hijos y los puntos de parada no se paran: en depuración, un solo proceso
      if (confWorkers(p.conf) > 0 && !args.some(a => /^--workers/.test(a))) args.push('--workers=0');
      pyArgs = ['-Xfrozen_modules=off', '-m', 'debugpy', '--listen', '127.0.0.1:' + debugPort, ...args];
    }
    debugOn = debug;
    const cmd = `${p.python} ${pyArgs.map(a => /\s/.test(a) ? `"${a}"` : a).join(' ')}`;
    writeLog(`\n===== ${new Date().toLocaleString()} · ${cmd}\n`);
    runId = 'srv' + Date.now();
    const action = mods.u.length ? 'update' : mods.i.length ? 'install' : 'serve';
    hub.viewer({ type: 'odooRun', phase: 'start', id: runId, action, modules: mods.u.length ? mods.u : mods.i.length ? mods.i : ['servidor'], db: p.db || _t('(sin base)') });
    setState('starting');
    watchFile = confLogFile(p) || logFile;
    startTail(true);
    const fd = fs.openSync(logFile, 'a');
    let child;
    try { child = cp.spawn(p.python, pyArgs, { cwd: path.dirname(p.bin), env, detached: true, stdio: ['ignore', fd, fd] }); }
    finally { fs.closeSync(fd); }
    child.on('error', err => writeLog(_t`\nNo pude ejecutar ${p.python}: ${err.message}\n`));
    child.unref();
    const me = proc = { pid: child.pid, child };
    watchExit(me); publish();
    if (debug) attachDebugger(debugPort, me);
    const exited = exitWait;
    // listo = el HTTP responde y la base cargó sus módulos (la petición con ?db= fuerza cargar el registro)
    const deadline = Date.now() + (opts.timeout || 240000);
    let ready = false;
    while (Date.now() < deadline && proc === me) {
      if (httpUp || Date.now() - startedAt > 4000) {
        const code = await httpGet(`http://127.0.0.1:${p.port}/web/login${p.db ? '?db=' + encodeURIComponent(p.db) : ''}`, 120000);
        if (code && code < 500) { ready = true; break; }
      }
      await Promise.race([sleep(700), exited]);
    }
    if (proc !== me) return { ok: false, ...snapshot(), error: _t`Odoo se cerró al arrancar (código ${lastExit && lastExit.code}).`, tail: tail(60) };
    if (!ready) return { ok: false, ...snapshot(), error: _t('Odoo no respondió a tiempo.'), tail: tail(60) };
    await sleep(600);  // errores que se escriben justo después de cargar
    readyAt = Date.now(); setState('running');
    hub.viewer({ type: 'odooRun', phase: 'end', id: runId, status: errors.length ? 'fail' : 'ok', errors: errors.slice(-12).map(x => ({ title: x.title, text: x.text.slice(-3000), frame: x.frame })), secs: (readyAt - startedAt) / 1000 });
    runId = null;  // lo que pase después (errores al usar Odoo) se ve en el estado del servidor, no en el robot
    return { ok: !errors.length, ...snapshot(), secs: (readyAt - startedAt) / 1000, tail: errors.length ? tail(80) : tail(15) };
  }

  function httpGet(url, timeout) {
    return new Promise(res => {
      const req = http.get(url, r => { r.resume(); res(r.statusCode); });
      req.setTimeout(timeout, () => { req.destroy(); res(0); });
      req.on('error', () => res(0));
    });
  }
  function tail(n) {
    const read = f => { try { return fs.readFileSync(f, 'utf8').split('\n').slice(-n).join('\n'); } catch (_) { return ''; } };
    // si Odoo murió antes de abrir su log, el error está en la salida (nuestro archivo)
    return watchFile !== logFile && lastExit && !readyAt ? read(logFile) + '\n' + read(watchFile) : read(watchFile);
  }

  async function askTakeover(pids, p, opts) {
    const allowed = context.globalState.get(profileKey + '.takeover');
    if (allowed) return true;
    const msg = _t`Ya hay un Odoo en el puerto ${p.port} (pid ${pids.join(', ')}), seguramente abierto en una terminal. ¿Lo detengo y lo gestiono desde VS Code? Así Claude podrá reiniciarlo y leer su log.`;
    const c = await vscode.window.showWarningMessage(msg, { modal: !opts.fromClaude }, _t('Sí, gestionarlo aquí'), _t('Sí, y no volver a preguntar'));
    if (c === _t('Sí, y no volver a preguntar')) await context.globalState.update(profileKey + '.takeover', true);
    return !!c;
  }

  // ---------- Detener ----------
  async function stop() {
    if (!proc) {
      const p = profile(); const owners = p ? portOwner(p.port) : [];
      if (state === 'external' && owners.length) { for (const pid of owners) try { process.kill(pid, 'SIGTERM'); } catch (_) { /* nada */ } external = null; await sleep(1500); }
      setState('stopped'); return { ok: true, ...snapshot() };
    }
    const me = proc; setState('stopping');
    killTree(me.pid, 'SIGINT');
    for (let i = 0; i < 40 && proc === me; i++) await sleep(250);
    if (proc === me) { killTree(me.pid, 'SIGKILL'); for (let i = 0; i < 20 && proc === me; i++) await sleep(250); }
    return { ok: true, ...snapshot() };
  }
  const serial = fn => (busy = busy.then(fn, fn));
  const api = {
    start: opts => serial(() => start(opts)),
    stop: () => serial(stop),
    restart: opts => serial(async () => { await stop(); return start(opts); }),
    status: () => Promise.resolve({ ok: true, ...snapshot(), tail: tail(20) }),
  };

  // ---------- Pedidos de Claude (herramienta MCP odoo_server) ----------
  const handled = new Set();
  async function onRequest(name) {
    if (!name.endsWith('.json') || name.endsWith('.result.json')) return;
    const file = path.join(REQ_DIR, name), id = name.slice(0, -5);
    if (handled.has(id)) return;
    let req; try { req = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return; }
    if (!req || req.folder !== folder || Date.now() - (req.at || 0) > 60000) return;
    if (exists(path.join(REQ_DIR, id + '.ack'))) return;  // otra ventana ya lo tomó
    handled.add(id); fs.writeFileSync(path.join(REQ_DIR, id + '.ack'), String(process.pid));
    const opts = { update: req.update || [], install: req.install || [], fromClaude: true };
    let res;
    try {
      res = req.action === 'stop' ? await api.stop() : req.action === 'start' ? await api.start(opts)
          : req.action === 'restart' ? await api.restart(opts) : await api.status();
    } catch (err) { res = { ok: false, error: err.message }; }
    fs.writeFileSync(path.join(REQ_DIR, id + '.result.json'), JSON.stringify(res, null, 1));
    if (req.action !== 'status') vscode.window.setStatusBarMessage(`$(server) Claude: Odoo ${req.action === 'restart' ? _t('reiniciado') : req.action === 'start' ? _t('iniciado') : _t('detenido')}${res.ok ? '' : _t(' (con errores)')}`, 5000);
  }
  const scan = () => { let names = []; try { names = fs.readdirSync(REQ_DIR); } catch (_) { return; } names.forEach(onRequest); };
  let watcher = null;
  try { watcher = fs.watch(REQ_DIR, (_, n) => n && onRequest(n)); } catch (_) { /* sin fs.watch: queda el sondeo */ }
  const poll = setInterval(scan, 1500);
  // limpia pedidos viejos
  const clean = setInterval(() => {
    let names = []; try { names = fs.readdirSync(REQ_DIR); } catch (_) { return; }
    for (const n of names) { try { if (Date.now() - fs.statSync(path.join(REQ_DIR, n)).mtimeMs > 600000) fs.unlinkSync(path.join(REQ_DIR, n)); } catch (_) { /* nada */ } }
  }, 120000);
  context.subscriptions.push({ dispose: () => { if (watcher) watcher.close(); clearInterval(poll); clearInterval(clean); stopTail(); } });

  // ¿hay un Odoo de este proyecto abierto en una terminal?
  (async () => {
    const p = profile() || await ensureProfile(false);
    let prev = null; try { prev = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch (_) { /* primera vez */ }
    const owners = p ? portOwner(p.port) : [];
    if (prev && prev.pid && processAlive(prev.pid) && (prev.state === 'running' || prev.state === 'starting' || prev.state === 'stopping')) {
      // Odoo que arrancó esta extensión antes de recargar la ventana: lo seguimos gestionando
      proc = { pid: prev.pid }; startedAt = prev.startedAt; watchFile = confLogFile(p) || logFile; readyAt = prev.readyAt || Date.now();
      parser = new LogParser(f => !/\/odoo\/(addons|odoo)\//.test(f) && !!p && f.startsWith(path.dirname(path.dirname(p.bin))));
      startTail(true); watchExit(proc); setState('running');
    } else if (owners.length) { external = { pid: owners[0] }; setState('external'); }
    else publish();
  })();

  // ---------- Comandos ----------
  async function pickModules() {
    const picked = await U.pickModules(_t('Módulos a actualizar al reiniciar')); return picked ? picked.map(m => m.name) : null;
  }
  async function menu() {
    const s = snapshot(), items = [];
    if (debugOn && proc) items.push({ label: _t('$(debug-disconnect) Reiniciar sin depurar'), a: 'nodebug' });
    else items.push({ label: proc || state === 'external' ? _t('$(debug-alt) Reiniciar en depuración') : _t('$(debug-alt) Iniciar en depuración'), a: 'debug', description: _t('puntos de parada en VS Code') });
    if (proc || state === 'external') items.push({ label: _t('$(debug-restart) Reiniciar'), a: 'restart' }, { label: _t('$(arrow-up) Reiniciar actualizando módulos…'), a: 'update' }, { label: _t('$(debug-stop) Detener'), a: 'stop' });
    else items.push({ label: _t('$(play) Iniciar'), a: 'start' }, { label: _t('$(arrow-up) Iniciar actualizando módulos…'), a: 'update' });
    items.push({ label: _t('$(output) Ver log'), a: 'log' }, { label: _t('$(database) Cambiar base de datos…'), a: 'db', description: s.db || _t('sin base') }, { label: _t('$(gear) Cambiar odoo-bin / .conf…'), a: 'profile', description: s.conf ? path.basename(s.conf) : '' });
    const it = await vscode.window.showQuickPick(items, { title: `Odoo ${stateText(state)}${s.db ? ' · ' + s.db : ''} · :${s.port}` });
    if (it) run(it.a);
  }
  async function run(a) {
    if (a === 'start') return report(await api.start({}));
    if (a === 'stop') { debugOn = false; return api.stop(); }
    if (a === 'debug') return report(await (proc || state === 'external' ? api.restart({ debug: true }) : api.start({ debug: true })));
    if (a === 'nodebug') return report(await api.restart({ debug: false }));
    if (a === 'restart') return report(await api.restart({}));
    if (a === 'update') { const m = await pickModules(); if (m) report(await api.restart({ update: m })); return; }
    if (a === 'log') return output.show(true);
    if (a === 'db') {
      const p = await ensureProfile(true); if (!p) return;
      const db = await vscode.window.showInputBox({ title: _t('Base de datos para el servidor'), value: p.db, prompt: _t('La que se carga al iniciar y la que se actualiza con -u.') });
      if (db != null) { await context.globalState.update(profileKey, { ...p, db: db.trim() }); publish(); }
      return;
    }
    if (a === 'profile') { const p = await ensureProfile(true, true); if (p) vscode.window.showInformationMessage(`Odoo: ${p.python} ${p.bin}${p.conf ? ' -c ' + p.conf : ''}`); publish(); }
  }
  function report(r) {
    if (!r) return;
    if (r.ok) vscode.window.showInformationMessage(_t`Odoo en marcha en :${r.port}${r.secs ? ` (${r.secs.toFixed(1)} s)` : ''}`);
    else vscode.window.showErrorMessage(`Odoo: ${r.error || (r.errors && r.errors.length ? _t`arrancó con ${r.errors.length} error(es): ${r.errors[0].title}` : _t('algo falló'))}`, _t('Ver log'), _t('Enviar a Claude'))
      .then(c => {
        if (c === _t('Ver log')) output.show(true);
        if (c === _t('Enviar a Claude')) U.sendToClaude(_t`Odoo dio errores al ${r.state === 'running' ? 'arrancar' : 'iniciar'} (base ${r.db}).\n\n` + '```\n' + ((r.errors && r.errors[0] && r.errors[0].text) || r.tail || '').slice(-6000) + _t('\n```\n\nEncuentra la causa y corrígela; después reinicia Odoo con la herramienta odoo_server para comprobarlo.'), _t('el error'));
      });
  }
  context.subscriptions.push(
    vscode.commands.registerCommand('odooKit.server.menu', menu),
    vscode.commands.registerCommand('odooKit.server.start', () => run('start')),
    vscode.commands.registerCommand('odooKit.server.stop', () => run('stop')),
    vscode.commands.registerCommand('odooKit.server.restart', () => run('restart')),
    vscode.commands.registerCommand('odooKit.server.update', () => run('update')),
    vscode.commands.registerCommand('odooKit.server.log', () => run('log')),
  );
  return { ...api, run, snapshot, publish, profile: () => ensureProfile(false) };
}

module.exports = { activate, keyOf, RUN_DIR };
