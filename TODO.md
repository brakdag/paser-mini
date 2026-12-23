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
- [ ] **V04 · P2 · Actualizar `bun.lock` o retirar la instalación con Bun.**
  - Alcance: `bun.lock` conserva las versiones anteriores de las dependencias actualizadas en `package-lock.json`.
  - Criterios: los dos archivos resuelven versiones sin las vulnerabilidades corregidas, o `npm` queda como única vía.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [Correcciones de seguridad, defectos y dependencias — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
