import { resolve } from 'node:path';
import ts from 'typescript';
import type { Surface } from './diff.js';

/** The sources of the project as the TypeScript compiler reads them. */
export interface Sources {
  /** The checker of the program. */
  checker: ts.TypeChecker;
  /** A source file, by its path from the project root. */
  file(path: string): ts.SourceFile;
}

/** Reads the sources of the project in the current folder. */
export function readSources(): Sources {
  const config = ts.readConfigFile(resolve('tsconfig.json'), ts.sys.readFile);
  const options = ts.parseJsonConfigFileContent(config.config, ts.sys, resolve('.'));
  const program = ts.createProgram(options.fileNames, { ...options.options, noEmit: true });
  return {
    checker: program.getTypeChecker(),
    file(path) {
      const found = program.getSourceFile(resolve(path).replaceAll('\\', '/'));
      if (!found) throw new Error(`${path} is not part of the program.`);
      return found;
    },
  };
}

/** The type a module exports under a name. */
export function exportedType(sources: Sources, path: string, name: string): ts.Type {
  const module = sources.checker.getSymbolAtLocation(sources.file(path));
  const symbol = module && sources.checker.getExportsOfModule(module).find((s) => s.name === name);
  if (!symbol) throw new Error(`${path} does not export ${name}.`);
  const target =
    symbol.flags & ts.SymbolFlags.Alias ? sources.checker.getAliasedSymbol(symbol) : symbol;
  return sources.checker.getDeclaredTypeOfSymbol(target);
}

/** The values of a union of string literals, sorted. */
export function literals(sources: Sources, path: string, name: string): string[] {
  const type = exportedType(sources, path, name);
  const members = type.isUnion() ? type.types : [type];
  return members.map((member) => (member as ts.StringLiteralType).value).sort();
}

const ABSENT = ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never;

function members(type: ts.Type): ts.Type[] {
  return (type.isUnion() ? type.types : [type]).filter((member) => !(member.flags & ABSENT));
}

/**
 * The shape JSON of a type has: its keys and the types of their values. A key
 * that may be left out ends in `?`. Literal numbers are kept only with `exact`,
 * for values that name a format.
 */
export function shape(
  sources: Sources,
  types: ts.Type[],
  exact = false,
  seen: ReadonlySet<ts.Type> = new Set(),
): Surface {
  const { checker } = sources;
  const plain = new Set<string>();
  const objects: ts.Type[] = [];
  const lists: ts.Type[] = [];
  const maps: ts.Type[] = [];
  for (const type of types.flatMap(members)) {
    const { flags } = type;
    if (flags & ts.TypeFlags.Any) plain.add('any');
    else if (flags & ts.TypeFlags.Unknown) plain.add('unknown');
    else if (flags & ts.TypeFlags.Null) plain.add('null');
    else if (flags & ts.TypeFlags.BooleanLike) plain.add('boolean');
    else if (type.isStringLiteral()) plain.add(JSON.stringify(type.value));
    else if (flags & ts.TypeFlags.StringLike) plain.add('string');
    else if (type.isNumberLiteral() && exact) plain.add(String(type.value));
    else if (flags & ts.TypeFlags.NumberLike) plain.add('number');
    else if (checker.isArrayType(type) || checker.isTupleType(type)) {
      lists.push(...checker.getTypeArguments(type as ts.TypeReference));
    } else if (!type.getProperties().length && type.getStringIndexType()) {
      maps.push(type.getStringIndexType() as ts.Type);
    } else objects.push(type);
  }
  const kinds: Record<string, Surface> = {};
  if (plain.size) {
    if (plain.has('string')) {
      for (const value of [...plain]) if (value.startsWith('"')) plain.delete(value);
    }
    kinds['value'] = [...plain].sort().join(' | ');
  }
  if (lists.length) kinds['items'] = shape(sources, lists, exact, seen);
  if (maps.length) kinds['values'] = shape(sources, maps, exact, seen);
  if (objects.length) {
    if (objects.some((type) => seen.has(type))) kinds['keys'] = 'recursive';
    else {
      const inside = new Set([...seen, ...objects]);
      const names = new Set(objects.flatMap((type) => type.getProperties().map((p) => p.name)));
      const keys: Record<string, Surface> = {};
      for (const name of [...names].sort()) {
        const held: ts.Type[] = [];
        let optional = false;
        for (const type of objects) {
          const property = type.getProperty(name);
          if (!property) {
            optional = true;
            continue;
          }
          const value = checker.getTypeOfSymbol(property);
          const all = value.isUnion() ? value.types : [value];
          if (property.flags & ts.SymbolFlags.Optional || all.some((t) => t.flags & ABSENT)) {
            optional = true;
          }
          held.push(...members(value));
        }
        if (!held.length) continue;
        keys[`${name}${optional ? '?' : ''}`] = shape(sources, held, exact, inside);
      }
      kinds['keys'] = keys;
    }
  }
  const only = Object.keys(kinds);
  return only.length === 1 && only[0] === 'value' ? (kinds['value'] as Surface) : kinds;
}

