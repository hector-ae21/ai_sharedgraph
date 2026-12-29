import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const defaultRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const root = resolve(process.argv[2] ?? defaultRoot);
const workflowDirectory = resolve(root, '.github', 'workflows');
const workflowNames = (await readdir(workflowDirectory))
  .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
  .sort();
const violations = [];
/** The jobs of the release that may ask for an OIDC token, one for each place it publishes to. */
const npmJob = 'publish';
const oidcJobs = [npmJob, 'registry', 'pypi'];

for (const workflowName of workflowNames) {
  const path = resolve(workflowDirectory, workflowName);
  const workflow = parse(await readFile(path, 'utf8'));
  const label = `.github/workflows/${workflowName}`;

  if (!isObject(workflow)) {
    violations.push(`${label}: workflow root must be a mapping`);
    continue;
  }
  if (!isObject(workflow.permissions) || Object.keys(workflow.permissions).length !== 0) {
    violations.push(`${label}: top-level permissions must be an empty mapping`);
  }
  if (!isObject(workflow.concurrency) || typeof workflow.concurrency.group !== 'string') {
    violations.push(`${label}: concurrency must define a group`);
  }
  if (!isObject(workflow.jobs) || Object.keys(workflow.jobs).length === 0) {
    violations.push(`${label}: jobs must be a non-empty mapping`);
    continue;
  }

  for (const [jobName, job] of Object.entries(workflow.jobs)) {
    const jobLabel = `${label}:${jobName}`;
    if (!isObject(job)) {
      violations.push(`${jobLabel}: job must be a mapping`);
      continue;
    }
    if (job.uses !== undefined) {
      verifyWorkflowCall(job, jobLabel, violations);
      continue;
    }
    if (!Number.isInteger(job['timeout-minutes']) || job['timeout-minutes'] <= 0) {
      violations.push(`${jobLabel}: timeout-minutes must be a positive integer`);
    }
    if (!isObject(job.permissions)) {
      violations.push(`${jobLabel}: permissions must be an explicit mapping`);
    }
    if (!Array.isArray(job.steps)) {
      violations.push(`${jobLabel}: steps must be an array`);
      continue;
    }

    for (const [index, step] of job.steps.entries()) {
      if (!isObject(step)) continue;
      const stepLabel = `${jobLabel}:step ${index + 1}`;
      if (typeof step.run === 'string') {
        const shell = step.shell ?? job.defaults?.run?.shell ?? workflow.defaults?.run?.shell;
        verifyRunScript(step.run, shell, stepLabel, violations);
      }
      if (typeof step.uses !== 'string') continue;
      const reference = step.uses;
      if (!reference.startsWith('./') && !/@[0-9a-f]{40}$/.test(reference)) {
        violations.push(`${stepLabel}: external action must use a complete commit SHA`);
      }
      if (reference.startsWith('actions/checkout@')) {
        if (!isObject(step.with) || typeof step.with['persist-credentials'] !== 'boolean') {
          violations.push(`${stepLabel}: checkout must set persist-credentials explicitly`);
        }
      }
      if (reference.startsWith('actions/setup-node@') && step.with?.cache === 'npm') {
        if (step.with['cache-dependency-path'] !== 'package-lock.json') {
          violations.push(`${stepLabel}: npm cache must be keyed by package-lock.json`);
        }
      }
    }
  }

  if (workflowName === 'release.yml') {
    verifyReleaseWorkflow(workflow, label, violations);
  }
}

if (violations.length > 0) {
  throw new Error(
    `Workflow policy violations:\n${violations.map((violation) => `- ${violation}`).join('\n')}`,
  );
}

console.log(`${workflowNames.length} workflows satisfy the security and reproducibility policy.`);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A call to a reusable workflow: pinned, without steps or secrets, and read only. */
function verifyWorkflowCall(job, label, violations) {
  if (typeof job.uses !== 'string' || !/@[0-9a-f]{40}$/.test(job.uses)) {
    violations.push(`${label}: reusable workflow must use a complete commit SHA`);
  }
  if (job.steps !== undefined) {
    violations.push(`${label}: a job that calls a workflow must not have steps`);
  }
  if (!isObject(job.permissions)) {
    violations.push(`${label}: permissions must be an explicit mapping`);
  } else if (Object.values(job.permissions).some((access) => !['read', 'none'].includes(access))) {
    violations.push(`${label}: a job that calls a workflow may only read`);
  }
  if (job.secrets !== undefined) {
    violations.push(`${label}: a job that calls a workflow must not pass secrets`);
  }
}

