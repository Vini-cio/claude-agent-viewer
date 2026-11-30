---
description: Genera o actualiza el CLAUDE.md de un proyecto Odoo con la versión, rutas, comandos para instalar/actualizar/testear y convenciones, para que Claude trabaje bien en ese proyecto desde el primer mensaje. Úsalo cuando el usuario pida configurar Claude para su proyecto Odoo o ejecute /odoo-kit:init.
---

# CLAUDE.md para un proyecto Odoo

1. **Detecta** (sin preguntar lo que puedas leer):
   - Versión de Odoo (`odoo/release.py` → `version_info`) y edición (¿hay carpeta `enterprise`?).
   - Archivo de configuración (`*.conf` con sección `[options]`): `addons_path`, `http_port`, `db_name`. **Nunca copies `admin_passwd`, `db_password` ni otras credenciales al CLAUDE.md.**
   - Carpetas con módulos propios (las que tienen `__manifest__.py` fuera de `odoo/` y `enterprise/`), el prefijo de nombre que usan, y el autor, la licencia y el estilo de sus manifests.
   - Cómo se ejecuta Odoo: `odoo-bin` y el Python a usar (`venv/bin/python` si existe). ¿Docker (`docker-compose.yml`)?
   - Si es un repo OCA (`.pre-commit-config.yaml` de la OCA, `oca_dependencies.txt`).
2. **Pregunta** solo lo que falte: la base de datos **de pruebas** que Claude puede usar (y cuáles no debe tocar nunca), y reglas propias del equipo.
3. **Escribe** `CLAUDE.md` en la raíz del proyecto partiendo de la plantilla `${CLAUDE_PLUGIN_ROOT}/templates/CLAUDE.md`: reemplaza los `{{...}}` y borra las secciones que no apliquen. Si ya existe un `CLAUDE.md`, **no lo sobrescribas**: muestra las diferencias y propón agregar solo lo que falta.
4. **Comprueba** que los comandos del CLAUDE.md funcionen: ejecuta `<python> odoo-bin --version` con la ruta real. No ejecutes nada contra una base de datos sin permiso.
5. Muestra el resultado y explica en dos líneas qué va a cambiar en cómo trabaja Claude.
