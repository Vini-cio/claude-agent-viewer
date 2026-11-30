#!/usr/bin/env python3
"""Hook SessionStart de odoo-kit.

Si la sesión empieza dentro de un proyecto Odoo, le dice a Claude qué versión es,
dónde están los módulos propios y qué config usa. Si no es un proyecto Odoo, no imprime nada.
"""
import configparser
import json
import os
import re
import sys

SKIP = {"odoo", "enterprise", "venv", ".venv", "env", ".git", "node_modules", "__pycache__", "static", "design-themes"}


def odoo_version(cwd):
    for rel in ("odoo/odoo/release.py", "odoo/release.py", "odoo-src/odoo/release.py", "src/odoo/odoo/release.py"):
        p = os.path.join(cwd, rel)
        if os.path.isfile(p):
            m = re.search(r"version_info\s*=\s*\((\d+),\s*(\d+)", open(p, encoding="utf-8").read())
            if m:
                return f"{m.group(1)}.{m.group(2)}", os.path.dirname(os.path.dirname(p))
    return None, None


def find_modules(cwd, max_depth=4):
    groups = {}
    base_depth = cwd.rstrip(os.sep).count(os.sep)
    for dirpath, dirnames, filenames in os.walk(cwd):
        depth = dirpath.count(os.sep) - base_depth
        dirnames[:] = [d for d in dirnames if d not in SKIP and not d.startswith(".")] if depth < max_depth else []
        if "__manifest__.py" in filenames:
            parent = os.path.relpath(os.path.dirname(dirpath), cwd)
            groups.setdefault(parent, []).append(os.path.basename(dirpath))
            dirnames[:] = []
    return groups


def find_config(cwd):
    for name in sorted(os.listdir(cwd)):
        if name.endswith(".conf") or name == ".odoorc":
            p = os.path.join(cwd, name)
            cp = configparser.ConfigParser(interpolation=None)
            try:
                cp.read(p, encoding="utf-8")
            except Exception:
                continue
            if cp.has_section("options"):
                opts = cp["options"]
                return name, {k: opts.get(k) for k in ("addons_path", "db_name", "http_port") if opts.get(k)}
    return None, {}


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        data = {}
    cwd = data.get("cwd") or os.getcwd()
    version, src = odoo_version(cwd)
    groups = find_modules(cwd)
    if not version and not groups:
        return 0
    lines = ["[odoo-kit] Proyecto Odoo detectado."]
    if version:
        lines.append(f"- Odoo {version} (código fuente en {os.path.relpath(src, cwd)}/). Escribe código para esta versión.")
    elif groups:
        lines.append("- No encontré el código fuente de Odoo; la versión de cada módulo está en su __manifest__.py.")
    if groups:
        top = sorted(groups.items(), key=lambda kv: -len(kv[1]))[:8]
        lines.append("- Módulos propios: " + "; ".join(f"{p}/ ({len(m)} módulos)" for p, m in top))
    conf, opts = find_config(cwd)
    if conf:
        lines.append(f"- Config: {conf}" + "".join(f", {k}={v}" for k, v in opts.items()))
        ap = opts.get("addons_path", "")
        missing = [p for p, _ in (groups or {}).items() if p != "." and os.path.join(cwd, p) not in [x.strip() for x in ap.split(",")]]
        if ap and missing:
            lines.append(f"- Ojo: {', '.join(missing[:3])} no está en addons_path de {conf}.")
    lines.append("- odoo-kit revisa cada .py/.xml/ir.model.access.csv que edites (imports, manifest, attrs, <list>…). "
                 "Subagentes: odoo-kit:odoo-reviewer, odoo-kit:odoo-migrator, odoo-kit:odoo-test-writer. "
                 "Skills: /odoo-kit:new-module, /odoo-kit:init, /odoo-kit:oca-check. "
                 "Si el servidor MCP odoo está conectado, usa sus herramientas odoo_* (solo lectura) para confirmar campos, vistas finales y módulos instalados en vez de adivinar.")
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
