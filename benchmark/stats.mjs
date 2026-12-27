/** The ways a question was asked, in the order tables show them. */
export const MODES = ['none', 'engine', 'sharedgraph'];

/** Seed of the resampling, so that the same runs always give the same interval. */
export const SEED = 20261227;

/** Times the questions are drawn again for an interval. */
export const RESAMPLES = 10_000;

const KEPT = [
  'id',
  'project',
  'type',
  'heldOut',
  'mode',
  'repetition',
  'ok',
  'inputTokens',
  'cacheReadTokens',
  'cacheCreationTokens',
  'outputTokens',
  'turns',
  'toolCalls',
  'tools',
  'denied',
  'costUsd',
  'answer',
  'precision',
  'recall',
  'f1',
];

const PRIVATE = /(^|[^a-z])[a-z]:[\\/]|\/(home|Users)\/|sk-ant|session_?id/i;

const METRICS = {
  tokens: (run) =>
    run.inputTokens + run.cacheReadTokens + run.cacheCreationTokens + run.outputTokens,
  costUsd: (run) => run.costUsd,
  toolCalls: (run) => run.toolCalls,
  correct: (run) => (isCorrect(run) ? 1 : 0),
};

/**
 * Whether a run answered with exactly the expected names.
 *
 * @param run - A run.
 * @returns Whether it finished and nothing is missing or extra.
 */
export function isCorrect(run) {
  return run.ok && run.f1 === 1;
}

/**
 * The part of a run that is published: the known fields, without response times,
 * with the round it belongs to.
 *
 * @param run - A record as the measurement wrote it.
 * @param round - Number of the round.
 * @returns The record to publish.
 * @throws When a value looks like a local path, a key or a session.
 */
export function publishable(run, round) {
  const kept = { round };
  for (const field of KEPT) if (run[field] !== undefined) kept[field] = run[field];
  const found = PRIVATE.exec(JSON.stringify(kept).replaceAll('\\\\', '\\'));
  if (found) throw new Error(`The run of ${run.id} holds something private: ${found[0]}`);
  return kept;
}

/**
 * Totals of some runs of one mode. Tokens, cost and tool calls are of the runs
 * that finished; a run that did not is not correct. A shell run is one where the
 * agent called Bash, which in the sharedgraph mode may only run `sharedgraph`.
 *
 * @param runs - The runs.
 * @returns Counts, means and the median of the tokens.
 */
export function summarize(runs) {
  const finished = runs.filter((run) => run.ok);
  const of = (metric) => finished.map(METRICS[metric]);
  return {
    runs: runs.length,
    failed: runs.length - finished.length,
    correct: runs.filter(isCorrect).length,
    shellRuns: runs.filter((run) => run.tools?.Bash).length,
    meanTokens: round(mean(of('tokens'))),
    medianTokens: round(median(of('tokens'))),
    meanCostUsd: round(mean(of('costUsd'))),
    meanToolCalls: round(mean(of('toolCalls'))),
  };
}

/**
 * Totals by mode of some runs.
 *
 * @param runs - The runs.
 * @returns The totals of every mode that has runs.
 */
export function byMode(runs) {
  const found = MODES.map((mode) => [mode, runs.filter((run) => run.mode === mode)]);
  return Object.fromEntries(
    found.filter(([, of]) => of.length).map(([mode, of]) => [mode, summarize(of)]),
  );
}

/**
 * Totals by mode of the runs that share a value.
 *
 * @param runs - The runs.
 * @param field - Field to group by, such as `type` or `project`.
 * @returns The totals of each value, in the order of the values.
 */
export function groupBy(runs, field) {
  const values = [...new Set(runs.map((run) => run[field]))].sort();
  return Object.fromEntries(
    values.map((value) => [value, byMode(runs.filter((run) => run[field] === value))]),
  );
}

/**
 * The difference between asking with Sharedgraph and without a graph, with a 95%
 * interval from a paired bootstrap. Each question is one unit, the mean of its
 * rounds in each mode, because rounds of a question are not independent.
 *
 * @param runs - Runs of one model on one set.
 * @param options - `seed` and `resamples` of the bootstrap.
 * @returns For each quantity the mean difference and its interval, and for the
 * tokens also the change of the total relative to no graph.
 */
export function compare(runs, { seed = SEED, resamples = RESAMPLES } = {}) {
  const ids = [...new Set(runs.map((run) => run.id))].sort();
  const pairs = ids
    .map((id) => {
      const of = (mode) => runs.filter((run) => run.id === id && run.mode === mode && run.ok);
      return { none: of('none'), sharedgraph: of('sharedgraph') };
    })
    .filter((pair) => pair.none.length && pair.sharedgraph.length);
  const values = Object.fromEntries(
    Object.entries(METRICS).map(([name, metric]) => [
      name,
      pairs.map((pair) => [mean(pair.none.map(metric)), mean(pair.sharedgraph.map(metric))]),
    ]),
  );
  const random = generator(seed);
  const draws = Array.from({ length: resamples }, () =>
    pairs.map(() => Math.floor(random() * pairs.length)),
  );
  const estimate = (value) => {
    const all = pairs.map((_, index) => index);
    const found = draws.map(value).sort((a, b) => a - b);
    return {
      value: round(value(all)),
      low: round(quantile(found, 0.025)),
      high: round(quantile(found, 0.975)),
    };
  };
  const difference = (of) => (drawn) => mean(drawn.map((index) => of[index][1] - of[index][0]));
  const relative = (drawn) => {
    let without = 0;
    let given = 0;
    for (const index of drawn) {
      without += values.tokens[index][0];
      given += values.tokens[index][1];
    }
    return given / without - 1;
  };
  return {
    questions: pairs.length,
    tokens: estimate(difference(values.tokens)),
    tokensRelative: estimate(relative),
    costUsd: estimate(difference(values.costUsd)),
    toolCalls: estimate(difference(values.toolCalls)),
    correct: estimate(difference(values.correct)),
  };
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values) {
  return quantile(
    [...values].sort((a, b) => a - b),
    0.5,
  );
}

function quantile(sorted, at) {
  const position = (sorted.length - 1) * at;
  const below = Math.floor(position);
  const above = Math.ceil(position);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

function round(value) {
  return Number.isFinite(value) ? Number(value.toFixed(6)) : null;
}

/** Numbers in [0, 1) that depend only on the seed (mulberry32). */
function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
