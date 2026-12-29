---
title: Graph format
description: The files of a published graph, the fields of its metadata and the shape of the graph.
---

A published graph is a folder of the branch `graphs` of a store, one for each project and branch.
In a store without `layout`, it is the branch `graph/<project>`. See the
[layout of a store](../guides/store-repository.md#layout).

| File | Content |
| --- | --- |
| `graph.json.gz` | The graph, compressed |
| `meta.json` | What the graph is and how to check it |
| `report.md` | A report about the graph, when the engine produces one |
| `meta.json.sig` | The [signature](../guides/signatures.md) of `meta.json`, when it is signed |

## meta.json

| Field | Content |
| --- | --- |
| `formatVersion` | `1` |
| `project` | `host`, `owner`, `name` and `key` of the project |
| `branch` | Branch that was built |
| `commit` | Commit that was built |
| `committedAt` | When that commit was made |
| `builtAt` | When it was built |
| `engine` | `id` and `version` of the engine |
| `model` | `none`, `local`, `gemini` or `claude` |
| `files` | `path`, `bytes` and `sha256` of each file |
| `packages` | Optional. Package names the project declares, for [`impact --group`](../guides/groups-and-impact.md) |
| `counts` | Number of `nodes` and `edges` |

```json
{
  "formatVersion": 1,
  "project": {
    "host": "github.com",
    "owner": "acme",
    "name": "app",
    "key": "github.com/acme/app"
  },
  "branch": "main",
  "commit": "728eb864a901af7bba2fcd04f27b3c9a8678f2f9",
  "committedAt": "2026-12-27T10:00:00+01:00",
  "builtAt": "2026-12-28T09:08:08.520Z",
  "engine": {
    "id": "graphify",
    "version": "0.9.137"
  },
  "model": "none",
  "files": [
    {
      "path": "graph.json.gz",
      "bytes": 711,
      "sha256": "fda28f76c3a1379071db8a09695136e22f589f86ce5942aee43ecf71bdd990b6"
    },
    {
      "path": "report.md",
      "bytes": 1553,
      "sha256": "64a7ee85de5aeabee54890a228f04ff806ce2537fb6284910c796ae59e3b2018"
    }
  ],
  "counts": {
    "nodes": 10,
    "edges": 17
  }
}
```

The [schemas](https://github.com/hector-ae21/ai_sharedgraph/tree/v1.3.0/schemas) folder holds a
JSON Schema of it. A graph with a higher `formatVersion` is refused with `graph.version`, and
`publish` and `sync` do not write over it.

## graph.json

A JSON object with `nodes` and `links` (`edges` is also read).

| Node field | Needed | Content |
| --- | --- | --- |
| `id` | yes | Unique text |
| `label` | yes | `name()` for a function, `.name()` for a method, the name for a type, the file name for a file |
| `source_file` | for definitions | Path relative to the sources, with `/`. Left out for anything outside the project |
| `source_location` | for definitions | `L` and the line, starting at 1 |
| `_callable_class` | for types | `true` for a type that can be constructed |

| Edge field | Needed | Content |
| --- | --- | --- |
| `source`, `target` | yes | Node ids |
| `relation` | yes | See below |
| `source_file`, `source_location` | for calls | Where the call is written |

| `relation` | Meaning | Used by |
| --- | --- | --- |
| `calls`, `indirect_call` | The source calls the target | `callers`, `calls`, `path`, `impact` |
| `method` | A type to a method it holds | `Type::method` queries |
| `inherits`, `extends`, `implements` | A type to its parent | Assigning calls to types |
| `imports`, `imports_from`, `references` | A use of another file or package | `impact --group` |

A call outside every function starts at the node of its file.

Other properties of nodes and edges depend on the engine and are not stable. With graphify, the
graph is the one that extraction wrote; clustering runs only to write the report, so the communities
it names are not in the graph. To write an engine, see
[Add an engine](../project/contributing.md#add-an-engine).

## Checks on download

A graph is used only if its files are within the [size limits](../guides/store-repository.md#how-it-is-read),
it holds no symbolic link and no unexpected file, and every file matches `meta.json`.