function verifyRunScript(script, shell, label, violations) {
  const commands = script.replace(/^\s*#.*$/gm, '');
  const pipe = commands.search(/(?<![|>\\])\|(?!\|)/);
  const pipefail = commands.search(/^\s*set\s+-[a-z]*o\s+pipefail\b/m);
  if (pipe !== -1 && shell !== 'bash' && (pipefail === -1 || pipefail > pipe)) {
    violations.push(`${label}: pipes a command without pipefail`);
  }
  if (commands.includes('--generate-notes')) {
    violations.push(`${label}: must not generate release notes; publish the CHANGELOG section`);
  }
}

function verifyReleaseWorkflow(workflow, label, violations) {
  const jobs = Object.entries(workflow.jobs).filter(([, job]) => isObject(job));
  if (workflow.jobs[npmJob]?.permissions?.['id-token'] !== 'write') {
    violations.push(`${label}: the job ${npmJob} must have id-token: write`);
  }

  for (const [jobName, job] of jobs) {
    const jobLabel = `${label}:${jobName}`;
    const token = job.permissions?.['id-token'] === 'write';
    if (token) verifyTokenJob(jobName, job, jobLabel, violations);
    const scope = token
      ? 'id-token'
      : ['contents', 'packages'].find((name) => job.permissions?.[name] === 'write');
    for (const { line, command } of npmCommands(job)) {
      const installs = ['ci', 'install', 'i', 'add', 'run', 'run-script'].includes(command);
      if (scope && installs && !(jobName === npmJob && isPinnedNpmUpgrade(line))) {
        violations.push(`${jobLabel}: a job with ${scope}: write must not run: ${line}`);
      }
      if (command !== 'publish') continue;
      if (jobName !== npmJob) {
        violations.push(`${jobLabel}: only the job ${npmJob} may run npm publish`);
      } else if (!/\s--ignore-scripts(?=\s|$)/.test(line)) {
        violations.push(`${jobLabel}: npm publish must use --ignore-scripts`);
      }
    }
  }
}

/**
 * What a job that can prove the identity of this repository may do: publish to
 * one place, without other write permissions except those of the npm job. The
 * registry job checks what it downloads, and the PyPI job runs no script at all.
 */
function verifyTokenJob(jobName, job, label, violations) {
  if (!oidcJobs.includes(jobName)) {
    violations.push(`${label}: only ${oidcJobs.join(', ')} may have id-token: write`);
  }
  const written = Object.entries(job.permissions)
    .filter(([name, access]) => access === 'write' && name !== 'id-token')
    .map(([name]) => name);
  if (jobName !== npmJob && written.length > 0) {
    violations.push(`${label}: must not also write ${written.join(', ')}`);
  }
  const scripts = (Array.isArray(job.steps) ? job.steps : [])
    .map((step) => step?.run)
    .filter((run) => typeof run === 'string');
  if (jobName === 'registry' && !scripts.some((run) => /\bsha256sum --check\b/.test(run))) {
    violations.push(`${label}: must check the checksum of what it downloads`);
  }
  if (jobName === 'pypi') {
    if (scripts.length > 0) violations.push(`${label}: must run no script`);
    const environment = job.environment?.name ?? job.environment;
    if (environment !== 'pypi') {
      violations.push(`${label}: must use the environment pypi`);
    }
  }
}

function npmCommands(job) {
  if (!Array.isArray(job.steps)) return [];
  return job.steps
    .filter((step) => typeof step?.run === 'string')
    .flatMap((step) =>
      step.run
        .replace(/^\s*#.*$/gm, '')
        .replace(/\\\r?\n/g, ' ')
        .split(/\r?\n|;|&&|\|\||\||\$\(/),
    )
    .flatMap((part) => {
      const line = part.trim();
      const command = /(?:^|\s)npm(?:\s+-\S+)*\s+([a-z-]+)/.exec(line)?.[1];
      return command ? [{ line, command }] : [];
    });
}

/** The npm CLI itself, at an exact version, is what trusted publishing needs. */
function isPinnedNpmUpgrade(line) {
  return /^npm install --global --ignore-scripts npm@\d+\.\d+\.\d+$/.test(line);
}
