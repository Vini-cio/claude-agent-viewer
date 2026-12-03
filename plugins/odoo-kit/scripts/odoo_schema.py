#!/usr/bin/env python3
"""Esquema de una base de Odoo para el visor (👁 Ver en el panel de Bases).

Se conecta a PostgreSQL con los datos db_* del .conf (psycopg2 del entorno de Odoo) y lee:
  - ir_model / ir_model_fields: modelos, campos, tipos y relaciones tal como Odoo los ve
  - ir_model_data: qué módulo crea cada modelo y cada campo
  - pg_stat_user_tables / pg_total_relation_size: filas y tamaño de cada tabla
Solo lectura (la transacción se abre en modo READ ONLY).

Uso: python odoo_schema.py --db NOMBRE [--conf odoo.conf]  → JSON por la salida estándar
     python odoo_schema.py --db NOMBRE [--conf …] --rows MODELO [--q texto] [--offset N] [--limit N] [--order campo [desc]] [--cols a,b]
       → filas de la tabla del modelo (solo lectura; los nombres de columna se validan contra ir_model_fields)
"""
import argparse
import os
import configparser
import json
import sys

EN = os.environ.get("ODOO_KIT_LANG", "").lower().startswith("en")


def L(es, en):
    return en if EN else es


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
    ap.add_argument("--rows")
    ap.add_argument("--q", default="")
    ap.add_argument("--offset", type=int, default=0)
    ap.add_argument("--limit", type=int, default=50)
    ap.add_argument("--order", default="")
    ap.add_argument("--cols", default="")
    args = ap.parse_args()
    try:
        import psycopg2
    except ImportError:
        print(json.dumps({"error": "nopsycopg", "message": L(f"{sys.executable} no tiene psycopg2: usa el Python del entorno de Odoo (ajuste odooKit.odooPython).", f"{sys.executable} has no psycopg2: use the Python of your Odoo environment (setting odooKit.odooPython).")}))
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
        print(json.dumps({"error": "notodoo", "message": L(f"La base {args.db} no parece de Odoo (no tiene ir_model).", f"Database {args.db} doesn't look like an Odoo database (it has no ir_model).")}))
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

    if args.rows:
        print(json.dumps(rows(cr, args, lang), default=str, separators=(",", ":")))
        cn.rollback()
        return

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
        "installed": sorted(k for k, v in modules.items() if v["installed"]),
        "modules": {k: v for k, v in modules.items() if k in used},
        "models": list(models.values()),
    }, separators=(",", ":")))


SECRET = ("password", "passwd", "secret", "token", "api_key", "apikey", "private_key", "totp")
PLAIN = ("char", "text", "selection", "html")


def rows(cr, args, lang):
    from psycopg2 import sql
    cr.execute("SELECT name, ttype, COALESCE(relation, '') FROM ir_model_fields WHERE model = %s", (args.rows,))
    defs = {n: (t, r) for n, t, r in cr.fetchall()}
    if not defs:
        return {"error": "model", "message": L(f"No existe el modelo {args.rows}.", f"Model {args.rows} doesn't exist.")}
    table = args.rows.replace(".", "_")
    cr.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s", (table,))
    real = {r[0] for r in cr.fetchall()}
    if not real:
        return {"error": "table", "message": L(f"{args.rows} no tiene tabla (es abstracto o no guarda datos).", f"{args.rows} has no table (it's abstract or doesn't store data).")}
    cols = [c for c in args.cols.split(",") if c in real and c in defs] if args.cols else []
    if not cols:  # columnas por defecto: id, nombre y los campos sencillos más útiles
        prefer = ["id", "name", "display_name", "complete_name", "login", "code", "ref", "email", "state", "date",
                  "partner_id", "company_id", "active", "amount_total", "create_date"]
        cols = [c for c in prefer if c in real and c in defs]
        for n, (t, _r) in sorted(defs.items()):
            if len(cols) >= 9:
                break
            if n in real and n not in cols and t in ("char", "selection", "many2one", "integer", "float", "monetary", "boolean", "date", "datetime") \
                    and not n.startswith(("message_", "activity_", "write_", "create_uid")):
                cols.append(n)
    if "id" not in cols:
        cols.insert(0, "id")
    where, params = sql.SQL(""), []
    q = (args.q or "").strip()
    if q:
        search = [c for c, (t, _r) in defs.items() if c in real and t in PLAIN and not any(k in c for k in SECRET)]
        conds = [sql.SQL("{}::text ILIKE %s").format(sql.Identifier(c)) for c in search]
        params = ["%" + q + "%"] * len(conds)
        if q.isdigit():
            conds.append(sql.SQL("id = %s"))
            params.append(int(q))
        where = sql.SQL(" WHERE ") + sql.SQL(" OR ").join(conds) if conds else sql.SQL(" WHERE false")
    ocol, odir = "id", "DESC"
    if args.order:
        parts = args.order.split()
        if parts[0] in real and parts[0] in defs:
            ocol, odir = parts[0], ("DESC" if len(parts) > 1 and parts[1].lower() == "desc" else "ASC")
    ident = sql.Identifier(table)
    cr.execute(sql.SQL("SELECT count(*) FROM {}").format(ident) + where, params)
    total = cr.fetchone()[0]
    limit = max(1, min(args.limit, 200))
    query = sql.SQL("SELECT {} FROM {}").format(sql.SQL(", ").join(sql.Identifier(c) for c in cols), ident) + where \
        + sql.SQL(" ORDER BY {} " + odir + " NULLS LAST, id DESC LIMIT %s OFFSET %s").format(sql.Identifier(ocol))
    cr.execute(query, params + [limit, max(0, args.offset)])
    data = [list(r) for r in cr.fetchall()]
    # many2one: el nombre del registro al que apunta
    names = {}
    for i, c in enumerate(cols):
        t, rel = defs[c]
        if t != "many2one" or not rel:
            continue
        ids = sorted({r[i] for r in data if isinstance(r[i], int)})
        if not ids:
            continue
        rt = rel.replace(".", "_")
        cr.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s", (rt,))
        rcols = {r[0] for r in cr.fetchall()}
        label = next((x for x in ("complete_name", "name", "login", "display_name", "code") if x in rcols), None)
        if label:
            cr.execute(sql.SQL("SELECT id, {} FROM {} WHERE id = ANY(%s)").format(sql.Identifier(label), sql.Identifier(rt)), (ids,))
            names[c] = {k: text(v, lang) for k, v in cr.fetchall()}
    out = []
    for r in data:
        row = []
        for i, c in enumerate(cols):
            v, (t, _r) = r[i], defs[c]
            if v is None:
                row.append(None)
            elif any(k in c for k in SECRET) and c != "id":
                row.append("••••••")
            elif t == "many2one":
                row.append([v, names.get(c, {}).get(v, "")])
            elif t == "binary" or isinstance(v, memoryview):
                row.append("(binario)")
            elif isinstance(v, dict) and t in ("char", "text", "html", "selection"):
                row.append(text(v, lang)[:300])
            elif isinstance(v, (dict, list)):
                row.append(json.dumps(v, ensure_ascii=False, default=str)[:300])
            elif isinstance(v, str):
                row.append(v[:300])
            elif isinstance(v, (int, float, bool)):
                row.append(v)
            else:
                row.append(str(v))
        out.append(row)
    return {"model": args.rows, "cols": [[c, defs[c][0], defs[c][1]] for c in cols], "rows": out, "total": total,
            "offset": max(0, args.offset), "limit": limit, "order": f"{ocol} {odir.lower()}", "q": q,
            "available": sorted(c for c in defs if c in real)}


if __name__ == "__main__":
    main()
