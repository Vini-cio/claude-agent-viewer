#!/usr/bin/env python3
"""Mapa de un proyecto Odoo: módulos (dependencias) y modelos (quién los define y quién los hereda).

Uso: odoo_map.py <carpeta_del_proyecto> [--addons-path a,b,c]
Salida (stdout, JSON):
  modules: {nombre: {path, version, summary, depends, custom, models}}
  models:  {modelo: [{module, kind: define|extend, cls, file, line, fields: [[nombre, tipo, línea]], methods: [...], mixins: [...]}]}

Analiza el código con `ast` (no ejecuta nada). Para no tardar, de los módulos del core solo analiza los
modelos de los que dependen (directa o indirectamente) los módulos propios.
Solo usa la librería estándar de Python 3.8+.
"""
import ast
import configparser
import json
import os
import sys

SKIP = {"node_modules", "__pycache__", ".git", "venv", ".venv", "env", "static", "migrations", "upgrades", "tests", "i18n"}
SKIP_WALK = {"node_modules", "__pycache__", ".git", "venv", ".venv", "env", "static", "i18n", "i18n_extra", "doc", "setup"}


def literal(node):
    try:
        return ast.literal_eval(node)
    except Exception:
        return None


def find_manifests(base, max_depth=5):
    out = []
    base_depth = base.rstrip(os.sep).count(os.sep)
    for dirpath, dirnames, filenames in os.walk(base):
        if "__manifest__.py" in filenames:
            out.append(dirpath)
            dirnames[:] = []
            continue
        if dirpath.count(os.sep) - base_depth >= max_depth:
            dirnames[:] = []
        else:
            dirnames[:] = [d for d in dirnames if d not in SKIP_WALK and not d.startswith(".")]
    return out


def odoo_source(project):
    for rel in ("odoo", "odoo-src", "src/odoo", "."):
        if os.path.isfile(os.path.join(project, rel, "odoo-bin")):
            return os.path.realpath(os.path.join(project, rel))
    return None


def conf_addons(project):
    for name in sorted(os.listdir(project)):
        if name.endswith(".conf"):
            cp = configparser.ConfigParser(interpolation=None)
            try:
                cp.read(os.path.join(project, name), encoding="utf-8")
                ap = cp.get("options", "addons_path", fallback="")
            except Exception:
                continue
            if ap:
                return [p.strip() for p in ap.split(",") if p.strip()]
    return []


def read_manifest(path):
    try:
        return ast.literal_eval(open(os.path.join(path, "__manifest__.py"), encoding="utf-8").read()) or {}
    except Exception:
        return {}


def scan_models(mod_name, mod_path, models):
    for dirpath, dirnames, filenames in os.walk(mod_path):
        dirnames[:] = [d for d in dirnames if d not in SKIP and not d.startswith(".")]
        for f in filenames:
            if not f.endswith(".py") or f == "__manifest__.py":
                continue
            file = os.path.join(dirpath, f)
            try:
                tree = ast.parse(open(file, encoding="utf-8").read())
            except Exception:
                continue
            for cls in ast.walk(tree):
                if not isinstance(cls, ast.ClassDef):
                    continue
                attrs, fields, methods = {}, [], []
                for st in cls.body:
                    if isinstance(st, ast.Assign) and len(st.targets) == 1 and isinstance(st.targets[0], ast.Name):
                        n = st.targets[0].id
                        if n in ("_name", "_inherit", "_inherits"):
                            attrs[n] = literal(st.value)
                        elif isinstance(st.value, ast.Call) and isinstance(st.value.func, ast.Attribute) \
                                and isinstance(st.value.func.value, ast.Name) and st.value.func.value.id == "fields":
                            fields.append([n, st.value.func.attr, st.lineno])
                    elif isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        methods.append(st.name)
                name, inherit = attrs.get("_name"), attrs.get("_inherit")
                if isinstance(inherit, str):
                    inherit = [inherit]
                inherit = [i for i in (inherit or []) if isinstance(i, str)]
                if not isinstance(name, str) and not inherit:
                    continue
                base = {"module": mod_name, "cls": cls.name, "file": file, "line": cls.lineno,
                        "fields": fields, "methods": methods}
                if isinstance(name, str) and name not in inherit:
                    models.setdefault(name, []).append(dict(base, kind="define", mixins=inherit))
                else:
                    for target in (inherit or [name]):
                        models.setdefault(target, []).append(dict(base, kind="extend", mixins=[]))


def main():
    project = os.path.realpath(sys.argv[1] if len(sys.argv) > 1 else os.getcwd())
    extra = []
    if "--addons-path" in sys.argv:
        extra = sys.argv[sys.argv.index("--addons-path") + 1].split(",")
    src = odoo_source(project)
    roots = [project] + conf_addons(project) + extra
    if src:
        roots += [os.path.join(src, "addons"), os.path.join(src, "odoo", "addons")]
    modules = {}
    for r in roots:
        r = os.path.realpath(r)
        if not os.path.isdir(r):
            continue
        for path in find_manifests(r, 1 if (src and r.startswith(src)) else 5):
            name = os.path.basename(path)
            if name in modules:
                continue
            man = read_manifest(path)
            core = bool(src) and os.path.realpath(path).startswith(src + os.sep)
            enterprise = os.sep + "enterprise" in path
            modules[name] = {"path": path, "version": str(man.get("version", "")), "summary": man.get("summary") or man.get("name", ""),
                             "depends": [d for d in man.get("depends", []) if isinstance(d, str)],
                             "custom": not core and not enterprise, "enterprise": enterprise,
                             "installable": man.get("installable", True), "models": 0}
    # módulos a analizar: los propios + todo aquello de lo que dependen
    todo, seen = [m for m, v in modules.items() if v["custom"]], set()
    while todo:
        m = todo.pop()
        if m in seen or m not in modules:
            continue
        seen.add(m)
        todo += modules[m]["depends"]
    models = {}
    for m in seen:
        scan_models(m, modules[m]["path"], models)
    for entries in models.values():
        for e in entries:
            modules[e["module"]]["models"] += 1
    json.dump({"project": project, "odoo": src, "modules": modules, "models": models, "scanned": sorted(seen)}, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
