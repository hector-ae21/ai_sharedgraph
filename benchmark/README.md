# Measurements

What an agent spends and how often it answers correctly, asked about public projects without a
graph, with the graph used directly through graphify, and with Sharedgraph.

## What is here

| File | Content |
| --- | --- |
| `questions.yml` | Questions about six small projects, with the expected answers |
| `questions-wide.yml` | Questions about three large projects |
| `runs/<set>-<model>.jsonl` | One line for each run, without response times |
| `summary.json` | The statistics computed from the runs |
| `charts/` | The charts, light and dark |

The `base` set is `questions.yml` and the `wide` set is `questions-wide.yml`. Each round asks
every question once in every mode, in a new session.

- **No graph** (`none`): Claude Code with Read, Grep and Glob.
- **graphify** (`engine`): the same, told how to query the graph file with the commands of graphify.
- **Sharedgraph** (`sharedgraph`): the same, with what the plugin tells a session and the
  `sharedgraph` command.

The two graph modes are not told the same: the graphify mode is told to query the graph before
searching files, and the Sharedgraph mode gets the text a session really gets.

An answer is fully correct when it holds exactly the expected names or files.

## Versions

- Date of the runs: 2026-12-28.
- Sharedgraph 1.0.0.
- graphify 0.9.137, as recorded in the graphs.
- Claude Code 2.1.296, the version installed on the computer that ran them.
- Models, asked by alias: `haiku` (`claude-haiku-5-5`) and `sonnet` (`claude-sonnet-5-6`). The
  run records keep the alias only; the full names are what the aliases resolved to on that
  computer.

