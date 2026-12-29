import { engineJob } from '../engines/index.js';
import type { CiJob, CiPlatform, EngineJob } from '../types/index.js';

/** First line of a generated job file, which marks it as safe to replace. */
export const JOB_MARKER =
  '# Written by sharedgraph init --ci. Running it again replaces this file.';

/** CI systems a job can be written for. */
export const CI_PLATFORMS: readonly CiPlatform[] = ['github', 'gitlab', 'gitea'];

const NODE = '24';
const SETUP_NODE = 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0';
const SETUP_PYTHON = 'actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0';

/**
 * A Git credential helper for the job. It answers with `STORE_TOKEN` for the
 * repository at `STORE_PATH`, the path of the store URL, and with
 * `SHAREDGRAPH_READ_TOKEN` for any other repository it is asked about, and with
 * nothing when the token is empty. The
 * tokens are read from the environment when Git asks, so they are never written
 * to a file or a command line.
 */
export const CREDENTIAL_HELPER =
  '!f() { test "$1" = get || return 0; token="$SHAREDGRAPH_READ_TOKEN"; ' +
  'while IFS= read -r line; do case "$line" in ' +
  'path="$STORE_PATH"|path="${STORE_PATH%.git}") token="$STORE_TOKEN" ;; esac; done; ' +
  'test -z "$token" || printf "username=x-access-token\\npassword=%s\\n" "$token"; }; f';

/**
 * Shell lines that sign Git in to the server of the store and run `sync`. The
 * server may be under a path of its host, which SSH addresses do not name.
 */
const SYNC = [
  'export STORE_SERVER="${STORE_SERVER%/}"',
  'export STORE_URL="$STORE_SERVER/$STORE_REPOSITORY.git"',
  'export STORE_PATH="${STORE_URL#*://*/}"',
  'STORE_HOST="${STORE_SERVER#*://}"',
  'STORE_HOST="${STORE_HOST%%/*}"',
  'export STORE_HOST="${STORE_HOST%:[0-9]*}"',
  'export GIT_CONFIG_COUNT=4',
  'export GIT_CONFIG_KEY_0="credential.$STORE_SERVER.useHttpPath" GIT_CONFIG_VALUE_0=true',
  'export GIT_CONFIG_KEY_1="credential.$STORE_SERVER.helper"',
  `export GIT_CONFIG_VALUE_1='${CREDENTIAL_HELPER}'`,
  'export GIT_CONFIG_KEY_2="url.$STORE_SERVER/.insteadOf" GIT_CONFIG_VALUE_2="git@$STORE_HOST:"',
  'export GIT_CONFIG_KEY_3="url.$STORE_SERVER/.insteadOf" GIT_CONFIG_VALUE_3="ssh://git@$STORE_HOST/"',
  'if [ -n "${SIGNING_KEY:-}" ]; then',
  '  SHAREDGRAPH_SIGNING_KEY="$(mktemp)"',
  '  export SHAREDGRAPH_SIGNING_KEY',
  '  trap \'rm -f "$SHAREDGRAPH_SIGNING_KEY"\' EXIT',
  '  printf "%s\\n" "$SIGNING_KEY" | tr -d "\\r" > "$SHAREDGRAPH_SIGNING_KEY"',
  '  unset SIGNING_KEY',
  'fi',
  'sharedgraph sync "$STORE_URL"',
];

function indented(lines: string[], spaces: number): string {
  return lines.map((line) => `${' '.repeat(spaces)}${line}`).join('\n');
}

/** GitHub and Gitea share the workflow syntax; only the name of the store token differs. */
function workflow(
  version: string,
  storeToken: string,
  engines: string[],
  jobs: EngineJob[],
): string {
  const python = jobs.find((job) => job.python !== undefined)?.python;
  const setUp =
    python === undefined
      ? ''
      : `      - uses: ${SETUP_PYTHON}
        with:
          python-version: '${python}'
`;
  const install = [
    ...jobs.flatMap((job) => job.workflow),
    `npm install --global sharedgraph@${version}`,
  ];
  return `${JOB_MARKER}
name: Sharedgraph

on:
  schedule:
    - cron: '23 */6 * * *'
  workflow_dispatch:

permissions: {}

concurrency:
  group: sharedgraph
  cancel-in-progress: false

jobs:
  sync:
    name: sync the graphs
    runs-on: ubuntu-latest
    timeout-minutes: 120
    permissions:
      contents: write
    steps:
      - uses: ${SETUP_NODE}
        with:
          node-version: ${NODE}
${setUp}      - name: Install ${engines.join(', ')} and Sharedgraph
        run: |
${indented(install, 10)}
      - name: Sync
        shell: bash
        env:
          STORE_SERVER: \${{ github.server_url }}
          STORE_REPOSITORY: \${{ github.repository }}
          STORE_TOKEN: \${{ ${storeToken} }}
          SHAREDGRAPH_READ_TOKEN: \${{ secrets.SHAREDGRAPH_READ_TOKEN }}
          SIGNING_KEY: \${{ secrets.SHAREDGRAPH_SIGNING_KEY }}
        run: |
          set -euo pipefail
${indented(SYNC, 10)}
`;
}

