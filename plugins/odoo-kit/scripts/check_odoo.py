#!/usr/bin/env python3
"""Hook PostToolUse de odoo-kit.

Revisa cada archivo de Odoo que Claude acaba de crear o editar y, si encuentra
errores típicos, se los devuelve a Claude (exit 2 + stderr) para que los corrija:

- Python: sintaxis, archivo nuevo no importado en su __init__.py.
- __manifest__.py: claves obligatorias, formato de versión, archivos de data/demo que no existen.
- XML: bien formado, ids duplicados, attrs/states (eliminados en 17.0), <tree> (renombrado a <list> en 18.0),
  archivo no declarado en el manifest.
- ir.model.access.csv: cabecera, columnas, permisos y declaración en el manifest.
- Opcional: pylint-odoo, si está instalado.

Solo usa la librería estándar de Python 3.8+.
"""
import ast
import csv
import io
import json
import os
import py_compile
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

PACKAGE_DIRS = {"models", "wizard", "wizards", "controllers", "report", "reports", "tests", "populate", "services"}
SKIP_DIRS = {"static", "migrations", "upgrades", "upgrade_code", "doc", "docs", "scripts", "i18n", "i18n_extra"}
ACCESS_HEADER = ["id", "name", "model_id:id", "group_id:id", "perm_read", "perm_write", "perm_create", "perm_unlink"]


class Problem(str):
    """Un aviso: texto + línea (1-based) opcional, para que el editor lo subraye."""
    line = None


def at(msg, line):
    p = Problem(msg)
    p.line = line
    return p


def find_line(path, pattern, nth=1):
    """Línea (1-based) de la n-ésima coincidencia de una regex, o None."""
    try:
        count = 0
        for i, l in enumerate(open(path, encoding="utf-8", errors="ignore"), start=1):
            if re.search(pattern, l):
                count += 1
                if count == nth:
                    return i
    except Exception:
        pass
    return None


def module_root(path):
    d = os.path.dirname(path)
    for _ in range(7):
        if os.path.isfile(os.path.join(d, "__manifest__.py")):
            return d
        parent = os.path.dirname(d)
        if parent == d:
            break
        d = parent
    return None


def read_manifest(root):
    try:
        with open(os.path.join(root, "__manifest__.py"), encoding="utf-8") as f:
            return ast.literal_eval(f.read())
    except Exception:
        return None


def major_version(manifest):
    m = re.match(r"^(\d+)\.\d+\.", str((manifest or {}).get("version", "")))
    return int(m.group(1)) if m else None


def declared_files(manifest):
    files = set()
    for key in ("data", "demo"):
        for p in (manifest or {}).get(key, []) or []:
            files.add(os.path.normpath(p))
    return files


def imported_names(init_path):
    """Nombres importados en un __init__.py: `from . import a, b` y `from .a import x`."""
    try:
        with open(init_path, encoding="utf-8") as f:
            tree = ast.parse(f.read())
    except Exception:
        return None
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.level == 1:
            if node.module:
                names.add(node.module.split(".")[0])
            else:
                names.update(a.name for a in node.names)
    return names


def module_py_files(root):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ("static", "node_modules", "__pycache__") and not d.startswith(".")]
        for f in filenames:
            if f.endswith(".py"):
                yield os.path.join(dirpath, f)


def imported_anywhere(root, folder_name, stem, skip):
    """¿Algún archivo del módulo importa <carpeta>.<stem>? (absoluto o relativo)."""
    tail = f"{folder_name}.{stem}"
    for f in module_py_files(root):
        if f == skip:
            continue
        try:
            tree = ast.parse(open(f, encoding="utf-8").read())
        except Exception:
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                if node.module == tail or node.module.endswith("." + tail):
                    return True
                if node.module.split(".")[-1] == folder_name and any(a.name == stem for a in node.names):
                    return True
    return False


def referenced_in_code(root, rel):
    """¿Algún .py del módulo menciona este archivo de datos (por ejemplo en convert_file)?"""
    needle = rel.replace(os.sep, "/")
    for f in module_py_files(root):
        try:
            if needle in open(f, encoding="utf-8", errors="ignore").read():
                return True
        except Exception:
            pass
    return False


