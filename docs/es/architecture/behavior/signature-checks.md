---
title: Comprobación de firmas
description: Qué política de firmas se aplica en Sharedgraph 1.x, qué prueba una comprobación y cómo se advierten los grafos copiados y viejos.
---

La guía de [firmas](../../guides/signatures.md) dice cómo configurarlas. Esta página
dice qué se decide, y cuándo.

![Off acepta; si no, hace falta una firma válida, de confianza, de este proyecto y no más vieja: warn avisa y require rechaza](../../../_assets/diagrams/signature-check.svg)

[Abrir el código PlantUML](../../../_assets/diagrams/sources/signature-check.puml)

<a id="who-decides"></a>
## Quién decide

| Ajuste | Dónde | Efecto |
| --- | --- | --- |
| Política para un propietario, o una general | `config.yml` de quien lee | El punto de partida. Gana el propietario más cercano |
| `signatures` | `sharedgraph.yml` del almacén | Solo hace más estricta la política |
| Firmantes | `config.yml` de quien lee | El único lugar que dice en quién confiar |

Un almacén puede pedir firmas. No puede decir de quién. Si pudiera, quien puede escribir
en el almacén elegiría también en quién se confía.

<a id="what-is-signed"></a>
## Qué se firma

`meta.json`, con un espacio de nombres propio, para que aquí no valga una firma hecha
para otra cosa. El fichero contiene el proyecto, el commit, la fecha de la construcción
y la suma de comprobación de los demás ficheros.

<a id="what-a-check-proves"></a>
## Qué prueba una comprobación

1. La firma está entera, y es de estos bytes.
2. La clave es de un firmante en quien confía quien lee.
3. Los metadatos nombran el proyecto que se pidió. Se rechaza un grafo firmado de otro
   proyecto.
4. La construcción no es más vieja que la última aceptada aquí. Se rechaza un grafo
   firmado que alguien volvió a poner.

La fecha de la última construcción aceptada se guarda en cada equipo. Un equipo que
nunca descargó un grafo del proyecto no tiene con qué comparar, así que no puede
advertir el cuarto caso.

<a id="under-require"></a>
## Con `require`

- Una copia que se descargó antes de que cambiara la política se rechaza, hasta que
  `pull` la compruebe.
- También una copia cuyo firmante o cuya clave ya no está en `config.yml`.
- Un grafo construido en este equipo no necesita firma.
- `publish` y `sync` no envían un grafo sin firmar a un almacén que exige firmas.

Con `warn` se hacen las mismas comprobaciones, y un problema es un aviso.

<a id="evidence"></a>
## Evidencia

- [`src/security/signatures.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/security/signatures.ts),
  [`src/sync/pull.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/sync/pull.ts),
  [`src/sync/local.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/sync/local.ts)
- [`signatures.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/signatures.test.ts):
  "the strictest of the policies of the user and of the store applies"
- [`signatures.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/signatures.test.ts):
  "require keeps out unsigned and untrusted graphs, warn says so"
- [`signatures.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/signatures.test.ts):
  "an older signed graph that is put back is noticed"
- [`signatures.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/signatures.test.ts):
  "a signed graph copied to another project is noticed"
- [`signatures.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/signatures.test.ts):
  "a store that requires signatures gets no unsigned graph"
- [`hardening.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/security/hardening.test.ts):
  "under require, a copy that was not verified is not used"
