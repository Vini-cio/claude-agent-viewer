'use strict';
// Capturas del visor de bases (👁 Ver) con datos inventados: un módulo "library" sobre unos pocos modelos estándar.
//   node test/shots-schema.js     → media/db-schema.png, media/db-data.png, media/db-module.png
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');

const root = path.join(__dirname, '..');
// AV_LANG=en → capturas en inglés (media/en-db-*.png)
const EN = process.env.AV_LANG === 'en';
const html = fs.readFileSync(path.join(root, 'schema.html'), 'utf8')
  .replace('/*__I18N__*/', EN ? `window.__I18N = { lang: 'en', en: ${JSON.stringify(require(path.join(root, 'i18n', 'en.json'))).replace(/</g, '\\u003c')} };` : '');

// ---------- esquema de demostración ----------
const F = (n, t, l, o = {}) => ({ n, t, l, f: o.f || 's', m: o.m || '', ...(o.r ? { r: o.r } : {}), ...(o.rf ? { rf: o.rf } : {}), ...(o.rt ? { rt: o.rt } : {}) });
const std = mod => [F('id', 'integer', 'ID', { f: 'so', m: mod }), F('create_uid', 'many2one', 'Created by', { r: 'res.users', m: mod }), F('create_date', 'datetime', 'Created on', { m: mod }),
  F('write_uid', 'many2one', 'Last Updated by', { r: 'res.users', m: mod }), F('write_date', 'datetime', 'Last Updated on', { m: mod })];
const model = (name, label, module, rows, fields) => ({ model: name, label, info: '', table: name.replace(/\./g, '_'), transient: false, abstract: false, manual: false,
  module, hasTable: true, rows, size: 16384 + rows * 900, fields: [...fields.map(f => ({ ...f, m: f.m || module })), ...std(module)] });
const L = 'library';
const models = [
  model('library.book', 'Book', L, 1284, [
    F('name', 'char', 'Title', { f: 'rst' }), F('isbn', 'char', 'ISBN', { f: 'si' }), F('author_ids', 'many2many', 'Authors', { r: 'library.author', rt: 'library_author_library_book_rel' }),
    F('publisher_id', 'many2one', 'Publisher', { r: 'res.partner' }), F('category_id', 'many2one', 'Category', { r: 'library.category', f: 'rs' }),
    F('copy_ids', 'one2many', 'Copies', { r: 'library.copy', rf: 'book_id' }), F('loan_ids', 'one2many', 'Loans', { r: 'library.loan', rf: 'book_id' }),
    F('state', 'selection', 'Status', { f: 'rs' }), F('pages', 'integer', 'Pages'), F('published_date', 'date', 'Published'),
    F('available_count', 'integer', 'Available copies', { f: 'sc' }), F('cover', 'binary', 'Cover'), F('company_id', 'many2one', 'Company', { r: 'res.company' }),
  ]),
  model('library.author', 'Author', L, 412, [
    F('name', 'char', 'Name', { f: 'rs' }), F('birth_date', 'date', 'Born'), F('country_id', 'many2one', 'Country', { r: 'res.country' }),
    F('book_ids', 'many2many', 'Books', { r: 'library.book', rt: 'library_author_library_book_rel' }), F('biography', 'html', 'Biography', { f: 'st' }),
  ]),
  model('library.category', 'Book Category', L, 36, [
    F('name', 'char', 'Name', { f: 'rst' }), F('parent_id', 'many2one', 'Parent', { r: 'library.category' }), F('child_ids', 'one2many', 'Subcategories', { r: 'library.category', rf: 'parent_id' }),
    F('book_count', 'integer', 'Books', { f: 'c' }),
  ]),
  model('library.copy', 'Book Copy', L, 3517, [
    F('book_id', 'many2one', 'Book', { r: 'library.book', f: 'rsi' }), F('barcode', 'char', 'Barcode', { f: 'rsi' }), F('state', 'selection', 'Status', { f: 'rs' }),
    F('shelf', 'char', 'Shelf'), F('loan_ids', 'one2many', 'Loans', { r: 'library.loan', rf: 'copy_id' }),
  ]),
  model('library.loan', 'Loan', L, 9842, [
    F('copy_id', 'many2one', 'Copy', { r: 'library.copy', f: 'rs' }), F('book_id', 'many2one', 'Book', { r: 'library.book', f: 'si' }),
    F('member_id', 'many2one', 'Member', { r: 'res.partner', f: 'rsi' }), F('user_id', 'many2one', 'Librarian', { r: 'res.users' }),
    F('date_start', 'date', 'Start', { f: 'rs' }), F('date_due', 'date', 'Due date', { f: 'rs' }), F('date_return', 'date', 'Returned'),
    F('state', 'selection', 'Status', { f: 'rs' }), F('late_fee', 'monetary', 'Late fee', { f: 'sc' }), F('currency_id', 'many2one', 'Currency', { r: 'res.currency' }),
  ]),
  model('res.partner', 'Contact', 'base', 2210, [
    F('name', 'char', 'Name', { f: 'si' }), F('email', 'char', 'Email'), F('phone', 'char', 'Phone'), F('is_company', 'boolean', 'Is a Company'),
    F('parent_id', 'many2one', 'Related Company', { r: 'res.partner' }), F('child_ids', 'one2many', 'Contact', { r: 'res.partner', rf: 'parent_id' }),
    F('country_id', 'many2one', 'Country', { r: 'res.country' }), F('company_id', 'many2one', 'Company', { r: 'res.company' }),
    F('library_member', 'boolean', 'Library member', { m: L }), F('loan_ids', 'one2many', 'Loans', { r: 'library.loan', rf: 'member_id', m: L }),
  ]),
  model('res.users', 'User', 'base', 14, [F('login', 'char', 'Login', { f: 'rs' }), F('partner_id', 'many2one', 'Related Partner', { r: 'res.partner', f: 'rs' }),
    F('company_id', 'many2one', 'Company', { r: 'res.company', f: 'rs' }), F('active', 'boolean', 'Active')]),
  model('res.company', 'Companies', 'base', 2, [F('name', 'char', 'Company Name', { f: 'rs' }), F('partner_id', 'many2one', 'Partner', { r: 'res.partner', f: 'rs' }),
    F('currency_id', 'many2one', 'Currency', { r: 'res.currency', f: 'rs' })]),
  model('res.country', 'Country', 'base', 250, [F('name', 'char', 'Country Name', { f: 'rst' }), F('code', 'char', 'Country Code'), F('currency_id', 'many2one', 'Currency', { r: 'res.currency' })]),
  model('res.currency', 'Currency', 'base', 170, [F('name', 'char', 'Currency', { f: 'rs' }), F('symbol', 'char', 'Symbol', { f: 'rs' }), F('rounding', 'float', 'Rounding Factor')]),
];
const data = { db: 'demo', lang: 'en_US', size: 48 * 1048576, postgres: 'PostgreSQL 16', tables: 214, installed: ['base', 'library'],
  modules: { base: { author: 'Odoo S.A.', label: 'Base', installed: true, core: true }, library: { author: 'My Company', label: 'Library', installed: true, core: false } }, models };

