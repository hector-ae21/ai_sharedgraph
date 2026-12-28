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
/plugin install sharedgraph --marketplace hector-ae21/ai_sharedgraph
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

## Keeping graphs up to date

`sync` publishes the graph of every listed project whose branch is no longer at the commit of
its published graph. Each one is built from a shallow copy in the Sharedgraph home folder, two
at a time unless you give `--max`. A project that fails does not stop the others: the command
lists what happened to each and exits with 1. The store follows the branch, also when the branch
is moved back.

A new engine version, model or exclusion takes effect when the branch next moves. To publish it
right away, run `sync --full`, which builds and publishes every selected project whether its
branch moved or not.

```bash
sharedgraph sync                                   # the store of the current project
sharedgraph sync git@github.com:acme/graphs.git    # any store
sharedgraph sync --only app --only web --dry-run
sharedgraph sync --full --only app                 # after changing how app is built
sharedgraph remove old-app                         # off the list, graph branch deleted
```

A project with `model: gemini` is only built by `sync --yes`.

Every build is a full build. The incremental modes of graphify 0.9.134 keep or lose edges
compared with a full build after files change, so Sharedgraph does not use them.

### Scheduled job

`init --ci github`, `gitlab` or `gitea` commits a job to the store repository that runs `sync`:

```bash
sharedgraph init https://github.com/acme/graphs.git --ci github
```

The job installs Node.js, graphify 0.9.134 and the version of Sharedgraph that wrote it. It
builds nothing when no branch moved. Running `init --ci` again replaces the file; a file it did
not write is left alone. GitHub only accepts a workflow from a token with the `workflow` scope.

The job holds no token, only the names of the variables that do:

| Variable | What it is | Where to set it |
| --- | --- | --- |
| `SHAREDGRAPH_READ_TOKEN` | Reads the private projects | Repository secret or CI/CD variable |
| `SHAREDGRAPH_STORE_TOKEN` | Writes to the store (GitLab only) | CI/CD variable |

GitHub and Gitea write to the store with the token of the run. To read other private
repositories, give `SHAREDGRAPH_READ_TOKEN` a token that can only read the contents of those
repositories, such as a fine-grained personal access token. On GitHub you can use a GitHub App
instead: give it read access to contents, install it on the projects, and create its
installation token in a step of the workflow, as `actions/create-github-app-token` does.

Both tokens are only offered to the server that holds the store, so projects on other servers
must be public. Projects listed with an SSH address on that server are read over HTTPS. On
GitLab, also create a pipeline schedule under Build > Pipeline schedules.

## Commands

| Command | What it does |
| --- | --- |
| `setup`, `uninstall` | Install into the coding agents of this computer, or remove |
| `init <store-url>` | Create a store in an empty repository, or start using one (`--ci`) |
| `add <repo-url>` | List a project in its store (`--branch`, `--model`, `--exclude`) |
| `build [path]` | Build the graph of the current commit (`--yes` to allow a model) |
| `publish [path]` | Publish the graph built on this computer (`--force` over a newer one) |
| `sync [store-url]` | Publish every project whose branch moved (`--only`, `--full`, `--max`, `--yes`) |
| `remove <project>` | Take a project off the store and delete its graph (`--keep-graph`) |
| `pull [path]` | Fetch the published graph (`--under <folder>` for all projects below it) |
| `status` | Say which graph this project has and how old it is |
| `doctor` | Check what Sharedgraph needs |
| `callers <name[@file]>` | Who calls a function (`--deep`, `--tests`, `--limit`, `--within`) |
| `calls <name[@file]>` | What a function calls (`--deep`, `--tests`, `--limit`, `--within`) |
| `path <from> <to>` | How one function reaches another (`--within`) |
| `measure <questions.yml>` | Compare answers with and without the graph (`--held-out`) |

`--within <folder>` limits an answer to one folder of the project: the callers or callees
listed, and every step of a path, have to be in it. The function you ask about can be anywhere
for `callers` and `calls`. The folder is relative to where the command runs.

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

`model` is `none` or `gemini`. With `gemini`, `build`
shows what would be sent and asks before it sends it.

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
session: when something fails it says nothing. It also updates the local copy in the background.
After a failure or a missing graph it waits an hour before trying that project again, and then a
day between attempts.

## Measurements

<!-- measurements:start -->

