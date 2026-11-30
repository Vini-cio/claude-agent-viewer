'use strict';
// Prueba de humo del visor: abre index.html en Chrome headless con un acquireVsCodeApi falso,
// le manda mensajes como lo haría la extensión y comprueba lo que se ve.
//   node test/smoke.js            (usa Google Chrome de /Applications o $CHROME)
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const stub = `<script>
window.__errors = []; window.__msgs = [];
window.onerror = (m, s, l, c, e) => { __errors.push(m + ' @' + l + ':' + c); };
window.acquireVsCodeApi = () => ({ postMessage: m => __msgs.push(m), getState: () => ({}), setState: () => {} });
</script>`;
const test = `<script>
const R = {}, send = m => window.dispatchEvent(new MessageEvent('message', { data: m }));
const ok = (k, v) => { R[k] = v; };
const t0 = Date.now() - 60000;
try {
  send({ type: 'odooMode', on: true });
  send({ type: 'mode', mode: 'approve' });
  send({ type: 'session', file: '/tmp/x.jsonl', title: 'Chat de prueba', pinned: false });
  send({ type: 'batch', initial: true, events: [
    { type: 'viewer_prompt', prompt: 'cambia sale.py', _ts: t0 },
    { type: 'assistant', parent_tool_use_id: null, _ts: t0 + 1000, message: { id: 'm1', content: [{ type: 'text', text: 'Voy a editar' }, { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/x/sale.py', old_string: 'a', new_string: 'b' } }] } },
  ] });
  ok('sessionLabel', document.querySelector('#session').textContent);
  ok('mode', document.querySelector('#mode').value);
  send({ type: 'approval', req: { id: 'r1', tool: 'Edit', input: { file_path: '/x/sale.py', old_string: 'a', new_string: 'b' }, toolUseId: 't1',
    suggestions: [{ type: 'addRules', rules: [{ toolName: 'Edit' }], behavior: 'allow', destination: 'session' }] } });
  send({ type: 'approval', req: { id: 'r2', tool: 'Bash', input: { command: 'ls -la' }, suggestions: [] } });
} catch (e) { __errors.push('setup: ' + e.message); }

setTimeout(() => {
  try {
    ok('signKind', sign && sign.kind);
    ok('signOwner', sign && sign.owner && sign.owner.id);
    ok('signHits', hits.filter(h => h.node && h.node.kind === 'sign').length);
    ok('describe', describeReq(approvals[0]));
    openApproval();
    ok('approvalPanel', document.querySelector('#pbody').innerText.slice(0, 200));
    ok('approvalButtons', [...document.querySelectorAll('#pbody .actions.big .btn')].map(b => b.textContent));
    respondApproval(approvals[0], 'always');
    ok('approveMsg', __msgs.filter(m => m.cmd === 'approve').map(m => m.id + ':' + m.decision));
    ok('nextApproval', approvals.length && approvals[0].id);
    send({ type: 'approvalDone', id: 'r2' });
    ok('approvalsLeft', approvals.length);

    send({ type: 'approval', req: { id: 'r3', tool: 'AskUserQuestion', input: { questions: [{ question: '¿Qué base?', header: 'Base', options: [{ label: 'test', description: 'la de pruebas' }, { label: 'prod' }] }] }, suggestions: [] } });
    openApproval();
    ok('questionOptions', [...document.querySelectorAll('#pbody .opt b')].map(b => b.textContent));
    document.querySelector('#pbody .opt').click();
    ok('answerMsg', JSON.stringify(__msgs.filter(m => m.cmd === 'approve').pop()));

    openChats();
    send({ type: 'chats', projects: [{ dir: '/p', name: 'proj', cwd: '/w', count: 2 }], dir: '/p', cwd: '/w', asking: '/p/b.jsonl', viewing: '/p/a.jsonl',
      sessions: [{ file: '/p/a.jsonl', id: 'a', title: 'Chat A', prompt: 'hola', mtime: Date.now() - 5000, cost: 1.2 },
                 { file: '/p/b.jsonl', id: 'b', title: 'Chat B', prompt: 'otro', mtime: Date.now(), cost: 0 }] });
    ok('chatRows', document.querySelectorAll('#cList .crow').length);
    ok('chatDeleteButtons', document.querySelectorAll('#cList .ib.del').length);
    const cb = document.querySelector('#cList .crow input'); cb.checked = true; cb.onchange();
    ok('bulk', document.querySelector('#cBulk').innerText);

    openDbs();
    send({ type: 'dbs', ok: true, url: 'http://localhost:8069', version: '18.0', dbs: ['demo', 'test18'], test: 'test18', connected: 'demo', confDb: 'demo' });
    ok('dbCards', [...document.querySelectorAll('.dbcard .dn')].map(d => d.innerText.replace(/\\s+/g, ' ')));
    send({ type: 'dbs', ok: false, url: 'http://localhost:8069', error: 'El servidor de Odoo no responde', dbs: [] });
    ok('dbError', !!document.querySelector('.errbox'));

    send({ type: 'askState', running: true });
    ok('stopButton', document.querySelector('#askHere').getAttribute('aria-label'));
    send({ type: 'askState', running: false, ok: true, cost: 0.12 });
    ok('hereButton', document.querySelector('#askHere').getAttribute('aria-label'));
    ok('cameraFinite', [cam.x, cam.y, cam.s].every(Number.isFinite));
    ok('chatButtonGone', !document.querySelector('#askChat'));

    const p = document.querySelector('#prompt'); p.value = 'hola';
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    ok('shiftEnterKeeps', p.value === 'hola');
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    ok('enterSends', JSON.stringify(__msgs.filter(m => m.cmd === 'askClaude').pop()));

    send({ type: 'askState', running: false, ok: true, quiet: true });
    send({ type: 'sessionOwner', owner: { pid: 1, where: 'vscode', busy: true, status: 'busy' } });
    ok('ownerBanner', document.querySelector('#owner').classList.contains('show') && document.querySelector('#owner span').textContent);
    const before = __msgs.filter(m => m.cmd === 'askClaude').length;
    p.value = 'otra cosa';
    p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    ok('busyBlocksSend', __msgs.filter(m => m.cmd === 'askClaude').length === before && openNode && openNode.kind === 'busy');
    ok('busyChoices', [...document.querySelectorAll('#pbody .actions .btn')].map(b => b.textContent));
    [...document.querySelectorAll('#pbody .actions .btn')].find(b => b.textContent.includes('copia')).click();
    ok('forkSends', JSON.stringify(__msgs.filter(m => m.cmd === 'askClaude').pop()));
    send({ type: 'askState', running: false, ok: true, quiet: true });
    send({ type: 'sessionOwner', owner: null });
    ok('ownerCleared', !document.querySelector('#owner').classList.contains('show'));

    document.querySelector('#more').click();
    ok('menuOpen', document.querySelector('#menu').classList.contains('open'));
    ok('topButtons', [...document.querySelectorAll('#top .btns > .btn, #top .btns > .seg .btn')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.textContent.trim()));

    send({ type: 'askState', running: false, quiet: true });
    send({ type: 'session', file: '/tmp/y.jsonl', title: 'Pregunta', pinned: false });
    send({ type: 'batch', initial: true, events: [
      { type: 'viewer_prompt', prompt: 'revisa', _ts: t0 },
      { type: 'assistant', parent_tool_use_id: null, _ts: t0 + 1000, message: { id: 'm2', content: [{ type: 'text', text: 'Listo. ¿Quieres que también actualice el módulo?' }] } },
    ] });
  } catch (e) { __errors.push('step: ' + e.message + ' ' + (e.stack || '').split('\\n')[1]); }
  setTimeout(() => {
    try { ok('quickQuestion', sign && sign.kind); } catch (e) { __errors.push('quick: ' + e.message); }
    // pregunta pendiente que solo se ve en el transcript: cartel/globo, sin tarjeta con el JSON
    send({ type: 'session', file: '/tmp/z.jsonl', title: 'Confirmación', pinned: false });
    send({ type: 'batch', initial: true, events: [
      { type: 'viewer_prompt', prompt: 'pídeme confirmación', _ts: Date.now() - 2000 },
      { type: 'assistant', parent_tool_use_id: null, _ts: Date.now() - 1000, message: { id: 'm3', content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: '¿Sigo con la prueba?', header: 'Prueba', options: [{ label: 'Sí' }, { label: 'No' }] }] } }] } },
    ] });
    setTimeout(() => {
      try {
        draw(performance.now());
        ok('waitingSign', sign && sign.kind);
        ok('questionSummary', S.nodes.get('q1').summary);
        ok('noToolCard', S.nodes.get('root').busy === false);
      } catch (e) { __errors.push('waiting: ' + e.message); }
      R.errors = __errors;
      const pre = document.createElement('pre'); pre.id = 'smoke'; pre.textContent = JSON.stringify(R); document.body.append(pre);
    }, 600);
  }, 800);
}, 800);
</script>`;

const page = html.replace('<head>', '<head>' + stub).replace('</body>', test + '</body>');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-smoke-'));
const file = path.join(dir, 'index.html'), shot = path.join(dir, 'screen.png');
fs.writeFileSync(file, page);
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const base = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1400,900', '--virtual-time-budget=4000'];
const dom = cp.execFileSync(chrome, [...base, '--dump-dom', 'file://' + file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
const m = dom.match(/<pre id="smoke">([\s\S]*?)<\/pre>/);
if (!m) { console.error('No salió el resultado (¿error al cargar?)'); process.exit(1); }
const R = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
console.log(JSON.stringify(R, null, 2));
try { cp.execFileSync(chrome, [...base, '--screenshot=' + shot, 'file://' + file], { stdio: 'ignore' }); console.log('Captura: ' + shot); } catch (_) { /* opcional */ }
process.exit(R.errors.length ? 1 : 0);
