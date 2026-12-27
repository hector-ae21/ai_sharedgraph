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

- Date of the runs: 2026-12-27.
- Sharedgraph at commit `c242d47`, before the first release.
- graphify 0.9.134, as recorded in the graphs.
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
| Small projects, Haiku | -17% (-29% to -4%) | -0.0004 (-0.0008 to -0.0001) | -0.6 (-1.3 to -0.1) | +1 (0 to +3) |
| Large projects, Haiku | -26% (-35% to -14%) | -0.0007 (-0.0012 to -0.0004) | -1.7 (-2.8 to -0.8) | -1 (-4 to +2) |
| Large projects, Sonnet | -36% (-45% to -24%) | -0.0089 (-0.0148 to -0.0031) | -1.5 (-2.3 to -0.8) | +4 (0 to +11) |

### Small projects, Haiku

36 questions, 5 rounds, 540 runs.

| Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No graph | 180 | 0 | 175/180 | 79.6k | 51.3k | 0.0020 | 2.7 |
| graphify | 180 | 0 | 171/180 | 73.2k | 73.7k | 0.0022 | 2.3 |
| Sharedgraph | 180 | 0 | 177/180 | 66.1k | 49.3k | 0.0016 | 2.1 |

Runs that tried a shell command, denied ones included: No graph 8, graphify 56, Sharedgraph 69. Only the graph modes may run one, and only the command of their graph.

By question type:

| Question type | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| What it calls | No graph | 30 | 0 | 27/30 | 85.9k | 73.7k | 0.0020 | 2.5 |
| What it calls | graphify | 30 | 0 | 26/30 | 81.3k | 74.2k | 0.0024 | 2.2 |
| What it calls | Sharedgraph | 30 | 0 | 28/30 | 91.0k | 74.9k | 0.0022 | 2.8 |
| Who calls it | No graph | 30 | 0 | 29/30 | 74.3k | 49.3k | 0.0020 | 3.4 |
| Who calls it | graphify | 30 | 0 | 27/30 | 74.5k | 74.1k | 0.0024 | 3.1 |
| Who calls it | Sharedgraph | 30 | 0 | 29/30 | 74.7k | 49.6k | 0.0021 | 3.4 |
| Impact of a change | No graph | 30 | 0 | 29/30 | 158.1k | 144.6k | 0.0039 | 6.3 |
| Impact of a change | graphify | 30 | 0 | 28/30 | 105.5k | 102.1k | 0.0033 | 4.1 |
| Impact of a change | Sharedgraph | 30 | 0 | 30/30 | 75.0k | 74.4k | 0.0019 | 2.5 |
| Find a file | No graph | 30 | 0 | 30/30 | 47.7k | 47.7k | 0.0008 | 1.2 |
| Find a file | graphify | 30 | 0 | 30/30 | 49.4k | 48.5k | 0.0011 | 1.2 |
| Find a file | Sharedgraph | 30 | 0 | 30/30 | 52.2k | 48.0k | 0.0010 | 1.4 |
| Does not exist | No graph | 30 | 0 | 30/30 | 47.9k | 47.8k | 0.0009 | 1.1 |
| Does not exist | graphify | 30 | 0 | 30/30 | 48.7k | 48.6k | 0.0012 | 1.1 |
| Does not exist | Sharedgraph | 30 | 0 | 30/30 | 48.1k | 48.1k | 0.0009 | 1.0 |
| Path between two | No graph | 30 | 0 | 30/30 | 63.6k | 63.1k | 0.0022 | 1.8 |
| Path between two | graphify | 30 | 0 | 30/30 | 79.6k | 76.5k | 0.0028 | 2.2 |
| Path between two | Sharedgraph | 30 | 0 | 30/30 | 55.5k | 48.4k | 0.0013 | 1.7 |

By project:

