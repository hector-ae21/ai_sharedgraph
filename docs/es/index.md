---
title: Comparte con tu equipo el grafo de conocimiento de cada proyecto
description: Sharedgraph comparte el grafo de conocimiento de cada proyecto con tu equipo y sus agentes de IA, solo con Git.
nav: Inicio
hero:
  eyebrow: Grafos de conocimiento sobre Git · Sharedgraph 1.x
  title: Un grafo del código
  highlight: para todo el equipo
  lead: Sharedgraph construye el grafo de conocimiento de un proyecto, lo publica en un repositorio Git y permite que tu equipo y sus agentes de IA lo consulten. Nunca escribe dentro de tu proyecto.
actions:
  - label: Primeros pasos
    page: getting-started/installation
    primary: true
  - label: Ver los comandos
    page: reference/commands
    primary: false
facts:
  - value: Apache-2.0
    label: Licencia de la herramienta
  - value: Node.js 24+
    label: Para el paquete de npm
  - value: Solo Git
    label: Los grafos se guardan en un repositorio
  - value: 1.x
    label: Línea documentada
---

sharedgraph callers parseConfig --deep

```text
callers of parseConfig (graph 728eb864a9, 0 behind)
loadConfig src/config.js:6
2 startServer src/server.js:4 via loadConfig
3 main src/app.js:4 via startServer
= 3 results, tests left out
```

<a id="measured"></a>
## Medido

<!-- measurements:home:start -->

En tres proyectos públicos grandes, Claude Code gastó menos tokens con Sharedgraph que sin
grafo (un 32 % menos con Haiku y un 38 % menos con Sonnet), y no se observa ninguna diferencia en las respuestas correctas.
[Ver las mediciones](measurements/index.md).

<!-- measurements:home:end -->

<a id="three-steps"></a>
## Tres pasos

<a id="build-from-a-commit"></a>
### Construye desde un commit

*01 · Construye*

El grafo sale de una exportación limpia de un commit. Los ficheros sin confirmar
nunca llegan a un grafo compartido.

<a id="store-it-in-git"></a>
### Guárdalo en Git

*02 · Publica*

Cada proyecto tiene su propia rama en un repositorio de datos. No hace falta nada
más para compartirlo.

<a id="ask-who-calls-what"></a>
### Pregunta quién llama a qué

*03 · Consulta*

`callers`, `calls`, `path` e `impact` responden con el grafo, con cada resultado
en su fichero y línea.

<a id="with-your-coding-agent"></a>
## Con tu agente de programación

Claude Code, Codex, Cursor, Gemini CLI y GitHub Copilot CLI pueden preguntar al grafo por
sí mismos, y así dejan de recorrer el proyecto fichero a fichero. Pueden listar quién llama a
una función, a qué llama, el camino entre dos funciones y a qué afecta un cambio. Basta con
pedirlo con tus palabras, por ejemplo *¿Quién llama a parseConfig, directa o
indirectamente?*

```bash
sharedgraph setup
```

[Conectar tu agente](guides/coding-agents.md)

<a id="safety"></a>
## Seguridad

<a id="your-project-stays-untouched"></a>
### Tu proyecto no se toca

No se escriben ficheros, hooks ni configuración de Git dentro de un proyecto.

<a id="a-failure-does-not-stop-the-agent"></a>
### Un fallo no detiene al agente

El hook de sesión siempre termina con 0 y no imprime nada cuando falla.

<a id="local-analysis-by-default"></a>
### Análisis local por defecto

Nada va a un modelo externo salvo que el `model` del proyecto lo permita. No hay
telemetría.

<a id="find-your-way"></a>
## Encuentra lo que buscas

<!-- cards two -->

- **[Primeros pasos](getting-started/installation.md)**

  <a id="get-started"></a>
  Instala, construye un primer grafo y compártelo.

  [Abrir la instalación](getting-started/installation.md)

- **[Guías](guides/keep-graphs-up-to-date.md)**

  <a id="guides"></a>
  Actualizaciones, grupos de proyectos, agentes de programación, secretos, firmas y
  resolución de problemas.

  [Abrir las guías](guides/keep-graphs-up-to-date.md)

- **[Referencia](reference/commands.md)**

  <a id="reference"></a>
  Comandos, configuración, formato del grafo, herramientas MCP y códigos de salida.

  [Abrir la referencia](reference/commands.md)

- **[Arquitectura](architecture/index.md)**

  <a id="architecture"></a>
  Requisitos, estructura, comportamiento, confianza y entrega, con diagramas.

  [Abrir la arquitectura](architecture/index.md)

- **[Mediciones](measurements/index.md)**

  <a id="measurements"></a>
  Qué gastó un agente con y sin el grafo, y dónde no ayuda.

  [Abrir las mediciones](measurements/index.md)

<!-- /cards -->

<a id="other-tools"></a>
## Otras herramientas

Estas herramientas son independientes de Sharedgraph. Gestionan los ajustes de un
servicio de repositorios desde un fichero YAML.

<!-- cards two -->

- **[GitHub](https://docs.harrechea.dev/octoform/)**

  <a id="github"></a>
  Octoform tiene su propio sitio.

  [Abrir la documentación de Octoform](https://docs.harrechea.dev/octoform/)

- **[GitLab](https://docs.harrechea.dev/kitsuform/)**

  <a id="gitlab"></a>
  Kitsuform tiene su propio sitio.

  [Abrir la documentación de Kitsuform](https://docs.harrechea.dev/kitsuform/)

<!-- /cards -->
