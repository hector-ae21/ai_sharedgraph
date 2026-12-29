---
title: "ADR-005: Siempre una construcción completa"
description: Sharedgraph no usa los modos incrementales de un motor.
nav: "ADR-005: Always a full build"
---

| Atributo | Valor |
| --- | --- |
| Estado | En vigor en `1.3.0` |
| Primera versión que lo muestra | `0.1.0`, publicada el 2026-12-27 ([changelog](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/CHANGELOG.md)) |
| Motivo | Escrito en el [README](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/README.md#keeping-graphs-up-to-date) |

<a id="context"></a>
## Contexto

Un motor puede actualizar un grafo anterior con los ficheros que cambiaron. Según el
README, los modos incrementales de graphify 0.9.134 conservan o pierden aristas en
comparación con una construcción completa.

<a id="decision"></a>
## Decisión

Cada construcción empieza de cero. No se da al motor el grafo anterior.

<a id="consequences"></a>
## Consecuencias

- El grafo depende del commit, del motor y de los ajustes, y no de lo que se construyó
  antes.
- Dos equipos con la misma versión del motor pueden comparar sus grafos.
- Un cambio pequeño cuesta una construcción entera. `sync` lo limita construyendo solo
  los proyectos cuya rama se movió, y dos a la vez.

<a id="evidence"></a>
## Evidencia

- [`src/engines/graphify.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/engines/graphify.ts),
  [`src/sync/build.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/sync/build.ts)
- [`sync.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/sync/sync.test.ts):
  "the same graph gives the same checksum"
- [`store.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/sync/store.test.ts):
  "sync publishes what moved and nothing else"
