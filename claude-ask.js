'use strict';
const { t: _t } = require('./i18n');
// Botón de enviar del visor: habla con Claude Code por su protocolo de control (stream-json por stdin/stdout).
//   claude -p --input-format stream-json --output-format stream-json --verbose
//          --permission-mode <modo> --permission-prompt-tool stdio [--resume id] [--add-dir ...]
// Claude pide permiso para cada herramienta con un control_request can_use_tool y espera nuestra
// control_response; así el visor puede mostrar los carteles ✓ Sí / ✗ No en el robot.
// No depende de VS Code, así se puede probar con node.
const cp = require('child_process');

let seq = 0;
const rid = p => `${p}_${Date.now().toString(36)}_${(++seq).toString(36)}`;

/**
 * Lanza una pregunta a Claude.
 * opts: { bin, cwd, mode, resume, addDirs, content (bloques del mensaje del usuario),
 *         onEvent(e), onPermission(req), onCancel(requestId), onClose({code, result, stderr}) }
 * Devuelve { respond(requestId, response), stop(), proc }.
 */
function ask(opts) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--permission-mode', opts.mode || 'default', '--permission-prompt-tool', 'stdio'];
  if (opts.resume) args.push('--resume', opts.resume);
  if (opts.resume && opts.fork) args.push('--fork-session');  // copia del chat con un id nuevo
  for (const d of opts.addDirs || []) args.push('--add-dir', d);
  const proc = cp.spawn(opts.bin, args, { cwd: opts.cwd, env: process.env });
  let buf = '', errBuf = '', result = null, closed = false, stdinOpen = true, waiting = 1;  // mensajes enviados que aún no tienen respuesta
  let idleTimer = null;
  const armIdle = () => { if (idleTimer) clearTimeout(idleTimer); idleTimer = setTimeout(() => { idleTimer = null; waiting = 0; endInput(); }, opts.idleMs || 20000); };
  const stderrLines = [];

  const write = obj => {
    if (!stdinOpen || closed) return;
    try { proc.stdin.write(JSON.stringify(obj) + '\n'); } catch (_) { /* proceso terminado */ }
  };
  const endInput = () => { if (stdinOpen) { stdinOpen = false; try { proc.stdin.end(); } catch (_) { /* nada */ } } };
  proc.stdin.on('error', () => { stdinOpen = false; });

  // 1) handshake  2) el mensaje del usuario
  write({ type: 'control_request', request_id: rid('init'), request: { subtype: 'initialize', hooks: null } });
  write({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: opts.content } });

  proc.stdout.on('data', d => {
    buf += d.toString();
    const lines = buf.split('\n'); buf = lines.pop();
    for (const l of lines) {
      if (!l.trim()) continue;
      let e; try { e = JSON.parse(l); } catch (_) { continue; }
      if (e.type === 'control_request') {
        const r = e.request || {};
        if (r.subtype === 'can_use_tool') {
          opts.onPermission && opts.onPermission({
            id: e.request_id, tool: r.tool_name, input: r.input || {}, suggestions: r.permission_suggestions || [],
            toolUseId: r.tool_use_id || null, blockedPath: r.blocked_path || null, reason: r.decision_reason || null,
          });
        } else {
          write({ type: 'control_response', response: { subtype: 'error', request_id: e.request_id, error: _t`Agent Viewer no admite "${r.subtype}"` } });
        }
        continue;
      }
      if (e.type === 'control_cancel_request') { opts.onCancel && opts.onCancel(e.request_id); continue; }
      if (e.type === 'control_response') continue;  // respuesta a nuestro initialize / interrupt
      if (e.type === 'result') {
        result = e;
        if (--waiting <= 0) endInput();  // con mensajes en cola, sigue abierto…
        // …pero si Claude metió el mensaje en cola dentro del turno que ya terminó, no llegará otro resultado:
        // sin actividad en 20 s, se da por terminado y se cierra (el siguiente mensaje abre otro proceso)
        else armIdle();
      } else if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      opts.onEvent && opts.onEvent(e);
    }
  });
  proc.stderr.on('data', d => {
    errBuf += d.toString();
    const lines = errBuf.split('\n'); errBuf = lines.pop();
    for (const l of lines) if (l.trim()) { stderrLines.push(l.trim()); if (stderrLines.length > 20) stderrLines.shift(); }
  });
  let killTimers = [];
  const finish = code => {
    if (closed) return; closed = true; stdinOpen = false;
    if (idleTimer) clearTimeout(idleTimer);
    killTimers.forEach(clearTimeout);
    if (errBuf.trim()) stderrLines.push(errBuf.trim());
    opts.onClose && opts.onClose({ code, result, stderr: stderrLines.slice() });
  };
  proc.on('error', err => { stderrLines.push(err.code === 'ENOENT' ? _t`No encontré ${opts.bin}` : err.message); finish(-1); });
  proc.on('close', code => finish(code));

  return {
    proc,
    // Otro mensaje mientras Claude responde: Claude lo lee al terminar el actual (como la cola del chat de Claude Code)
    send(content) {
      if (!stdinOpen || closed) return false;
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      waiting++;
      write({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content } });
      return true;
    },
    respond(requestId, response) {
      write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
    },
    // Detener: primero le pide a Claude que se interrumpa; si no responde, SIGINT y luego SIGKILL
    stop() {
      if (closed) return;
      write({ type: 'control_request', request_id: rid('int'), request: { subtype: 'interrupt' } });
      killTimers.push(setTimeout(() => { if (!closed) { endInput(); try { proc.kill('SIGINT'); } catch (_) { /* nada */ } } }, 2500));
      killTimers.push(setTimeout(() => { if (!closed) try { proc.kill('SIGKILL'); } catch (_) { /* nada */ } }, 6000));
    },
  };
}

module.exports = { ask };
