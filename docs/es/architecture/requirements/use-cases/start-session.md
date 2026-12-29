---
title: UC-11 startSession()
description: Especificación del caso de uso que dice a un agente de programación qué grafo existe cuando empieza una sesión.
---

Lo que promete `sharedgraph hook session-start`, turno a turno.

<a id="use-case-information"></a>
## Información del caso de uso

| Atributo | Valor |
| --- | --- |
| Identificador | UC-11 |
| Nombre | `startSession()` |
| Actor principal | Agente de programación |
| Objetivo | Saber que hay un grafo y cómo preguntarle, sin esperar |
| Precondición | El [plugin](../../../guides/claude-code.md) y el comando están instalados |
| Poscondición de éxito | La sesión empieza con unas líneas sobre el grafo |
| Poscondición de fallo | La sesión empieza sin ellas |
| Comando | `sharedgraph hook session-start` |

<a id="specification-diagram"></a>
## Diagrama de especificación

![Diagrama de estados UML que especifica la conversación de startSession](../../../../_assets/diagrams/uc-start-session.svg)

[Abrir el código PlantUML](../../../../_assets/diagrams/sources/uc-start-session.puml)

<a id="detailed-conversation"></a>
## Conversación detallada

| Turno | Parte | Intercambio |
| --- | --- | --- |
| 1 | Agente de programación | Inicia, reanuda, limpia o compacta una sesión en una carpeta |
| 2 | Plugin | Encuentra el comando instalado y lo inicia sin un shell |
| 3 | Sharedgraph | Busca una copia en este equipo, sin usar la red |
| 4 | Sharedgraph | Imprime como mucho seis líneas, e inicia un `pull` aparte cuando toca |

<a id="it-never-gets-in-the-way"></a>
## Nunca estorba

El hook termina siempre con `0`. Cuando no hay grafo, o algo va mal, no imprime nada. La
única excepción es que falte el comando: el plugin lo dice una vez al día.

<a id="internal-states"></a>
## Estados internos

| Estado | Descripción | Responsabilidad |
| --- | --- | --- |
| `Finding` | Se busca el comando | Iniciar solo el que está instalado |
| `Looking` | Se lee la copia | Usar solo lo que hay en este equipo |
| `Telling` | Se imprimen las líneas | No imprimir texto libre del grafo |

<a id="connection-with-the-operator-context"></a>
## Conexión con el contexto del operador

- `AGENTS_READY` → `startSession()` → `SESSION_INFORMED`

| Salida | Significado |
| --- | --- |
| `0` | Siempre |

<a id="vocabulary"></a>
## Vocabulario

**Agente de programación** inicia, lee.
**Plugin** encuentra, inicia.
**Sharedgraph** busca, dice, actualiza.

<a id="references"></a>
## Referencias

- [Sesiones y MCP](../../behavior/sessions-and-mcp.md)
- [ADR-012](../../decisions/adr-012-refresh-in-the-background.md)
- Código:
  [`hooks/session-start.mjs`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/hooks/session-start.mjs),
  [`src/agents/session.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/agents/session.ts),
  [`src/agents/refresh.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/agents/refresh.ts)
