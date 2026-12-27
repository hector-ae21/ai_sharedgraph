---
name: sharedgraph
description: Query the project's shared code graph. Use to find who calls a function, what it calls, or how one function reaches another, before reading many files.
---

- Who calls it: `sharedgraph callers <name[@file]> [--deep]`
- What it calls: `sharedgraph calls <name[@file]> [--deep]`
- How one reaches another: `sharedgraph path <from> <to>`

`name` may be `Class::method` or `new Class`. Add `@part/of/path` when several share a name. `--tests` includes tests, `--limit <n>` shows more. In a folder of several projects, add `-C <project folder>`.

`unresolved:` lines are calls that may or may not be to that function: check them in the file. For text, configuration or "where is X", or when a symbol is not in the graph, search the files.
