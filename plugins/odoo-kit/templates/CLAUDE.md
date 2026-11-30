# {{nombre_del_proyecto}}

Proyecto **Odoo {{version}}** ({{edicion: Community / Enterprise}}).

## Estructura

- Código fuente de Odoo: `{{ruta_odoo}}/` (solo lectura: no editar el core; extender con módulos).
- Módulos propios: `{{ruta_modulos}}/` (prefijo `{{prefijo}}_`).
- Configuración: `{{archivo_conf}}` (`addons_path`: {{addons_path}}).

## Comandos

```bash
# Actualizar un módulo en la base de pruebas
{{python}} {{ruta_odoo}}/odoo-bin -c {{archivo_conf}} -d {{db_pruebas}} -u <modulo> --stop-after-init

# Instalar un módulo nuevo
{{python}} {{ruta_odoo}}/odoo-bin -c {{archivo_conf}} -d {{db_pruebas}} -i <modulo> --stop-after-init

# Tests de un módulo
{{python}} {{ruta_odoo}}/odoo-bin -c {{archivo_conf}} -d {{db_pruebas}} -u <modulo> --test-enable --test-tags /<modulo> --stop-after-init --log-level=test
```

- Base de datos de pruebas: `{{db_pruebas}}`. **No ejecutar nada contra {{dbs_prohibidas}}.**

## Convenciones

- Código para Odoo {{version}}: consulta cómo lo hace el core en `{{ruta_odoo}}/addons/` antes de sobrescribir un método o una vista, y respeta su firma.
- Manifest: `version` `{{version}}.x.y.z`, autor `{{autor}}`, licencia `{{licencia}}`.
- Cada `.py` importado en su `__init__.py`; cada `.xml`/`.csv` declarado en `data` del manifest.
- Vistas heredadas con xpath por `name`, no por posición.
- Textos visibles con `_()` / `self.env._()`; nunca f-strings dentro de `_()`.
- Seguridad: todo modelo nuevo con su línea en `ir.model.access.csv`; `sudo()` solo con un motivo explícito.
- Lógica nueva con tests (`tests/test_*.py`, `@tagged('post_install', '-at_install')`).

## Herramientas (odoo-kit)

- Al editar `.py`/`.xml`/`ir.model.access.csv`, un hook revisa imports, manifest y sintaxis de vistas: corrige lo que reporte.
- `odoo-kit:odoo-reviewer` antes de commit, `odoo-kit:odoo-test-writer` para tests, `odoo-kit:odoo-migrator` para cambios de versión.