| Project | Set | Commit |
| --- | --- | --- |
| [express](https://github.com/expressjs/express) | base | `43fca52d28a422c8be48fd489cbd4f2d6152bab6` |
| [flask](https://github.com/pallets/flask) | base | `49943b5a94413a530761350f04e896f76e8d620e` |
| [ripgrep](https://github.com/BurntSushi/ripgrep) | base | `496a9db8afade4e21334133af92fabff15f7cf4e` |
| [gin](https://github.com/gin-gonic/gin) | base | `83c3daf63456e7c05774e27678c345cad2f11a8d` |
| [guzzle](https://github.com/guzzle/guzzle) | base | `69dc6662a952afe802faaf64798b6c3da5697fda` |
| [octoform](https://github.com/hector-ae21/octoform) | base | `a1de2620807528f7b8fb3b3de7f4e4568ccabf23` |
| [django](https://github.com/django/django) | wide | `bb4be85f88aa6535bcebf2cf2f7ea5661d8b45b5` |
| [laravel](https://github.com/laravel/framework) | wide | `c01873ecd74dbc98b7cdff1fbbd6ffde9b792292` |
| [hugo](https://github.com/gohugoio/hugo) | wide | `a6bbad4293536ad2ce1d22e36deef122e5a8ae11` |

## How to repeat it

With Claude Code signed in, and `sharedgraph` and graphify on `PATH`, run one round of a set
and a model into its own folder. The projects are cloned at their pinned commits and their
graphs built on the first run.

```bash
sharedgraph measure benchmark/questions.yml --out out/base-haiku-1 --model haiku --max-usd 11 --yes
sharedgraph measure benchmark/questions-wide.yml --out out/wide-sonnet-1 --model sonnet --max-usd 16 --yes
```

Name each folder `<set>-<model>-<round>`, then rebuild the runs, the statistics, the charts and
the tables of both README files:

```bash
node benchmark/summary.mjs out
```

Without a folder, the command rebuilds everything from the runs kept here.

## Statistics

Tokens per question are input, cache reads, cache writes and output together. Tokens, cost and
tool calls are means over the runs that finished.

The intervals of the difference between Sharedgraph and no graph are 95% percentile intervals
of a paired bootstrap with a fixed seed and 10,000 resamples. The unit drawn again is the
question, with the mean of its rounds, because the rounds of one question are not independent.

## Limits

- Response times are not published: other programs ran on the computer during the measurement.
- The questions were written for this benchmark, by the authors of the tool, with the evidence
  for each answer noted in the files. They are few, and about callers, callees, impact, paths,
  locations and absences, which are not everything an agent is asked. One project, octoform, is
  by the same author as the tool.
- A small number of projects and languages; another project can behave differently.
- The intervals say how much the result depends on which questions were drawn from these.
  They say nothing about other projects or kinds of question.
- Cost is what Claude Code reported for each run. It depends on what was already in the prompt
  cache, so tokens compare better than cost.
- Models and Claude Code change; the figures are of the date and versions above.

## Results

<!-- measurements:start -->

### Difference from no graph

| Questions and model | Tokens | Cost per question (USD) | Tool calls | Fully correct (points) |
| --- | --- | --- | --- | --- |
| Small projects, Haiku | -17% (-28% to -4%) | -0.0003 (-0.0006 to -0.0000) | -0.3 (-0.9 to +0.2) | +2 (-1 to +4) |
| Large projects, Haiku | -32% (-42% to -19%) | -0.0008 (-0.0012 to -0.0004) | -2.0 (-3.1 to -1.0) | 0 (-7 to +7) |
| Large projects, Sonnet | -38% (-48% to -24%) | -0.0096 (-0.0137 to -0.0055) | -1.5 (-2.2 to -0.9) | +1 (-2 to +4) |

### Small projects, Haiku

36 questions, 5 rounds, 540 runs.

| Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No graph | 180 | 0 | 174/180 | 51.7k | 33.2k | 0.0017 | 2.5 |
| graphify | 180 | 0 | 174/180 | 49.8k | 44.4k | 0.0019 | 2.4 |
| Sharedgraph | 180 | 0 | 177/180 | 43.1k | 33.0k | 0.0013 | 2.2 |

Runs that tried a shell command, denied ones included: No graph 9, graphify 76, Sharedgraph 91. Only the graph modes may run one, and only the command of their graph.

By question type:

| Question type | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| What it calls | No graph | 30 | 0 | 27/30 | 61.7k | 49.8k | 0.0019 | 2.6 |
| What it calls | graphify | 30 | 0 | 26/30 | 56.3k | 50.8k | 0.0022 | 2.5 |
| What it calls | Sharedgraph | 30 | 0 | 27/30 | 58.5k | 49.8k | 0.0018 | 3.2 |
| Who calls it | No graph | 30 | 0 | 28/30 | 49.7k | 32.8k | 0.0018 | 3.1 |
| Who calls it | graphify | 30 | 0 | 29/30 | 53.6k | 49.6k | 0.0022 | 3.1 |
| Who calls it | Sharedgraph | 30 | 0 | 30/30 | 46.4k | 38.5k | 0.0018 | 2.7 |
| Impact of a change | No graph | 30 | 0 | 29/30 | 94.2k | 87.5k | 0.0033 | 5.3 |
| Impact of a change | graphify | 30 | 0 | 29/30 | 72.2k | 73.1k | 0.0029 | 3.9 |
| Impact of a change | Sharedgraph | 30 | 0 | 30/30 | 52.8k | 51.0k | 0.0018 | 2.8 |
| Find a file | No graph | 30 | 0 | 30/30 | 32.4k | 31.3k | 0.0008 | 1.3 |
| Find a file | graphify | 30 | 0 | 30/30 | 32.7k | 32.0k | 0.0011 | 1.2 |
| Find a file | Sharedgraph | 30 | 0 | 30/30 | 33.3k | 31.8k | 0.0008 | 1.5 |
| Does not exist | No graph | 30 | 0 | 30/30 | 31.4k | 31.3k | 0.0008 | 1.0 |
| Does not exist | graphify | 30 | 0 | 30/30 | 32.2k | 32.1k | 0.0011 | 1.1 |
| Does not exist | Sharedgraph | 30 | 0 | 30/30 | 31.7k | 31.6k | 0.0008 | 1.0 |
| Path between two | No graph | 30 | 0 | 30/30 | 40.8k | 35.3k | 0.0014 | 1.9 |
| Path between two | graphify | 30 | 0 | 30/30 | 51.9k | 49.2k | 0.0018 | 2.6 |
| Path between two | Sharedgraph | 30 | 0 | 30/30 | 36.1k | 32.6k | 0.0011 | 2.0 |

By project:

| Project | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| express | No graph | 30 | 0 | 28/30 | 39.3k | 32.1k | 0.0011 | 1.9 |
| express | graphify | 30 | 0 | 26/30 | 44.5k | 44.4k | 0.0017 | 1.8 |
| express | Sharedgraph | 30 | 0 | 27/30 | 39.6k | 32.7k | 0.0013 | 1.8 |
| flask | No graph | 30 | 0 | 30/30 | 41.0k | 32.1k | 0.0012 | 1.9 |
| flask | graphify | 30 | 0 | 30/30 | 44.5k | 33.2k | 0.0015 | 2.1 |
| flask | Sharedgraph | 30 | 0 | 30/30 | 38.9k | 32.8k | 0.0011 | 1.9 |
| gin | No graph | 30 | 0 | 30/30 | 65.1k | 59.7k | 0.0020 | 3.4 |
| gin | graphify | 30 | 0 | 30/30 | 60.0k | 60.7k | 0.0021 | 3.0 |
| gin | Sharedgraph | 30 | 0 | 30/30 | 55.7k | 41.5k | 0.0018 | 3.2 |
| guzzle | No graph | 30 | 0 | 30/30 | 51.4k | 33.1k | 0.0016 | 2.5 |
| guzzle | graphify | 30 | 0 | 30/30 | 44.9k | 33.6k | 0.0017 | 2.1 |
| guzzle | Sharedgraph | 30 | 0 | 30/30 | 40.2k | 33.1k | 0.0011 | 2.1 |
| octoform | No graph | 30 | 0 | 27/30 | 66.5k | 38.5k | 0.0025 | 3.6 |
| octoform | graphify | 30 | 0 | 28/30 | 57.3k | 59.7k | 0.0024 | 3.2 |
| octoform | Sharedgraph | 30 | 0 | 30/30 | 39.3k | 32.4k | 0.0013 | 1.9 |
| ripgrep | No graph | 30 | 0 | 29/30 | 46.8k | 47.5k | 0.0015 | 1.8 |
| ripgrep | graphify | 30 | 0 | 30/30 | 47.6k | 40.9k | 0.0018 | 2.1 |
| ripgrep | Sharedgraph | 30 | 0 | 30/30 | 45.1k | 47.9k | 0.0015 | 2.2 |

### Large projects, Haiku

18 questions, 5 rounds, 270 runs.

| Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No graph | 90 | 0 | 86/90 | 62.8k | 51.3k | 0.0023 | 4.0 |
| graphify | 90 | 0 | 87/90 | 75.4k | 54.6k | 0.0029 | 4.2 |
| Sharedgraph | 90 | 0 | 86/90 | 42.8k | 34.9k | 0.0015 | 2.0 |

Runs that tried a shell command, denied ones included: No graph 6, graphify 64, Sharedgraph 60. Only the graph modes may run one, and only the command of their graph.

By question type:

| Question type | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Who calls it | No graph | 15 | 0 | 14/15 | 63.1k | 50.6k | 0.0024 | 6.2 |
| Who calls it | graphify | 15 | 0 | 13/15 | 60.1k | 53.3k | 0.0026 | 5.1 |
| Who calls it | Sharedgraph | 15 | 0 | 12/15 | 33.9k | 34.0k | 0.0015 | 2.0 |
| Impact of a change | No graph | 30 | 0 | 27/30 | 83.6k | 73.0k | 0.0036 | 5.0 |
| Impact of a change | graphify | 30 | 0 | 29/30 | 104.2k | 71.2k | 0.0044 | 5.4 |
| Impact of a change | Sharedgraph | 30 | 0 | 29/30 | 54.1k | 52.8k | 0.0023 | 2.5 |
| Find a file | No graph | 15 | 0 | 15/15 | 41.3k | 48.1k | 0.0012 | 1.7 |
| Find a file | graphify | 15 | 0 | 15/15 | 49.7k | 49.6k | 0.0017 | 2.2 |
| Find a file | Sharedgraph | 15 | 0 | 15/15 | 43.4k | 48.5k | 0.0012 | 1.7 |
| Does not exist | No graph | 15 | 0 | 15/15 | 33.6k | 31.4k | 0.0008 | 1.4 |
| Does not exist | graphify | 15 | 0 | 15/15 | 32.1k | 32.1k | 0.0011 | 1.0 |
| Does not exist | Sharedgraph | 15 | 0 | 15/15 | 31.7k | 31.7k | 0.0008 | 1.1 |
| Path between two | No graph | 15 | 0 | 15/15 | 71.4k | 71.5k | 0.0023 | 4.6 |
| Path between two | graphify | 15 | 0 | 15/15 | 101.9k | 85.1k | 0.0032 | 6.0 |
| Path between two | Sharedgraph | 15 | 0 | 15/15 | 39.5k | 32.4k | 0.0012 | 2.1 |

By project:

| Project | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| django | No graph | 30 | 0 | 29/30 | 68.1k | 50.1k | 0.0026 | 4.4 |
| django | graphify | 30 | 0 | 29/30 | 69.6k | 49.5k | 0.0027 | 3.7 |
| django | Sharedgraph | 30 | 0 | 30/30 | 45.5k | 48.4k | 0.0017 | 2.1 |
| hugo | No graph | 30 | 0 | 29/30 | 66.4k | 71.4k | 0.0024 | 4.3 |
| hugo | graphify | 30 | 0 | 28/30 | 77.6k | 56.6k | 0.0031 | 4.3 |
| hugo | Sharedgraph | 30 | 0 | 26/30 | 42.2k | 34.9k | 0.0015 | 2.1 |
| laravel | No graph | 30 | 0 | 28/30 | 53.8k | 51.2k | 0.0020 | 3.3 |
| laravel | graphify | 30 | 0 | 30/30 | 78.9k | 67.7k | 0.0029 | 4.6 |
| laravel | Sharedgraph | 30 | 0 | 30/30 | 40.6k | 34.0k | 0.0015 | 1.8 |

### Large projects, Sonnet

18 questions, 5 rounds, 270 runs.

| Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No graph | 90 | 0 | 88/90 | 49.9k | 46.8k | 0.0197 | 2.7 |
| graphify | 90 | 0 | 87/90 | 50.3k | 47.9k | 0.0240 | 2.4 |
| Sharedgraph | 90 | 0 | 89/90 | 31.2k | 30.2k | 0.0101 | 1.2 |

Runs that tried a shell command, denied ones included: No graph 18, graphify 33, Sharedgraph 60. Only the graph modes may run one, and only the command of their graph.

By question type:

| Question type | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Who calls it | No graph | 15 | 0 | 14/15 | 61.7k | 61.9k | 0.0263 | 4.7 |
| Who calls it | graphify | 15 | 0 | 14/15 | 59.4k | 62.4k | 0.0290 | 3.7 |
| Who calls it | Sharedgraph | 15 | 0 | 15/15 | 30.3k | 30.3k | 0.0104 | 1.6 |
| Impact of a change | No graph | 30 | 0 | 29/30 | 58.0k | 56.0k | 0.0262 | 2.8 |
| Impact of a change | graphify | 30 | 0 | 29/30 | 59.8k | 57.6k | 0.0321 | 2.8 |
| Impact of a change | Sharedgraph | 30 | 0 | 30/30 | 31.2k | 31.1k | 0.0131 | 1.0 |
| Find a file | No graph | 15 | 0 | 15/15 | 35.7k | 29.6k | 0.0096 | 1.4 |
| Find a file | graphify | 15 | 0 | 14/15 | 35.5k | 30.3k | 0.0138 | 1.3 |
| Find a file | Sharedgraph | 15 | 0 | 14/15 | 34.9k | 29.9k | 0.0089 | 1.3 |
| Does not exist | No graph | 15 | 0 | 15/15 | 29.4k | 29.4k | 0.0069 | 1.0 |
| Does not exist | graphify | 15 | 0 | 15/15 | 30.2k | 30.1k | 0.0125 | 1.0 |
| Does not exist | Sharedgraph | 15 | 0 | 15/15 | 29.7k | 29.7k | 0.0069 | 1.0 |
| Path between two | No graph | 15 | 0 | 15/15 | 56.8k | 63.0k | 0.0228 | 3.4 |
| Path between two | graphify | 15 | 0 | 15/15 | 57.4k | 63.1k | 0.0246 | 2.8 |
| Path between two | Sharedgraph | 15 | 0 | 15/15 | 29.8k | 29.8k | 0.0081 | 1.0 |

By project:

| Project | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| django | No graph | 30 | 0 | 30/30 | 54.1k | 46.9k | 0.0198 | 2.9 |
| django | graphify | 30 | 0 | 30/30 | 51.4k | 48.1k | 0.0224 | 2.5 |
| django | Sharedgraph | 30 | 0 | 30/30 | 30.3k | 30.0k | 0.0094 | 1.0 |
| hugo | No graph | 30 | 0 | 29/30 | 53.6k | 63.4k | 0.0218 | 2.9 |
| hugo | graphify | 30 | 0 | 29/30 | 55.2k | 64.1k | 0.0270 | 2.8 |
| hugo | Sharedgraph | 30 | 0 | 29/30 | 30.7k | 30.3k | 0.0091 | 1.2 |
| laravel | No graph | 30 | 0 | 29/30 | 42.1k | 44.7k | 0.0173 | 2.2 |
| laravel | graphify | 30 | 0 | 28/30 | 44.4k | 47.4k | 0.0226 | 1.9 |
| laravel | Sharedgraph | 30 | 0 | 30/30 | 32.6k | 30.5k | 0.0117 | 1.3 |

<!-- measurements:end -->
