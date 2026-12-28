/** Data files that have registered themselves, by number. */
const payloads = new Map<number, unknown>();

/**
 * Called by every data file when its script runs.
 *
 * @param id - Number of the file.
 * @param payload - What it holds.
 */
function sharedgraphData(id: number, payload: unknown): void {
  payloads.set(id, payload);
}

/**
 * Runs a data file unless it already ran. A script tag works from disk, where
 * requests for data do not.
 *
 * @param id - Number of the file.
 * @param version - What tells one generation of the page from another.
 * @returns What the file holds.
 */
function loadData(id: number, version: string): Promise<unknown> {
  if (payloads.has(id)) return Promise.resolve(payloads.get(id));
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const failed = (): void => {
      script.remove();
      reject(new Error(`data/${id}.js could not be loaded`));
    };
    script.src = `data/${id}.js?v=${encodeURIComponent(version)}`;
    script.addEventListener('error', failed);
    script.addEventListener('load', () => {
      if (payloads.has(id)) resolve(payloads.get(id));
      else failed();
    });
    document.body.append(script);
  });
}