def check_python(path, root, problems):
    try:
        py_compile.compile(path, doraise=True)
    except py_compile.PyCompileError as e:
        line = getattr(e.exc_value, "lineno", None)
        problems.append(at(f"Error de sintaxis: {e.msg.strip().splitlines()[-1]}", line))
        return
    name = os.path.basename(path)
    if name == "__manifest__.py":
        check_manifest(root, problems)
        return
    if name == "__init__.py" or root is None:
        return
    rel_parts = os.path.relpath(path, root).split(os.sep)
    if rel_parts[0] in SKIP_DIRS:
        return
    # el archivo tiene que estar importado en el __init__.py de su carpeta
    folder = os.path.dirname(path)
    init = os.path.join(folder, "__init__.py")
    stem = name[:-3]
    if not os.path.isfile(init):
        if os.path.basename(folder) in PACKAGE_DIRS:
            problems.append(f"La carpeta {os.path.relpath(folder, root)}/ no tiene __init__.py, así que Odoo no cargará {name}.")
        return  # carpeta auxiliar que no es un paquete
    else:
        # vale si lo importa el __init__.py o cualquier otro archivo de la misma carpeta (helpers como common.py)
        names = set()
        for sib in os.listdir(folder):
            if sib.endswith(".py") and sib != name:
                names |= imported_names(os.path.join(folder, sib)) or set()
        if stem not in names and not imported_anywhere(root, os.path.basename(folder), stem, path):
            problems.append(f"{name} no está importado en {os.path.relpath(init, root)} (falta `from . import {stem}`).")
    # y la carpeta tiene que estar importada en el __init__.py de la raíz del módulo
    if len(rel_parts) == 2 and rel_parts[0] != "tests":  # Odoo descubre tests/ sin importarlo
        names = imported_names(os.path.join(root, "__init__.py"))
        if names is not None and rel_parts[0] not in names:
            problems.append(f"La carpeta {rel_parts[0]}/ no está importada en el __init__.py del módulo (falta `from . import {rel_parts[0]}`).")


def check_manifest(root, problems):
    man = read_manifest(root)
    if man is None:
        problems.append("__manifest__.py no es un diccionario literal válido.")
        return
    for key in ("name", "version", "license", "depends"):
        if key not in man:
            problems.append(f"Al manifest le falta la clave '{key}'.")
    version = str(man.get("version", ""))
    # Odoo acepta la forma corta (1.0, 1.0.1) o la completa con la serie (18.0.1.0.0)
    if version and not re.match(r"^(\d+\.\d+(\.\d+)?|\d+\.0\.\d+\.\d+\.\d+)$", version):
        problems.append(f"Versión '{version}' no es válida: usa la forma completa <serie>.x.y.z (por ejemplo 18.0.1.0.0) o la corta x.y.")
    if "depends" in man and not isinstance(man["depends"], list):
        problems.append("'depends' tiene que ser una lista.")
    for rel in sorted(declared_files(man)):
        if not os.path.isfile(os.path.join(root, rel)):
            problems.append(at(f"El manifest declara '{rel}' pero ese archivo no existe.",
                               find_line(os.path.join(root, "__manifest__.py"), re.escape(rel.replace(os.sep, "/")))))


def check_declared(path, root, man, problems):
    rel = os.path.normpath(os.path.relpath(path, root))
    if rel.split(os.sep)[0] in SKIP_DIRS:
        return
    if man is not None and rel not in declared_files(man) and not referenced_in_code(root, rel):
        problems.append(f"{rel} no está en 'data' (ni 'demo') del __manifest__.py, así que Odoo no lo cargará.")


