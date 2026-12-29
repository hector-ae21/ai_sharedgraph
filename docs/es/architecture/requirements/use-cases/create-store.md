---
title: UC-02 createStore()
description: Especificación del caso de uso que convierte un repositorio vacío en un almacén, o empieza a usar uno que ya existe.
---

Lo que promete `sharedgraph init <store-url>`, turno a turno.

<a id="use-case-information"></a>
## Información del caso de uso

| Atributo | Valor |
| --- | --- |
| Identificador | UC-02 |
| Nombre | `createStore()` |
| Actor principal | Responsable del almacén |
| Objetivo | Un repositorio que lista proyectos y puede contener sus grafos |
| Precondición | Existe un repositorio, y Git puede hacer push a él desde este equipo |
| Poscondición de éxito | `main` contiene `sharedgraph.yml` y un README, y `config.yml` nombra el almacén |
| Poscondición de fallo | El repositorio queda como estaba |
| Comando | `sharedgraph init <store-url>` |

<a id="specification-diagram"></a>
## Diagrama de especificación

![Diagrama de estados UML que especifica la conversación de createStore](../../../../_assets/diagrams/uc-create-store.svg)

[Abrir el código PlantUML](../../../../_assets/diagrams/sources/uc-create-store.puml)

<a id="detailed-conversation"></a>
## Conversación detallada

| Turno | Parte | Intercambio |
| --- | --- | --- |
| 1 | Responsable del almacén | Da la dirección y, si quiere, `--ci` con una plataforma |
| 2 | Sharedgraph | Lee las ramas del repositorio |
| 3 | Sharedgraph | Confirma la configuración y un README, o deja como está un almacén que ya existe |
| 4 | Sharedgraph | Anota en `config.yml` que el almacén sirve a los proyectos de su propietario |
| 5 | Sharedgraph | Escribe el fichero de la tarea programada y nombra las variables que necesita |

<a id="what-it-refuses"></a>
## Lo que rechaza

Un repositorio que tiene contenido y no tiene `sharedgraph.yml` no es un almacén, e
`init` no escribe en él. Tampoco toca un fichero de tarea que no escribió `init --ci`.

<a id="starting-to-use-a-store"></a>
## Empezar a usar un almacén

El mismo comando, sobre un repositorio que ya es un almacén, no cambia nada en él. Solo
anota la dirección en este equipo. Un almacén llamado `graphs`, junto a los proyectos,
no necesita ni eso: consulta
[cómo se encuentra un almacén](../../behavior/the-copy-that-answers.md#which-store).

<a id="internal-states"></a>
## Estados internos

| Estado | Descripción | Responsabilidad |
| --- | --- | --- |
| `Checking` | Se lee la dirección | Rechazar una dirección que lleve una contraseña |
| `Preparing` | El repositorio está vacío o es un almacén | Confirmar la primera configuración |
| `Linking` | Se conoce el propietario | Conservar las demás entradas de `config.yml` |
| `AddingJob` | Se dio una plataforma | Sustituir solo un fichero que empiece por su propia línea |

<a id="connection-with-the-operator-context"></a>
## Conexión con el contexto del operador

- `COMMAND_INSTALLED` → `createStore()` → `STORE_READY`

| Salida | Significado |
| --- | --- |
| `0` | El repositorio es un almacén |
| `1` | Tiene otro contenido, no se puede alcanzar o rechaza el push |
| `2` | La dirección o la plataforma son incorrectas |

<a id="vocabulary"></a>
## Vocabulario

**Responsable del almacén** nombra, protege, define variables.
**Sharedgraph** lee, confirma, anota, escribe la tarea.

<a id="references"></a>
## Referencias

- [Repositorio de grafos](../../../guides/store-repository.md)
- [Ejecución en CI](../../delivery/running-in-ci.md)
- [ADR-003](../../decisions/adr-003-a-git-repository-is-the-store.md)
- Código:
  [`src/cli/commands/init.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/cli/commands/init.ts),
  [`src/storage/git-store.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/storage/git-store.ts),
  [`src/ci/jobs.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/ci/jobs.ts)
