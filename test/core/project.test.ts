import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentProject, parseRemote, withoutCredentials } from '../../src/core/project.js';
import { folder, gitIn, project } from '../support/sandbox.js';
import { untouched } from '../support/untouched.js';

const APP = { host: 'github.com', owner: 'Acme', name: 'App', key: 'github.com/acme/app' };

test('every form of a remote gives the same identity', () => {
  for (const url of [
    'https://github.com/Acme/App.git',
    'https://github.com/Acme/App',
    'https://GitHub.com:443/Acme/App/',
    'http://github.com/Acme/App.git',
    'git@github.com:Acme/App.git',
    'github.com:Acme/App',
    'ssh://git@github.com/Acme/App.git',
    'ssh://git@github.com:2222/Acme/App.git',
    'git+ssh://git@github.com/Acme/App.git',
    'git://github.com/Acme/App.git',
  ]) {
    assert.deepEqual(parseRemote(url), APP, url);
  }
});

test('a web port that is not the default is part of the host', () => {
  const id = parseRemote('https://git.example.com:8443/team/app.git');
  assert.equal(id.host, 'git.example.com:8443');
  assert.equal(id.key, 'git.example.com~3a8443/team/app');
});

test('nested groups stay in the owner', () => {
  const id = parseRemote('git@gitlab.com:Group/sub/deeper/app.git');
  assert.equal(id.owner, 'Group/sub/deeper');
  assert.equal(id.name, 'app');
  assert.equal(id.key, 'gitlab.com/group/sub/deeper/app');
});

test('credentials never reach the identity or the message', () => {
  const id = parseRemote('https://user:s3cret@github.com/acme/app.git?token=s3cret');
  assert.ok(!JSON.stringify(id).includes('s3cret'));
  assert.throws(
    () => parseRemote('https://user:s3cret@github.com/only-one'),
    (error: Error) => !error.message.includes('s3cret'),
  );
});

test('names that Windows refuses are escaped in the key', () => {
  assert.equal(parseRemote('https://h.example/con/nul.txt').key, 'h.example/~63on/~6eul.txt');
  assert.equal(
    parseRemote('https://h.example/a./b c'.replace(' ', '%20')).key,
    'h.example/a~2e/b~2520c',
  );
});

test('hostile and local remotes are refused', () => {
  for (const url of [
    '',
    'https://github.com/',
    'https://github.com/acme',
    'https://github.com/acme/../../etc',
    'https://github.com/acme/./app',
    'https://github.com/acme//app',
    'git@github.com:../app',
    'ssh://-oProxyCommand=x/acme/app',
    '-oProxyCommand=x:acme/app',
    'ext::sh -c id',
    'file:///srv/git/acme/app.git',
    '/srv/git/acme/app.git',
    'C:\\repos\\acme\\app',
    'C:/repos/acme/app',
    '../acme/app',
    'https://github.com/acme/app\nrm',
    'https://bad host/acme/app',
    `https://github.com/acme/${'a'.repeat(3000)}`,
  ]) {
    assert.throws(() => parseRemote(url), { code: 'project.unknown' }, url);
  }
});

test('the current project is read without writing to it', async () => {
  const root = project('git@github.com:Acme/App.git');
  const found = await untouched(root, () => currentProject(`${root}/src`));
  assert.deepEqual(found?.id, APP);
  assert.equal(found?.branch, 'main');
  assert.equal(found?.remote, 'git@github.com:Acme/App.git');
  assert.equal(found?.head, gitIn(root, 'rev-parse', 'HEAD'));
});

test('the remote of a project carries no credentials', async () => {
  const web = project('https://user:s3cret@github.com/acme/app.git?t=s3cret');
  assert.equal((await currentProject(web))?.remote, 'https://github.com/acme/app.git');
  assert.equal(
    withoutCredentials('ssh://git:s3cret@github.com/acme/app'),
    'ssh://git@github.com/acme/app',
  );
});

test('a detached head has no branch', async () => {
  const root = project();
  gitIn(root, 'checkout', '--quiet', '--detach');
  assert.equal((await currentProject(root))?.branch, null);
});

test('folders that are not a project give null', async () => {
  const empty = folder();
  assert.equal(await currentProject(empty), null);
  assert.equal(await currentProject(`${empty}/absent`), null);
  gitIn(empty, 'init', '--quiet');
  assert.equal(await currentProject(empty), null);
  assert.equal(await currentProject(project('/srv/git/app.git')), null);
});
