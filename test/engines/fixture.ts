/**
 * The project every engine builds: functions and a class with methods that call
 * each other across files, a test, and a folder the build excludes.
 */
export const FIXTURE: Readonly<Record<string, string>> = {
  'src/app.ts': `import { Greeter } from './greeter.js';

export function main(): string {
  const greeter = new Greeter();
  return greeter.run();
}
`,
  'src/greeter.ts': `import { format } from './format.js';

export class Greeter {
  run(): string {
    return this.build();
  }

  build(): string {
    return format(' hello ');
  }
}
`,
  'src/format.ts': `export function format(text: string): string {
  return squeeze(text);
}

function squeeze(text: string): string {
  return text.trim();
}
`,
  'test/format.test.ts': `import { format } from '../src/format.js';

export function checkFormat(): boolean {
  return format(' a ') === 'a';
}
`,
  'generated/client.ts': `export function generatedClient(): number {
  return 1;
}
`,
};

/** The pattern that keeps the generated folder out of the graph. */
export const EXCLUDE = ['generated/**'];
