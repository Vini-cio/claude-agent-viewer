'use strict';
const { t: _t } = require('./i18n');
// Correcciones rápidas (la bombilla 💡 / Cmd+.) para los avisos de Odoo.
// Las que son seguras y mecánicas se aplican directo; el resto se le pide a Claude con el contexto exacto.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const U = require('./odoo-util');

const SOURCES = new Set(['odoo-kit', 'oca', 'odoo-run']);
const ACCESS_HEADER = 'id,name,model_id:id,group_id:id,perm_read,perm_write,perm_create,perm_unlink';

class OdooFixes {
  provideCodeActions(doc, range, ctx) {
    const out = [];
    for (const d of ctx.diagnostics) {
      if (!SOURCES.has(d.source)) continue;
      const m = d.message, file = doc.uri.fsPath, root = U.moduleRoot(file);
      let fix = null;
      // 1) archivo .py no importado en su __init__.py
      let r = m.match(/^(.+?)\.py no está importado en (.+?) \(falta `from \. import (\w+)`\)/);
      if (r && root) fix = appendLine(_t`Importar ${r[3]} en ${r[2]}`, path.join(root, r[2]), `from . import ${r[3]}`);
      // 2) carpeta no importada en el __init__.py del módulo
      r = !fix && m.match(/^La carpeta (\w+)\/ no está importada en el __init__\.py del módulo/);
      if (r && root) fix = appendLine(_t`Importar ${r[1]}/ en el __init__.py del módulo`, path.join(root, '__init__.py'), `from . import ${r[1]}`);
      // 3) carpeta sin __init__.py
      r = !fix && m.match(/^La carpeta (.+?)\/ no tiene __init__\.py/);
      if (r && root) {
        fix = new vscode.CodeAction(_t`Crear ${r[1]}/__init__.py`, vscode.CodeActionKind.QuickFix);
        const we = new vscode.WorkspaceEdit(), init = vscode.Uri.file(path.join(root, r[1], '__init__.py'));
        we.createFile(init, { ignoreIfExists: true }); we.insert(init, new vscode.Position(0, 0), `from . import ${path.basename(file, '.py')}\n`);
        fix.edit = we;
      }
      // 4) archivo de datos que no está en el manifest
      r = !fix && m.match(/^(.+?) no está en 'data' \(ni 'demo'\) del __manifest__\.py/);
      if (r && root) fix = addToManifest(root, r[1].split(path.sep).join('/'));
      // 5) <tree> → <list>
      if (!fix && /la vista <tree> se llama <list>/.test(m)) fix = replaceAll(doc, _t('Cambiar <tree> por <list> en este archivo'), [[/<tree(\s|>|\/)/g, '<list$1'], [/<\/tree>/g, '</list>']]);
      // 6) view_mode tree → list
      if (!fix && /view_mode usa 'list'/.test(m)) fix = replaceAll(doc, _t("Cambiar 'tree' por 'list' en view_mode"), [[/(name=["']view_mode["'][^>]*>[^<]*?)\btree\b/g, '$1list']]);
      // 7) cabecera del CSV de permisos
      if (!fix && /^Cabecera incorrecta/.test(m)) {
        fix = new vscode.CodeAction(_t('Poner la cabecera correcta de ir.model.access.csv'), vscode.CodeActionKind.QuickFix);
        const we = new vscode.WorkspaceEdit(); we.replace(doc.uri, doc.lineAt(0).range, ACCESS_HEADER); fix.edit = we;
      }
      // 8) licencia que falta en el manifest
      if (!fix && /falta la clave 'license'|la licencia debe ser AGPL-3 o LGPL-3/.test(m)) {
        for (const lic of ['LGPL-3', 'AGPL-3']) {
          const a = setManifestKey(doc, 'license', lic, _t`Usar licencia ${lic}`);
          if (a) { a.diagnostics = [d]; out.push(a); }
        }
      }
      if (fix) { fix.diagnostics = [d]; fix.isPreferred = true; out.push(fix); }
      // Siempre: pedírselo a Claude con el contexto exacto
      const ask = new vscode.CodeAction(_t('💬 Pedir a Claude que lo corrija'), vscode.CodeActionKind.QuickFix);
      ask.diagnostics = [d];
      ask.command = { command: 'odooKit.askClaudeFix', title: _t('Pedir a Claude'), arguments: [file, d.range.start.line + 1, m] };
      out.push(ask);
    }
    return out;
  }
}

function appendLine(title, target, line) {
  const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  const we = new vscode.WorkspaceEdit(), uri = vscode.Uri.file(target);
  let text = ''; try { text = fs.readFileSync(target, 'utf8'); } catch (_) { we.createFile(uri, { ignoreIfExists: true }); }
  const lines = text.split('\n'), lastLine = Math.max(0, lines.length - 1);
  const prefix = text && !text.endsWith('\n') ? '\n' : '';
  we.insert(uri, new vscode.Position(lastLine, lines[lastLine].length), `${prefix}${line}\n`);
  a.edit = we;
  return a;
}

function addToManifest(root, rel) {
  const file = path.join(root, '__manifest__.py');
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  const start = text.search(/["']data["']\s*:\s*\[/);
  if (start < 0) return null;
  // fin de la lista: el ']' que cierra el '[' de data
  let i = text.indexOf('[', start), depth = 0, end = -1;
  for (; i < text.length; i++) { if (text[i] === '[') depth++; if (text[i] === ']' && --depth === 0) { end = i; break; } }
  if (end < 0) return null;
  const before = text.slice(0, end), lastNl = before.lastIndexOf('\n');
  const indentMatch = text.slice(start, end).match(/\n(\s+)["']/);
  const indent = indentMatch ? indentMatch[1] : '        ';
  const pos = posAt(text, lastNl >= start ? lastNl + 1 : end);
  const insert = lastNl >= start ? `${indent}"${rel}",\n` : `"${rel}", `;
  const a = new vscode.CodeAction(_t`Agregar "${rel}" a 'data' del __manifest__.py`, vscode.CodeActionKind.QuickFix);
  const we = new vscode.WorkspaceEdit(); we.insert(vscode.Uri.file(file), pos, insert); a.edit = we;
  return a;
}

function setManifestKey(doc, key, value, title) {
  if (path.basename(doc.fileName) !== '__manifest__.py') return null;
  const text = doc.getText(), re = new RegExp(`(["']${key}["']\\s*:\\s*)["'][^"']*["']`);
  const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix), we = new vscode.WorkspaceEdit();
  const m = text.match(re);
  if (m) {
    const s = text.indexOf(m[0]);
    we.replace(doc.uri, new vscode.Range(doc.positionAt(s), doc.positionAt(s + m[0].length)), `${m[1]}"${value}"`);
  } else {
    const v = text.match(/\n(\s*)["']version["'][^\n]*\n/);
    if (!v) return null;
    const s = text.indexOf(v[0]) + v[0].length;
    we.insert(doc.uri, doc.positionAt(s), `${v[1]}"${key}": "${value}",\n`);
  }
  a.edit = we;
  return a;
}

function replaceAll(doc, title, pairs) {
  const text = doc.getText();
  let out = text;
  for (const [re, rep] of pairs) out = out.replace(re, rep);
  if (out === text) return null;
  const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix), we = new vscode.WorkspaceEdit();
  we.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), out);
  a.edit = we;
  return a;
}

function posAt(text, offset) {
  const before = text.slice(0, offset), line = (before.match(/\n/g) || []).length;
  return new vscode.Position(line, offset - (before.lastIndexOf('\n') + 1));
}

function activate(context) {
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider([{ scheme: 'file', language: 'python' }, { scheme: 'file', language: 'xml' }, { scheme: 'file', pattern: '**/*.csv' }],
      new OdooFixes(), { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.commands.registerCommand('odooKit.askClaudeFix', (file, line, message) => U.sendToClaude(
      _t`En ${file} (línea ${line}) el revisor de Odoo dice:\n"${message}"\n\nCorrígelo siguiendo las convenciones de Odoo de este proyecto y dime qué cambiaste.`, _t('el pedido'))),
  );
}

module.exports = { activate, OdooFixes };
