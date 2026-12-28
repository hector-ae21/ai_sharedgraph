import { SharedgraphError } from '../core/errors.js';
import { clean } from '../core/text.js';
import type { Arguments, OptionSpec } from '../types/index.js';

/**
 * Splits the arguments of a command into positionals and options. `--name value`
 * and `--name=value` are the same, an alias counts as the name of its option, and
 * everything after `--` is positional.
 *
 * @param argv - The arguments after the command words.
 * @param options - The options the command accepts.
 * @returns The parsed arguments.
 * @throws `usage.invalid` for an unknown, repeated or incomplete option.
 */
export function parseArgs(argv: string[], options: Record<string, OptionSpec>): Arguments {
  const parsed: Arguments = { positionals: [], flags: new Set(), values: new Map() };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === '--') {
      parsed.positionals.push(...argv.slice(index + 1));
      break;
    }
    if (arg === '-h') {
      parsed.flags.add('help');
      continue;
    }
    if (!arg.startsWith('-') || arg === '-') {
      parsed.positionals.push(arg);
      continue;
    }
    const equals = arg.indexOf('=');
    const given = arg.slice(2, equals < 0 ? undefined : equals);
    const name = Object.hasOwn(options, given)
      ? given
      : (Object.keys(options).find((key) => options[key]?.aliases?.includes(given)) ?? given);
    const spec = arg.startsWith('--') && Object.hasOwn(options, name) ? options[name] : undefined;
    if (!spec) throw usage(`Unknown option ${clean(equals < 0 ? arg : arg.slice(0, equals))}.`);
    if (spec.type === 'boolean') {
      if (equals >= 0) throw usage(`--${given} takes no value.`);
      parsed.flags.add(name);
      continue;
    }
    let value: string | undefined;
    if (equals >= 0) value = arg.slice(equals + 1);
    else if (!argv[index + 1]?.startsWith('-')) value = argv[(index += 1)];
    if (value === undefined || value === '') throw usage(`--${given} needs a value.`);
    const values = parsed.values.get(name) ?? [];
    if (values.length > 0 && !spec.multiple) throw usage(`--${given} may be given only once.`);
    parsed.values.set(name, [...values, value]);
  }
  return parsed;
}

/**
 * A wrong use of the command line.
 *
 * @param message - What is wrong.
 * @param hint - What to do instead.
 * @returns The error.
 */
export function usage(
  message: string,
  hint = 'Run sharedgraph --help for the commands and their options.',
): SharedgraphError {
  return new SharedgraphError('usage.invalid', message, { hint });
}