/** What one command answers. */
export interface Answer {
  /** Shape of its `data`. */
  data: Surface;
  /** The exit codes it gives without failing, besides `0`. */
  exits: number[];
}

/**
 * The answer of each command, read from every `return` of its `run` and of the
 * functions of the same file that `run` calls.
 */
export function answers(sources: Sources, files: string[]): Record<string, Answer> {
  const { checker } = sources;
  const found: Record<string, Answer> = {};
  for (const path of files) {
    const source = sources.file(path);
    const functions = new Map<string, ts.FunctionDeclaration>();
    for (const statement of source.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name) {
        functions.set(statement.name.text, statement);
      }
    }
    const answerOf = (start: ts.Node): Answer => {
      const types: ts.Type[] = [];
      const exits = new Set<number>();
      const visited = new Set<ts.Node>();
      const visit = (node: ts.Node): void => {
        if (ts.isReturnStatement(node) && node.expression) {
          const value = node.expression;
          if (ts.isObjectLiteralExpression(value)) {
            const exit = checker.getTypeAtLocation(value).getProperty('exitCode');
            const held = exit && checker.getTypeOfSymbol(exit);
            for (const type of held?.isUnion() ? held.types : held ? [held] : []) {
              if (type.isNumberLiteral()) exits.add(type.value);
            }
            for (const property of value.properties) {
              if (property.name?.getText() !== 'data') continue;
              if (ts.isPropertyAssignment(property)) {
                types.push(checker.getTypeAtLocation(property.initializer));
              } else if (ts.isShorthandPropertyAssignment(property)) {
                const symbol = checker.getShorthandAssignmentValueSymbol(property);
                if (symbol) types.push(checker.getTypeOfSymbolAtLocation(symbol, property));
              }
            }
          }
        }
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const called = functions.get(node.expression.text);
          if (called && !visited.has(called)) {
            visited.add(called);
            visit(called);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(start);
      return { data: shape(sources, types), exits: [...exits].sort() };
    };
    const namesOf = (object: ts.ObjectLiteralExpression, value: ts.Expression): string[] => {
      if (ts.isStringLiteral(value)) return [value.text];
      let parent: ts.Node = object;
      while (!ts.isFunctionDeclaration(parent)) parent = parent.parent;
      const factory = parent.name?.text;
      const names: string[] = [];
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && node.expression.getText() === factory) {
          const first = node.arguments[0];
          if (first && ts.isStringLiteral(first)) names.push(first.text);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return names;
    };
    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        const run = node.properties.find(
          (p): p is ts.MethodDeclaration => ts.isMethodDeclaration(p) && p.name.getText() === 'run',
        );
        const name = node.properties.find((p) => p.name?.getText() === 'name');
        if (run && name) {
          const value = ts.isPropertyAssignment(name)
            ? name.initializer
            : (name as ts.ShorthandPropertyAssignment).name;
          for (const command of namesOf(node, value)) {
            found[command] = answerOf(run);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** Each export of a module with its declaration, without comments. */
export function declarations(sources: Sources, path: string): Record<string, string> {
  const { checker } = sources;
  const printer = ts.createPrinter({ removeComments: true });
  const flags = ts.TypeFormatFlags.NoTruncation;
  const module = checker.getSymbolAtLocation(sources.file(path));
  if (!module) throw new Error(`${path} is not a module.`);
  const found: Record<string, string> = {};
  const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
  for (const symbol of checker.getExportsOfModule(module)) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const declaration = target.declarations?.[0];
    if (!declaration) throw new Error(`${symbol.name} has no declaration.`);
    const type = checker.getTypeOfSymbolAtLocation(target, declaration);
    let text: string;
    if (ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration)) {
      text = printer.printNode(ts.EmitHint.Unspecified, declaration, declaration.getSourceFile());
    } else if (ts.isClassDeclaration(declaration)) {
      const instance = checker.getDeclaredTypeOfSymbol(target);
      const build = type
        .getConstructSignatures()
        .map((signature) => checker.signatureToString(signature, undefined, flags));
      const own = instance
        .getProperties()
        .filter((p) => p.valueDeclaration?.getSourceFile() === declaration.getSourceFile())
        .map(
          (p) => `${p.name}: ${checker.typeToString(checker.getTypeOfSymbol(p), undefined, flags)}`,
        );
      const bases = (instance as ts.InterfaceType)
        .getBaseTypes?.()
        ?.map((base) => checker.typeToString(base));
      text = `class ${symbol.name} extends ${bases?.join(', ')} { new ${build.join('; ')}; ${own.sort().join('; ')} }`;
    } else {
      const signatures = type.getCallSignatures();
      text = signatures.length
        ? `function ${symbol.name}${signatures.map((s) => checker.signatureToString(s, undefined, flags)).join('; ')}`
        : `const ${symbol.name}: ${checker.typeToString(type, undefined, flags)}`;
    }
    found[symbol.name] = oneLine(text);
  }
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => a.localeCompare(b)));
}
