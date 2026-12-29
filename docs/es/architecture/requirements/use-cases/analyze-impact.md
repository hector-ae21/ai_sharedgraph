---
title: UC-09 analyzeImpact()
description: Especificación del caso de uso que muestra a quién afecta cambiar una función o un tipo, también en otros proyectos.
---

Lo que promete `sharedgraph impact`, turno a turno.

<a id="use-case-information"></a>
## Información del caso de uso

| Atributo | Valor |
| --- | --- |
| Identificador | UC-09 |
| Nombre | `analyzeImpact()` |
| Actor principal | Desarrollador |
| Objetivo | Saber qué mirar antes de un cambio |
| Precondición | Como en [UC-08](query-code.md), y un grupo en el almacén para `--group` |
| Poscondición de éxito | Quién llama, por distancia, las pruebas aparte y lo que dice el grupo |
| Poscondición de fallo | Ninguna respuesta, y un código que dice por qué |
| Comando | `sharedgraph impact` |

<a id="specification-diagram"></a>
## Diagrama de especificación

![Diagrama de estados UML que especifica la conversación de analyzeImpact](../../../../_assets/diagrams/uc-analyze-impact.svg)

[Abrir el código PlantUML](../../../../_assets/diagrams/sources/uc-analyze-impact.puml)

<a id="detailed-conversation"></a>
## Conversación detallada

| Turno | Parte | Intercambio |
| --- | --- | --- |
| 1 | Desarrollador | Nombra una función o un tipo y, si quiere, un grupo |
| 2 | Sharedgraph | Sigue a quienes llaman, cinco pasos salvo que `--depth` diga otra cosa |
| 3 | Sharedgraph | Abre el grafo de cada uno de los demás proyectos del grupo |
| 4 | Sharedgraph | Lista los enlaces probados, los nombres que solo coinciden y los ficheros que importan un paquete |

<a id="what-an-answer-does-not-say"></a>
## Lo que no dice una respuesta

Una respuesta sin enlaces no significa que nada se vea afectado. Los grafos contienen
poco sobre otros proyectos, y
[grupos e impacto](../../../guides/groups-and-impact.md#what-an-answer-with-groups-can-say)
dice cuánto en cada lenguaje.

<a id="internal-states"></a>
## Estados internos

| Estado | Descripción | Responsabilidad |
| --- | --- | --- |
| `Walking` | Se sigue a quienes llaman | Separar las pruebas y contar lo que queda fuera |
| `Gathering` | Se abren los demás grafos | Aplicar la misma política de firmas, y nombrar cada uno que falta o se rechaza |
| `Linking` | Se comparan los usos | Seguir solo los probados |

<a id="connection-with-the-operator-context"></a>
## Conexión con el contexto del operador

- `GRAPH_HELD` → `analyzeImpact()` → `ANSWER_GIVEN`

| Salida | Significado |
| --- | --- |
| `0` | Una respuesta, también cuando no se pudo leer un proyecto del grupo |
| `1`, `3` | Como en UC-08 |
| `2` | El almacén no tiene ese grupo, o una opción incorrecta |

<a id="vocabulary"></a>
## Vocabulario

**Desarrollador** pregunta, juzga.
**Sharedgraph** sigue, reúne, prueba, lista.

<a id="references"></a>
## Referencias

- [Enlaces entre proyectos](../../behavior/links-between-projects.md)
- [ADR-015](../../decisions/adr-015-only-proven-links-are-followed.md)
- Código:
  [`src/query/impact.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/impact.ts),
  [`src/query/links.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/query/links.ts)
