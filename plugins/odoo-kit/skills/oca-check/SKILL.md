---
description: Revisa si un módulo cumple las reglas de la OCA (manifest, readme/, README.rst, icono, tests, pre-commit) y propone o aplica las correcciones. Úsalo antes de abrir un PR en un repo de la OCA o cuando el usuario pida "revisa OCA".
---

# Revisión OCA de un módulo

1. Ejecuta el revisor sobre la carpeta del módulo:
   ```bash
   python3 "${CLAUDE_PLUGIN_ROOT}/scripts/check_odoo.py" --oca <carpeta_del_módulo>
   ```
   Devuelve una lista JSON. Cada elemento trae `file`, `message`, `line` y `level`: `error` hace fallar la CI de la OCA, `warning` conviene arreglarlo e `info` es una recomendación.
2. Si el repo tiene `.pre-commit-config.yaml` y `pre-commit` está instalado, ejecuta también:
   ```bash
   pre-commit run --files $(git ls-files <carpeta_del_módulo>)
   ```
   Ojo: pre-commit puede **modificar archivos** (formato, README.rst, icono). Avisa al usuario antes de ejecutarlo y muéstrale el `git diff` después.
3. Corrige primero los `error`, luego los `warning`. Para `readme/`, escribe un DESCRIPTION.md real a partir del código (qué hace el módulo y para quién), no un texto genérico.
4. No inventes datos del autor ni de los contribuidores: pregúntalos. En CONTRIBUTORS.md va el formato de la OCA (`- Nombre <email>` o el nombre de la empresa con sus personas debajo).
5. Termina con lo que corregiste, lo que queda pendiente y si el módulo está listo para el PR.
