import type {
  MeasureMode,
  MeasureSummary,
  Metric,
  ModeSummaries,
  ModeSummary,
  RunRecord,
  Spread,
} from './types.js';

const METRICS: { key: Metric; title: string; digits: number }[] = [
  { key: 'f1', title: 'F1', digits: 2 },
  { key: 'precision', title: 'Precision', digits: 2 },
  { key: 'recall', title: 'Recall', digits: 2 },
  { key: 'inputTokens', title: 'Input tokens', digits: 0 },
  { key: 'cacheReadTokens', title: 'Cache read tokens', digits: 0 },
  { key: 'cacheCreationTokens', title: 'Cache creation tokens', digits: 0 },
  { key: 'outputTokens', title: 'Output tokens', digits: 0 },
  { key: 'costUsd', title: 'Cost (USD)', digits: 4 },
  { key: 'turns', title: 'Turns', digits: 0 },
  { key: 'toolCalls', title: 'Tool calls', digits: 0 },
  { key: 'ms', title: 'Time (ms)', digits: 0 },
];

/**
 * Median, quartiles and extremes of some values.
 *
 * @param values - At least one number.
 * @returns The spread.
 */
export function spread(values: number[]): Spread {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share: number): number => {
    const position = (sorted.length - 1) * share;
    const low = sorted[Math.floor(position)] as number;
    const high = sorted[Math.ceil(position)] as number;
    return low + (high - low) * (position - Math.floor(position));
  };
  return { median: at(0.5), min: at(0), q1: at(0.25), q3: at(0.75), max: at(1) };
}

/**
 * Summarizes the runs of each mode. Failed runs are counted apart and do not
 * enter the medians.
 *
 * @param records - Runs.
 * @returns The summary by mode.
 */
export function byMode(records: RunRecord[]): ModeSummaries {
  const found: ModeSummaries = {};
  for (const mode of new Set(records.map((record) => record.mode))) {
    const all = records.filter((record) => record.mode === mode);
    const good = all.filter((record) => record.ok);
    const metrics: ModeSummary['metrics'] = {};
    if (good.length) {
      for (const { key } of METRICS) metrics[key] = spread(good.map((record) => record[key] ?? 0));
    }
    found[mode] = { runs: good.length, failed: all.length - good.length, metrics };
  }
  return found;
}

/**
 * The summaries of the runs split by kind of question, by project and by
 * whether the question is held out.
 *
 * @param records - Every run.
 * @returns The groups.
 */
export function groups(
  records: RunRecord[],
): Pick<MeasureSummary, 'byType' | 'byProject' | 'byHeldOut'> {
  const split = (of: (record: RunRecord) => string): Record<string, ModeSummaries> =>
    Object.fromEntries(
      [...new Set(records.map(of))]
        .sort()
        .map((name) => [name, byMode(records.filter((record) => of(record) === name))]),
    );
  const { heldOut, other } = split((record) => (record.heldOut ? 'heldOut' : 'other'));
  return {
    byType: split((record) => record.type ?? 'untyped'),
    byProject: split((record) => record.project),
    byHeldOut: { ...(heldOut ? { heldOut } : {}), ...(other ? { other } : {}) },
  };
}

/**
 * The summary as a Markdown document.
 *
 * @param summary - Totals and results.
 * @param records - Every run.
 * @returns The document.
 */
export function markdown(summary: MeasureSummary, records: RunRecord[]): string {
  const modes = summary.plan.modes;
  const row = (cells: string[]): string => `| ${cells.join(' | ').replace(/\n/g, ' ')} |`;
  const table = (head: string[], rows: string[][]): string[] => [
    row(head),
    row(head.map(() => '---')),
    ...rows.map(row),
    '',
  ];
  const cell = (value: Spread | undefined, digits: number): string =>
    value
      ? `${value.median.toFixed(digits)} (${value.min.toFixed(digits)} to ${value.max.toFixed(digits)})`
      : '-';
  const detail = (found: ModeSummaries): string[] =>
    table(
      ['Quantity', ...modes],
      [
        ['Finished', ...modes.map((mode) => String(found[mode]?.runs ?? 0))],
        ['Failed', ...modes.map((mode) => String(found[mode]?.failed ?? 0))],
        ...METRICS.map(({ key, title, digits }) => [
          title,
          ...modes.map((mode) => cell(found[mode]?.metrics[key], digits)),
        ]),
      ],
    );
  const brief = (title: string, found: Record<string, ModeSummaries>): string[] => {
    const value = (mode: MeasureMode, name: string, key: Metric, digits: number): string =>
      found[name]?.[mode]?.metrics[key]?.median.toFixed(digits) ?? '-';
    return [
      `## By ${title}`,
      '',
      'Median F1, input tokens with cache, cost in USD and tool calls.',
      '',
      ...table(
        [title, ...modes],
        Object.keys(found).map((name) => [
          name.replace(/[\\|]/g, '\\$&'),
          ...modes.map((mode) => {
            const metrics = found[name]?.[mode]?.metrics;
            if (!metrics?.f1) return '-';
            const input = [
              metrics.inputTokens,
              metrics.cacheReadTokens,
              metrics.cacheCreationTokens,
            ].reduce((total, part) => total + (part?.median ?? 0), 0);
            return [
              value(mode, name, 'f1', 2),
              input.toFixed(0),
              value(mode, name, 'costUsd', 4),
              value(mode, name, 'toolCalls', 0),
            ].join(' / ');
          }),
        ]),
      ),
    ];
  };
  const failures = records.filter((record) => !record.ok);
  const { heldOut, other } = summary.byHeldOut;
  return [
    '# Measurement',
    '',
    `Model ${summary.plan.model}, ${summary.plan.questions} questions, ${summary.plan.repeat} repetitions.`,
    `Finished runs: ${summary.runs}. Failed: ${summary.failed}. Skipped: ${summary.skipped}.`,
    `Spent: ${summary.spentUsd.toFixed(4)} USD of ${summary.plan.maxUsd} USD.`,
    '',
    '## By mode',
    '',
    'Median of the finished runs, with the smallest and largest value.',
    '',
    ...detail(summary.modes),
    ...(heldOut ? ['## Held-out questions', '', ...detail(heldOut)] : []),
    ...(heldOut && other ? ['## Other questions', '', ...detail(other)] : []),
    ...brief('type', summary.byType),
    ...brief('project', summary.byProject),
    ...brief('question', groupById(records)),
    ...(summary.graphs.length
      ? [
          '## Graphs',
          '',
          ...table(
            ['Project', 'Commit', 'Build (ms)', 'Compressed bytes', 'Nodes', 'Edges'],
            summary.graphs.map((graph) => [
              graph.project,
              graph.commit.slice(0, 10),
              String(graph.ms),
              String(graph.bytes),
              String(graph.nodes),
              String(graph.edges),
            ]),
          ),
        ]
      : []),
    ...(failures.length
      ? [
          '## Failed runs',
          '',
          ...failures.map(
            (record) => `- ${record.id}, ${record.mode}, ${record.repetition}: ${record.error}`,
          ),
          '',
        ]
      : []),
  ].join('\n');
}

function groupById(records: RunRecord[]): Record<string, ModeSummaries> {
  const ids = [...new Set(records.map((record) => record.id))].sort();
  return Object.fromEntries(
    ids.map((id) => [id, byMode(records.filter((record) => record.id === id))]),
  );
}
