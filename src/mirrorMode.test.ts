import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMirrors, type Exec } from './mirror.ts';

type Call = [file: string, args: string[], timeoutMs: number, detached: boolean];

function fakeExec(handler: (file: string, args: string[]) => { code: number; stdout?: string; stderr?: string }) {
  const calls: Call[] = [];
  const exec: Exec = async (file, args, _env, timeoutMs, detached) => {
    calls.push([file, args, timeoutMs, !!detached]);
    const r = handler(file, args);
    return { code: r.code, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  };
  return { exec, calls };
}

function makeHome() {
  const home = mkdtempSync(path.join(tmpdir(), 'mirror-mode-test-'));
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

const baseDeps = (exec: Exec, home: string) => ({
  env: {},
  home,
  exec,
  mutagenPath: '/x/mutagen',
  platform: 'linux' as const,
});

test('add without mode uses one-way-replica with remote then local', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const { exec, calls } = fakeExec((file, args) => {
      if (file === 'ssh') return { code: 0 };
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: '' };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.add({ target: 'user@host', remotePath: '~/games/demo', localPath: local });
    assert.equal(r.ok, true);
    const create = calls.find((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'create');
    assert.ok(create);
    const args = create![1];
    const mi = args.indexOf('--sync-mode');
    assert.equal(args[mi + 1], 'one-way-replica');
    assert.equal(args[args.length - 2], 'user@host:~/games/demo');
    assert.equal(args[args.length - 1], local);
  } finally {
    cleanup();
  }
});

test('add with two-way mode uses two-way-safe with local then remote', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const { exec, calls } = fakeExec((file, args) => {
      if (file === 'ssh') return { code: 0 };
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: '' };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.add({ target: 'user@host', remotePath: '~/games/demo', localPath: local, mode: 'two-way' });
    assert.equal(r.ok, true);
    const create = calls.find((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'create');
    assert.ok(create);
    const args = create![1];
    const mi = args.indexOf('--sync-mode');
    assert.equal(args[mi + 1], 'two-way-safe');
    assert.equal(args[args.length - 2], local);
    assert.equal(args[args.length - 1], 'user@host:~/games/demo');
  } finally {
    cleanup();
  }
});

test('list reports mode and paths for one-way and two-way sessions', async () => {
  const { home, cleanup } = makeHome();
  try {
    const localOne = path.join(home, 'GodotMirrors', 'demo');
    const localTwo = path.join(home, 'GodotMirrors', 'demo2');
    const stdout = JSON.stringify([
      {
        name: 'gb-one',
        status: 'watching',
        alpha: { user: 'user', host: 'host', path: '~/games/demo', connected: true },
        beta: { path: localOne, connected: true },
        configuration: { syncMode: 'one-way-replica' },
      },
      {
        name: 'gb-two',
        status: 'watching',
        alpha: { path: localTwo, connected: true },
        beta: { user: 'user', host: 'host', path: '~/games/demo2', connected: true },
        configuration: { syncMode: 'two-way-safe' },
      },
    ]);
    const { exec } = fakeExec((file, args) => {
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.list();
    assert.equal(r.installed, true);
    assert.equal(r.mirrors.length, 2);
    const one = r.mirrors[0];
    assert.equal(one.oneWay, true);
    assert.equal(one.target, 'user@host');
    assert.equal(one.remotePath, '~/games/demo');
    assert.equal(one.localPath, localOne);
    const two = r.mirrors[1];
    assert.equal(two.oneWay, false);
    assert.equal(two.target, 'user@host');
    assert.equal(two.remotePath, '~/games/demo2');
    assert.equal(two.localPath, localTwo);
  } finally {
    cleanup();
  }
});
