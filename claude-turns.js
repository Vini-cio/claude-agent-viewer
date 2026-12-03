'use strict';
const { t: _t } = require('./i18n');
// Cambios de un turno de Claude: ver las diferencias de todos los archivos que editó y deshacer el turno.
// Claude Code guarda en el transcript, para cada Edit/Write, el contenido del archivo antes del cambio
// (toolUseResult.originalFile; type 'create' si el archivo no existía). Con eso:
//   antes  = el original de la primera edición del turno
//   después = el original de la primera edición posterior al turno, o el archivo en disco si no la hay
// Los cambios hechos con comandos de terminal (sed, mv, rm…) no quedan registrados y no se ven aquí.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { promptText } = require('./watcher');

const SCHEME = 'claude-turn';

function readLines(file) {
  let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    try { out.push(JSON.parse(line)); } catch (_) { /* línea incompleta */ }
  }
  return out;
}

// prompts del agente principal (marcas de tiempo) + todas las ediciones (también de subagentes), ordenadas
function scan(sessionFile) {
  const main = readLines(sessionFile);
  const prompts = [];
  for (const e of main) if (e.type === 'user' && !e.isSidechain && e.timestamp && promptText(e)) prompts.push(Date.parse(e.timestamp));
  const files = [sessionFile];
  const sub = path.join(path.dirname(sessionFile), path.basename(sessionFile, '.jsonl'), 'subagents');
  try { for (const f of fs.readdirSync(sub)) if (f.endsWith('.jsonl')) files.push(path.join(sub, f)); } catch (_) { /* sin subagentes */ }
  const edits = [];
  for (const f of files) for (const e of f === sessionFile ? main : readLines(f)) {
    const r = e.toolUseResult;
    if (!r || typeof r !== 'object' || typeof r.filePath !== 'string' || !e.timestamp) continue;
    const created = r.type === 'create';
    if (!created && typeof r.originalFile !== 'string') continue;  // versión de Claude Code sin el original: no se puede reconstruir
    edits.push({ ts: Date.parse(e.timestamp), file: r.filePath, before: created ? null : r.originalFile });
  }
  edits.sort((a, b) => a.ts - b.ts);
  return { prompts: prompts.sort((a, b) => a - b), edits };
}

const readNow = f => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } };

// [{file, before, after, now}] del turno que empezó en promptTs (null = el archivo no existía / no existe)
function turnChanges(sessionFile, promptTs) {
  const { prompts, edits } = scan(sessionFile);
  let i = prompts.findIndex(t => Math.abs(t - promptTs) < 1500);
  if (i < 0) return null;
  const start = prompts[i], end = prompts[i + 1] || Infinity;
  const out = new Map();
  for (const e of edits) if (e.ts >= start && e.ts < end && !out.has(e.file)) out.set(e.file, { file: e.file, before: e.before });
  for (const c of out.values()) {
    const later = edits.find(e => e.ts >= end && e.file === c.file);
    c.now = readNow(c.file);
    c.after = later ? later.before : c.now;
    c.changedSince = c.now !== c.after;  // alguien lo cambió después del turno
    // también cuenta lo que no queda en el historial (comandos de terminal, tú a mano): el archivo se tocó después del turno
    if (!later && end !== Infinity) { try { if (fs.statSync(c.file).mtimeMs > end + 2000) c.changedSince = true; } catch (_) { /* no existe */ } }
  }
  return [...out.values()].filter(c => c.before !== c.after);
}

