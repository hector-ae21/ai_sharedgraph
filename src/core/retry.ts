import { setTimeout as delay } from 'node:timers/promises';

const SLOWEST_MS = 3000;

/**
 * Waits before a push is tried again: a random time that grows with the attempts,
 * up to three seconds, so that publishers that met do not meet again.
 *
 * @param attempt - The attempt that failed, from 1.
 */
export async function backOff(attempt: number): Promise<void> {
  await delay(Math.random() * Math.min(50 * 2 ** attempt, SLOWEST_MS));
}
