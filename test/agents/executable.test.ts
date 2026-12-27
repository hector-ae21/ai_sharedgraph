import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fromShim, shimTarget } from '../../src/agents/executable.js';
import { folder } from '../support/sandbox.js';

const HEAD = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
];

const SCRIPT_SHIM = [
  ...HEAD,
  '',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  '',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\sharedgraph\\bin\\sharedgraph.js" %*',
  '',
].join('\r\n');

const EXE_SHIM = [...HEAD, '"%dp0%\\node_modules\\tool\\bin\\tool.exe"   %*', ''].join('\r\n');

function shimIn(content: string, target: string[]): { dir: string; shim: string; file: string } {
  const dir = folder();
  const file = join(dir, ...target);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, '');
  const shim = join(dir, 'command.cmd');
  writeFileSync(shim, content);
  return { dir, shim, file };
}

test('the target of a shim is the file the arguments go to, never node.exe', () => {
  assert.equal(shimTarget(SCRIPT_SHIM), 'node_modules\\sharedgraph\\bin\\sharedgraph.js');
  assert.equal(shimTarget(EXE_SHIM), 'node_modules\\tool\\bin\\tool.exe');
  assert.equal(shimTarget('"%~dp0\\node.exe"  "%~dp0\\cli.mjs" %*'), 'cli.mjs');
  assert.equal(shimTarget('SET "_prog=%dp0%\\node.exe"'), null);
});

test('a script shim runs on this Node with or without a node.exe beside it', () => {
  const { dir, shim, file } = shimIn(SCRIPT_SHIM, [
    'node_modules',
    'sharedgraph',
    'bin',
    'sharedgraph.js',
  ]);
  const expected = { command: process.execPath, prefix: [file] };
  assert.deepEqual(fromShim(shim), expected);
  writeFileSync(join(dir, 'node.exe'), '');
  assert.deepEqual(fromShim(shim), expected);
});

test('a shim of an executable starts it directly, and a missing target is nothing', () => {
  const { shim, file } = shimIn(EXE_SHIM, ['node_modules', 'tool', 'bin', 'tool.exe']);
  assert.deepEqual(fromShim(shim), { command: file, prefix: [] });
  const broken = shimIn(EXE_SHIM, ['other.exe']);
  assert.equal(fromShim(broken.shim), null);
});
