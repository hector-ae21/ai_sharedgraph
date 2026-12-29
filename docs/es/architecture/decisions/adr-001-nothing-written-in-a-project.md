---
title: "ADR-001: No se escribe nada en un proyecto"
description: Sharedgraph lo guarda todo en una carpeta propia y deja un proyecto como estaba.
nav: "ADR-001: Nothing is written in a project"
---

| Atributo | Valor |
| --- | --- |
| Estado | En vigor en `1.3.0` |
| Primera versión que lo muestra | `0.1.0`, publicada el 2026-12-27 ([changelog](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/CHANGELOG.md)) |

<a id="context"></a>
## Contexto

Una herramienta que trabaja sobre un repositorio puede dejar en él ficheros, hooks o
ajustes. Entonces tiene que ignorarlos, revisarlos o quitarlos todo el que trabaja allí.

<a id="decision"></a>
## Decisión

Sharedgraph escribe en su carpeta y en el almacén. No escribe en un proyecto: ni un
fichero, ni un hook, ni un ajuste de Git. Al leer no actualiza ni siquiera el índice de
Git.

<a id="consequences"></a>
## Consecuencias

- Un proyecto se puede usar con Sharedgraph sin un commit en él, y sin el acuerdo del
  resto de su equipo.
- Los ajustes de un proyecto están en el almacén, así que son los mismos para todos los
  que usan ese almacén.
- Dos clones de un proyecto en un equipo comparten una copia del grafo.
- Las copias y las construcciones ocupan espacio en la carpeta de Sharedgraph.
- `site` escribe en un proyecto solo cuando el usuario nombra allí una carpeta con
  `--out`.

<a id="evidence"></a>
## Evidencia

- [`src/core/paths.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/core/paths.ts),
  [`src/core/exec.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/core/exec.ts),
  [`.github/SECURITY.md`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/.github/SECURITY.md)
- [`sync.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/sync/sync.test.ts):
  "a build exports the commit and leaves the project as it was"
- [`workflow.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/cli/workflow.test.ts):
  "a project goes from a new store to a fetched graph without being touched"
- [`hardening.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/hardening.test.ts):
  "reading a project leaves its index alone and runs no hook"
