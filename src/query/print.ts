import { plural } from '../core/text.js';
import type { CallAnswer, GraphState, PathAnswer, SymbolRef } from './types.js';

const USUAL_PATH = /^[\p{L}\p{M}\p{N}_.@+\-/\\()[\]{}$~#=,!%&^]+$/u;
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{C}\p{Zl}\p{Zp}]/u;

/**
 * An answer as short text, one line for each result.
 *
 * @param answer - The answer of `callers`, `calls` or `path`.
 * @returns The lines joined with line feeds.
 */
export function printAnswer(answer: CallAnswer | PathAnswer): string {
  return (answer.kind === 'path' ? printPath(answer) : printCalls(answer)).join('\n');
}

/**
 * A path as it is when it only holds the characters paths usually have, and
 * quoted and escaped otherwise, so that it cannot read as part of the answer.
 */
function shown(file: string): string {
  if (USUAL_PATH.test(file) && !INVISIBLE.test(file)) return file;
  return JSON.stringify(file).replace(
    new RegExp(INVISIBLE, 'gu'),
    (char) => `\\u{${(char.codePointAt(0) as number).toString(16)}}`,
  );
}

function printCalls(answer: CallAnswer): string[] {
  const { kind, query, targets, results, unresolved, omitted } = answer;
  if (!answer.found) {
    return [
      `${query}: not in the graph (${state(answer.graph)}). Search the files for it instead.`,
    ];
  }
  const lines = [`${kind} of ${query}${scope(answer.within)} (${state(answer.graph)})`];
  targets.forEach((target, index) => {
    if (targets.length > 1) lines.push(`# ${label(target)} ${shown(target.file)}:${target.line}`);
    for (const result of results.filter((item) => item.target === index)) {
      const place =
        kind === 'callers'
          ? `${shown(result.at.file)}:${result.at.line}`
          : `${shown(result.file)}:${result.line} (called at ${shown(result.at.file)}:${result.at.line})`;
      const depth = result.depth > 1 || result.via ? `${result.depth} ` : '';
      const via = result.via ? ` via ${result.via}` : '';
      lines.push(`${depth}${label(result)} ${place}${via}`);
    }
  });
  for (const call of unresolved) {
    lines.push(`unresolved: ${call.callee} in ${call.name} ${shown(call.file)}:${call.line}`);
  }
  if (omitted.targets) {
    const left = plural(omitted.targets, 'more definition');
    lines.push(`${left} left out; use name@file.`);
  }
  if (omitted.results) {
    lines.push(`${plural(omitted.results, 'more result')} left out; raise --limit.`);
  }
  if (omitted.unresolved) {
    lines.push(`${plural(omitted.unresolved, 'more unresolved call')} left out.`);
  }
  if (omitted.files) {
    const skipped = plural(
      omitted.files,
      'file that mentions the name was',
      'files that mention the name were',
    );
    lines.push(`${skipped} not read.`);
  }
  if (answer.truncated) lines.push('The search stopped at its bound; the answer is partial.');
  const total = results.length + omitted.results;
  const tests = answer.testsLeftOut ? ', tests left out' : '';
  lines.push(`= ${plural(total, 'result')}${tests}`);
  return lines;
}

function printPath(answer: PathAnswer): string[] {
  if (answer.missing.length) {
    return [`${answer.missing.join(', ')}: not in the graph. Search the files instead.`];
  }
  const partial = answer.truncated ? ' The search stopped at its bound.' : '';
  if (!answer.found) {
    return [
      `no call path from ${answer.from} to ${answer.to}${scope(answer.within)} (${state(answer.graph)}).${partial} Search the files instead.`,
    ];
  }
  return [
    `path from ${answer.from} to ${answer.to}${scope(answer.within)} (${state(answer.graph)})`,
    ...answer.steps.map((step, index) => {
      const called = step.at ? ` (called at ${shown(step.at.file)}:${step.at.line})` : '';
      return `${index ? '-> ' : ''}${label(step)} ${shown(step.file)}:${step.line}${called}`;
    }),
  ];
}

function label(symbol: SymbolRef): string {
  return symbol.owner ? `${symbol.owner}.${symbol.name}` : symbol.name;
}

function scope(within: string | undefined): string {
  return within ? ` within ${shown(within)}` : '';
}

function state(graph: GraphState): string {
  const behind = graph.behind === null ? 'commit not in this checkout' : `${graph.behind} behind`;
  const changed = graph.changedFiles ? `, changed files read as text: ${graph.changedFiles}` : '';
  return `graph ${graph.commit.slice(0, 10)}, ${behind}${changed}`;
}
