---
title: Contributing
description: Where to report problems and propose changes to Sharedgraph and its documentation.
---

| What | Where |
| --- | --- |
| The tool and the plugin | [hector-ae21/ai_sharedgraph](https://github.com/hector-ae21/ai_sharedgraph) |
| This documentation | [`docs/`](https://github.com/hector-ae21/ai_sharedgraph/tree/HEAD/docs) of the same repository, in English and Spanish |
| A vulnerability | [Private report](https://github.com/hector-ae21/ai_sharedgraph/security/advisories/new) |

Changes start from the `v1.x` branch. The tool is licensed under Apache-2.0, and
this documentation shares the license of the repository.

## Add an engine

An engine is a program that turns a folder of sources into a graph. Sharedgraph reads the graph
together with the text of the checkout, so an adapter only has to run the program and write its
output in the [graph format](../reference/graph-format.md#graphjson). A report
(`reportFile`, Markdown) is optional.

`Engine` in [`src/types/engine.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/types/engine.ts):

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

### The contract suite

[`test/engines/contract.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/contract.ts) builds the project in
[`test/engines/fixture.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/fixture.ts) and checks detection, versions, refused
models, failures and timeouts, that nothing is written in the project or the sources, that the
output can be published, and the answers of the queries. Add your adapter to
[`test/engines/contract.test.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/contract.test.ts), gated on a variable that
names the program:

```bash
npm run test:unit
SHAREDGRAPH_TEST_GRAPHIFY=/path/to/graphify npm run test:unit
SHAREDGRAPH_TEST_CODEBASE_MEMORY=/path/to/codebase-memory-mcp npm run test:unit
```

[`test/engines/fake.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/test/engines/fake.ts) is the shortest adapter that passes, and runs
everywhere.

### Register it

Add the engine to `ENGINES` in [`src/engines/index.ts`](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/src/engines/index.ts) with its
`create` function and its `EngineJob`: the lines that install a pinned version in the scheduled
job of `init --ci`. Verify what they download by its checksum. Then document the engine in the
[README](https://github.com/hector-ae21/ai_sharedgraph/blob/v1.x/README.md#engines).