The same questions about public projects, asked to Claude Code without a graph, with the
graph used directly through graphify, and with Sharedgraph. A token count includes input,
cache reads, cache writes and output.

| Questions and model | Mode | Fully correct | Mean tokens | Mean cost (USD) | Tool calls |
| --- | --- | --- | --- | --- | --- |
| Small projects, Haiku | No graph | 175/180 | 79.6k | 0.0020 | 2.7 |
| Small projects, Haiku | graphify | 171/180 | 73.2k | 0.0022 | 2.3 |
| Small projects, Haiku | Sharedgraph | 177/180 | 66.1k | 0.0016 | 2.1 |
| Large projects, Haiku | No graph | 88/90 | 92.1k | 0.0026 | 3.9 |
| Large projects, Haiku | graphify | 90/90 | 96.5k | 0.0027 | 3.6 |
| Large projects, Haiku | Sharedgraph | 87/90 | 68.6k | 0.0018 | 2.2 |
| Large projects, Sonnet | No graph | 84/90 | 77.3k | 0.0243 | 2.8 |
| Large projects, Sonnet | graphify | 87/90 | 76.8k | 0.0271 | 2.6 |
| Large projects, Sonnet | Sharedgraph | 88/90 | 49.8k | 0.0154 | 1.3 |

Sharedgraph compared with no graph, with 95% intervals over the questions:

| Questions and model | Tokens | Cost per question (USD) | Tool calls | Fully correct (points) |
| --- | --- | --- | --- | --- |
| Small projects, Haiku | -17% (-29% to -4%) | -0.0004 (-0.0008 to -0.0001) | -0.6 (-1.3 to -0.1) | +1 (0 to +3) |
| Large projects, Haiku | -26% (-35% to -14%) | -0.0007 (-0.0012 to -0.0004) | -1.7 (-2.8 to -0.8) | -1 (-4 to +2) |
| Large projects, Sonnet | -36% (-45% to -24%) | -0.0089 (-0.0148 to -0.0031) | -1.5 (-2.3 to -0.8) | +4 (0 to +11) |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="benchmark/charts/tokens-haiku-dark.svg">
  <img alt="Mean tokens per question by question type, large projects, Haiku" src="benchmark/charts/tokens-haiku-light.svg">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="benchmark/charts/tokens-sonnet-dark.svg">
  <img alt="Mean tokens per question by question type, large projects, Sonnet" src="benchmark/charts/tokens-sonnet-light.svg">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="benchmark/charts/correct-haiku-dark.svg">
  <img alt="Fully correct answers by project, Haiku" src="benchmark/charts/correct-haiku-light.svg">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="benchmark/charts/correct-sonnet-dark.svg">
  <img alt="Fully correct answers by project, Sonnet" src="benchmark/charts/correct-sonnet-light.svg">
</picture>

In the Sharedgraph mode the agent decides whether to call the `sharedgraph` command; the other
runs only searched and read files. A shell command is the only way to call it, and the runs
that tried one, denied commands included, are 69 of 180 (Small projects, Haiku), 59 of 90 (Large projects, Haiku), 60 of 90 (Large projects, Sonnet).

Where it does not help:

- Questions that locate a file or ask for something that does not exist: change in mean tokens of +5% (Small projects, Haiku), +5% (Large projects, Haiku), +1% (Large projects, Sonnet).
- Small projects gain less: total tokens change -17% with Haiku on the small projects and -26% with Haiku and -36% with Sonnet on the large ones.
- Other question types with no saving in mean tokens: "What it calls" +6% (Small projects, Haiku), "Who calls it" +1% (Small projects, Haiku).
- Fully correct answers: hugo with Haiku had 27/30 with Sharedgraph and 29/30 without a graph.
- The Hugo answers with Haiku were read by hand. `hugo-03` asks for the callers inside one package; the graph also lists callers outside it, and in 2 of 5 rounds the model did not discard them. `hugo-01` missed one caller in 1 of 5 rounds.

Method, raw runs, every table and the limits are in [benchmark](benchmark/README.md).

<!-- measurements:end -->

## Documentation

- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security](.github/SECURITY.md)

## Support

If this project is useful to you, you can support its maintenance on [Ko-fi](https://ko-fi.com/hectorae21).

## License

[Apache-2.0](LICENSE)