| Project | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| express | No graph | 30 | 0 | 27/30 | 72.2k | 48.6k | 0.0015 | 2.5 |
| express | graphify | 30 | 0 | 28/30 | 68.4k | 73.6k | 0.0018 | 1.9 |
| express | Sharedgraph | 30 | 0 | 28/30 | 56.9k | 48.5k | 0.0014 | 1.6 |
| flask | No graph | 30 | 0 | 30/30 | 71.1k | 49.0k | 0.0015 | 2.3 |
| flask | graphify | 30 | 0 | 30/30 | 63.6k | 50.1k | 0.0016 | 1.8 |
| flask | Sharedgraph | 30 | 0 | 30/30 | 59.3k | 49.2k | 0.0012 | 1.7 |
| gin | No graph | 30 | 0 | 30/30 | 89.1k | 77.5k | 0.0022 | 3.2 |
| gin | graphify | 30 | 0 | 28/30 | 86.0k | 78.9k | 0.0024 | 3.1 |
| gin | Sharedgraph | 30 | 0 | 30/30 | 83.5k | 72.9k | 0.0020 | 3.0 |
| guzzle | No graph | 30 | 0 | 30/30 | 76.8k | 61.8k | 0.0023 | 2.2 |
| guzzle | graphify | 30 | 0 | 30/30 | 64.5k | 65.7k | 0.0027 | 1.8 |
| guzzle | Sharedgraph | 30 | 0 | 30/30 | 63.3k | 49.7k | 0.0014 | 1.9 |
| octoform | No graph | 30 | 0 | 28/30 | 98.7k | 54.9k | 0.0028 | 4.1 |
| octoform | graphify | 30 | 0 | 25/30 | 85.2k | 67.9k | 0.0028 | 3.4 |
| octoform | Sharedgraph | 30 | 0 | 29/30 | 71.2k | 49.9k | 0.0018 | 2.7 |
| ripgrep | No graph | 30 | 0 | 30/30 | 69.7k | 49.0k | 0.0017 | 1.9 |
| ripgrep | graphify | 30 | 0 | 30/30 | 71.4k | 61.7k | 0.0020 | 2.0 |
| ripgrep | Sharedgraph | 30 | 0 | 30/30 | 62.4k | 49.2k | 0.0016 | 1.8 |

### Large projects, Haiku

18 questions, 5 rounds, 270 runs.

| Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No graph | 90 | 0 | 88/90 | 92.1k | 77.0k | 0.0026 | 3.9 |
| graphify | 90 | 0 | 90/90 | 96.5k | 79.5k | 0.0027 | 3.6 |
| Sharedgraph | 90 | 0 | 87/90 | 68.6k | 72.7k | 0.0018 | 2.2 |

Runs that tried a shell command, denied ones included: No graph 13, graphify 60, Sharedgraph 59. Only the graph modes may run one, and only the command of their graph.

By question type:

| Question type | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Who calls it | No graph | 15 | 0 | 14/15 | 90.7k | 77.0k | 0.0026 | 5.9 |
| Who calls it | graphify | 15 | 0 | 15/15 | 96.4k | 78.9k | 0.0029 | 5.7 |
| Who calls it | Sharedgraph | 15 | 0 | 14/15 | 76.7k | 50.5k | 0.0021 | 3.9 |
| Impact of a change | No graph | 30 | 0 | 29/30 | 123.3k | 107.3k | 0.0040 | 5.0 |
| Impact of a change | graphify | 30 | 0 | 30/30 | 118.8k | 107.4k | 0.0037 | 4.3 |
| Impact of a change | Sharedgraph | 30 | 0 | 28/30 | 82.0k | 77.3k | 0.0026 | 2.4 |
| Find a file | No graph | 15 | 0 | 15/15 | 63.8k | 72.7k | 0.0014 | 1.8 |
| Find a file | graphify | 15 | 0 | 15/15 | 66.5k | 74.1k | 0.0018 | 2.0 |
| Find a file | Sharedgraph | 15 | 0 | 15/15 | 65.8k | 73.1k | 0.0014 | 1.7 |
| Does not exist | No graph | 15 | 0 | 15/15 | 47.9k | 47.9k | 0.0009 | 1.1 |
| Does not exist | graphify | 15 | 0 | 15/15 | 50.3k | 48.6k | 0.0012 | 1.1 |
| Does not exist | Sharedgraph | 15 | 0 | 15/15 | 51.4k | 48.2k | 0.0010 | 1.2 |
| Path between two | No graph | 15 | 0 | 15/15 | 103.8k | 100.8k | 0.0026 | 4.8 |
| Path between two | graphify | 15 | 0 | 15/15 | 127.9k | 125.6k | 0.0031 | 4.5 |
| Path between two | Sharedgraph | 15 | 0 | 15/15 | 53.5k | 48.5k | 0.0012 | 1.7 |

By project:

