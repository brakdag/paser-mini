# TODO

## Tareas pendientes

- [ ] **V01 · P2 · Verificar las herramientas de Cohere contra la API real.**
  - Alcance: B02 envía el marcador `@@call:` en lugar de `Ə`; solo se probó con respuestas simuladas.
  - Criterios: con `COHERE_API_KEY`, un modelo de Cohere lee un archivo con `read` y responde sin errores 422.
- [ ] **V02 · P2 · Migrar `zod` a la versión 4.**
  - Alcance: queda una vulnerabilidad alta que solo se corrige con el cambio de versión mayor. Revisar `src/core/schemas.js`, `src/core/schemaValidator.js` y `src/infrastructure/toolDefinitions.js`.
  - Criterios: `npm audit --omit=dev` sin vulnerabilidades altas y `npm run check` aprobado.
- [ ] **V03 · P2 · Resolver las 4 vulnerabilidades moderadas de `minimatch` y ESLint.**
  - Alcance: `npm audit fix` queda en un bucle con las dependencias actuales; no usarlo. Revisar `overrides` en `package.json`.
  - Criterios: resolverlas o registrar por qué no afectan a la aplicación.
- [ ] **V04 · P2 · Retirar Bun del proyecto.**
  - Decisión del usuario (2026-12-23): se deja de usar Bun porque no mejora el rendimiento de este proyecto. `npm` queda como única vía de instalación.
  - Alcance: `bun.lock`, `bun_install.sh`, `.gitignore` y `RESUMEN.md`. No hay referencias en `src`, `tests`, `scripts`, `package.json`, `README.md` ni en CI.
  - No tocar: los archivos `docs/work-history-*.md`, que registran trabajo pasado.
  - Pasos:
    1. Correr `git rm bun.lock bun_install.sh`.
    2. Correr `ls bin/bunpani`. Si el binario existe, no borrarlo: avisar al usuario y esperar su respuesta. Si no existe, quitar la línea `bin/bunpani` de `.gitignore`.
    3. En `RESUMEN.md`, quitar `` `bin/bunpani` `` de la lista de archivos ignorados (sección 2).
    4. En `RESUMEN.md`, reemplazar el párrafo que empieza con "Two lockfiles exist" por: ``The only lockfile is `package-lock.json`. Install dependencies with `npm ci --ignore-scripts`.``
    5. En `RESUMEN.md`, sección 11, dejar la línea sobre el binario de 105.96 MB, pero cambiar "now git-ignored" por "since retired along with Bun".
    6. Correr `git grep -n -i -w -e bun -e bunpani -e bun_install -- . ':!package-lock.json' ':!docs/work-history-*' ':!TODO.md'`. Solo debe aparecer la línea del paso 5.
    7. Correr `npm run check`.
    8. Informar al usuario que `~/.local/bin/bunpani` es un enlace roto fuera del repositorio y que puede borrarlo con `rm ~/.local/bin/bunpani`. No borrarlo sin su permiso.
  - Criterios: el paso 6 no muestra otras referencias y `npm run check` termina sin errores.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [Correcciones de seguridad, defectos y dependencias — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
