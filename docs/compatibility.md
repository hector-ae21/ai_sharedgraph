# Compatibility

Sharedgraph follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). This page says
what a version of the 1.x line promises to keep and what may change at any time.

## What is stable

| Part | What is kept |
| --- | --- |
| Command line | Command names, options and their aliases, positional arguments, the values of options that take a fixed set, and the defaults of `--limit`, `--depth` and `--max`. `-C`, `--json`, `--help`, `-h` and `--version` |
| Exit codes | `0` done, `1` failed, `2` wrong usage, `3` the graph is outdated or missing |
| Error codes | The codes of failures, such as `graph.missing`, those of `verify`, and `unexpected` |
| `--json` answers | Keys, types and units. Sizes are in bytes and dates are ISO 8601; `ms`, `Usd` and `Days` in a key name its unit |
| MCP | Tool names, their arguments and annotations, and the protocol revisions answered |
| Files | `sharedgraph.yml`, `config.yml`, `meta.json`, `graph.json.gz`, the `build.json` of a measurement, the names of the files of a graph, the branches of a store that hold graphs and the [names of their folders](#where-a-store-keeps-graphs), and the [JSON schemas](../schemas) |
| Library | The names and types that `import ... from 'sharedgraph'` gives |
| Environment | `SHAREDGRAPH_HOME`, `SHAREDGRAPH_SIGNING_KEY` and, in a scheduled job, `SHAREDGRAPH_READ_TOKEN`, `SHAREDGRAPH_STORE_TOKEN` and `SHAREDGRAPH_SIGNING_KEY` |
| Coding agents | The command `hook session-start` and the MCP server entry that `setup` writes |

With `--json`, a failure is also an answer on standard output, with the exit code of the failure:

```json
{ "error": { "code": "graph.missing", "message": "...", "hint": "..." } }
```

The exception is `mcp`, whose output is the protocol.

### Versions

- A **major** version may remove or rename any of the above, change the type or meaning of a
  value, or ask for something new from a command line or a file.
- A **minor** version may add commands, options, keys, tools and error codes, and accept new
  values. Read `--json` answers so that a new key does no harm, and treat an error code you do not
  know as a failure.
- A **patch** version changes none of them.

The list is stored in [`test/contract/contract.json`](../test/contract/contract.json), and a test
fails when the code stops matching it.

## Where a store keeps graphs

Without `layout`, a store has a branch `graph/<project>` for each graph, as every 1.x version wrote
it. With `layout: folders`, added in 1.1, every graph is in the branch `graphs`, at
`<project folder>/<branch folder>/`.

- The **project folder** is the path of the project below `owner`, its groups included, ending in
  the name the store gives it. A project of another owner or host, or a store without `owner`, uses
  `<host>/<owner>/.../<name>`. Every segment is in lower case, and what Windows does not allow is
  replaced or escaped.
- The **branch folder** is `@` and the branch, with every byte outside `A-Z a-z 0-9 . _ + -` written
  as `~` and two hex digits. A branch with capitals ends in `^` when all its letters are capitals,
  otherwise in `^` and a hex mask of which letters are. `@main`, `@release~2f1.0.0` and
  `@MOODLE_405_STABLE^` are examples.

The keys `layout`, `owner`, `branches` and `maxBranches` of `sharedgraph.yml` are new in 1.1, and
1.0.x refuses a file that has them.

## What is not stable

- **Text output**: the lines a command prints without `--json`, help texts, messages, hints and
  warnings, what `hook session-start` tells an agent, and the text of MCP answers. Scripts should
  use `--json`, exit codes and error codes.
- **The page `site` writes**: its look, its files other than `index.html`, and the format of its
  data.
- **Engine-specific content**: properties of nodes and edges other than the ones in
  [Adding an engine](adding-an-engine.md), which symbols and relations an engine finds, and the
  content of `report.md`. With graphify, the graph is the one that extraction wrote; clustering
  runs only to write the report, so the communities it names are not in the graph.
- **The Sharedgraph home folder**, except `config.yml`. The next version reads what the one before
  left there, but its layout is not an interface.
- **Modules of the package** other than the main entry, and the source layout.

## Format versions

`sharedgraph.yml` and `config.yml` have `version: 1`, and `meta.json` has `formatVersion: 1`.
These numbers only change in a major version.

- A minor version may add an optional key. `sharedgraph.yml` and `config.yml` refuse keys they do
  not know, so a file that uses a new key needs that minor version on every computer that reads
  it. The changelog says so when it happens.
- A graph with a higher `formatVersion` is refused with `graph.version`, and `publish` and `sync`
  do not write over it.
- Every 1.x version reads what 0.1.0 and later wrote. See [Migrating](migrating.md).

## Supported versions

| Program | Versions |
| --- | --- |
| Node.js | 24 and newer. Tests run with 24 and 26 on Linux and Windows, and with 24 on macOS |
| Git | 2.38 and newer. Tests run with 2.38.0 on Linux and with the current Git of the CI runners |
| OpenSSH, only for signatures | 8.3 and newer |
| graphify | 0.9.134 and later 0.9.x |
| codebase-memory-mcp | 0.13.0, tried on Linux x86_64 only |

Dropping a version of Node.js, Git, OpenSSH or an engine that is listed here needs a major
version. A minor version may add some.
