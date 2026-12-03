'use strict';
// Lee en vivo las sesiones que Claude Code guarda en ~/.claude/projects y las convierte
// al mismo formato de eventos que usa la página (el de `claude -p --output-format stream-json`).
// No depende de VS Code, así se puede probar con node.

const fs = require('fs');
const path = require('path');
const os = require('os');

const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const projectsRoot = () => path.join(claudeHome(), 'projects');

// Claude Code nombra la carpeta del proyecto reemplazando todo lo que no es alfanumérico por '-'
function projectDirFor(folder) {
  if (!folder) return null;
  const dir = path.join(projectsRoot(), folder.replace(/[^a-zA-Z0-9]/g, '-'));
  return fs.existsSync(dir) ? dir : null;
}

function listSessions(dir) {
  const dirs = dir ? [dir] : safeReaddir(projectsRoot()).map(d => path.join(projectsRoot(), d));
  const out = [];
  for (const d of dirs) {
    for (const f of safeReaddir(d)) {
      if (!f.endsWith('.jsonl')) continue;
      const file = path.join(d, f);
      try { out.push({ file, mtime: fs.statSync(file).mtimeMs }); } catch (_) { /* borrado */ }
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

function safeReaddir(d) { try { return fs.readdirSync(d); } catch (_) { return []; } }

// Título y primer prompt de una sesión, para el selector
function describeSession(file) {
  let title = null, prompt = null;
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch (_) { continue; }
      if (e.type === 'ai-title' && e.aiTitle) title = e.aiTitle;
      if (!prompt) { const p = promptText(e); if (p) prompt = p; }
    }
  } catch (_) { /* ilegible */ }
  return { title, prompt };
}

const NOISE = /^\s*(<system-reminder>|<local-command|<command-|<task-notification>|Caveat:)/;

// Devuelve el texto si la línea es un prompt real del usuario (no un resultado de herramienta ni un recordatorio)
function promptText(e) {
  if (e.type !== 'user' || e.isMeta || !e.message || e.isSidechain) return null;
  const c = e.message.content;
  let text;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some(b => b.type === 'tool_result')) return null;
    text = c.filter(b => b.type === 'text').map(b => b.text).join('\n');
  }
  if (!text || !text.trim() || NOISE.test(text)) return null;
  return text.trim();
}

// Línea del transcript → evento del visor (o null)
function convert(e, parent) {
  const ts = e.timestamp ? Date.parse(e.timestamp) : Date.now();
  if (e.type === 'ai-title' && e.aiTitle && !parent) return { type: 'viewer_title', title: e.aiTitle, _ts: ts };
  if (!e.message || typeof e.message !== 'object') return null;
  if (e.type === 'assistant') {
    const m = e.message;
    return { type: 'assistant', parent_tool_use_id: parent, _ts: ts,
             message: { id: m.id, model: m.model, usage: m.usage, content: Array.isArray(m.content) ? m.content : [] } };
  }
  if (e.type === 'user') {
    if (!parent) { const p = promptText(e); if (p) return { type: 'viewer_prompt', prompt: p, _ts: ts }; }
    const c = Array.isArray(e.message.content) ? e.message.content.filter(b => b.type === 'tool_result') : [];
    if (c.length) return { type: 'user', parent_tool_use_id: parent, _ts: ts, message: { content: c } };
  }
  return null;
}

class SessionWatcher {
  // post(events[]) recibe los eventos nuevos, ya ordenados por tiempo
  constructor(file, post, { interval = 400, allTurns = false } = {}) {
    this.file = file;
    this.allTurns = allTurns;
    this.subDir = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
    this.post = post;
    this.offsets = new Map();   // archivo → bytes ya leídos
    this.rest = new Map();      // archivo → línea incompleta pendiente
    this.metas = new Map();     // agentId → {toolUseId, mtime, ...}
    this.initial();
    this.timer = setInterval(() => this.poll(), interval);
  }

  dispose() { clearInterval(this.timer); }

