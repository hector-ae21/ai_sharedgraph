---
title: Resolución de problemas
description: Qué significan las situaciones y los mensajes de error habituales de Sharedgraph y qué hacer.
---

Empieza con `sharedgraph doctor`, que comprueba Node.js, Git, la carpeta de Sharedgraph,
`config.yml`, el motor, los agentes, el proyecto, su almacén y el grafo local.

Con `--json`, un fallo se escribe también en la salida estándar, con su `code`, `message` y
`hint`. Consulta [Códigos de salida](../reference/exit-codes.md#error-codes).

<a id="nothing-appears-when-a-session-starts"></a>
## No aparece nada al empezar una sesión

Es la respuesta esperada cuando la carpeta no es un proyecto o cuando aún no hay copia local de
su grafo. Compruébalo con `sharedgraph status`. Consulta
[Qué grafo se usa](which-graph-is-used.md).

<a id="this-folder-is-not-a-project"></a>
## Esta carpeta no es un proyecto

```text
project.unknown: This folder is not a project.
hint: Run it inside a Git repository with a commit and an origin remote.
```

Ejecuta el comando dentro de un repositorio así, o añade `-C <folder>`.

<a id="no-graph-is-published"></a>
## No hay grafo publicado

```text
graph.missing: No graph is published for github.com/acme/scratch.
hint: Build and publish one with sharedgraph build and sharedgraph publish.
```

`status` sugiere el paso siguiente para este proyecto: `add` si el almacén no lo lista, y si no,
`build` o `pull`.

<a id="a-store-was-just-created-and-is-not-found"></a>
## Un almacén recién creado no se encuentra

Un almacén que falta se recuerda un día, y un acceso denegado, una hora. Ejecuta `init` con la
URL del almacén para olvidarlo al momento:

```console
sharedgraph init https://github.com/acme/graphs.git
```

Un repositorio privado y uno que no existe se ven igual:

```text
graph.missing: No graph is published for github.com/other/thing.
hint: A private repository and a missing one look the same: check that it exists and that Git can sign in to it, or set the store for this owner in config.yml.
```

<a id="publish-refuses-the-branch"></a>
## `publish` rechaza la rama

```text
store.conflict: Not published: the graph is from experiment, and the store lists main.
hint: Build main and publish that, or use --force.
```

Construye la rama listada y publica eso, o usa `--force`.

<a id="init-refuses-the-repository"></a>
## `init` rechaza el repositorio

```text
store.conflict: The repository is not empty and is not a graph store.
hint: The repository must be empty: create one without a README or any commit.
```

Crea un repositorio vacío para el almacén.

<a id="a-graph-holds-what-looks-like-a-secret"></a>
## Un grafo contiene algo que parece un secreto

`secrets.found` nombra el fichero y el tipo. Consulta [Secretos](secrets.md).

<a id="a-signature-is-refused"></a>
## Se rechaza una firma

```text
signature.untrusted: The graph is signed by a key that is not trusted.
hint: Add the public key under signing.signers in config.yml, if you trust it.
```

Con `signature.missing`, pide a quien publica que firme y después ejecuta `pull`. Con
`signature.unavailable`, instala OpenSSH 8.3 o posterior, o da la ruta de un fichero de clave y
no la clave. Consulta [Firmas](signatures.md).

<a id="a-model-is-refused"></a>
## Se rechaza un modelo

```text
model.denied: Nothing was sent to the gemini model.
hint: Run it again with --yes to agree without being asked.
```

Consulta [Privacidad y modelos](privacy-and-models.md).

<a id="the-engine-is-missing-or-not-supported"></a>
## Falta el motor o no está admitido

```text
engine.missing: The engine codebase-memory-mcp was not found.
hint: Install it, or set its path under engines in config.yml.
```

```text
engine.unsupported: graphify 0.9.46 is not supported.
hint: Install a supported version of the engine.
```

Instala una versión admitida, o indica la ruta absoluta de la correcta en `engines` dentro de
`config.yml`.

<a id="git-is-too-old"></a>
## Git es demasiado antiguo

`doctor` lo indica, y los comandos que necesitan Git fallan con `git.failed` y la versión
encontrada. Actualiza Git a 2.38 o posterior.

<a id="a-repository-was-renamed"></a>
## Se ha renombrado un repositorio

Un grafo se publica bajo la dirección de su proyecto. Cuando el repositorio se renombra y el
almacén lista su dirección nueva, `status` dice que el grafo del almacén es de la antigua y
`pull` no lo usa:

```text
store: https://github.com/acme/graphs.git has a graph of the old address github.com/acme/app; build and publish it again
```

```text
graph.missing: The published graph belongs to the old address github.com/acme/app.
hint: Run sharedgraph build and sharedgraph publish.
```

Construye y publica otra vez. `publish` sustituye el grafo antiguo y lo dice:

```text
warning: The graph in the store belonged to github.com/acme/app and was replaced.
Published app at 4c856a80e2
```

<a id="another-process-holds-a-lock"></a>
## Otro proceso tiene un bloqueo

`lock.busy` significa que otro comando sigue trabajando en el mismo proyecto o almacén. Espera a
que termine. La indicación nombra el fichero de bloqueo, que puedes borrar si no hay ningún
proceso de Sharedgraph en marcha.

<a id="the-configuration-file-is-not-valid"></a>
## El fichero de configuración no es válido

`doctor` lo indica una vez, con la clave que falla:

```text
fail  config: ~/.sharedgraph/config.yml: engines.graphify: must be the absolute path of an executable
```

Los demás comandos fallan con `config.invalid`, salvo `status`, que dice
`store: cannot be read (config.invalid)`. Corrige el fichero y ejecuta el comando de nuevo.

<a id="measure-cannot-read-the-questions"></a>
## `measure` no puede leer las preguntas

```text
config.invalid: Cannot read ~/code/app/nothing.yml.
hint: Check that the file exists and can be read.
```

<a id="a-path-is-too-long-on-windows"></a>
## Una ruta es demasiado larga en Windows

Un `SHAREDGRAPH_HOME` muy profundo puede superar el límite de ruta. Git o el motor fallan
entonces con esta indicación:

```text
hint: A path is too long. Set SHAREDGRAPH_HOME to a shorter folder.
```

Pon `SHAREDGRAPH_HOME` en una carpeta corta.

<a id="setup-reports-a-marketplace"></a>
## `setup` avisa de un marketplace

Claude Code ya tiene un marketplace de plugins llamado `sharedgraph` de otro origen. `setup` lo
dice:

```text
agent.failed: The plugin marketplace sharedgraph of Claude Code is ~/code/app, not hector-ae21/ai_sharedgraph.
hint: Remove it with claude plugin marketplace remove sharedgraph and run setup again.
```

Quítalo si no lo necesitas y ejecuta `setup` otra vez:

```console
claude plugin marketplace remove sharedgraph
```

<a id="a-symbol-is-not-found"></a>
## No se encuentra un símbolo

```text
nothingHere: not in the graph (graph 728eb864a9, 0 behind). Search the files for it instead.
```

El símbolo puede ser más nuevo que el grafo, o el grafo puede no cubrir ese fichero.

<a id="answers-list-unresolved-hits"></a>
## La respuesta lista resultados `unresolved`

Una llamada que puede o no ser a esa función se lista aparte en lugar de descartarse.
Compruébala en el fichero, o añade `@file` al nombre.
