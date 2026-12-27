import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { SharedgraphError } from '../core/errors.js';
import type { PinnedProject, Question } from './types.js';

/**
 * Reads the questions of a measurement. A `project` is a name under `projects`,
 * or a folder relative to the folder of the file. `evidence` and `rejected` are
 * notes for whoever reviews the questions and are only checked to be lists.
 *
 * @param file - A YAML file with `projects: { <name>: { url, commit } }`,
 * optional, and `questions: [{ id, project, prompt, expected[], type?, held_out? }]`.
 * @returns The questions.
 * @throws {@link SharedgraphError} `config.invalid`.
 */
export async function readQuestions(file: string): Promise<Question[]> {
  let source: string;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    throw new SharedgraphError('config.invalid', `Cannot read ${file}.`, {
      hint: 'Check that the file exists and can be read.',
      cause: error,
    });
  }
  let data: unknown;
  try {
    data = parse(source);
  } catch (error) {
    throw invalid('the file cannot be read as YAML', error);
  }
  const document = (data ?? {}) as { questions?: unknown; projects?: unknown };
  const projects = readProjects(document.projects);
  const list = document.questions;
  if (!Array.isArray(list) || list.length === 0) throw invalid('`questions` is not a list');
  const seen = new Set<string>();
  const questions: Question[] = [];
  for (const entry of list as Record<string, unknown>[]) {
    const { id, project, prompt, expected, type, held_out: heldOut = false } = entry ?? {};
    if (!text(id) || !text(project) || !text(prompt)) {
      throw invalid('a question lacks id, project or prompt');
    }
    if (!Array.isArray(expected) || expected.length === 0 || !expected.every(text)) {
      throw invalid(`question ${id} needs a list of expected names`);
    }
    if (type !== undefined && !text(type)) throw invalid(`question ${id} has a wrong type`);
    if (typeof heldOut !== 'boolean') throw invalid(`question ${id}: held_out is true or false`);
    for (const notes of [entry['evidence'], entry['rejected']]) {
      if (notes !== undefined && !(Array.isArray(notes) && notes.every(text))) {
        throw invalid(`question ${id}: evidence and rejected are lists of text`);
      }
    }
    if (seen.has(id)) throw invalid(`question ${id} appears twice`);
    seen.add(id);
    const question: Question = {
      id,
      project,
      prompt,
      expected: expected as string[],
      heldOut,
      ...(type === undefined ? {} : { type }),
    };
    const pinned = projects.get(project);
    if (pinned) question.pinned = pinned;
    else {
      question.folder = resolve(dirname(file), project);
      if (!(await stat(question.folder).catch(() => null))?.isDirectory()) {
        throw invalid(`the project of question ${id} is not a folder or a name under projects`);
      }
    }
    questions.push(question);
  }
  return questions;
}

function readProjects(value: unknown): Map<string, PinnedProject> {
  const projects = new Map<string, PinnedProject>();
  if (value === undefined) return projects;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('`projects` is not a map');
  }
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    const { url, commit } = (entry ?? {}) as { url?: unknown; commit?: unknown };
    if (!text(url) || url.startsWith('-')) throw invalid(`project ${name} needs a url`);
    if (!text(commit) || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
      throw invalid(`project ${name} needs a full commit id`);
    }
    projects.set(name, { url, commit });
  }
  return projects;
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function invalid(reason: string, cause?: unknown): SharedgraphError {
  return new SharedgraphError('config.invalid', `The questions are not valid: ${reason}.`, {
    cause,
  });
}
