/**
 * Runs a task for every item, a bounded number at a time.
 *
 * @param items - The items.
 * @param limit - Largest number of tasks running at once.
 * @param task - What to do with one item. It has to handle its own failures.
 * @returns The results, in the order of the items.
 */
export async function inParallel<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let index = next++; index < items.length; index = next++) {
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
