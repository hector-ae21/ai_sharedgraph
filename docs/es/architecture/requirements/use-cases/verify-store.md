---
title: UC-10 verifyStore()
description: Especificación del caso de uso que comprueba los grafos publicados de un almacén y no cambia nada.
---

Lo que promete `sharedgraph verify`, turno a turno.

<a id="use-case-information"></a>
## Información del caso de uso

| Atributo | Valor |
| --- | --- |
| Identificador | UC-10 |
| Nombre | `verifyStore()` |
| Actor principal | Responsable del almacén |
| Objetivo | Saber que los grafos de un almacén están enteros, firmados como se acordó y sin secretos conocidos |
| Precondición | Git puede leer el almacén desde este equipo |
| Poscondición de éxito | Ningún grafo de los que se pidieron tiene un problema |
| Poscondición de fallo | Cada problema se lista con su código |
| Comando | `sharedgraph verify` |

<a id="specification-diagram"></a>
## Diagrama de especificación

![Diagrama de estados UML que especifica la conversación de verifyStore](../../../../_assets/diagrams/uc-verify-store.svg)

[Abrir el código PlantUML](../../../../_assets/diagrams/sources/uc-verify-store.puml)

<a id="detailed-conversation"></a>
## Conversación detallada

| Turno | Parte | Intercambio |
| --- | --- | --- |
| 1 | Responsable del almacén | Pregunta por el grafo de un proyecto, o por todos con `--all` |
| 2 | Sharedgraph | Lee los grafos del almacén |
| 3 | Sharedgraph | Descarga cada grafo en una carpeta temporal y lo comprueba como hace `pull` |
| 4 | Sharedgraph | Comprueba la firma, el proyecto que nombra y los secretos |

<a id="what-it-checks-that-pull-does-not"></a>
## Lo que comprueba y `pull` no

`pull` comprueba lo que protege a quien lee: formato, tamaños, sumas de comprobación,
recuentos y firma. `verify` busca además secretos, lo que protege a quien escribió el
código. Sigue después de un problema, así que un grafo dañado no oculta otro.

<a id="internal-states"></a>
## Estados internos

| Estado | Descripción | Responsabilidad |
| --- | --- | --- |
| `Listing` | Se conocen los grafos | Incluir los grafos que el almacén no lista |
| `Checking` | Se descarga un grafo | Informar del problema y seguir |
| `Judging` | Se comprueban la firma, el lugar y los secretos | Nombrar al firmante, nunca el valor de un secreto |

<a id="connection-with-the-operator-context"></a>
## Conexión con el contexto del operador

- `GRAPH_PUBLISHED` → `verifyStore()` → `STORE_VERIFIED`

| Salida | Significado |
| --- | --- |
| `0` | Ningún problema |
| `1` | Al menos un grafo tiene un problema, o no se puede leer el almacén |
| `2` | Una ruta y `--all` a la vez |
| `3` | No hay ningún grafo publicado para el proyecto |

<a id="vocabulary"></a>
## Vocabulario

**Responsable del almacén** pregunta, repara.
**Sharedgraph** descarga, comprueba, lista.

<a id="references"></a>
## Referencias

- [Verificar un almacén](../../../guides/signatures.md#verify-a-store)
- Código:
  [`src/cli/commands/verify.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/cli/commands/verify.ts),
  [`src/sync/verify.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/sync/verify.ts)
