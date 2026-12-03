'use strict';
const { t: _t } = require('./i18n');
// Panel de pruebas y logs de Odoo: actualizar / instalar / testear módulos en la base de PRUEBAS,
// con el log interpretado en vivo (errores, tracebacks clicables, tests) en la barra lateral y en el visor animado.
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const U = require('./odoo-util');

const LINE = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d),\d+ \d+ (DEBUG|INFO|WARNING|ERROR|CRITICAL) (\S+) (\S+): ?(.*)$/;
const FRAME = /File "([^"]+)", line (\d+), in (\S+)/g;
const ACTIONS = {
  update: { label: _t('Actualizar'), icon: '🔄', flag: '-u' },
  install: { label: _t('Instalar'), icon: '📥', flag: '-i' },
  test: { label: 'Tests', icon: '🧪', flag: '-u' },
};

// ---------- Intérprete del log ----------
class LogParser {
  constructor(customRoot) { this.customRoot = customRoot; this.cur = null; this.records = []; this.tests = null; }
  push(line) {
    const m = line.match(LINE);
    if (m) {
      this.flush();
      this.cur = { level: m[2], logger: m[4], msg: m[5], lines: [line] };
      const t = m[5].match(/(\d+) failed, (\d+) error\(s\) of (\d+) tests/);
      if (t) this.tests = { failed: +t[1], errors: +t[2], total: +t[3] };
    } else if (this.cur) this.cur.lines.push(line);
  }
  flush() {
    const r = this.cur; this.cur = null;
    if (!r || !(r.level === 'ERROR' || r.level === 'CRITICAL')) return null;
    if (/\d+ failed, \d+ error\(s\) of \d+ tests/.test(r.msg)) return null;  // el resumen ya está en this.tests
    const text = r.lines.join('\n');
    let frame = null, last = null;
    for (const f of text.matchAll(FRAME)) {
      last = { file: f[1], line: +f[2], fn: f[3] };
      if (this.customRoot(f[1])) frame = last;
    }
    frame = frame || last;
    const lastLine = r.lines.map(l => l.trim()).filter(Boolean).pop() || r.msg;
    const test = r.msg.match(/^(FAIL|ERROR): (\S+)/);
    const title = test ? `${test[1] === 'FAIL' ? _t('Test fallido') : _t('Error en test')}: ${test[2].split('.').pop()}`
                       : (/Error|Exception|Warning/.test(lastLine) && r.lines.length > 1 ? lastLine : r.msg).slice(0, 160);
    const err = { title, level: r.level, logger: r.logger, text, frame, test: !!test };
    this.records.push(err);
    return err;
  }
}

// ---------- Árbol lateral ----------
class RunsTree {
  constructor() { this.runs = []; this._ev = new vscode.EventEmitter(); this.onDidChangeTreeData = this._ev.event; }
  refresh() { this._ev.fire(); }
  getTreeItem(el) { return el.item; }
  getChildren(el) {
    if (!el) return this.runs.map(r => ({ run: r, item: runItem(r) }));
    if (el.run) return el.run.errors.map((e, i) => ({ err: e, run: el.run, item: errItem(e, el.run, i) }));
    return [];
  }
}