  readNew(file) {
    let size; try { size = fs.statSync(file).size; } catch (_) { return []; }
    let off = this.offsets.get(file) || 0;
    if (size < off) { off = 0; this.rest.delete(file); }  // archivo reescrito
    if (size === off) return [];
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size - off);
    fs.readSync(fd, buf, 0, buf.length, off);
    fs.closeSync(fd);
    this.offsets.set(file, size);
    const text = (this.rest.get(file) || '') + buf.toString('utf8');
    const lines = text.split('\n');
    this.rest.set(file, lines.pop());  // la última puede estar a medio escribir
    const out = [];
    for (const l of lines) { if (l.trim()) { try { out.push(JSON.parse(l)); } catch (_) { /* línea rota */ } } }
    return out;
  }

  // Revisa los .meta.json de subagentes; devuelve eventos de metadatos nuevos o cambiados
  scanMetas() {
    const evs = [];
    for (const f of safeReaddir(this.subDir)) {
      if (!f.endsWith('.meta.json')) continue;
      const file = path.join(this.subDir, f), agentId = f.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
      let mtime; try { mtime = fs.statSync(file).mtimeMs; } catch (_) { continue; }
      const prev = this.metas.get(agentId);
      if (prev && prev.mtime === mtime) continue;
      let meta; try { meta = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { continue; }
      if (!meta.toolUseId) continue;
      this.metas.set(agentId, { ...meta, mtime });
      evs.push({ type: 'viewer_agent_meta', id: meta.toolUseId, agentType: meta.agentType,
                 background: meta.requestShape === 'background', finished: !!meta.finished, _ts: mtime });
    }
    return evs;
  }

  collect() {
    const evs = [];
    for (const e of this.readNew(this.file)) { const v = convert(e, null); if (v) evs.push(v); }
    evs.push(...this.scanMetas());
    for (const [agentId, meta] of this.metas) {
      const f = path.join(this.subDir, `agent-${agentId}.jsonl`);
      for (const e of this.readNew(f)) { const v = convert(e, meta.toolUseId); if (v) evs.push(v); }
    }
    return evs.sort((a, b) => a._ts - b._ts);
  }

  initial() {
    let evs = this.collect();
    // Solo el turno actual: desde el último prompt del usuario (más el título de la sesión)
    let last = -1;
    evs.forEach((e, i) => { if (e.type === 'viewer_prompt') last = i; });
    const title = [...evs].reverse().find(e => e.type === 'viewer_title');
    if (last > 0 && !this.allTurns) evs = evs.slice(last);
    evs = evs.filter(e => e.type !== 'viewer_title');
    if (title) evs.push(title);
    this.post(evs, true);
  }

  poll() {
    try { const evs = this.collect(); if (evs.length) this.post(evs, false); }
    catch (err) { console.error('[claude-agent-viewer]', err); }
  }
}

// Conversación del agente principal: [{role: 'user'|'claude', text, ts}] (las últimas 300 entradas)
function readConversation(file) {
  const out = [];
  let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return out; }
  for (const line of text.split('\n')) {
    if (!line || !(line.includes('"type":"user"') || line.includes('"type":"assistant"'))) continue;
    let e; try { e = JSON.parse(line); } catch (_) { continue; }
    const v = convert(e, null);
    if (!v) continue;
    if (v.type === 'viewer_prompt') {
      const imgs = Array.isArray(e.message.content) ? e.message.content.filter(b => b.type === 'image').length : 0;
      out.push({ role: 'user', text: v.prompt.slice(0, 20000), ts: v._ts, images: imgs });
    }
    if (v.type === 'assistant' && !e.isSidechain) for (const b of v.message.content) if (b.type === 'text' && b.text.trim()) out.push({ role: 'claude', text: b.text.slice(0, 20000), ts: v._ts });
  }
  return out.slice(-300);
}

module.exports = { SessionWatcher, projectDirFor, listSessions, describeSession, projectsRoot, readConversation, promptText };
