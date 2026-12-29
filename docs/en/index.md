---
title: Share the knowledge graph of every project with your team
description: Sharedgraph shares the knowledge graph of every project with your team and its AI agents, using only Git.
nav: Home
hero:
  eyebrow: Knowledge graphs over Git · Sharedgraph 1.x
  title: One graph of the code
  highlight: for the whole team
  lead: Sharedgraph builds the knowledge graph of a project, publishes it to a Git repository and lets your team and its AI agents query it. It never writes inside your project.
actions:
  - label: Get started
    page: getting-started/installation
    primary: true
  - label: Read the commands
    page: reference/commands
    primary: false
facts:
  - value: Apache-2.0
    label: License of the tool
  - value: Node.js 24+
    label: For the npm package
  - value: Git only
    label: Graphs are stored in a repository
  - value: 1.x
    label: Documented line
---

sharedgraph callers parseConfig --deep

```text
callers of parseConfig (graph 728eb864a9, 0 behind)
loadConfig src/config.js:6
2 startServer src/server.js:4 via loadConfig
3 main src/app.js:4 via startServer
= 3 results, tests left out
```

## Measured

<!-- measurements:home:start -->

On three large public projects, Claude Code used fewer tokens with Sharedgraph than without
a graph (32% fewer with Haiku and 38% fewer with Sonnet), and no difference in correct answers is shown.
[See the measurements](measurements/index.md).

<!-- measurements:home:end -->

## Three steps

### Build from a commit

*01 · Build*

The graph comes from a clean export of one commit. Uncommitted files never reach
a shared graph.

### Store it in Git

*02 · Publish*

Each project has its own branch in a data repository. Nothing else is needed to
share it.

### Ask who calls what

*03 · Query*

`callers`, `calls`, `path` and `impact` answer from the graph, with each result
at its file and line.

## With your coding agent

Claude Code, Codex, Cursor, Gemini CLI and GitHub Copilot CLI can ask the graph
themselves, so that they stop searching the project file by file. They can list the
callers of a function, what it calls, the path between two functions and what a change
affects. A request in your own words is enough, such as *Who calls parseConfig, directly
or not?*

```bash
sharedgraph setup
```

[Connect your agent](guides/coding-agents.md)

## Safety

### Your project stays untouched

No files, hooks or Git configuration are written inside a project.

### A failure does not stop the agent

The session hook always exits 0 and prints nothing when it fails.

### Local analysis by default

Nothing goes to an external model unless the `model` of the project allows it.
There is no telemetry.

## Find your way

<!-- cards two -->

- **[Get started](getting-started/installation.md)**

  <a id="get-started"></a>
  Install, build a first graph and share it.

  [Open the installation](getting-started/installation.md)

- **[Guides](guides/keep-graphs-up-to-date.md)**

  <a id="guides"></a>
  Updates, groups of projects, coding agents, secrets, signatures and
  troubleshooting.

  [Open the guides](guides/keep-graphs-up-to-date.md)

- **[Reference](reference/commands.md)**

  <a id="reference"></a>
  Commands, configuration, graph format, MCP tools and exit codes.

  [Open the reference](reference/commands.md)

- **[Architecture](architecture/index.md)**

  <a id="architecture"></a>
  Requirements, structure, behavior, trust and delivery, with diagrams.

  [Open the architecture](architecture/index.md)

- **[Measurements](measurements/index.md)**

  <a id="measurements"></a>
  What an agent spent with and without the graph, and where it does not help.

  [Open the measurements](measurements/index.md)

<!-- /cards -->

## Other tools

These tools are separate from Sharedgraph. They manage the settings of a
repository host from a YAML file.

<!-- cards two -->

- **[GitHub](https://docs.harrechea.dev/octoform/)**

  <a id="github"></a>
  Octoform has a site of its own.

  [Open the Octoform documentation](https://docs.harrechea.dev/octoform/)

- **[GitLab](https://docs.harrechea.dev/kitsuform/)**

  <a id="gitlab"></a>
  Kitsuform has a site of its own.

  [Open the Kitsuform documentation](https://docs.harrechea.dev/kitsuform/)

<!-- /cards -->