function runItem(r) {
  const a = ACTIONS[r.action], secs = (((r.end || Date.now()) - r.start) / 1000).toFixed(0);
  const it = new vscode.TreeItem(`${a.label}: ${r.modules.join(', ')}`, r.errors.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
  const t = r.tests ? `${r.tests.total - r.tests.failed - r.tests.errors}/${r.tests.total} tests · ` : '';
  it.description = r.status === 'running' ? _t`en curso… ${secs}s` : `${t}${r.errors.length ? r.errors.length + _t(' error(es) · ') : ''}${secs}s · ${r.db}`;
  it.iconPath = new vscode.ThemeIcon({ running: 'loading~spin', ok: 'pass', fail: 'error', stopped: 'debug-stop' }[r.status],
    r.status === 'ok' ? new vscode.ThemeColor('testing.iconPassed') : r.status === 'fail' ? new vscode.ThemeColor('testing.iconFailed') : undefined);
  it.tooltip = _t`${a.label} ${r.modules.join(', ')} en ${r.db}\n${new Date(r.start).toLocaleString()}`;
  it.contextValue = r.status === 'running' ? 'odooRunActive' : 'odooRun';
  it.command = { command: 'odooKit.showOutput', title: _t('Ver log') };
  return it;
}

function errItem(e, run, i) {
  const it = new vscode.TreeItem(e.title, vscode.TreeItemCollapsibleState.None);
  it.description = e.frame ? `${path.basename(e.frame.file)}:${e.frame.line}` : e.logger;
  it.iconPath = new vscode.ThemeIcon(e.test ? 'beaker' : 'error', new vscode.ThemeColor('testing.iconFailed'));
  it.tooltip = new vscode.MarkdownString('```\n' + e.text.slice(-3000) + '\n```');
  it.contextValue = 'odooError';
  it.command = e.frame ? { command: 'odooKit.openFrame', title: _t('Abrir'), arguments: [e.frame] } : { command: 'odooKit.showOutput', title: _t('Ver log') };
  return it;
}

// ---------- Ejecutor ----------
function activate(context, hub) {
  const tree = new RunsTree();
  const output = vscode.window.createOutputChannel('Odoo', 'log');
  const runDiag = vscode.languages.createDiagnosticCollection('odoo-run');
  let proc = null;
  context.subscriptions.push(output, runDiag, vscode.window.registerTreeDataProvider('odooKit.runs', tree));

  async function database(ask) {
    let db = context.workspaceState.get('odooKit.db');
    if (!db || ask) {
      const conf = U.odooConfig();
      db = await vscode.window.showInputBox({
        title: _t('Base de datos de PRUEBAS'), value: db || (conf && conf.dbName) || '',
        prompt: _t('Aquí se actualizarán módulos y se ejecutarán tests. No uses una base de producción.'), ignoreFocusOut: true,
        validateInput: v => /^[\w.-]+$/.test(v) ? null : _t('Solo letras, números, punto, guion y guion bajo'),
      });
      if (!db) return null;
      await context.workspaceState.update('odooKit.db', db);
    }
    return db;
  }

  async function addonsPath() {
    const conf = U.odooConfig(), src = U.odooSource(), set = new Set();
    for (const p of (conf ? conf.addonsPath : [])) set.add(p);
    if (src) for (const rel of ['addons', 'odoo/addons']) if (U.exists(path.join(src, rel))) set.add(path.join(src, rel));
    for (const m of await U.workspaceModules()) set.add(path.dirname(m.path));  // carpetas de módulos propios/enterprise
    const real = new Map();
    for (const p of set) { let r = p; try { r = fs.realpathSync(p); } catch (_) { continue; } if (!real.has(r)) real.set(r, p); }
    return [...real.values()].join(',');
  }

  async function run(action, modules) {
    if (proc) return vscode.window.showWarningMessage(_t('Odoo: ya hay una ejecución en curso. Detenla o espera a que termine.'));
    const src = U.odooSource();
    if (!src) return vscode.window.showErrorMessage(_t('Odoo: no encontré odoo-bin en el workspace. Configura odooKit.odooBin.'));
    if (!modules) {
      const picked = await U.pickModules(_t`${ACTIONS[action].label} módulo de Odoo`);
      if (!picked) return;
      modules = picked.map(m => m.name);
    }
    const db = await database(false);
    if (!db) return;
    const conf = U.odooConfig();
    const args = [path.join(src, 'odoo-bin')];
    if (conf) args.push('-c', conf.file);
    args.push('-d', db, '--addons-path', await addonsPath(), ACTIONS[action].flag, modules.join(','), '--stop-after-init', '--no-http');
    if (process.platform !== 'win32') args.push('--logfile', '/dev/stdout');
    if (action === 'test') args.push('--test-enable', '--test-tags', modules.map(m => '/' + m).join(','), '--log-level', 'test');

    const ws = U.workspaceRoot(), srcReal = fs.realpathSync(src);
    // un archivo es "del proyecto" si está en el workspace y fuera del código fuente de Odoo
    const parser = new LogParser(f => {
      if (!ws || !f.startsWith(ws)) return false;
      let real = f; try { real = fs.realpathSync(f); } catch (_) { /* archivo que ya no existe */ }
      return !real.startsWith(srcReal + path.sep);
    });
    const r = { id: 'run' + Date.now(), action, modules, db, start: Date.now(), end: null, status: 'running', errors: [], tests: null };
    tree.runs.unshift(r); tree.runs.splice(15); tree.refresh();
    runDiag.clear();
    output.clear(); output.appendLine(`$ ${U.odooPython()} ${args.map(a => /\s/.test(a) ? `"${a}"` : a).join(' ')}\n`);
    hub.viewer({ type: 'odooRun', phase: 'start', id: r.id, action, modules, db });

    proc = cp.spawn(U.odooPython(), args, { cwd: ws, env: { ...process.env, PYTHONUNBUFFERED: '1' } });
    let buf = '', lastPost = 0;
    const onErr = e => {
      r.errors.push(e);
      if (e.frame && U.exists(e.frame.file) && parser.customRoot(e.frame.file)) {
        const uri = vscode.Uri.file(e.frame.file), list = [...(runDiag.get(uri) || [])];
        const d = new vscode.Diagnostic(new vscode.Range(e.frame.line - 1, 0, e.frame.line - 1, 500), `Odoo (${ACTIONS[action].label.toLowerCase()}): ${e.title}`, vscode.DiagnosticSeverity.Error);
        d.source = 'odoo-run'; list.push(d); runDiag.set(uri, list);
      }
      tree.refresh();
      hub.viewer({ type: 'odooRun', phase: 'error', id: r.id, error: slim(e) });
    };
    const feed = chunk => {
      output.append(chunk);
      buf += chunk;
      const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        const before = parser.cur; parser.push(l);
        if (before && before !== parser.cur) { const e = parser.records[parser.records.length - 1]; if (e && !r.errors.includes(e)) onErr(e); }
      }
      if (Date.now() - lastPost > 800) {
        lastPost = Date.now(); r.tests = parser.tests; tree.refresh();
        hub.viewer({ type: 'odooRun', phase: 'progress', id: r.id, tests: parser.tests, errors: r.errors.length, line: lines.filter(l => LINE.test(l)).pop() });
      }
    };
    proc.stdout.on('data', d => feed(d.toString()));
    proc.stderr.on('data', d => feed(d.toString()));
    proc.on('error', err => { output.appendLine(_t`\nNo pude ejecutar ${U.odooPython()}: ${err.message}`); });
    proc.on('close', code => {
      if (buf) parser.push(buf);
      const e = parser.flush(); if (e) onErr(e);
      r.tests = parser.tests; r.end = Date.now();
      r.status = r.status === 'stopped' ? 'stopped' : (code === 0 && !r.errors.length && !(r.tests && (r.tests.failed || r.tests.errors))) ? 'ok' : 'fail';
      proc = null; tree.refresh();
      output.appendLine(_t`\n— terminó con código ${code} (${((r.end - r.start) / 1000).toFixed(1)}s)`);
      hub.viewer({ type: 'odooRun', phase: 'end', id: r.id, status: r.status, tests: r.tests, errors: r.errors.slice(0, 12).map(slim), secs: (r.end - r.start) / 1000 });
      const msg = r.status === 'ok' ? `Odoo: ${ACTIONS[action].label.toLowerCase()} ${modules.join(', ')} OK` + (r.tests ? ` · ${r.tests.total} tests` : '')
        : r.status === 'stopped' ? _t('Odoo: ejecución detenida') : _t`Odoo: ${ACTIONS[action].label.toLowerCase()} ${modules.join(', ')} falló (${r.errors.length} error(es))`;
      (r.status === 'fail' ? vscode.window.showErrorMessage : vscode.window.showInformationMessage)(msg, ...(r.status === 'fail' ? [_t('Ver errores'), _t('Enviar a Claude')] : []))
        .then(choice => {
          if (choice === _t('Ver errores')) vscode.commands.executeCommand('odooKit.runs.focus');
          if (choice === _t('Enviar a Claude') && r.errors[0]) sendError(r.errors[0], r);
        });
    });
  }

  function slim(e) { return { title: e.title, text: e.text.slice(-4000), frame: e.frame, test: e.test }; }

  function prompt(e, r) {
    const where = e.frame ? _t`\nArchivo: ${e.frame.file}:${e.frame.line}` : '';
    return _t`Odoo falló al ${ACTIONS[r.action].label.toLowerCase()} ${r.modules.join(', ')} en la base de pruebas "${r.db}".${where}\n\n` +
      '```\n' + e.text.slice(-6000) + _t('\n```\n\nEncuentra la causa en el código del módulo y corrígela. Después dime qué cambiaste y cómo volver a probarlo.');
  }
  function sendError(e, r) { U.sendToClaude(prompt(e, r), _t('el error')); }

  context.subscriptions.push(
    vscode.commands.registerCommand('odooKit.update', mods => run('update', Array.isArray(mods) ? mods : null)),
    vscode.commands.registerCommand('odooKit.install', mods => run('install', Array.isArray(mods) ? mods : null)),
    vscode.commands.registerCommand('odooKit.test', mods => run('test', Array.isArray(mods) ? mods : null)),
    vscode.commands.registerCommand('odooKit.stop', () => { if (proc) { tree.runs[0].status = 'stopped'; proc.kill('SIGINT'); } }),
    vscode.commands.registerCommand('odooKit.setDatabase', () => database(true).then(db => db && vscode.window.showInformationMessage(_t`Odoo: base de pruebas = ${db}`))),
    vscode.commands.registerCommand('odooKit.clearRuns', () => { tree.runs = tree.runs.filter(r => r.status === 'running'); runDiag.clear(); tree.refresh(); }),
    vscode.commands.registerCommand('odooKit.showOutput', () => output.show(true)),
    vscode.commands.registerCommand('odooKit.openFrame', f => vscode.window.showTextDocument(vscode.Uri.file(f.file), { selection: new vscode.Range(f.line - 1, 0, f.line - 1, 0), preview: true })),
    vscode.commands.registerCommand('odooKit.sendErrorToClaude', el => {
      const e = el && el.err ? el.err : (tree.runs[0] && tree.runs[0].errors[0]);
      if (!e) return vscode.window.showInformationMessage(_t('Odoo: no hay errores para enviar.'));
      sendError(e, el && el.run ? el.run : tree.runs[0]);
    }),
    vscode.commands.registerCommand('odooKit.copyError', el => el && el.err && vscode.env.clipboard.writeText(el.err.text)),
  );
  return { run, prompt, LogParser };
}

module.exports = { activate, LogParser, ACTIONS };
