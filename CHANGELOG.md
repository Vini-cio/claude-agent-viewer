# Changelog

All notable changes to **Agent Viewer for Claude Code + Odoo**. / Cambios de cada versión.

## 0.14.0 — 2026-12-03
- **Spanish or English**: the whole extension (viewer, database viewer, map, notifications, Odoo checks, commands and settings) in Spanish or English. Choose it in **⋯ → 🌐 Idioma / Language** or with the `agentViewer.language` setting (`auto` follows VS Code). / Toda la extensión en español o inglés.
- **Sounds**: a chime when Claude starts, when it stops because it needs you (a permission or a question) and when it finishes. 🔊/🔇 in the top bar mutes them. / Sonidos al empezar, cuando Claude te necesita y al terminar, con botón para silenciar.
- **Review or undo a turn**: in 📜 History, turns that edited files get **🔍 Changes** (all diffs side by side) and **↩ Undo** (puts the files back as they were before the turn, with a confirmation; files changed later are flagged). / Ver y deshacer los cambios de un turno.
- **Debug Odoo with breakpoints**: 🐞 in the 🟢 Odoo panel starts Odoo under debugpy (from the Python Debugger extension) and attaches VS Code. It stays on across restarts, including Claude's, until you stop the server. / Depurar Odoo con puntos de parada.
- This changelog. / Este registro de cambios.

## 0.13.0 — 2026-12-02
- Database viewer: **Data** tab (rows, read-only, search, sort, columns, paging; secrets hidden), **Code** tab (where each model and field is defined, with file and line) and a **code ↔ database** check with an Update button.
- The module map uses the Odoo environment's Python (the system one could miss models).

## 0.12.0 — 2026-12-01
- **👁 View** in the Databases panel: an interactive diagram of a database — models, tables, fields and relations — with a focus view, a module view, search and field details.

## 0.11.0 — 2026-11-30
- Office view with 6 styles, Files and Usage views, a toggleable timeline panel and turn-by-turn History.
- Start, stop and restart your local Odoo server from VS Code; Claude can restart it too (MCP tool `odoo_server`).
- Messages sent while Claude is answering are queued.

## 0.8.1 — 2026-11-30
- Approvals answered on the robot's Yes/No signs; fixed the camera getting stuck; detects chats already open in Claude Code.

## 0.8.0 — 2026-11-30
- Enter to send and Stop, attachments, chat management, permission modes (Manual / With approval / Auto), Odoo databases panel.

## 0.7.x — 2026-11-30
- Conversation window, bilingual guide, demo GIF and screenshots; the viewer survives Reload Window.

## 0.6.0 — 2026-11-30
- Claude panel (chats, agents & automations, usage & limits), talk to Claude from the viewer, Odoo quick fixes.

## 0.5.0 — 2026-11-30
- Odoo test/update runner, OCA helper, module & model map, read-only Odoo MCP connector.

## 0.4.x — 2026-11-30
- Odoo tools and the `odoo-kit` plugin for Claude Code; renamed to Agent Viewer for Claude Code + Odoo.

## 0.3.0 — 2026-11-30
- Robots with speech bubbles, logo.

## 0.2.0 — 2026-11-29
- First VS Code extension: Claude Code agents and subagents as animated robots, live.
