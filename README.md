# Sharedgraph

Build a code graph of a project once, share it through Git, and ask it who calls what.

A store is an ordinary Git repository. It lists your projects and keeps the latest graph of
each one. Everyone who can read the store can query those graphs, from a terminal or from a
coding agent, without building them again.

- **Nothing is written inside your projects.** No files, hooks or Git configuration.
- **Nothing is sent to a model unless the project allows it.** The default is local analysis.
- **No telemetry.** Sharedgraph talks to your Git remotes and nothing else.

## Requirements

- Node.js 24 or newer
- Git
- [graphify](https://pypi.org/project/graphifyy/), only on the computers that build graphs

## Quick start

```bash
npm install --global sharedgraph
sharedgraph setup
```

`setup` installs the plugin into Claude Code. To install it yourself, type this in Claude Code:

```text
/plugin install sharedgraph --marketplace hector-ae21/sharedgraph
```

Create an empty repository named `graphs` next to your projects, then:

```bash
sharedgraph init https://github.com/acme/graphs.git
sharedgraph add https://github.com/acme/app.git
```

From a clone of the project, build its graph and publish it. The graph can be queried as soon
as it is built, with or without a store. `publish` takes the branch that the store lists, unless
you add `--force`:

```bash
sharedgraph build
sharedgraph publish
```

No filter of the project runs during `build`: files kept in Git LFS or git-crypt reach the engine as
their stored pointer or cipher text.

On any other computer:

```bash
sharedgraph pull
sharedgraph callers parseConfig
sharedgraph calls main@src/app.js --deep
sharedgraph path main parseConfig
```

Every answer says which commit the graph is from and how far behind it is.

If you keep many repositories in one folder and open your agent there, fetch them all at once
and name the one you ask about:

```bash
sharedgraph pull --under ~/code
sharedgraph -C ~/code/app callers parseConfig
```

## Commands

| Command | What it does |
| --- | --- |
| `setup`, `uninstall` | Install into the coding agents of this computer, or remove |
| `init <store-url>` | Create a store in an empty repository, or start using one |
| `add <repo-url>` | List a project in its store (`--branch`, `--model`, `--exclude`) |
| `build [path]` | Build the graph of the current commit (`--yes` to allow a model) |
| `publish [path]` | Publish the graph built on this computer (`--force` over a newer one) |
| `pull [path]` | Fetch the published graph (`--under <folder>` for all projects below it) |
| `status` | Say which graph this project has and how old it is |
| `doctor` | Check what Sharedgraph needs |
| `callers <name[@file]>` | Who calls a function (`--deep`, `--tests`, `--limit`) |
| `calls <name[@file]>` | What a function calls (`--deep`, `--tests`, `--limit`) |
| `path <from> <to>` | How one function reaches another |
| `measure <questions.yml>` | Compare answers with and without the graph (`--held-out`) |

Every command accepts `--json`, `--help` and `-C <folder>`, which runs it as if started there. Commands that change something accept `--dry-run`.

| Exit code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | Failed |
| 2 | Wrong usage |
| 3 | The graph is outdated or missing |

## Configuration

A store holds `sharedgraph.yml` ([schema](schemas/sharedgraph.schema.json)):

```yaml
version: 1
defaults:
  engine: graphify
  model: none
  exclude: ['*.svg', '*.lock', 'dist/**']
projects:
  app:
    url: https://github.com/acme/app.git
    branch: main
```

`model` is `none`, `local`, `gemini` or `claude`. Anything other than `none` makes `build`
show what would be sent and ask before it sends it.

Each computer keeps its own data in `~/.sharedgraph`, or in `SHAREDGRAPH_HOME`. The store of a
project is the repository `graphs` of its owner, looked up from its group to the top group.
To use another one, add it to `config.yml` in that folder:

```yaml
version: 1
stores:
  github.com/acme: https://github.com/acme/code-graphs.git
engines:
  graphify: /opt/graphify/bin/graphify
```

The path of an engine must be absolute. Do not put passwords or tokens in a URL: use a Git
credential helper or SSH.

## Claude Code

The repository is also a Claude Code plugin. At the start of a session it says which graph the
project has and how old it is, and it gives the agent a skill to query it. It never stops a
session: when something fails it says nothing.

## Measurements

<!-- measurements -->

## Documentation

- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security](.github/SECURITY.md)

## Support

If this project is useful to you, you can support its maintenance on [Ko-fi](https://ko-fi.com/hectorae21).

## License

[Apache-2.0](LICENSE)