def check_xml(path, root, problems):
    rel_parts = os.path.relpath(path, root).split(os.sep) if root else []
    if rel_parts and rel_parts[0] in SKIP_DIRS:
        return  # plantillas OWL en static/ y similares
    if not open(path, encoding="utf-8", errors="ignore").read().strip():
        return  # archivo vacío
    try:
        tree = ET.parse(path)
    except ET.ParseError as e:
        problems.append(at(f"XML mal formado: {e}", e.position[0] if getattr(e, "position", None) else None))
        return
    man = read_manifest(root) if root else None
    major = major_version(man)
    seen = set()
    for rec in tree.iter():
        rid = rec.get("id")
        # ids repetidos solo importan en vistas, menús y acciones (en datos, el segundo registro actualiza al primero)
        if rid and (rec.tag in ("template", "menuitem") or (rec.tag == "record" and str(rec.get("model", "")).startswith("ir."))):
            if rid in seen:
                problems.append(at(f"id duplicado en el archivo: '{rid}'.", find_line(path, r'id=["\']' + re.escape(rid) + r'["\']', 2)))
            seen.add(rid)
    for el in tree.iter():
        if major and major >= 17 and ("attrs" in el.attrib or ("states" in el.attrib and el.tag in ("field", "button", "div", "group", "page", "span", "label"))):
            attr = "attrs" if "attrs" in el.attrib else "states"
            problems.append(at(f"<{el.tag} {attr}=...> no existe desde Odoo 17.0: usa invisible/readonly/required con una expresión Python.",
                               find_line(path, r"\b" + attr + r"\s*=")))
            break
    if major and major >= 18:
        if any(el.tag == "tree" for el in tree.iter()):
            problems.append(at("En Odoo 18.0 la vista <tree> se llama <list>.", find_line(path, r"<tree[\s>/]")))
        for f in tree.iter("field"):
            if f.get("name") == "view_mode" and f.text and re.search(r"\btree\b", f.text):
                problems.append(at("En Odoo 18.0 view_mode usa 'list' en lugar de 'tree'.", find_line(path, r"view_mode")))
                break
    if root:
        check_declared(path, root, man, problems)


def check_access_csv(path, root, problems):
    try:
        with open(path, encoding="utf-8") as f:
            rows = list(csv.reader(io.StringIO(f.read())))
    except Exception as e:
        problems.append(f"No pude leer el CSV: {e}")
        return
    if not rows:
        problems.append("ir.model.access.csv está vacío.")
        return
    if [c.strip() for c in rows[0]] != ACCESS_HEADER:
        problems.append(at("Cabecera incorrecta. Debe ser: " + ",".join(ACCESS_HEADER), 1))
    for i, row in enumerate(rows[1:], start=2):
        if not row or all(not c.strip() for c in row):
            continue
        if len(row) != 8:
            problems.append(at(f"Línea {i}: tiene {len(row)} columnas, deben ser 8.", i))
            continue
        if not re.match(r"^([\w]+\.)?model_\w+$", row[2].strip()):
            problems.append(at(f"Línea {i}: model_id:id '{row[2]}' debería ser model_<modelo_con_guiones_bajos>.", i))
        if any(c.strip() not in ("0", "1") for c in row[4:]):
            problems.append(at(f"Línea {i}: los permisos tienen que ser 0 o 1.", i))
    if root:
        check_declared(path, root, read_manifest(root), problems)


def pylint_odoo(path):
    """Corre pylint-odoo solo si está instalado en este Python."""
    try:
        subprocess.run([sys.executable, "-c", "import pylint_odoo"], check=True, capture_output=True, timeout=10)
    except Exception:
        return []
    try:
        out = subprocess.run(
            [sys.executable, "-m", "pylint", "--load-plugins=pylint_odoo", "--disable=all", "--enable=odoolint",
             "--score=n", "--msg-template={line}: {msg_id} {msg}", path],
            capture_output=True, text=True, timeout=45).stdout
    except Exception:
        return []
    found = []
    for l in out.splitlines():
        m = re.match(r"^(\d+): (.*)$", l.strip())
        if m:
            found.append(at(f"pylint-odoo: {m.group(2)}", int(m.group(1))))
    return found[:15]


OCA_STATUS = ("Alpha", "Beta", "Production/Stable", "Mature")


