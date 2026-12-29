import { openGitStore } from '../../src/storage/git-store.js';

/** Publishes the bundles given as `name=folder` to a store, all at once. */
const [url = '', ...graphs] = process.argv.slice(2);
const store = await openGitStore(url);
await Promise.all(
  graphs.map(async (graph) => {
    const [name = '', dir = ''] = graph.split('=');
    const { readFile } = await import('node:fs/promises');
    const meta = JSON.parse(await readFile(`${dir}/meta.json`, 'utf8')) as never;
    await store.publish(name, { meta, dir }, null);
  }),
);
