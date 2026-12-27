import { AsyncLocalStorage } from 'node:async_hooks';

const scope = new AsyncLocalStorage<Map<string, Promise<Map<string, string>>>>();

/**
 * Runs a task during which every remote is asked for its branches only once.
 * Outside such a task every question goes to the remote. What is held may fall
 * behind the remote, which every push checks; a refused push drops it.
 *
 * @param task - One command.
 * @returns What the task returns.
 */
export function withSnapshot<T>(task: () => Promise<T>): Promise<T> {
  return scope.run(new Map(), task);
}

/**
 * The branch lists held by the running {@link withSnapshot} task.
 *
 * @returns Branch lists by remote, or `undefined` outside such a task.
 */
export function heldBranches(): Map<string, Promise<Map<string, string>>> | undefined {
  return scope.getStore();
}