function activate(context) {
  const store = new Map();
  let seq = 0;
  const emitter = new vscode.EventEmitter();
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
    onDidChange: emitter.event,
    provideTextDocumentContent: uri => store.get(uri.query) || '',
  }));
  const virtual = (file, content, label) => {
    const key = `${++seq}-${label}`; store.set(key, content == null ? '' : content);
    if (store.size > 400) store.delete(store.keys().next().value);
    return vscode.Uri.from({ scheme: SCHEME, path: file, query: key });
  };
  const rel = f => vscode.workspace.asRelativePath(f);

  function load(sessionFile, ts) {
    const list = sessionFile ? turnChanges(sessionFile, ts) : null;
    if (list === null) { vscode.window.showWarningMessage(_t('No encontré ese turno en el historial del chat.')); return null; }
    if (!list.length) {
      vscode.window.showInformationMessage(_t('En este turno Claude no cambió archivos con sus herramientas de edición (los cambios hechos con comandos de terminal no quedan registrados).'));
      return null;
    }
    return list;
  }

  async function show(sessionFile, ts, title) {
    const list = load(sessionFile, ts); if (!list) return;
    const items = list.map(c => {
      const left = virtual(c.file, c.before, 'antes');
      // si el archivo sigue como lo dejó Claude, a la derecha va el archivo real (se puede editar ahí mismo)
      const right = !c.changedSince && c.now !== null ? vscode.Uri.file(c.file) : virtual(c.file, c.after, 'despues');
      return { c, left, right };
    });
    const t = _t`Turno: ${title || ''}`.slice(0, 80) + _t` (${list.length} archivo${list.length > 1 ? 's' : ''})`;
    try {
      await vscode.commands.executeCommand('vscode.changes', t, items.map(x => [vscode.Uri.file(x.c.file), x.left, x.right]));
    } catch (_) {  // VS Code sin el editor de varias diferencias: se elige el archivo
      const pick = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items.map(x => ({ label: path.basename(x.c.file), description: rel(x.c.file), x })), { title: t });
      const x = pick && (pick.x || pick); if (!x) return;
      await vscode.commands.executeCommand('vscode.diff', x.left, x.right, _t`${path.basename(x.c.file)} (antes ↔ después del turno)`);
    }
  }

  async function undo(sessionFile, ts, title, busy) {
    const list = load(sessionFile, ts); if (!list) return;
    if (busy) { vscode.window.showWarningMessage(_t('Claude está respondiendo en este chat. Espera a que termine (o pulsa ■ Detener) antes de deshacer un turno.')); return; }
    const clean = list.filter(c => !c.changedSince), dirty = list.filter(c => c.changedSince);
    const lines = list.map(c => `• ${rel(c.file)}${c.before === null ? _t(' (se borra: lo creó Claude)') : ''}${c.changedSince ? _t(' — cambió después del turno') : ''}`).join('\n');
    const detail = _t`${lines}\n\nLos archivos vuelven a como estaban antes del turno. Lo que Claude hizo con comandos de terminal no se deshace.`;
    const opts = dirty.length
      ? [_t`Deshacer solo los ${clean.length} sin cambios posteriores`, _t('Deshacer todo (se pierden los cambios posteriores)')]
      : [_t('Deshacer el turno')];
    if (dirty.length && !clean.length) opts.shift();
    const choice = await vscode.window.showWarningMessage(_t`¿Deshacer el turno "${(title || '').slice(0, 60)}"? (${list.length} archivo${list.length > 1 ? 's' : ''})`, { modal: true, detail }, ...opts);
    if (!choice) return;
    const targets = choice.startsWith(_t('Deshacer solo')) ? clean : list;
    let done = 0; const failed = [];
    for (const c of targets) {
      try {
        if (c.before === null) { if (fs.existsSync(c.file)) await vscode.workspace.fs.delete(vscode.Uri.file(c.file), { useTrash: true }); }
        else {
          // si el archivo está abierto con cambios sin guardar, se sobrescribe en el editor para no perderlos sin avisar
          const doc = vscode.workspace.textDocuments.find(d => d.uri.fsPath === c.file);
          if (doc && doc.isDirty) { failed.push(_t`${rel(c.file)} (tiene cambios sin guardar)`); continue; }
          fs.mkdirSync(path.dirname(c.file), { recursive: true });
          fs.writeFileSync(c.file, c.before);
        }
        done++;
      } catch (err) { failed.push(`${rel(c.file)} (${err.message})`); }
    }
    if (failed.length) vscode.window.showWarningMessage(_t`Deshice ${done} archivo(s). No pude con: ${failed.join(', ')}`);
    else vscode.window.showInformationMessage(_t`Turno deshecho: ${done} archivo(s) como estaban antes.`, _t('Ver cómo quedó')).then(c => c && show(sessionFile, ts, title));
  }

  return { show, undo, turnChanges };
}

module.exports = { activate, turnChanges };
