'use strict';
const { t: _t } = require('./i18n');
// Ayudante OCA: revisar un módulo con las reglas de la OCA, ejecutar pre-commit, crear readme/ y preparar migraciones.
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const U = require('./odoo-util');

const SEVERITY = { error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning, info: vscode.DiagnosticSeverity.Information };

function activate(context, hub) {
  const ocaDiag = vscode.languages.createDiagnosticCollection('odoo-oca');
  context.subscriptions.push(ocaDiag);
  const checker = U.scriptPath(context, 'check_odoo.py');
  const python = () => U.cfg().get('pythonPath') || 'python3';

  async function oneModule(uri, title) {
    const root = (uri && uri.fsPath && U.moduleRoot(uri.fsPath)) || (vscode.window.activeTextEditor && U.moduleRoot(vscode.window.activeTextEditor.document.fileName));
    if (root) return root;
    const picked = await U.pickModules(title, false);
    return picked ? picked[0].path : null;
  }

  function gitRoot(dir) {
    try { return cp.execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim(); } catch (_) { return null; }
  }

  async function check(uri) {
    const root = await oneModule(uri, _t('OCA: revisar módulo'));
    if (!root) return;
    cp.execFile(python(), [checker, '--oca', root], { timeout: 60000, env: { ...process.env, ODOO_KIT_LANG: require('./i18n').current() } }, (err, stdout) => {
      let probs = []; try { probs = JSON.parse(stdout || '[]'); } catch (_) { /* nada */ }
      ocaDiag.clear();
      const byFile = new Map();
      for (const p of probs) {
        const line = Math.max(0, (p.line || 1) - 1);
        const d = new vscode.Diagnostic(new vscode.Range(line, 0, line, 500), p.message, SEVERITY[p.level] ?? SEVERITY.error);
        d.source = 'oca';
        (byFile.get(p.file) || byFile.set(p.file, []).get(p.file)).push(d);
      }
      for (const [f, ds] of byFile) ocaDiag.set(vscode.Uri.file(f), ds);
      const n = l => probs.filter(p => p.level === l).length;
      const name = path.basename(root);
      hub.viewer({ type: 'odooNote', icon: n('error') ? '🟠' : '🟢', text: _t`OCA ${name}: ${n('error')} errores, ${n('warning')} avisos, ${n('info')} recomendaciones` });
      if (!probs.length) return vscode.window.showInformationMessage(_t`OCA: ${name} cumple las reglas revisadas.`);
      vscode.commands.executeCommand('workbench.actions.view.problems');
      vscode.window.showWarningMessage(_t`OCA: ${name} tiene ${n('error')} error(es), ${n('warning')} aviso(s) y ${n('info')} recomendación(es).`, _t('Crear readme/'), _t('Pedir a Claude que lo arregle'))
        .then(c => {
          if (c === _t('Crear readme/')) readme(vscode.Uri.file(root));
          if (c === _t('Pedir a Claude que lo arregle')) U.sendToClaude(_t`Usa /odoo-kit:oca-check en ${root} y corrige lo que reporte para dejar el módulo listo para un PR en la OCA. Antes de ejecutar pre-commit, avísame.`, _t('el pedido'));
        });
    });
  }

  async function preCommit(uri) {
    const root = await oneModule(uri, _t('OCA: pre-commit del módulo'));
    if (!root) return;
    const repo = gitRoot(root);
    if (!repo) return vscode.window.showWarningMessage(_t('OCA: el módulo no está en un repositorio git.'));
    if (!U.exists(path.join(repo, '.pre-commit-config.yaml'))) return vscode.window.showWarningMessage(_t('OCA: el repo no tiene .pre-commit-config.yaml (usa la plantilla oca-addons-repo-template).'));
    const ok = await vscode.window.showWarningMessage(_t`pre-commit puede MODIFICAR archivos de ${path.basename(root)} (formato, README.rst, icono). ¿Ejecutar?`, { modal: true }, _t('Ejecutar'));
    if (ok !== _t('Ejecutar')) return;
    const t = vscode.window.createTerminal({ name: `OCA pre-commit: ${path.basename(root)}`, cwd: repo });
    t.show();
    const rel = path.relative(repo, root);
    t.sendText(`command -v pre-commit >/dev/null || { echo "Instala pre-commit: pip install pre-commit"; exit 1; } ; pre-commit run --files $(git ls-files "${rel}") ; git status --short "${rel}"`);
    hub.viewer({ type: 'odooNote', icon: '🧹', text: _t`pre-commit de la OCA en ${path.basename(root)}` });
  }

  async function readme(uri) {
    const root = await oneModule(uri, _t('OCA: crear readme/'));
    if (!root) return;
    const dir = path.join(root, 'readme');
    fs.mkdirSync(dir, { recursive: true });
    let who = _t('Tu Nombre <tu@email.com>');
    try { const n = cp.execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' }).trim(); if (n) who = n; } catch (_) { /* sin git */ }
    let man = {}; try { man = fs.readFileSync(path.join(root, '__manifest__.py'), 'utf8'); } catch (_) { /* nada */ }
    const title = (String(man).match(/["']name["']\s*:\s*["']([^"']+)/) || [])[1] || path.basename(root);
    const files = {
      'DESCRIPTION.md': _t`Este módulo ${title.toLowerCase()}...\n\n<!-- Explica qué hace el módulo y para quién, en 2-4 frases. -->\n`,
      'USAGE.md': _t`Para usar este módulo:\n\n1. ...\n2. ...\n`,
      'CONTRIBUTORS.md': `- ${who}\n`,
    };
    const created = [];
    for (const [f, txt] of Object.entries(files)) {
      const p = path.join(dir, f);
      if (!['.md', '.rst'].some(ext => U.exists(path.join(dir, f.replace('.md', ext))))) { fs.writeFileSync(p, txt); created.push(f); }
    }
    if (!created.length) return vscode.window.showInformationMessage(_t('OCA: readme/ ya tiene sus fragmentos.'));
    vscode.window.showTextDocument(vscode.Uri.file(path.join(dir, created[0])));
    vscode.window.showInformationMessage(_t`OCA: creé readme/${created.join(', readme/')}. Complétalos (o pídeselo a Claude).`);
  }

  async function migration(uri) {
    const root = await oneModule(uri, _t('OCA: preparar migración'));
    if (!root) return;
    const name = path.basename(root);
    let manText = ''; try { manText = fs.readFileSync(path.join(root, '__manifest__.py'), 'utf8'); } catch (_) { /* nada */ }
    const from = ((manText.match(/["']version["']\s*:\s*["'](\d+)\.0/) || [])[1]) || '';
    const options = ['16.0', '17.0', '18.0', '19.0', '20.0'].filter(v => !from || +v > +from);
    const to = await vscode.window.showQuickPick(options, { title: _t`Migrar ${name}` + (from ? _t` desde ${from}.0` : ''), placeHolder: _t('Versión destino') });
    if (!to) return;
    const src = from ? `${from}.0` : _t('<versión-origen>');
    const md = `# Migración de ${name}: ${src} → ${to}

Proceso de la OCA. Confírmalo en la wiki: https://github.com/OCA/maintainer-tools/wiki/Migration-to-version-${to}

## 1. Rama con el historial del módulo

\`\`\`bash
git fetch origin
git checkout -b ${to}-mig-${name} origin/${to}
git format-patch --keep-subject --stdout origin/${to}..origin/${src} -- ${name} | git am -3 --keep
\`\`\`

## 2. Correcciones automáticas

\`\`\`bash
pre-commit run -a   # luego: git add -A && git commit -m "[IMP] ${name}: pre-commit auto fixes" --no-verify
pip install odoo-module-migrator   # opcional
odoo-module-migrator --directory . --modules ${name} --init-version-name ${src} --target-version-name ${to}
\`\`\`

## 3. Migración

- [ ] Subir \`version\` en el manifest a \`${to}.1.0.0\`
- [ ] Adaptar el código a los cambios de API de ${to} (pídeselo a Claude: \`odoo-kit:odoo-migrator\`)
- [ ] Scripts en \`migrations/${to}.1.0.0/\` solo si cambian datos o campos almacenados
- [ ] El módulo instala en ${to}: *Agent Viewer → Odoo: instalar módulo*
- [ ] Pasan los tests: *Agent Viewer → Odoo: ejecutar tests*
- [ ] \`git commit -m "[MIG] ${name}: Migration to ${to}"\`
- [ ] PR contra \`OCA/<repo>\` rama \`${to}\` con título \`[${to}][MIG] ${name}: Migration to ${to}\`
`;
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: md });
    await vscode.window.showTextDocument(doc);
    const c = await vscode.window.showInformationMessage(_t`Checklist de migración de ${name} a ${to} lista.`, _t('Pedir a Claude que lo migre'));
    if (c) U.sendToClaude(_t`Usa el subagente odoo-kit:odoo-migrator para migrar el módulo ${name} (${root}) de ${src} a ${to}, siguiendo el proceso de la OCA. Antes de tocar git, muéstrame los comandos.`, _t('el pedido'));
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('odooKit.ocaCheck', check),
    vscode.commands.registerCommand('odooKit.ocaPreCommit', preCommit),
    vscode.commands.registerCommand('odooKit.ocaReadme', readme),
    vscode.commands.registerCommand('odooKit.ocaMigration', migration),
  );
}

module.exports = { activate };
