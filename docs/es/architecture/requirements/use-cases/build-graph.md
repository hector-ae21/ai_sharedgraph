---
title: UC-04 buildGraph()
description: Especificación del caso de uso que construye en este equipo el grafo del commit actual.
---

Lo que promete `sharedgraph build`, turno a turno.

<a id="use-case-information"></a>
## Información del caso de uso

| Atributo | Valor |
| --- | --- |
| Identificador | UC-04 |
| Nombre | `buildGraph()` |
| Actor principal | Publicador del grafo |
| Objetivo | El grafo de un commit, construido solo con ese commit |
| Precondición | Un clon con un remoto `origin` y un commit, y un motor compatible |
| Poscondición de éxito | Un paquete comprobado está listo para publicarse, y es la copia que responde aquí |
| Poscondición de fallo | La copia que había se conserva, y se elimina la carpeta de la ejecución |
| Comando | `sharedgraph build` |

<a id="specification-diagram"></a>
## Diagrama de especificación

![Diagrama de estados UML que especifica la conversación de buildGraph](../../../../_assets/diagrams/uc-build-graph.svg)

[Abrir el código PlantUML](../../../../_assets/diagrams/sources/uc-build-graph.puml)

<a id="detailed-conversation"></a>
## Conversación detallada

| Turno | Parte | Intercambio |
| --- | --- | --- |
| 1 | Publicador del grafo | Ejecuta `build` en el clon |
| 2 | Sharedgraph | Lee el motor, el modelo y las exclusiones del almacén, o toma los valores por defecto |
| 3 | Publicador del grafo | Da su acuerdo, solo cuando un modelo fuera del equipo leería ficheros |
| 4 | Sharedgraph | Escribe los ficheros del commit en una carpeta de la suya |
| 5 | Motor | Lee esa carpeta y escribe un grafo |
| 6 | Sharedgraph | Escribe los metadatos, comprueba el paquete y lo convierte en la copia de este equipo |

<a id="what-is-not-in-the-graph"></a>
## Lo que no está en el grafo

No están los cambios sin confirmar. Tampoco los ficheros que excluye el almacén. Los que
se guardan en Git LFS o git-crypt llegan al motor como están almacenados, porque no se
ejecuta ningún filtro.

<a id="internal-states"></a>
## Estados internos

| Estado | Descripción | Responsabilidad |
| --- | --- | --- |
| `Planning` | Se conocen los ajustes | Listar lo que recibiría un modelo |
| `Agreeing` | Un modelo está fuera del equipo | No enviar nada sin `--yes` o una respuesta |
| `Exporting` | El commit se escribe en una carpeta | No ejecutar filtros ni escribir enlaces |
| `Extracting` | Se ejecuta el motor | No darle ningún token, y detenerlo tras su límite de tiempo |
| `Packing` | Se crea el paquete | Comprobarlo como si se hubiera descargado |

<a id="connection-with-the-operator-context"></a>
## Conexión con el contexto del operador

- `PROJECT_LISTED` → `buildGraph()` → `GRAPH_BUILT`
- `COMMAND_INSTALLED` → `buildGraph()` → `GRAPH_BUILT`, sin un almacén

| Salida | Significado |
| --- | --- |
| `0` | El grafo está construido |
| `1` | `model.denied`, `engine.*`, `git.failed`, `lock.busy` u otro fallo |

<a id="vocabulary"></a>
## Vocabulario

**Publicador del grafo** pide, da su acuerdo.
**Sharedgraph** exporta, inicia, empaqueta, comprueba.
**Motor** extrae.

<a id="references"></a>
## Referencias

- [Construir un grafo](../../behavior/building-a-graph.md)
- [ADR-002](../../decisions/adr-002-build-from-an-export-of-a-commit.md),
  [ADR-007](../../decisions/adr-007-no-model-without-agreement.md)
- Código:
  [`src/cli/commands/build.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/cli/commands/build.ts),
  [`src/sync/build.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/sync/build.ts)
