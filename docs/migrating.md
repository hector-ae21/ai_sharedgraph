# Migrating

## From 1.0 to 1.1

Nothing has to be converted. A store made by 1.0 keeps a branch for each graph and every command
works on it as before. New stores, made with `init` by 1.1, keep every graph in one branch.

To move a store, and to keep a graph of each protected branch:

1. Update Sharedgraph on every computer that uses the store. 1.0.x cannot use a moved store: it
   fails with `config.invalid`, `sharedgraph.yml: unknown key "layout"`.
2. See what would change, then move it:

   ```bash
   sharedgraph migrate <store-url> --dry-run
   sharedgraph migrate <store-url>                        # or --branches protected
   ```

   The graphs are copied as they are, checked to be the same bytes and only then are the
   `graph/<project>` branches deleted; `--keep-branches` leaves them. A graph published while the
   command runs is not lost. It can be stopped and run again.
3. Write the scheduled job again, so that it installs 1.1: `sharedgraph init <store-url> --ci github`
   (or `gitlab`, `gitea`).

Local copies keep working. Run `pull` to bring the graphs of other branches.

## From 0.x to 1.0

Nothing has to be converted. Stores, published graphs, local copies, `sharedgraph.yml`,
`config.yml`, the entries `setup` added to coding agents and the jobs `init --ci` wrote, by any
version from 0.1.0, keep working.

```bash
npm install --global sharedgraph@1
```

### What you may have to do

- **Git.** 2.38 or newer is required. Check with `git --version`.
- **Scheduled job.** It keeps installing the version that wrote it. To move it to 1.0, run
  `sharedgraph init <store-url> --ci github` (or `gitlab`, `gitea`) again.
- **Signatures required.** With the policy `require`, copies fetched by earlier versions count
  as unverified: queries fail with `signature.missing` until you run `sharedgraph pull` (or
  `pull --under <folder>`).
- **Signing key.** `SHAREDGRAPH_SIGNING_KEY` and `signing.key` take an absolute path or one that
  starts with `~/`; a relative path is refused with `signature.unavailable`.
- **Coding agents.** If 1.0 is installed in another folder or runs on another Node.js than before,
  run `sharedgraph setup` again. Update the Claude Code plugin from `/plugin`.
- **Scripts that run `sync` or `site`.** A project the store does not list now fails with
  `project.unknown` and exit code 1; before it was `usage.invalid` and exit code 2.
- **Scripts that run `pull --dry-run`.** It now fails as `pull` does: without a store, or without
  a published graph, with `graph.missing` and exit code 3. A project the store does not list is no
  longer refused when a graph of its name is there.
- **Scripts that read `--json`.** These keys and values changed:

  | Command | Before | Now |
  | --- | --- | --- |
  | `add`, `remove`, `publish` | `name` | `project` |
  | `site` | `projects[].name` | `projects[].project` |
  | `site` | `projects[].engine` as `"graphify 0.9.134"` | `{ "id": "graphify", "version": "0.9.134" }` |
  | `setup`, `uninstall` | `claude-code` in `agents[].id` | `claude` |

- **`sync --only`** still works. The option is now `--project`, as in `site`.
- **Programs that import the package.** These exports are gone:

  | Removed | Instead |
  | --- | --- |
  | `readUserConfig`, `writeUserConfig` | Read and write `config.yml` in the Sharedgraph home folder |
  | `home`, `graphDir` | Run `sharedgraph status --json` for the graph of a project; the home folder is `SHAREDGRAPH_HOME` or `~/.sharedgraph` |
  | `currentProject` | Run `git remote get-url origin` and give the address to `parseRemote` |
  | `knownRoots`, `rememberRoot` | Nothing: they served Sharedgraph itself |
  | Types other than those of the [main entry](../src/index.ts) | Declare your own; the shapes of `--json` answers are [stable](compatibility.md) |
