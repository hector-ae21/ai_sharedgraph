# Adding an engine

An engine is a program that turns a folder of sources into a graph. Sharedgraph reads the graph
together with the text of the checkout, so an adapter only has to run the program and write its
output in the shape below.

## The interface

`Engine` in [`src/types/engine.ts`](../src/types/engine.ts):

| Member | What it does |
| --- | --- |
| `id` | The name used in `engine` and `engines` keys. Lower case letters, digits and `-` |
| `detect()` | The command and its version, or `null` when it is not installed |
| `supported(version)` | Whether this adapter takes that version. Accept only what you tested |
| `build(request)` | Builds from `source` into `output` and returns the graph file and its counts |

`build` has to:

- leave `source` as it is and write only in `output` or in the Sharedgraph home folder;
- start the program with `run` from `src/core/exec.ts`, with an argument list and a timeout;
- leave out what the `exclude` patterns match, in the syntax of `.gitignore`;
- refuse a model policy it cannot use with `model.denied`, naming the policy;
- report `engine.missing`, `engine.unsupported` and `engine.failed`. `prepareBuild` and
  `engineFailed` in `src/engines/common.ts` do the common part;
- give the same graph for the same sources. Sort it when the program does not.

A report (`reportFile`, Markdown) is optional.

## The graph

A JSON object with `nodes` and `links` (`edges` is also read).

| Node field | Needed | Content |
| --- | --- | --- |
| `id` | yes | Unique text |
| `label` | yes | `name()` for a function, `.name()` for a method, the name for a type, the file name for a file |
| `source_file` | for definitions | Path relative to the sources, with `/`. Leave it out for anything outside the project |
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

## The contract suite

[`test/engines/contract.ts`](../test/engines/contract.ts) builds the project in
[`test/engines/fixture.ts`](../test/engines/fixture.ts) and checks detection, versions, refused
models, failures and timeouts, that nothing is written in the project or the sources, that the
output can be published, and the answers of the queries. Add your adapter to
[`test/engines/contract.test.ts`](../test/engines/contract.test.ts), gated on a variable that
names the program:

```bash
npm run test:unit
SHAREDGRAPH_TEST_GRAPHIFY=/path/to/graphify npm run test:unit
SHAREDGRAPH_TEST_CODEBASE_MEMORY=/path/to/codebase-memory-mcp npm run test:unit
```

[`test/engines/fake.ts`](../test/engines/fake.ts) is the shortest adapter that passes, and runs
everywhere.

## Registering it

Add the engine to `ENGINES` in [`src/engines/index.ts`](../src/engines/index.ts) with its
`create` function and its `EngineJob`: the lines that install a pinned version in the scheduled
job of `init --ci`. Verify what they download by its checksum. Then document the engine in the
[README](../README.md#engines).
