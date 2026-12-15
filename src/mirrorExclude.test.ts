import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMirrors, DEFAULT_IGNORES, type Exec } from './mirror.ts';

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
  const home = mkdtempSync(path.join(tmpdir(), 'mirror-exclude-test-'));
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

const baseDeps = (exec: Exec, home: string) => ({
  env: {},
  home,
  exec,
  mutagenPath: '/x/mutagen',
  platform: 'linux' as const,
});

function ignoreArgs(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--ignore') out.push(args[i + 1]);
  }
  return out;
}

test('add with exclude passes each pattern once after the default ignores', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const { exec, calls } = fakeExec((file, args) => {
      if (file === 'ssh') return { code: 0 };
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: '' };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.add({ target: 'user@host', remotePath: '~/games/demo', localPath: local, exclude: '*.psd, assets/raw/\n*.psd' });
    assert.equal(r.ok, true);
    const create = calls.find((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'create');
    assert.ok(create);
    const ignores = ignoreArgs(create![1]);
    assert.deepEqual(ignores, [...DEFAULT_IGNORES, '*.psd', 'assets/raw/']);
  } finally {
    cleanup();
  }
});

test('add with a ! exclude fails without running any exec', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const { exec, calls } = fakeExec(() => ({ code: 0 }));
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.add({ target: 'user@host', remotePath: '~/games/demo', localPath: local, exclude: '!x' });
    assert.equal(r.ok, false);
    assert.equal(calls.length, 0);
  } finally {
    cleanup();
  }
});

test('list maps ignore.paths to excludes without the default ignores', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const stdout = JSON.stringify([
      {
        name: 'gb-one',
        status: 'watching',
        alpha: { user: 'user', host: 'host', path: '~/games/demo', connected: true },
        beta: { path: local, connected: true },
        ignore: { paths: [...DEFAULT_IGNORES, '*.psd', 'assets/raw/'] },
      },
    ]);
    const { exec } = fakeExec((file, args) => {
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.list();
    assert.equal(r.mirrors.length, 1);
    assert.deepEqual(r.mirrors[0].excludes, ['*.psd', 'assets/raw/']);
  } finally {
    cleanup();
  }
});

function oneWaySession(localPath: string) {
  return {
    name: 'gb-demo-abc123',
    status: 'watching',
    alpha: { user: 'user', host: 'host', path: '~/games/demo', connected: true },
    beta: { path: localPath, connected: true },
    ignore: { paths: [...DEFAULT_IGNORES] },
  };
}

test('exclude on a one-way session creates paused then terminates old then resumes new', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    let createdName = '';
    const { exec, calls } = fakeExec((file, args) => {
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: JSON.stringify([oneWaySession(local)]) };
      if (args[0] === 'sync' && args[1] === 'create') {
        createdName = args[args.indexOf('--name') + 1];
        return { code: 0 };
      }
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.exclude({ name: 'gb-demo-abc123', exclude: '*.psd' });
    assert.equal(r.ok, true);
    const ops = calls
      .filter((c) => c[1][0] === 'sync' && ['create', 'terminate', 'resume'].includes(c[1][1]))
      .map((c) => c[1][1]);
    assert.deepEqual(ops, ['create', 'terminate', 'resume']);
    const create = calls.find((c) => c[1][0] === 'sync' && c[1][1] === 'create')!;
    assert.ok(create[1].includes('--paused'));
    const nameArg = create[1][create[1].indexOf('--name') + 1];
    assert.notEqual(nameArg, 'gb-demo-abc123');
    const term = calls.find((c) => c[1][0] === 'sync' && c[1][1] === 'terminate')!;
    assert.equal(term[1][2], 'gb-demo-abc123');
    const resume = calls.find((c) => c[1][0] === 'sync' && c[1][1] === 'resume')!;
    assert.equal(resume[1][2], createdName);
  } finally {
    cleanup();
  }
});

test('exclude when create fails does not terminate', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const { exec, calls } = fakeExec((file, args) => {
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: JSON.stringify([oneWaySession(local)]) };
      if (args[0] === 'sync' && args[1] === 'create') return { code: 1, stderr: 'boom' };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.exclude({ name: 'gb-demo-abc123', exclude: '*.psd' });
    assert.equal(r.ok, false);
    const term = calls.find((c) => c[1][0] === 'sync' && c[1][1] === 'terminate');
    assert.equal(term, undefined);
  } finally {
    cleanup();
  }
});

test('exclude with the same patterns returns Nothing changed and does not create', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const session = {
      ...oneWaySession(local),
      ignore: { paths: [...DEFAULT_IGNORES, '*.psd'] },
    };
    const { exec, calls } = fakeExec((file, args) => {
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: JSON.stringify([session]) };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.exclude({ name: 'gb-demo-abc123', exclude: '*.psd' });
    assert.equal(r.ok, true);
    assert.equal(r.message, 'Nothing changed.');
    const create = calls.find((c) => c[1][0] === 'sync' && c[1][1] === 'create');
    assert.equal(create, undefined);
  } finally {
    cleanup();
  }
});