| Project | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| django | No graph | 30 | 0 | 29/30 | 98.5k | 74.9k | 0.0028 | 4.7 |
| django | graphify | 30 | 0 | 30/30 | 91.6k | 75.2k | 0.0026 | 3.6 |
| django | Sharedgraph | 30 | 0 | 30/30 | 69.9k | 73.0k | 0.0019 | 2.3 |
| hugo | No graph | 30 | 0 | 29/30 | 98.7k | 100.1k | 0.0027 | 3.9 |
| hugo | graphify | 30 | 0 | 30/30 | 98.2k | 99.7k | 0.0027 | 3.6 |
| hugo | Sharedgraph | 30 | 0 | 27/30 | 74.3k | 73.5k | 0.0020 | 2.5 |
| laravel | No graph | 30 | 0 | 30/30 | 79.2k | 76.7k | 0.0022 | 3.2 |
| laravel | graphify | 30 | 0 | 30/30 | 99.6k | 79.0k | 0.0028 | 3.8 |
| laravel | Sharedgraph | 30 | 0 | 30/30 | 61.5k | 50.6k | 0.0017 | 1.9 |

### Large projects, Sonnet

18 questions, 5 rounds, 270 runs.

| Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No graph | 90 | 0 | 84/90 | 77.3k | 72.3k | 0.0243 | 2.8 |
| graphify | 90 | 0 | 87/90 | 76.8k | 72.5k | 0.0271 | 2.6 |
| Sharedgraph | 90 | 0 | 88/90 | 49.8k | 46.7k | 0.0154 | 1.3 |

Runs that tried a shell command, denied ones included: No graph 20, graphify 29, Sharedgraph 60. Only the graph modes may run one, and only the command of their graph.

By question type:

| Question type | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Who calls it | No graph | 15 | 0 | 13/15 | 94.2k | 95.7k | 0.0300 | 4.5 |
| Who calls it | graphify | 15 | 0 | 14/15 | 87.5k | 95.5k | 0.0319 | 4.0 |
| Who calls it | Sharedgraph | 15 | 0 | 13/15 | 53.1k | 46.9k | 0.0152 | 1.9 |
| Impact of a change | No graph | 30 | 0 | 26/30 | 91.9k | 96.1k | 0.0335 | 3.2 |
| Impact of a change | graphify | 30 | 0 | 28/30 | 96.2k | 98.5k | 0.0359 | 3.3 |
| Impact of a change | Sharedgraph | 30 | 0 | 30/30 | 50.2k | 47.7k | 0.0186 | 1.2 |
| Find a file | No graph | 15 | 0 | 15/15 | 52.2k | 46.0k | 0.0113 | 1.3 |
| Find a file | graphify | 15 | 0 | 15/15 | 50.1k | 46.9k | 0.0155 | 1.1 |
| Find a file | Sharedgraph | 15 | 0 | 15/15 | 52.6k | 46.2k | 0.0130 | 1.3 |
| Does not exist | No graph | 15 | 0 | 15/15 | 45.9k | 45.9k | 0.0091 | 1.0 |
| Does not exist | graphify | 15 | 0 | 15/15 | 46.8k | 46.7k | 0.0146 | 1.0 |
| Does not exist | Sharedgraph | 15 | 0 | 15/15 | 46.2k | 46.1k | 0.0163 | 1.0 |
| Path between two | No graph | 15 | 0 | 15/15 | 87.6k | 95.9k | 0.0285 | 3.5 |
| Path between two | graphify | 15 | 0 | 15/15 | 84.0k | 73.6k | 0.0287 | 2.8 |
| Path between two | Sharedgraph | 15 | 0 | 15/15 | 46.3k | 46.3k | 0.0109 | 1.0 |

By project:

| Project | Mode | Runs | Failed | Fully correct | Mean tokens | Median tokens | Mean cost (USD) | Mean tool calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| django | No graph | 30 | 0 | 30/30 | 81.1k | 72.2k | 0.0248 | 2.8 |
| django | graphify | 30 | 0 | 29/30 | 82.2k | 71.0k | 0.0258 | 2.7 |
| django | Sharedgraph | 30 | 0 | 30/30 | 50.8k | 46.5k | 0.0177 | 1.3 |
| hugo | No graph | 30 | 0 | 26/30 | 83.0k | 96.3k | 0.0265 | 3.1 |
| hugo | graphify | 30 | 0 | 28/30 | 82.9k | 98.1k | 0.0313 | 3.2 |
| hugo | Sharedgraph | 30 | 0 | 28/30 | 50.0k | 46.9k | 0.0142 | 1.3 |
| laravel | No graph | 30 | 0 | 28/30 | 67.8k | 71.3k | 0.0216 | 2.4 |
| laravel | graphify | 30 | 0 | 30/30 | 65.3k | 71.4k | 0.0242 | 1.8 |
| laravel | Sharedgraph | 30 | 0 | 30/30 | 48.5k | 46.4k | 0.0144 | 1.1 |

<!-- measurements:end -->
