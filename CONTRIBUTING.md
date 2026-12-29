# Contributing to Sharedgraph

Thanks for taking the time to contribute.

## The one rule about the code

Sharedgraph never writes inside a project: no files, hooks or Git configuration. A command
that needs a place for its data uses the Sharedgraph home folder. The one exception is a folder the
person names, as in `site --out`.

## Setting up

You need Node.js 24 or newer and Git 2.38 or newer.

```bash
git clone https://github.com/hector-ae21/ai_sharedgraph.git
cd ai_sharedgraph
npm install
npm run build      # compiles src/ to dist/
npm run verify     # everything a pull request has to pass
npm run coverage   # the tests, with their coverage against the floor
```

`npm run verify` never changes a tracked file. Pull requests run it on Linux and Windows with
Node.js 24 and 26, and on macOS with Node.js 24.
They also run the tests with the oldest supported Git. Tests set `SHAREDGRAPH_HOME` and the home
folder to temporary folders and use
no network. `npm run test:inspector`, part of `verify`, checks the MCP server with the official
inspector, which npm downloads the first time.

The tests that need an engine run when `SHAREDGRAPH_TEST_GRAPHIFY` or
`SHAREDGRAPH_TEST_CODEBASE_MEMORY` names its program. See
[Adding an engine](docs/en/project/contributing.md#add-an-engine).

## Code

- The only comments are TSDoc on declarations, saying what the caller can rely on.
- Shared types live in `src/types/`.
- Programs are started with an argument list, never through a shell.
- Commands return their result; only the command line entry point prints.
- Text that comes from a graph or a store is data. Clean it before printing it.

## The public contract

[Compatibility](docs/en/reference/compatibility.md) says what a version keeps. A test compares it with
`test/contract/contract.json` and says what changed and which version step that is. When the
change is intended, run `npm run contract:update`, review the diff of that file and describe the
change in the changelog. Do not edit the file by hand.

`test/migration/fixtures` holds what earlier versions wrote. Do not regenerate it with the current
code; it shows that those files are still read.

## Making a change

1. Branch as `type/short-description`: `feat/`, `fix/`, `docs/`, `refactor/`, `test/`,
   `chore/` or `ci/`.
2. Commit with [Conventional Commits](https://www.conventionalcommits.org).
3. Add or update tests and documentation in the same pull request.
4. Update [CHANGELOG.md](CHANGELOG.md) under `[Unreleased]` if a user can see the change.
5. Open the pull request against `v1.x`, the default branch. Merging a new version into it
   tags it and publishes it.

## Releasing

A version that reaches a `vMAJOR.x` branch is tagged, and `.github/workflows/release.yml` publishes it to npm
with [trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is stored.
The package on npmjs.com needs a trusted publisher for GitHub Actions with these values:

| Field | Value |
| --- | --- |
| Organization or user | `hector-ae21` |
| Repository | `ai_sharedgraph` |
| Workflow filename | `release.yml` |
| Environment name | `npm` |

The same run does the rest of the release:

- One single executable for each platform, with the Node.js version written in
  `scripts/executable-node-version` (`scripts/executable-node-version-linux` for the Linux ones),
  and a Python wheel that holds it. They are tried on a runner of their platform, and nothing is
  published when one of them fails. The executables are attached to the GitHub release.
- The container image, pushed to GitHub Container Registry and to Docker Hub, which needs the
  repository secret `DOCKERHUB_TOKEN`.
- `server.json`, published to the MCP registry with the identity of the run. Its version must be
  that of `package.json`.
- The wheels, published to PyPI when the repository variable `PYPI_READY` is `true`. PyPI needs a
  trusted publisher first: project `sharedgraph`, owner `hector-ae21`, repository
  `ai_sharedgraph`, workflow `release.yml`, environment `pypi`.
- The Chocolatey package, which is packed and installed on every release, and pushed when the
  repository variable `CHOCOLATEY_READY` is `true`, with the secret `CHOCOLATEY_API_KEY`.

To try the executable of your own system, use that version of Node.js, from nodejs.org, and run
`npm run build:executable` and `npm run test:executable`. On Linux,
`node scripts/verify-linux.mjs` also tries it in containers of other distributions. To try the
image, run `npm run build`, `docker build -t sharedgraph .` and
`node scripts/verify-image.mjs sharedgraph`.

## Security

See [SECURITY.md](.github/SECURITY.md). Please do not open a public issue for a
vulnerability.

By taking part you accept the [Code of Conduct](CODE_OF_CONDUCT.md).
