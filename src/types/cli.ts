/** How a command talks to whoever runs it. */
export interface Terminal {
  /** Writes one line to standard output. */
  out(line: string): void;
  /** Writes one line to standard error. */
  err(line: string): void;
  /** Whether a person can answer a question. */
  interactive: boolean;
  /** Asks a yes or no question, on standard error. */
  confirm(question: string): Promise<boolean>;
}

/** An option a command accepts. */
export interface OptionSpec {
  /** Whether it takes a value. */
  type: 'boolean' | 'string';
  /** Whether it may be given more than once. */
  multiple?: boolean;
  /** Other names that select it, kept for command lines written for them. */
  aliases?: readonly string[];
  /** What stands for its value in the help, as `<name>`. */
  value?: string;
  /** One line of the help that says what it does. */
  help?: string;
}

/** The parsed arguments of a command. */
export interface Arguments {
  /** Positional arguments, in order. */
  positionals: string[];
  /** Flags that were given. */
  flags: Set<string>;
  /** Values by option name, in the order given. */
  values: Map<string, string[]>;
}

/** What a command receives. */
export interface CommandContext {
  /** Parsed arguments. */
  args: Arguments;
  /** Folder the command runs in. */
  cwd: string;
  /** Where to write progress and questions. */
  terminal: Terminal;
}

/** What a command answers. The entry point prints it. */
export interface CommandResult {
  /** The answer as data, printed with `--json`. */
  data: unknown;
  /** The answer as lines of text. */
  lines: string[];
  /** Exit code, `0` when omitted. */
  exitCode?: 0 | 1 | 3;
  /** Set when nothing is printed, because standard output belongs to a protocol. */
  silent?: true;
}

/** One command of the command line. */
export interface Command {
  /** Words that select it. */
  name: string;
  /** Arguments and options, as shown in the help. */
  usage: string;
  /** One line that says what it does. */
  summary: string;
  /** Options, `--json` and `--help` excluded. */
  options: Record<string, OptionSpec>;
  /** Smallest and largest number of positional arguments. */
  positionals: [number, number];
  /** One command line that uses it, shown in its help. */
  example: string;
  /** Runs it. */
  run(context: CommandContext): Promise<CommandResult>;
}
