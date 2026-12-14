import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMirrorGit } from './mirrorGit.ts';

test('folder outside every mirror returns null and does not exec', async () => {
  let calls = 0;
  const git = createMirrorGit({
    list: async () => ({ mirrors: [{ localPath: '/home/u/m', remotePath: '/srv/m', target: 'host' }] as any }),
    exec: async () => {
      calls++;
      return { code: 0, stdout: '', stderr: '' };
    },
    env: {},
    platform: 'linux',
  });
  const res = await git('/home/u/other');
  assert.equal(res, null);
  assert.equal(calls, 0);
});

test('posix server parses branch and uncommitted, second call cached', async () => {
  let calls = 0;
  const git = createMirrorGit({
    list: async () => ({ mirrors: [{ localPath: '/home/u/m', remotePath: '/srv/m', target: 'host' }] as any }),
    exec: async (exe, args) => {
      calls++;
      assert.equal(exe, 'ssh');
      assert.ok(args[args.length - 1].startsWith("git -C '/srv/m' status --porcelain --branch"));
      return { code: 0, stdout: '## main...origin/main\n M a\n?? b\n', stderr: '' };
    },
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  const res = await git('/home/u/m');
  assert.deepEqual(res, { branch: 'main', remote: 'host · 2 uncommitted' });
  assert.equal(calls, 1);
  const res2 = await git('/home/u/m');
  assert.deepEqual(res2, { branch: 'main', remote: 'host · 2 uncommitted' });
  assert.equal(calls, 1);
});

test('C:/x remote path uses powershell command', async () => {
  let command = '';
  const git = createMirrorGit({
    list: async () => ({ mirrors: [{ localPath: '/home/u/m', remotePath: 'C:/x', target: 'host' }] as any }),
    exec: async (_exe, args) => {
      command = args[args.length - 1];
      return { code: 0, stdout: '## main...origin/main\n', stderr: '' };
    },
    env: {},
    platform: 'linux',
  });
  const res = await git('/home/u/m');
  assert.ok(command.startsWith('powershell '));
  assert.deepEqual(res, { branch: 'main', remote: 'host · clean' });
});

test('exec failure returns null', async () => {
  const git = createMirrorGit({
    list: async () => ({ mirrors: [{ localPath: '/home/u/m', remotePath: '/srv/m', target: 'host' }] as any }),
    exec: async () => {
      throw new Error('boom');
    },
    env: {},
    platform: 'linux',
  });
  const res = await git('/home/u/m');
  assert.equal(res, null);
});