// código: el módulo library tiene un campo nuevo (ebook_url) que aún no está en la base
const A = '/home/dev/addons/library/models/';
const ent = (m, file, line, kind = 'define') => {
  const fs_ = models.find(x => x.model === m).fields.filter(f => f.m === L && !['id', 'create_uid', 'create_date', 'write_uid', 'write_date'].includes(f.n));
  return { module: L, kind, file: A + file, line, cls: 'X', fields: fs_.map((f, i) => [f.n, f.t[0].toUpperCase() + f.t.slice(1), line + 4 + i * 3]), methods: 6, mixins: [], inherits: [] };
};
const code = { type: 'code', root: '/home/dev', scanned: ['library'], models: {
  'library.book': [ent('library.book', 'book.py', 8)], 'library.author': [ent('library.author', 'author.py', 6)], 'library.category': [ent('library.category', 'category.py', 6)],
  'library.copy': [ent('library.copy', 'copy.py', 6)], 'library.loan': [ent('library.loan', 'loan.py', 9)], 'res.partner': [ent('res.partner', 'res_partner.py', 5, 'extend')] } };
code.models['library.book'][0].fields.push(['ebook_url', 'Char', 61]);

const titles = ['The Silent Orchard', 'Maps of the Inner Sea', 'A Short History of Clocks', 'Winter Light', 'The Glass Engineer', 'Notes from the Valley',
  'Ninety Bridges', 'The Paper Garden', 'Salt and Copper', 'Letters to a Young Coder', 'The Last Lighthouse', 'Small Machines', 'River of Names', 'Quiet Algorithms'];
const cats = [[3, 'Fiction'], [5, 'History'], [8, 'Science'], [11, 'Technology'], [2, 'Poetry']];
const pubs = [[41, 'Northwind Press'], [57, 'Bluebird Books'], [63, 'Atlas Editions']];
const rows = { type: 'rows', model: 'library.book', total: 1284, offset: 0, limit: 50, order: 'id desc', q: '',
  cols: [['id', 'integer', ''], ['name', 'char', ''], ['isbn', 'char', ''], ['category_id', 'many2one', 'library.category'], ['publisher_id', 'many2one', 'res.partner'],
    ['state', 'selection', ''], ['pages', 'integer', ''], ['published_date', 'date', ''], ['available_count', 'integer', '']],
  available: models[0].fields.map(f => f.n).sort(),
  rows: titles.map((t, i) => [1284 - i, t, `978-84-${String(31000 + i * 137).padStart(5, '0')}-${i % 10}`, cats[i % cats.length], pubs[i % pubs.length],
    ['available', 'available', 'on_loan', 'available', 'lost'][i % 5], 140 + (i * 53) % 500, `20${String(10 + (i * 3) % 15)}-0${1 + i % 9}-1${i % 9}`, (i * 7) % 5]) };

// ---------- capturas ----------
const stub = `<style>.card,.more{animation:none!important}#detail{transition:none!important}</style>
<script>window.acquireVsCodeApi = () => ({ postMessage: () => {}, getState: () => ({}), setState: () => {} });</script>`;
const shots = {
  'db-schema.png': 'go("library.book"); dtab = "fields"; select("library.book");',
  'db-data.png': 'go("library.book"); dtab = "data"; select("library.book"); setTimeout(() => send(Object.assign(R, { req: DS.req })), 60);',
  'db-module.png': 'goModule("library");',
};
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-schema-'));
for (const [out, script] of Object.entries(shots)) {
  const run = `<script>
const send = m => window.dispatchEvent(new MessageEvent('message', { data: m })), R = ${JSON.stringify(rows)};
setTimeout(() => { send({ type: 'data', data: ${JSON.stringify(data)}, url: 'http://localhost:8069' }); send(${JSON.stringify(code)});
  setTimeout(() => { ${script} }, 200); }, 100);
</script>`;
  const file = path.join(dir, out + '.html');
  fs.writeFileSync(file, html.replace('<head>', '<head>' + stub).replace('</body>', run + '</body>'));
  const dest = path.join(root, 'media', (EN ? 'en-' : '') + out);
  cp.execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1500,920', '--force-device-scale-factor=1.5',
    '--virtual-time-budget=5000', '--screenshot=' + dest, 'file://' + file], { stdio: 'ignore' });
  console.log(dest);
}
