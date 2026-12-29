/**
 * End a run that cannot do its work. A hook stays silent and succeeds, so that
 * it never disturbs the agent that runs it.
 *
 * @param message - What to print to standard error.
 * @param exitCode - The exit code of the process.
 */
export function refuse(message, exitCode) {
  const args = process.argv.slice(2);
  let command = 0;
  while (args[command] === '-C') command += 2;
  if (args[command] === 'hook') return;
  console.error(message);
  process.exitCode = exitCode;
}

/**
 * End a run that failed in a way no command expects.
 *
 * @param error - What was thrown.
 */
export function refuseUnexpected(error) {
  const reason = error instanceof Error ? error.message : String(error);
  refuse(`${reason}\nThis is an unexpected error.`, 1);
}
