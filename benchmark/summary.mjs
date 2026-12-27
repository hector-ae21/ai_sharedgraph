import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { barChart } from './charts.mjs';
import { MODES, RESAMPLES, SEED, byMode, compare, groupBy, publishable } from './stats.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const START = '<!-- measurements:start -->';
const END = '<!-- measurements:end -->';
const SETS = { base: 'questions.yml', wide: 'questions-wide.yml' };
const SET_NAMES = { base: 'Small projects', wide: 'Large projects' };
const MODE_NAMES = { none: 'No graph', engine: 'graphify', sharedgraph: 'Sharedgraph' };
const TYPE_NAMES = {
  callers: 'Who calls it',
  callees: 'What it calls',
  impact: 'Impact of a change',
  locate: 'Find a file',
  negative: 'Does not exist',
  path: 'Path between two',
};
const ABSENT_OR_LOCATE = ['locate', 'negative'];
const MODELS = { haiku: 'Haiku', sonnet: 'Sonnet' };

/**
 * Copies the raw runs of measurement folders named `<set>-<model>-<round>` into
 * `benchmark/runs`, one file for each set and model, keeping only what is
 * published.
 *
 * @param source - Folder that holds them.
 * @throws When a round does not have every question in every mode.
 */
async function importRuns(source) {
  const found = new Map();
  for (const name of (await readdir(source, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()) {
    const match = /^(base|wide)-([a-z]+)-(\d+)$/.exec(name);
    if (!match) continue;
    const [, set, model, round] = match;
    const runs = lines(await readFile(join(source, name, 'runs.jsonl'), 'utf8'));
    const expected = (await questions(set)).questions.length * MODES.length;
    const distinct = new Set(runs.map((run) => `${run.id} ${run.mode}`));
    if (runs.length !== expected || distinct.size !== expected) {
      throw new Error(`${name} has ${runs.length} runs, and a whole round has ${expected}.`);
    }
    const key = `${set}-${model}`;
    const rounds = found.get(key) ?? [];
    rounds.push({ round: Number(round), runs });
    found.set(key, rounds);
  }
  await mkdir(join(ROOT, 'benchmark', 'runs'), { recursive: true });
  for (const [key, rounds] of found) {
    const text = rounds
      .sort((a, b) => a.round - b.round)
      .flatMap(({ round, runs }) =>
        runs
          .map((run) => publishable(run, round))
          .sort((a, b) => a.id.localeCompare(b.id) || MODES.indexOf(a.mode) - MODES.indexOf(b.mode))
          .map((run) => JSON.stringify(run)),
      )
      .join('\n');
    await writeFile(join(ROOT, 'benchmark', 'runs', `${key}.jsonl`), `${text}\n`);
  }
}

/**
 * Everything that follows from the published runs.
 *
 * @returns The content of each generated file, by its path from the project.
 */
export async function outputs() {
  const sets = await loadSets();
  const summary = {
    bootstrap: { seed: SEED, resamples: RESAMPLES, unit: 'question', level: 0.95 },
    sets: sets.map(({ set, model, runs }) => ({
      set,
      model,
      rounds: new Set(runs.map((run) => run.round)).size,
      questions: new Set(runs.map((run) => run.id)).size,
      runs: runs.length,
      modes: byMode(runs),
      byType: groupBy(runs, 'type'),
      byProject: groupBy(runs, 'project'),
      byQuestion: groupBy(runs, 'id'),
      difference: compare(runs),
    })),
  };
  const files = new Map([['benchmark/summary.json', `${JSON.stringify(summary, null, 2)}\n`]]);
  const charts = chartsOf(summary.sets);
  for (const chart of charts) {
    for (const theme of ['light', 'dark']) {
      files.set(`benchmark/charts/${chart.name}-${theme}.svg`, barChart({ ...chart, theme }));
    }
  }
  files.set('README.md', await between('README.md', overview(summary.sets, charts)));
  files.set('benchmark/README.md', await between('benchmark/README.md', details(summary.sets)));
  return files;
}

async function loadSets() {
  const folder = join(ROOT, 'benchmark', 'runs');
  const sets = [];
  for (const name of (await readdir(folder)).sort()) {
    const match = /^(base|wide)-([a-z]+)\.jsonl$/.exec(name);
    if (!match) continue;
    const [, set, model] = match;
    sets.push({ set, model, runs: lines(await readFile(join(folder, name), 'utf8')) });
  }
  return sets;
}

async function questions(set) {
  return parse(await readFile(join(ROOT, 'benchmark', SETS[set]), 'utf8'));
}

function lines(text) {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

async function between(path, content) {
  const text = (await readFile(join(ROOT, path), 'utf8')).replaceAll('\r\n', '\n');
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start < 0 || end < start) throw new Error(`${path} lacks the measurement markers.`);
  return `${text.slice(0, start + START.length)}\n${content}\n${text.slice(end)}`;
}

function chartsOf(sets) {
  const charts = [];
  for (const { set, model, byType } of sets) {
    if (set !== 'wide') continue;
    const rows = Object.entries(byType).map(([type, modes]) => ({
      label: TYPE_NAMES[type],
      none: { value: modes.none.meanTokens, text: thousands(modes.none.meanTokens) },
      sharedgraph: {
        value: modes.sharedgraph.meanTokens,
        text: thousands(modes.sharedgraph.meanTokens),
      },
    }));
    charts.push({
      name: `tokens-${model}`,
      title: `Mean tokens per question by question type, large projects, ${MODELS[model]}`,
      rows,
      max: Math.max(...rows.flatMap((row) => [row.none.value, row.sharedgraph.value])),
    });
  }
  for (const model of Object.keys(MODELS)) {
    const rows = sets
      .filter((entry) => entry.model === model)
      .flatMap(({ byProject }) =>
        Object.entries(byProject).map(([project, modes]) => ({
          label: project,
          none: share(modes.none),
          sharedgraph: share(modes.sharedgraph),
        })),
      );
    if (!rows.length) continue;
    charts.push({
      name: `correct-${model}`,
      title: `Fully correct answers by project, ${MODELS[model]}`,
      rows,
      max: 1,
    });
  }
  return charts;
}

function share({ correct, runs }) {
  return { value: correct / runs, text: `${correct}/${runs}` };
}

function picture(chart, folder) {
  return [
    '<picture>',
    `  <source media="(prefers-color-scheme: dark)" srcset="${folder}${chart.name}-dark.svg">`,
    `  <img alt="${chart.title}" src="${folder}${chart.name}-light.svg">`,
    '</picture>',
  ].join('\n');
}

function table(header, rows) {
  return [header, header.map(() => '---'), ...rows]
    .map((row) => `| ${row.join(' | ')} |`)
    .join('\n');
}

function thousands(value) {
  return `${(value / 1000).toFixed(1)}k`;
}

function dollars(value) {
  return value.toFixed(4);
}

function percent(value) {
  const rounded = Math.round(value * 100);
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

function points(value) {
  const rounded = Math.round(value * 100);
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

function name({ set, model }) {
  return `${SET_NAMES[set]}, ${MODELS[model]}`;
}

function modeRows(modes, first = []) {
  return MODES.filter((mode) => modes[mode]).map((mode) => {
    const found = modes[mode];
    return [
      ...first,
      MODE_NAMES[mode],
      String(found.runs),
      String(found.failed),
      `${found.correct}/${found.runs}`,
      thousands(found.meanTokens),
      thousands(found.medianTokens),
      dollars(found.meanCostUsd),
      found.meanToolCalls.toFixed(1),
    ];
  });
}

const COLUMNS = [
  'Mode',
  'Runs',
  'Failed',
  'Fully correct',
  'Mean tokens',
  'Median tokens',
  'Mean cost (USD)',
  'Mean tool calls',
];

function differences(sets) {
  return table(
    [
      'Questions and model',
      'Tokens',
      'Cost per question (USD)',
      'Tool calls',
      'Fully correct (points)',
    ],
    sets.map((entry) => {
      const { tokensRelative, costUsd, toolCalls, correct } = entry.difference;
      const range = ({ value, low, high }, shown) =>
        `${shown(value)} (${shown(low)} to ${shown(high)})`;
      const signed = (digits) => (value) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;
      return [
        name(entry),
        range(tokensRelative, percent),
        range(costUsd, signed(4)),
        range(toolCalls, signed(1)),
        range(correct, points),
      ];
    }),
  );
}

/** The change of the mean tokens of some question types, weighted by their runs. */
function change(byType, types) {
  const total = (mode) =>
    types.reduce((sum, type) => sum + byType[type][mode].meanTokens * byType[type][mode].runs, 0);
  return total('sharedgraph') / total('none') - 1;
}

function overview(sets, charts) {
  const summaryRows = sets.flatMap((entry) =>
    MODES.filter((mode) => entry.modes[mode]).map((mode) => {
      const found = entry.modes[mode];
      return [
        name(entry),
        MODE_NAMES[mode],
        `${found.correct}/${found.runs}`,
        thousands(found.meanTokens),
        dollars(found.meanCostUsd),
        found.meanToolCalls.toFixed(1),
      ];
    }),
  );
  const flat = sets
    .map((entry) => `${percent(change(entry.byType, ABSENT_OR_LOCATE))} (${name(entry)})`)
    .join(', ');
  const overall = (set) =>
    sets
      .filter((entry) => entry.set === set)
      .map(
        (entry) => `${percent(entry.difference.tokensRelative.value)} with ${MODELS[entry.model]}`,
      )
      .join(' and ');
  const dearer = sets.flatMap((entry) =>
    Object.entries(entry.byType)
      .filter(([type]) => !ABSENT_OR_LOCATE.includes(type))
      .filter(([, modes]) => modes.sharedgraph.meanTokens >= modes.none.meanTokens)
      .map(
        ([type]) =>
          `"${TYPE_NAMES[type]}" ${percent(change(entry.byType, [type]))} (${name(entry)})`,
      ),
  );
  const used = sets
    .map(
      (entry) =>
        `${entry.modes.sharedgraph.shellRuns} of ${entry.modes.sharedgraph.runs} (${name(entry)})`,
    )
    .join(', ');
  const worse = sets.flatMap((entry) =>
    Object.entries(entry.byProject)
      .filter(([, modes]) => modes.sharedgraph.correct < modes.none.correct)
      .map(
        ([project, modes]) =>
          `- Fully correct answers: ${project} with ${MODELS[entry.model]} had ${modes.sharedgraph.correct}/${modes.sharedgraph.runs} with Sharedgraph and ${modes.none.correct}/${modes.none.runs} without a graph.`,
      ),
  );
  return [
    '',
    'The same questions about public projects, asked to Claude Code without a graph, with the',
    'graph used directly through graphify, and with Sharedgraph. A token count includes input,',
    'cache reads, cache writes and output.',
    '',
    table(
      [
        'Questions and model',
        'Mode',
        'Fully correct',
        'Mean tokens',
        'Mean cost (USD)',
        'Tool calls',
      ],
      summaryRows,
    ),
    '',
    'Sharedgraph compared with no graph, with 95% intervals over the questions:',
    '',
    differences(sets),
    '',
    ...charts.map((chart) => `${picture(chart, 'benchmark/charts/')}\n`),
    'In the Sharedgraph mode the agent decides whether to call the `sharedgraph` command; the other',
    'runs only searched and read files. A shell command is the only way to call it, and the runs',
    `that tried one, denied commands included, are ${used}.`,
    '',
    'Where it does not help:',
    '',
    `- Questions that locate a file or ask for something that does not exist: change in mean tokens of ${flat}.`,
    `- Small projects gain less: total tokens change ${overall('base')} on the small projects and ${overall('wide')} on the large ones.`,
    ...(dearer.length
      ? [`- Other question types with no saving in mean tokens: ${dearer.join(', ')}.`]
      : []),
    ...worse,
    ...handChecked(sets),
    '',
    'Method, raw runs, every table and the limits are in [benchmark](benchmark/README.md).',
    '',
  ].join('\n');
}

/** What reading the answers of the questions Sharedgraph did worse on showed. */
function handChecked(sets) {
  const found = sets.find((entry) => entry.set === 'wide' && entry.model === 'haiku');
  if (!found) return [];
  const missed = (id) => {
    const { runs, correct } = found.byQuestion[id].sharedgraph;
    return `${runs - correct} of ${runs}`;
  };
  return [
    `- The Hugo answers with Haiku were read by hand. \`hugo-03\` asks for the callers inside one package; the graph also lists callers outside it, and in ${missed('hugo-03')} rounds the model did not discard them. \`hugo-01\` missed one caller in ${missed('hugo-01')} rounds.`,
  ];
}

function details(sets) {
  const parts = ['', '### Difference from no graph', '', differences(sets), ''];
  for (const entry of sets) {
    parts.push(
      `### ${name(entry)}`,
      '',
      `${entry.questions} questions, ${entry.rounds} rounds, ${entry.runs} runs.`,
      '',
      table(COLUMNS, modeRows(entry.modes)),
      '',
      `Runs that tried a shell command, denied ones included: ${MODES.map((mode) => `${MODE_NAMES[mode]} ${entry.modes[mode].shellRuns}`).join(', ')}. Only the graph modes may run one, and only the command of their graph.`,
      '',
    );
    for (const [title, groups, labels] of [
      ['Question type', entry.byType, TYPE_NAMES],
      ['Project', entry.byProject, {}],
    ]) {
      parts.push(
        `By ${title.toLowerCase()}:`,
        '',
        table(
          [title, ...COLUMNS],
          Object.entries(groups).flatMap(([group, modes]) =>
            modeRows(modes, [labels[group] ?? group]),
          ),
        ),
        '',
      );
    }
  }
  return parts.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = process.argv[2];
  if (source) await importRuns(resolve(source));
  await mkdir(join(ROOT, 'benchmark', 'charts'), { recursive: true });
  for (const [path, content] of await outputs()) await writeFile(join(ROOT, path), content);
}
