import { callees, callers, impact, path } from '../cli/commands/query.js';
import { status } from '../cli/commands/status.js';
import { errorLines } from '../cli/report.js';
import { keepPrivate } from '../core/private.js';
import { withSnapshot } from '../core/snapshot.js';
import { clean } from '../core/text.js';
import type {
  Arguments,
  Command,
  ToolDefinition,
  ToolOutcome,
  ToolProperty,
} from '../types/index.js';

const MAX_LIMIT = 200;
const MAX_DEPTH = 20;
const MAX_ARGUMENT = 1000;
const MAX_OUTPUT = 40_000;

const commands: Record<string, Command> = { callers, calls: callees, path, impact, status };

const text = (description: string): ToolProperty => ({ type: 'string', description });
const flag = (description: string): ToolProperty => ({ type: 'boolean', description });

const cwd = text(
  'Absolute path of the project folder. Without it, the root of the client or the folder of the server.',
);
const within = text('Only follow calls to or from functions in this folder of the project.');
const callArguments: Record<string, ToolProperty> = {
  name: text('Function or type: name, name@part/of/path, Class::method or new Class.'),
  deep: flag('Follow the calls further than one step.'),
  tests: flag('Count calls in tests too.'),
  limit: {
    type: 'integer',
    description: 'Most results to return (default: 30).',
    minimum: 1,
    maximum: MAX_LIMIT,
  },
  within,
  cwd,
};

/** Every tool of the server, in the order they are listed. */
export const tools: readonly ToolDefinition[] = [
  {
    name: 'callers',
    title: 'Who calls a function',
    description:
      'Lists who calls a function, or constructs a type, from the code graph of the project.',
    properties: callArguments,
    required: ['name'],
  },
  {
    name: 'calls',
    title: 'What a function calls',
    description: 'Lists what a function calls, from the code graph of the project.',
    properties: callArguments,
    required: ['name'],
  },
  {
    name: 'path',
    title: 'How one function reaches another',
    description: 'Shows the shortest chain of calls from one function to another.',
    properties: { from: text('Start function.'), to: text('End function.'), within, cwd },
    required: ['from', 'to'],
  },
  {
    name: 'impact',
    title: 'Who is affected by a change',
    description:
      'Lists who is affected by changing a function or type: callers by distance, tests apart, and with group the other projects of a group.',
    properties: {
      name: callArguments['name'] as ToolProperty,
      group: text('Group of the store whose other projects are read too.'),
      depth: {
        type: 'integer',
        description: 'Furthest step to follow (default: 5).',
        minimum: 1,
        maximum: MAX_DEPTH,
      },
      limit: callArguments['limit'] as ToolProperty,
      within,
      cwd,
    },
    required: ['name'],
  },
  {
    name: 'status',
    title: 'Which graph the project has',
    description: 'Says which code graph the project has and how far behind it is.',
    properties: { cwd },
    required: [],
  },
];

/** A tool as `tools/list` describes it. */
export function described(tool: ToolDefinition): Record<string, unknown> {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: {
      type: 'object',
      properties: tool.properties,
      required: tool.required,
      additionalProperties: false,
    },
    annotations: {
      title: tool.title,
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  };
}

/** Why the arguments of a call are not accepted, or `null`. */
function problem(tool: ToolDefinition, args: Record<string, unknown>): string | null {
  const missing = tool.required.find((name) => args[name] === undefined);
  if (missing) return `The argument ${missing} is required.`;
  for (const [name, value] of Object.entries(args)) {
    const property = Object.hasOwn(tool.properties, name) ? tool.properties[name] : undefined;
    if (!property) return `Unknown argument ${clean(name).slice(0, 100)}.`;
    if (property.type === 'integer') {
      const { minimum = -Infinity, maximum = Infinity } = property;
      if (!Number.isInteger(value) || (value as number) < minimum || (value as number) > maximum) {
        return `The argument ${name} must be a whole number from ${minimum} to ${maximum}.`;
      }
    } else if (typeof value !== property.type) {
      return `The argument ${name} must be a ${property.type}.`;
    } else if (typeof value === 'string' && (!value || value.length > MAX_ARGUMENT)) {
      return `The argument ${name} must have 1 to ${MAX_ARGUMENT} characters.`;
    }
  }
  return null;
}

/** The arguments of a call as the command of the tool reads them. */
function parsed(tool: ToolDefinition, args: Record<string, unknown>): Arguments {
  const result: Arguments = { positionals: [], flags: new Set(), values: new Map() };
  result.positionals = tool.required.map((name) => String(args[name]));
  for (const [name, value] of Object.entries(args)) {
    if (name === 'cwd' || tool.required.includes(name)) continue;
    if (value === true) result.flags.add(name);
    else if (value !== false) result.values.set(name, [String(value)]);
  }
  return result;
}

/** Whole lines up to the bound of an answer, with a note when some are left out. */
function bounded(lines: string[]): string {
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    size += line.length + 1;
    if (size > MAX_OUTPUT) {
      kept.push('The answer was cut at its bound; narrow it with within or a smaller limit.');
      break;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

/**
 * Runs the command of a tool in a folder, with the same checks and text cleaning
 * as on the command line.
 *
 * @param tool - The tool.
 * @param args - Its arguments, not yet checked.
 * @param folder - Folder the command runs in.
 * @returns The answer. A failure is an answer with `isError`, never an exception.
 */
export async function runTool(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  folder: () => Promise<string>,
): Promise<ToolOutcome> {
  const invalid = problem(tool, args);
  if (invalid) return { text: invalid, isError: true };
  const warnings: string[] = [];
  const terminal = {
    out: () => {},
    err: (line: string) => void warnings.push(line),
    interactive: false,
    confirm: async () => false,
  };
  try {
    const context = { args: parsed(tool, args), cwd: await folder(), terminal };
    const command = commands[tool.name] as Command;
    await keepPrivate();
    const result = await withSnapshot(() => command.run(context));
    await keepPrivate();
    return { text: bounded([...warnings, ...result.lines].map(clean)), isError: false };
  } catch (error) {
    return { text: bounded([...warnings.map(clean), ...errorLines(error)]), isError: true };
  }
}
