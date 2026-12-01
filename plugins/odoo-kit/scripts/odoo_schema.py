#!/usr/bin/env python3
"""Esquema de una base de Odoo para el visor (👁 Ver en el panel de Bases).

Se conecta a PostgreSQL con los datos db_* del .conf (psycopg2 del entorno de Odoo) y lee:
  - ir_model / ir_model_fields: modelos, campos, tipos y relaciones tal como Odoo los ve
  - ir_model_data: qué módulo crea cada modelo y cada campo
  - pg_stat_user_tables / pg_total_relation_size: filas y tamaño de cada tabla
Solo lectura (la transacción se abre en modo READ ONLY).

Uso: python odoo_schema.py --db NOMBRE [--conf odoo.conf]  → JSON por la salida estándar
"""
import argparse
import configparser
import json
import sys


def conf_options(path):
    if not path:
        return {}
    cp = configparser.RawConfigParser()
    try:
        cp.read(path)
        return dict(cp.items("options")) if cp.has_section("options") else {}
    except Exception:
        return {}


def text(value, lang):
    """Odoo ≥ 16 guarda los textos traducibles como jsonb {"en_US": …}."""
    if value is None:
        return ""
    if isinstance(value, dict):
        return value.get(lang) or value.get("en_US") or next(iter(value.values()), "")
    if isinstance(value, str) and value.startswith("{"):
        try:
            return text(json.loads(value), lang)
        except ValueError:
            pass
    return str(value)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--conf")
    args = ap.parse_args()
    try:
        import psycopg2
    except ImportError:
        print(json.dumps({"error": "nopsycopg", "message": f"{sys.executable} no tiene psycopg2: usa el Python del entorno de Odoo (ajuste odooKit.odooPython)."}))
        return
    opts = conf_options(args.conf)
    params = {"dbname": args.db}
    for key, opt in (("host", "db_host"), ("port", "db_port"), ("user", "db_user"), ("password", "db_password"), ("sslmode", "db_sslmode")):
        v = (opts.get(opt) or "").strip()
        if v and v != "False":
            params[key] = v
    try:
        cn = psycopg2.connect(connect_timeout=8, application_name="odoo-kit-schema", **params)
    except Exception as e:
        print(json.dumps({"error": "connect", "message": str(e).strip()}))
        return
    cn.set_session(readonly=True, autocommit=False)
    cr = cn.cursor()

    def cols(table):
        cr.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s", (table,))
        return {r[0] for r in cr.fetchall()}

    mcols, fcols = cols("ir_model"), cols("ir_model_fields")
    if not mcols:
        print(json.dumps({"error": "notodoo", "message": f"La base {args.db} no parece de Odoo (no tiene ir_model)."}))
        return

    lang = "en_US"
    try:
        cr.execute("SELECT lang FROM res_users u JOIN res_partner p ON p.id = u.partner_id WHERE u.id = 2")
        row = cr.fetchone()
        if row and row[0]:
            lang = row[0]
    except Exception:
        cn.rollback()

    # módulo que crea cada registro (el primer xmlid)
    def owners(model):
        cr.execute("SELECT DISTINCT ON (res_id) res_id, module FROM ir_model_data WHERE model = %s ORDER BY res_id, id", (model,))
        return dict(cr.fetchall())

    model_mod, field_mod = owners("ir.model"), owners("ir.model.fields")

    cr.execute("SELECT name, COALESCE(author, ''), COALESCE(shortdesc::text, ''), state FROM ir_module_module")
    modules = {}
    for name, author, desc, state in cr.fetchall():
        modules[name] = {"author": author, "label": text(desc, lang), "installed": state == "installed",
                         "core": (not author) or author.strip() in ("Odoo S.A.", "OpenERP SA", "Odoo SA")}

    transient = "transient" in mcols
    abstract = "abstract" in mcols
    cr.execute(f"""SELECT id, model, name, COALESCE(info, ''), {'transient' if transient else 'false'},
                          {'abstract' if abstract else 'false'}, COALESCE(state, 'base')
                     FROM ir_model ORDER BY model""")
    models, by_id = {}, {}
    for mid, model, name, info, is_tr, is_abs, state in cr.fetchall():
        m = {"model": model, "label": text(name, lang), "info": text(info, lang)[:400],
             "table": model.replace(".", "_"), "transient": bool(is_tr), "abstract": bool(is_abs),
             "manual": state == "manual", "module": model_mod.get(mid, ""), "fields": []}
        models[model] = m
        by_id[mid] = m

    has = lambda c: c in fcols  # noqa: E731
    sel = ["id", "model", "name", "ttype", "COALESCE(relation, '')", "field_description",
           "COALESCE(required, false)", "COALESCE(readonly, false)",
           "COALESCE(store, true)" if has("store") else "true",
           "COALESCE(relation_table, '')" if has("relation_table") else "''",
           "COALESCE(relation_field, '')" if has("relation_field") else "''",
           "COALESCE(on_delete, '')" if has("on_delete") else "''",
           "COALESCE(index, false)" if has("index") else "false",
           "COALESCE(translate, false)" if has("translate") else "false",
           "COALESCE(related, '')" if has("related") else "''",
           "COALESCE(compute, '') <> ''" if has("compute") else "false",
           "COALESCE(state, 'base')"]
    cr.execute(f"SELECT {', '.join(sel)} FROM ir_model_fields ORDER BY model, id")
    for fid, model, name, ttype, rel, desc, req, ro, store, rtable, rfield, ondel, idx, tr, related, comp, state in cr.fetchall():
        m = models.get(model)
        if not m:
            continue
        flags = "".join(c for c, on in (("r", req), ("o", ro), ("s", store), ("i", idx), ("t", tr), ("c", comp), ("x", state == "manual")) if on)
        f = {"n": name, "t": ttype, "l": text(desc, lang), "f": flags, "m": field_mod.get(fid, "")}
        if rel:
            f["r"] = rel
        if rtable:
            f["rt"] = rtable
        if rfield:
            f["rf"] = rfield
        if ondel:
            f["od"] = ondel
        if related:
            f["rel"] = related
        m["fields"].append(f)

    # tablas reales: filas y tamaño
    cr.execute("""SELECT c.relname, GREATEST(COALESCE(s.n_live_tup, 0), c.reltuples::bigint), pg_total_relation_size(c.oid)
                    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                    LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
                   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')""")
    tables = {r[0]: (max(int(r[1]), 0), int(r[2])) for r in cr.fetchall()}
    for m in models.values():
        t = tables.get(m["table"])
        m["hasTable"] = bool(t)
        if t:
            m["rows"], m["size"] = t
    cr.execute("SELECT pg_database_size(current_database()), version()")
    dbsize, pgver = cr.fetchone()
    cn.rollback()
    cn.close()

    used = {m["module"] for m in models.values()} | {f["m"] for m in models.values() for f in m["fields"]}
    print(json.dumps({
        "db": args.db, "lang": lang, "size": dbsize, "postgres": pgver.split(",")[0],
        "tables": len(tables),
        "modules": {k: v for k, v in modules.items() if k in used},
        "models": list(models.values()),
    }, separators=(",", ":")))


if __name__ == "__main__":
    main()
