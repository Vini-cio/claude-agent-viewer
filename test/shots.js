'use strict';
// Capturas para el README / Marketplace con una escena de demostración (datos inventados).
//   node test/shots.js            → media/office.png, media/office-styles.png, media/files.png, media/usage.png, media/odoo-server.png
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const stub = `<script>
window.acquireVsCodeApi = () => ({ postMessage: () => {}, getState: () => ({}), setState: () => {} });
</script>`;
const scene = shot => `<script>
(() => {
const send = m => window.dispatchEvent(new MessageEvent('message', { data: m }));
const now = Date.now(), T = now - 95000;
const A = (id, ts, content, parent, out, ctx) => ({ type: 'assistant', parent_tool_use_id: parent || null, _ts: ts,
  message: { id, model: parent ? 'claude-haiku-5-5' : 'claude-opus-5-5', usage: { input_tokens: 4, cache_read_input_tokens: ctx || 30000, output_tokens: out || 400 }, content } });
const U = (ts, id, parent) => ({ type: 'user', parent_tool_use_id: parent || null, _ts: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const M = '/home/dev/addons/sale_volume_discount/';
send({ type: 'odooMode', on: true }); send({ type: 'mode', mode: 'approve' });
const S0 = ${JSON.stringify(shot)}; if (S0.startsWith('office')) { setView('office'); setOfficeStyle(S0 === 'office' ? 'night' : 'cyber'); }
send({ type: 'session', file: '/demo/chat.jsonl', title: 'Descuento por volumen en ventas', pinned: false });
send({ type: 'odooServer', state: 'running', text: 'en marcha', port: 8069, db: 'demo', conf: '/home/dev/odoo.conf', bin: '/home/dev/odoo/odoo-bin', python: '/home/dev/venv/bin/python', readyAt: now - 60000, errors: [] });
send({ type: 'batch', initial: true, events: [
  { type: 'viewer_prompt', prompt: '¿Qué módulos de ventas tenemos?', _ts: T - 900000 },
  A('h1', T - 890000, [{ type: 'tool_use', id: 'h1g', name: 'Glob', input: { pattern: '**/sale*/__manifest__.py' } }], null, 900, 31000), U(T - 885000, 'h1g'),
  A('h2', T - 880000, [{ type: 'text', text: 'Hay 4 módulos de ventas.' }], null, 1300, 33000),
  { type: 'viewer_prompt', prompt: 'Revisa cómo se calculan los precios', _ts: T - 600000 },
  A('h3', T - 590000, [{ type: 'tool_use', id: 'h3r', name: 'Read', input: { file_path: '/home/dev/addons/sale_pricing/models/product_pricelist.py' } }], null, 2100, 46000), U(T - 585000, 'h3r'),
  A('h4', T - 580000, [{ type: 'text', text: 'Las reglas están en la tarifa.' }], null, 2600, 52000),
  { type: 'viewer_prompt', prompt: 'Añade un descuento por volumen al pedido de venta, con sus tests', _ts: T },
  A('c1', T + 2000, [{ type: 'text', text: 'Reparto el trabajo en tres.' },
    { type: 'tool_use', id: 'ag1', name: 'Agent', input: { subagent_type: 'Explore', description: 'dónde se calculan los precios' } },
    { type: 'tool_use', id: 'ag2', name: 'Agent', input: { subagent_type: 'odoo-test-writer', description: 'tests del descuento' } },
    { type: 'tool_use', id: 'ag3', name: 'Agent', input: { subagent_type: 'odoo-reviewer', description: 'revisar el módulo' } }], null, 1800, 61000),
  A('s1', T + 8000, [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: '_compute_amount', path: '/home/dev/addons' } }], 'ag1', 300, 9000), U(T + 12000, 'g1', 'ag1'),
  A('s2', T + 14000, [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: M + 'models/sale_order_line.py' } }], 'ag1', 500, 12000), U(T + 18000, 'r1', 'ag1'),
  A('t1', T + 9000, [{ type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: M + 'tests/__init__.py' } }], 'ag2', 200, 8000), U(T + 11000, 'r2', 'ag2'),
  A('t2', now - 9000, [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: M + 'tests/test_volume_discount.py', content: '…' } }], 'ag2', 2400, 15000),
  A('v1', now - 7000, [{ type: 'tool_use', id: 'r3', name: 'Read', input: { file_path: M + '__manifest__.py' } }], 'ag3', 250, 9000),
  U(T + 40000, 'ag1'),
  A('c2', now - 5000, [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: M + 'models/sale_order_line.py', old_string: 'a', new_string: 'b' } },
    { type: 'tool_use', id: 'r4', name: 'Read', input: { file_path: M + 'views/sale_order_views.xml' } }], null, 3200, 68000), U(now - 3000, 'r4'),
] });
send({ type: 'sessionCost', cost: 1.86, models: { 'claude-opus-5-5': { costUSD: 1.71, outputTokens: 11900 }, 'claude-haiku-5-5': { costUSD: 0.15, outputTokens: 3650 } } });
send({ type: 'limits', windows: { five_hour: { utilization: .42 }, seven_day: { utilization: .18 } } });
setTimeout(() => {
  const s = ${JSON.stringify(shot)};
  document.getElementById('toasts').innerHTML = '';
  if (s.startsWith('office')) { setView('office'); setOfficeStyle(s === 'office' ? 'night' : 'cyber'); }
  if (s === 'files') setView('files');
  if (s === 'usage') setView('usage');
  if (s === 'server') { setView('scene'); document.getElementById('panel').style.transition = 'none'; openServer(); }
  setTimeout(() => { document.getElementById('toasts').innerHTML = ''; }, 900);
}, 1200);
})();
</script>`;

const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-shots-'));
const shots = { office: 'office.png', 'office-cyber': 'office-styles.png', files: 'files.png', usage: 'usage.png', server: 'odoo-server.png' };
for (const [name, out] of Object.entries(shots)) {
  const file = path.join(dir, name + '.html');
  fs.writeFileSync(file, html.replace('<head>', '<head>' + stub).replace('</body>', scene(name) + '</body>'));
  const dest = path.join(root, 'media', out);
  cp.execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1500,920', '--force-device-scale-factor=1.5',
    '--virtual-time-budget=5000', '--screenshot=' + dest, 'file://' + file], { stdio: 'ignore' });
  console.log(dest);
}
