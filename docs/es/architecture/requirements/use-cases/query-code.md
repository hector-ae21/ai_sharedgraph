---
title: UC-08 queryCode()
description: Especificación del caso de uso que responde quién llama a una función, a qué llama y cómo una función llega a otra.
---

Lo que prometen `sharedgraph callers`, `sharedgraph calls` y `sharedgraph path`, turno a
turno.

<a id="use-case-information"></a>
## Información del caso de uso

| Atributo | Valor |
| --- | --- |
| Identificador | UC-08 |
| Nombre | `queryCode()` |
| Actor principal | Desarrollador |
| Objetivo | Quién llama, a qué se llama o un camino, para el código como está ahora |
| Precondición | Una copia del grafo, o un almacén que tenga uno |
| Poscondición de éxito | Una respuesta que nombra el commit del grafo y su retraso |
| Poscondición de fallo | Ninguna respuesta, y un código que dice por qué |
| Comando | `sharedgraph callers`, `sharedgraph calls`, `sharedgraph path` |

<a id="specification-diagram"></a>
## Diagrama de especificación

![Diagrama de estados UML que especifica la conversación de queryCode](../../../../_assets/diagrams/uc-query-code.svg)

[Abrir el código PlantUML](../../../../_assets/diagrams/sources/uc-query-code.puml)

<a id="detailed-conversation"></a>
## Conversación detallada

| Turno | Parte | Intercambio |
| --- | --- | --- |
| 1 | Desarrollador | Nombra una función, y puede añadir un fichero, un tipo o una carpeta |
| 2 | Sharedgraph | Toma la copia de este equipo, o descarga una |
| 3 | Sharedgraph | Cuenta los commits desde el grafo y encuentra los ficheros que cambiaron |
| 4 | Sharedgraph | Une las llamadas del grafo con las que están escritas en los ficheros |
| 5 | Desarrollador | Lee los resultados, lo que quedó fuera y lo que quedó sin resolver |

<a id="an-empty-answer-is-an-answer"></a>
## Una respuesta vacía es una respuesta

Una función a la que nadie llama termina con `0`. También una respuesta de un grafo
viejo: dice cuántos commits lleva de retraso. Solo `status` convierte la antigüedad en
un código de salida.

<a id="internal-states"></a>
## Estados internos

| Estado | Descripción | Responsabilidad |
| --- | --- | --- |
| `Opening` | Se lee la copia | Rechazar una que no acepte la política de firmas |
| `Measuring` | Se conoce la distancia | Decir cuándo el commit no está en este clon |
| `Searching` | Se busca en los ficheros | Dejar fuera comentarios, cadenas y, salvo que se pidan, pruebas |
| `Assigning` | Cada llamada recibe una definición | Listar como sin resolver lo que no se puede distinguir |

<a id="connection-with-the-operator-context"></a>
## Conexión con el contexto del operador

- `GRAPH_HELD` → `queryCode()` → `ANSWER_GIVEN`
- `GRAPH_BUILT` → `queryCode()` → `ANSWER_GIVEN`

| Salida | Significado |
| --- | --- |
| `0` | Una respuesta, también vacía |
| `1` | No se puede leer el grafo, lo rechaza la política o la carpeta no es un proyecto |
| `2` | Una opción o una carpeta incorrectas |
| `3` | No hay ningún grafo para el proyecto |

<a id="vocabulary"></a>
## Vocabulario

**Desarrollador** pregunta, acota.
**Sharedgraph** abre, mide, busca, asigna.

<a id="references"></a>
## Referencias

- [Responder a una pregunta](../../behavior/answering-a-question.md)
- [Nombres en las consultas](../../../reference/commands.md#names-in-queries)
- Código:
  [`src/cli/commands/query.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/cli/commands/query.ts),
  [`src/query/calls.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/calls.ts),
  [`src/query/path.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/path.ts)
