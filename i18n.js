'use strict';
// Idioma de la extensión: español (el texto original del código) o inglés (i18n/en.json, clave = texto en español).
// Ajuste agentViewer.language: "auto" (el idioma de VS Code), "es" o "en".
//   _t('Texto')                 → texto traducido
//   _t`Base ${name} creada.`    → plantilla: la clave es 'Base {} creada.' y los valores se colocan en orden
//                                  (la traducción puede usar {0}, {1}… para cambiarlos de orden)
const vscode = require('vscode');
const EN = require('./i18n/en.json');

let lang = null;

function resolve() {
  const set = vscode.workspace.getConfiguration('agentViewer').get('language') || 'auto';
  lang = set === 'auto' ? (/^es\b/i.test(vscode.env.language || '') ? 'es' : 'en') : (set === 'en' ? 'en' : 'es');
  return lang;
}
const current = () => lang || resolve();

function fill(tpl, vals) {
  if (/\{\d+\}/.test(tpl)) return tpl.replace(/\{(\d+)\}/g, (m, i) => String(vals[+i]));
  let k = 0;
  return tpl.replace(/\{\}/g, () => String(vals[k++]));
}

function t(strings, ...vals) {
  const en = current() === 'en';
  if (Array.isArray(strings) && strings.raw) {
    const key = strings.join('{}');
    if (en && EN[key] != null) return fill(EN[key], vals);
    let s = strings[0];
    vals.forEach((v, i) => { s += String(v) + strings[i + 1]; });
    return s;
  }
  const key = String(strings);
  return en && EN[key] != null ? EN[key] : key;
}

// para las vistas web: <script> que define window.__I18N antes del código de la página
function webPrelude() {
  return current() === 'en' ? `window.__I18N = { lang: 'en', en: ${JSON.stringify(EN).replace(/</g, '\\u003c')} };` : `window.__I18N = { lang: 'es', en: {} };`;
}

module.exports = { t, resolve, current, webPrelude };