def check_oca(root):
    """Reglas de la OCA para un módulo completo. Devuelve [(archivo, Problem)]."""
    out = []
    man_path = os.path.join(root, "__manifest__.py")
    man = read_manifest(root) or {}

    def mline(key):
        return find_line(man_path, r"[\"']" + key + r"[\"']\s*:") or 1

    def add(file, msg, line=None, level="error"):
        p = at(msg, line)
        p.level = level
        out.append((file, p))

    version = str(man.get("version", ""))
    if not re.match(r"^\d+\.0\.\d+\.\d+\.\d+$", version):
        add(man_path, f"OCA: la versión debe ser <serie>.x.y.z, por ejemplo 18.0.1.0.0 (ahora: '{version}').", mline("version"))
    if man.get("license") not in ("AGPL-3", "LGPL-3"):
        add(man_path, f"OCA: la licencia debe ser AGPL-3 o LGPL-3 (ahora: '{man.get('license', '')}').", mline("license"))
    if "Odoo Community Association (OCA)" not in str(man.get("author", "")):
        add(man_path, "OCA: 'author' debe incluir 'Odoo Community Association (OCA)'.", mline("author"))
    if not str(man.get("website", "")).startswith("https://github.com/OCA/"):
        add(man_path, "OCA: 'website' debe ser la URL del repo de la OCA (https://github.com/OCA/<repo>).", mline("website"))
    if man.get("development_status") not in OCA_STATUS:
        add(man_path, "OCA (recomendado): agrega 'development_status' (Alpha, Beta, Production/Stable o Mature).", mline("name"), "info")
    if not man.get("summary"):
        add(man_path, "OCA (recomendado): agrega 'summary', una línea que describa el módulo.", mline("name"), "info")
    readme = os.path.join(root, "readme")
    for frag, required in (("DESCRIPTION", True), ("CONTRIBUTORS", True), ("USAGE", False)):
        if not any(os.path.isfile(os.path.join(readme, frag + ext)) for ext in (".md", ".rst")):
            if frag == "DESCRIPTION":
                add(man_path, f"OCA: falta readme/{frag}.md.")
            elif required:
                add(man_path, f"OCA: falta readme/{frag}.md.", None, "warning")
            else:
                add(man_path, f"OCA (recomendado): agrega readme/{frag}.md.", None, "info")
    if not os.path.isfile(os.path.join(root, "README.rst")):
        add(man_path, "OCA: falta README.rst (lo genera pre-commit / oca-gen-addon-readme a partir de readme/).", None, "warning")
    if not os.path.isfile(os.path.join(root, "static", "description", "icon.png")):
        add(man_path, "OCA: falta static/description/icon.png (pre-commit de la OCA lo agrega).", None, "warning")
    if not os.path.isdir(os.path.join(root, "tests")):
        add(man_path, "OCA (recomendado): el módulo no tiene tests/.", None, "info")
    repo = os.path.dirname(root)
    if not os.path.isfile(os.path.join(repo, ".pre-commit-config.yaml")):
        add(man_path, "OCA: el repo no tiene .pre-commit-config.yaml (plantilla oca-addons-repo-template).", None, "warning")
    return out


def main():
    # Modo OCA: check_odoo.py --oca <carpeta_del_módulo>  → [{file, message, line}]
    if len(sys.argv) >= 3 and sys.argv[1] == "--oca":
        root = module_root(os.path.join(sys.argv[2], "__manifest__.py")) or sys.argv[2]
        if not os.path.isfile(os.path.join(root, "__manifest__.py")):
            print("[]")
            return 0
        print(json.dumps([{"file": f, "message": str(p), "line": p.line, "level": getattr(p, "level", "error")} for f, p in check_oca(root)], ensure_ascii=False))
        return 0
    # Modo editor: check_odoo.py --json <archivo>  → lista JSON [{message, line}] en stdout
    as_json = len(sys.argv) >= 3 and sys.argv[1] == "--json"
    if as_json:
        path = sys.argv[2]
    else:
        try:
            data = json.load(sys.stdin)
        except Exception:
            return 0
        path = (data.get("tool_input") or {}).get("file_path") or ""
    if as_json:
        problems = collect(path)
        print(json.dumps([{"message": str(p), "line": getattr(p, "line", None)} for p in problems], ensure_ascii=False))
        return 0
    problems = collect(path)
    if not problems:
        return 0
    rel = os.path.relpath(path, os.path.dirname(module_root(path)))
    print(f"odoo-kit revisó {rel} y encontró:", file=sys.stderr)
    for p in problems:
        line = getattr(p, "line", None)
        print(f"  - {'línea ' + str(line) + ': ' if line else ''}{p}", file=sys.stderr)
    print("Corrígelo antes de continuar (si es intencional, explícale al usuario por qué).", file=sys.stderr)
    return 2


def collect(path):
    """Avisos para un archivo (lista vacía si no es de un módulo Odoo)."""
    if not path or not os.path.isfile(path):
        return []
    root = module_root(path)
    if root is None:
        return []  # no es un módulo de Odoo
    problems = []
    if path.endswith(".py"):
        check_python(path, root, problems)
    elif path.endswith(".xml"):
        check_xml(path, root, problems)
    elif os.path.basename(path) == "ir.model.access.csv":
        check_access_csv(path, root, problems)
    else:
        return []
    if path.endswith((".py", ".xml")) and not any(p.startswith("Error de sintaxis") or p.startswith("XML mal formado") for p in problems):
        problems += pylint_odoo(path)
    return problems


if __name__ == "__main__":
    sys.exit(main())
