import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { findExecutable } from '../agents/executable.js';
import { SharedgraphError } from '../core/errors.js';
import { equip } from './equip.js';
import type { Equipment } from './equip.js';
import type { Engine } from '../types/index.js';
import { readQuestions } from './questions.js';
import { runOnce } from './runner.js';
import type { Job } from './runner.js';
import { byMode, groups, markdown } from './summary.js';
import type { MeasureMode, MeasurePlan, MeasureSummary, RunRecord } from './types.js';

/**
 * Answers a set of questions with and without the graph, in random order, and
 * writes `runs.jsonl` and `summary.md`. Nothing is spent until `confirm` agrees
 * to the number of runs and the spending limit.
 *
 * @param options - `maxUsd` is the limit of the whole measurement; each run gets
 * an equal share of it. `heldOut` runs only the held-out questions, or all but
 * them. `engine` replaces the configured graphify.
 * @returns The totals and the results by mode.
 * @throws {@link SharedgraphError} when the questions are not valid or a mode
 * cannot be equipped.
 */
export async function runMeasure(options: {
  questions: string;
  out: string;
  model: string;
  repeat: number;
  maxUsd: number;
  modes: MeasureMode[];
  heldOut?: 'only' | 'exclude';
  engine?: Engine;
  confirm(plan: MeasurePlan): Promise<boolean>;
}): Promise<MeasureSummary> {
  const questions = (await readQuestions(resolve(options.questions))).filter(
    (question) =>
      options.heldOut === undefined || question.heldOut === (options.heldOut === 'only'),
  );
  const modes = [...new Set(options.modes)];
  const jobs: Job[] = [];
  for (let repetition = 1; repetition <= options.repeat; repetition++) {
    for (const question of questions) {
      for (const mode of modes) jobs.push({ question, mode, repetition });
    }
  }
  if (!jobs.length) throw new SharedgraphError('usage.invalid', 'There is nothing to run.');
  const plan: MeasurePlan = {
    runs: jobs.length,
    questions: questions.length,
    modes,
    repeat: options.repeat,
    model: options.model,
    maxUsd: options.maxUsd,
    maxUsdPerRun: Math.floor((options.maxUsd / jobs.length) * 10_000) / 10_000,
  };
  const summary: MeasureSummary = {
    confirmed: false,
    plan,
    runs: 0,
    failed: 0,
    skipped: 0,
    spentUsd: 0,
    modes: {},
    byType: {},
    byProject: {},
    byHeldOut: {},
    graphs: [],
    files: null,
  };
  if (plan.maxUsdPerRun <= 0) {
    throw new SharedgraphError('usage.invalid', 'The spending limit is too low for these runs.');
  }
  if (!(await options.confirm(plan))) return summary;
  const claude = findExecutable('claude');
  if (!claude) throw new SharedgraphError('usage.invalid', 'The claude command is not on PATH.');

  const out = resolve(options.out);
  await mkdir(out, { recursive: true });
  const equipment = new Map<string, Equipment>();
  for (const { question, mode } of jobs) {
    const key = `${mode}\0${question.project}`;
    if (equipment.has(key)) continue;
    const prepared = await equip(mode, question, out, options.engine);
    equipment.set(key, prepared.equipment);
    const { graph } = prepared;
    if (graph && !summary.graphs.some((known) => known.project === graph.project)) {
      summary.graphs.push(graph);
    }
  }
  const files = { runs: join(out, 'runs.jsonl'), summary: join(out, 'summary.md') };
  await writeFile(files.runs, '');
  const records: RunRecord[] = [];
  const order = shuffle(jobs);
  for (const job of order) {
    if (summary.spentUsd >= options.maxUsd) break;
    const given = equipment.get(`${job.mode}\0${job.question.project}`) as Equipment;
    const record = await runOnce(claude, job, given, {
      model: options.model,
      maxUsd: plan.maxUsdPerRun,
    });
    records.push(record);
    summary.spentUsd += record.costUsd ?? 0;
    await appendFile(files.runs, `${JSON.stringify(record)}\n`);
  }
  summary.confirmed = true;
  summary.runs = records.filter((record) => record.ok).length;
  summary.failed = records.length - summary.runs;
  summary.skipped = jobs.length - records.length;
  summary.modes = byMode(records);
  Object.assign(summary, groups(records));
  summary.files = files;
  await writeFile(files.summary, markdown(summary, records));
  return summary;
}

function shuffle<T>(items: T[]): T[] {
  const mixed = [...items];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j] as T, mixed[i] as T];
  }
  return mixed;
}
