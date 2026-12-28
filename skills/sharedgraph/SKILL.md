---
name: sharedgraph
description: Query the project's shared code graph. Use to find who calls a function, what it calls, or how one function reaches another, before reading many files.
---

- Who calls it: `sharedgraph callers <name[@file]> [--deep]`
- What it calls: `sharedgraph calls <name[@file]> [--deep]`
- How one reaches another: `sharedgraph path <from> <to>`

`name` may be `Class::method` or `new Class`. Add `@part/of/path` when several share a name. `--tests` includes tests, `--limit <n>` shows more, `--within <folder>` keeps to one folder. In a folder of several projects, add `-C <project folder>`.

`unresolved:` lines are calls that may or may not be to that function: check them in the file. For text, configuration or "where is X", or when a symbol is not in the graph, search the files.

Publishing for a store is done with `sharedgraph sync`, only for projects whose branch moved; `--full` publishes every selected one again, as after a change of engine, model or exclusions. It changes the store, so run it when asked.

`sharedgraph verify` (`--all` for the whole store) checks published graphs. When a publish stops at `secrets.found`, tell the user where it is; never add fingerprints to `allow`, or pass `--yes` to send files to a model, without being asked.

When the `sharedgraph` MCP tools are available, `callers`, `calls`, `path` and `status` answer the same; pass `cwd` with the project folder.