function pipeline(version: string, jobs: EngineJob[]): string {
  const script = [
    'set -euo pipefail',
    'store_token="$SHAREDGRAPH_STORE_TOKEN"',
    'read_token="${SHAREDGRAPH_READ_TOKEN:-}"',
    'key_file="${SHAREDGRAPH_SIGNING_KEY:-}"',
    'unset SHAREDGRAPH_STORE_TOKEN SHAREDGRAPH_READ_TOKEN SHAREDGRAPH_SIGNING_KEY',
    ...jobs.flatMap((job) => job.pipeline),
    `npm install --global sharedgraph@${version}`,
    'export STORE_SERVER="$CI_SERVER_URL" STORE_REPOSITORY="$CI_PROJECT_PATH"',
    'export STORE_TOKEN="$store_token"',
    'export SHAREDGRAPH_READ_TOKEN="$read_token"',
    'SIGNING_KEY=""',
    'if [ -n "$key_file" ]; then',
    '  if [ ! -f "$key_file" ]; then',
    '    echo "SHAREDGRAPH_SIGNING_KEY has to be a variable of type File." >&2',
    '    exit 1',
    '  fi',
    '  SIGNING_KEY="$(cat "$key_file")"',
    'fi',
    ...SYNC,
  ];
  return `${JOB_MARKER}
# Create the schedule under Build > Pipeline schedules.
sharedgraph:
  image: node:${NODE}-trixie
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"
    - if: $CI_PIPELINE_SOURCE == "web"
  resource_group: sharedgraph
  timeout: 2 hours
  variables:
    GIT_STRATEGY: none
  script:
    - |
${indented(script, 6)}
`;
}

/**
 * The scheduled job that runs `sync` in the repository of a store.
 *
 * @param platform - The CI system.
 * @param version - Version of Sharedgraph the job installs.
 * @param engines - Ids of the engines the store uses.
 * @returns Where the file goes and what it holds.
 * @throws {@link SharedgraphError} `engine.missing` for an unknown engine.
 */
export function ciJob(
  platform: CiPlatform,
  version: string,
  engines: string[] = ['graphify'],
): CiJob {
  const ids = [...new Set(engines)].sort();
  const jobs = ids.map(engineJob);
  switch (platform) {
    case 'github':
      return {
        path: '.github/workflows/sharedgraph.yml',
        content: workflow(version, 'github.token', ids, jobs),
      };
    case 'gitea':
      return {
        path: '.gitea/workflows/sharedgraph.yml',
        content: workflow(version, 'secrets.GITEA_TOKEN', ids, jobs),
      };
    case 'gitlab':
      return { path: '.gitlab-ci.yml', content: pipeline(version, jobs) };
  }
}

/**
 * What has to be set up by hand before the job of a platform works.
 *
 * @param platform - The CI system.
 * @returns One line for each step. Tokens are named, never asked for.
 */
export function ciSetup(platform: CiPlatform): string[] {
  const read =
    platform === 'gitlab'
      ? 'For private repositories, set SHAREDGRAPH_READ_TOKEN to a token with read_api and read_repository'
      : 'For private repositories, set SHAREDGRAPH_READ_TOKEN to a token that can only read them (fine-grained: Contents read)';
  return platform === 'gitlab'
    ? [
        'Set the CI/CD variable SHAREDGRAPH_STORE_TOKEN to a token that can write to the store',
        read,
        'To sign the graphs, set the File variable SHAREDGRAPH_SIGNING_KEY to an SSH private key without passphrase',
        'Create a pipeline schedule in the store project',
      ]
    : [
        `${read} (repository secret)`,
        'To sign the graphs, set the repository secret SHAREDGRAPH_SIGNING_KEY to an SSH private key without passphrase',
      ];
}
