---
description: Crea el esqueleto completo de un módulo nuevo de Odoo (manifest, modelos, vistas, menús, seguridad, tests y readme), al estilo OCA si el repo es de la OCA. Úsalo cuando el usuario pida crear un módulo nuevo.
---

# Crear un módulo nuevo de Odoo

## 1. Reúne los datos (pregunta solo lo que no puedas deducir)

- **Nombre técnico** (snake_case, con el prefijo que usen los demás módulos del proyecto, por ejemplo `lv_nova_*`) y **nombre visible**.
- **Versión de Odoo**: de `odoo/release.py` o del manifest de un módulo vecino.
- **Carpeta destino**: donde estén los demás módulos propios; verifica que esté en `addons_path` del `.conf`.
- **Dependencias** y **qué hace** el módulo (modelos y campos principales).
- **Estilo**: si la carpeta es un repo de la OCA (tiene `.pre-commit-config.yaml` de la OCA o `oca_dependencies.txt`), usa el estilo OCA; si no, el estilo del proyecto (copia autor, licencia y website de un módulo vecino).

## 2. Estructura

```
<modulo>/
├── __init__.py                 # from . import models (y wizard, controllers si existen)
├── __manifest__.py
├── models/__init__.py, <modelo>.py
├── views/<modelo>_views.xml    # vistas list/form/search, acción y menú
├── security/ir.model.access.csv
├── tests/__init__.py, test_<modelo>.py
└── readme/DESCRIPTION.md, USAGE.md, CONTRIBUTORS.md   # solo estilo OCA
```

## 3. Reglas

- `__manifest__.py`: `version` `<serie>.1.0.0`, `license` (OCA: `AGPL-3` o `LGPL-3`), `depends`, `data` en orden: seguridad (grupos y luego `ir.model.access.csv`), datos, vistas, menús. Estilo OCA: `author` termina en `Odoo Community Association (OCA)`, `website` es la URL del repo, `development_status` (`Beta` por defecto), `installable: True`.
- Cada archivo `.py` importado en su `__init__.py`; cada `.xml`/`.csv` en `data` del manifest. (El hook de odoo-kit lo verifica, pero hazlo bien desde el inicio.)
- Vistas según la versión: en 17.0+ nada de `attrs`/`states`; en 18.0+ `<list>` y `view_mode` `list,form`.
- Seguridad: una línea por modelo en `ir.model.access.csv` con grupo explícito (`base.group_user` como mínimo); `model_id:id` = `model_` + nombre del modelo con `_`.
- Un test mínimo que cree un registro y pruebe la lógica principal (`@tagged('post_install', '-at_install')`).
- Usa `_()` / `self.env._()` para los textos visibles.

## 4. Al terminar

Muestra el árbol de archivos creado y el comando para instalarlo en una base de prueba, por ejemplo:
`./odoo-bin -c <config>.conf -d <db_de_prueba> -i <modulo> --stop-after-init`.
No lo instales sin preguntar.
