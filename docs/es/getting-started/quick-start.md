---
title: Inicio rápido
description: Crea un almacén, construye el grafo de un proyecto y pregúntale qué funciones llaman a un símbolo.
---

<a id="set-up-your-coding-agent"></a>
## Prepara tu agente de programación

`setup` instala Sharedgraph en los [agentes de programación](../guides/coding-agents.md) que
encuentra. Mira antes qué cambiaría. Solo con Claude Code:

```console
sharedgraph setup --agent claude --dry-run
```

```text
claude:
  Add the plugin marketplace hector-ae21/ai_sharedgraph
  Install the plugin sharedgraph@sharedgraph
Dry run: nothing was changed.
```

Ejecuta `sharedgraph setup` para hacerlo. Omite este paso si no usas un agente.

<a id="create-a-store"></a>
## Crea un almacén

Crea un repositorio vacío llamado `graphs` junto a tus proyectos, sin README ni
ningún commit. Después conviértelo en almacén y añade un proyecto:

```console
sharedgraph init https://github.com/acme/graphs.git
sharedgraph add https://github.com/acme/app.git
```

```text
Created the store in https://github.com/acme/graphs.git
Using it for the projects of github.com/acme
Added app (branch main) in https://github.com/acme/graphs.git
```

Los comandos que cambian algo admiten `--dry-run`, que muestra lo que harían sin hacerlo.

<a id="build-the-graph"></a>
## Construye el grafo

Desde un clon del proyecto:

```console
sharedgraph build
```

```text
Built the graph of 728eb864a9: 10 nodes, 17 edges
```

El grafo se construye a partir de una exportación limpia de un commit. Los ficheros que no
has confirmado no forman parte de él. Puedes consultarlo al momento, también sin almacén.

<a id="query-it"></a>
## Consúltalo

```console
sharedgraph callers parseConfig --deep
```

```text
callers of parseConfig (graph 728eb864a9, 0 behind)
loadConfig src/config.js:6
2 startServer src/server.js:4 via loadConfig
3 main src/app.js:4 via startServer
= 3 results, tests left out
```

```console
sharedgraph path main parseConfig
```

```text
path from main to parseConfig (graph 728eb864a9, 0 behind)
main src/app.js:3
-> startServer src/server.js:3 (called at src/app.js:4)
-> loadConfig src/config.js:5 (called at src/server.js:4)
-> parseConfig src/config.js:1 (called at src/config.js:6)
```

Cada respuesta indica el commit del grafo y cuántos commits lleva de retraso.

<a id="next-step"></a>
## Siguiente paso

[Comparte el grafo con tu equipo](share-with-your-team.md).
