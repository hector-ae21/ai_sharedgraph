---
name: sharedgraph
description: Query the project's shared code graph. Use to find who calls a function, what it calls, how one function reaches another, or who is affected by changing it, before reading many files.
---

Before the first query, run `sharedgraph status` once to see whether the project has a graph. It has one when the `graph:` line names a commit, or when it says `graph: none here` and the `store:` line ends in `has <commit>`: the first query downloads that graph. Otherwise, as also with `This folder is not a project.`, there is none: go on searching files as usual, and do not run the commands that `status` suggests. The exit code alone does not tell, since an outdated graph gives 3 too.

If the `sharedgraph` command is not installed, tell the user so once, point them to the README of this plugin and search the files. Do not install anything.

- Who calls it: `sharedgraph callers <name[@file]> [--deep]`
- What it calls: `sharedgraph calls <name[@file]> [--deep]`
- How one reaches another: `sharedgraph path <from> <to>`
- Who a change affects: `sharedgraph impact <name[@file]> [--group <name>]`

`name` may be `Class::method` or `new Class`. Add `@part/of/path` when several share a name. `--tests` includes tests, `--limit <n>` shows more, `--within <folder>` keeps to one folder. In a folder of several projects, add `-C <project folder>`.

With `--group` (names in `sharedgraph group list`), only `proven links` are ties between projects. Check `name only` ones in the file, and search the other projects anyway: graphs hold few links between them.

`unresolved:` lines are calls that may or may not be to that function: check them in the file. For text, configuration or "where is X", or when a symbol is not in the graph, search the files.

Use only the commands above: they change nothing in the project and send no code. A query may download the graph, with the Git access of the user, from the store configured for the project or from the `graphs` repository of its owner, and keeps a copy under the home folder of the user.
