import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMirrors, type Exec } from './mirror.ts';
import { windowsProjectCheck } from './mirrorWindows.ts';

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
  const home = mkdtempSync(path.join(tmpdir(), 'mirror-test-'));
  return { home, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

const baseDeps = (exec: Exec, home: string, mutagenPath: string | null = '/x/mutagen') => ({
  env: {},
  home,
  exec,
  mutagenPath,
  platform: 'linux' as const,
});

const sessionJson = JSON.stringify([
  {
    name: 'gb-demo-abc123',
    status: 'watching',
    paused: false,
    conflicts: [{ root: 'a.txt' }, { root: 'b.txt' }],
    alpha: { path: '/home/u/GodotMirrors/demo', connected: true },
    beta: { user: 'user', host: 'host', path: '~/games/demo', connected: true },
  },
]);

test('not installed runs nothing', async () => {
  const { home, cleanup } = makeHome();
  try {
    const { exec, calls } = fakeExec(() => ({ code: 0 }));
    const m = createMirrors(baseDeps(exec, home, null));
    const r = await m.list();
    assert.equal(r.installed, false);
    assert.deepEqual(r.mirrors, []);
    assert.equal(calls.length, 0);
  } finally {
    cleanup();
  }
});

test('list maps a session', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    mkdirSync(local, { recursive: true });
    writeFileSync(path.join(local, 'project.godot'), '');
    const stdout = JSON.stringify([
      {
        name: 'gb-demo-abc123',
        status: 'watching',
        paused: false,
        conflicts: [{ root: 'a.txt' }, { root: 'b.txt' }],
        alpha: { path: local, connected: true },
        beta: { user: 'user', host: 'host', path: '~/games/demo', connected: true },
      },
    ]);
    const { exec } = fakeExec((file, args) => {
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.list();
    assert.equal(r.installed, true);
    assert.equal(r.mirrors.length, 1);
    const s = r.mirrors[0];
    assert.equal(s.target, 'user@host');
    assert.equal(s.remotePath, '~/games/demo');
    assert.equal(s.localPath, local);
    assert.equal(s.conflicts, 2);
    assert.deepEqual(s.conflictPaths, ['a.txt', 'b.txt']);
    assert.equal(s.ready, true);
  } finally {
    cleanup();
  }
});

test('failing list returns message', async () => {
  const { home, cleanup } = makeHome();
  try {
    const { exec } = fakeExec((file, args) => {
      if (args[0] === 'sync' && args[1] === 'list') return { code: 1, stderr: 'boom\nlist failed' };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.list();
    assert.equal(r.installed, true);
    assert.equal(r.message, 'list failed');
    assert.deepEqual(r.mirrors, []);
  } finally {
    cleanup();
  }
});

test('add rejects bad inputs without exec', async () => {
  const { home, cleanup } = makeHome();
  try {
    const { exec, calls } = fakeExec(() => ({ code: 0 }));
    const m = createMirrors(baseDeps(exec, home));
    assert.equal((await m.add({ target: '-bad', remotePath: '~/games/demo' })).ok, false);
    assert.equal((await m.add({ target: 'user@host', remotePath: 'games/demo' })).ok, false);
    const nonEmpty = path.join(home, 'full');
    mkdirSync(nonEmpty, { recursive: true });
    writeFileSync(path.join(nonEmpty, 'x'), '');
    assert.equal((await m.add({ target: 'user@host', remotePath: '~/games/demo', localPath: nonEmpty })).ok, false);
    assert.equal(calls.length, 0);
  } finally {
    cleanup();
  }
});

test('add reports missing project.godot', async () => {
  const { home, cleanup } = makeHome();
  try {
    const { exec, calls } = fakeExec((file) => {
      if (file === 'ssh') return { code: 1 };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const local = path.join(home, 'GodotMirrors', 'demo');
    const r = await m.add({ target: 'user@host', remotePath: '~/games/demo', localPath: local, mode: 'two-way' });
    assert.equal(r.ok, false);
    assert.match(r.message, /No project\.godot/);
    assert.equal(calls.some((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'create'), false);
    assert.equal(calls.filter((c) => c[0] === 'ssh').length, 2);
  } finally {
    cleanup();
  }
});

test('add windows server uses powershell check', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    let sshCalls = 0;
    const { exec, calls } = fakeExec((file, args) => {
      if (file === 'ssh') {
        sshCalls++;
        if (sshCalls === 1) return { code: 1 };
        if (args[args.length - 1].startsWith('powershell -NoProfile -NonInteractive -EncodedCommand ')) {
          return { code: 0, stdout: 'gb-present' };
        }
        if (args[args.length - 1].startsWith('powershell ')) return { code: 0 };
        return { code: 1 };
      }
      if (file === '/x/mutagen' && args[0] === 'version') return { code: 0, stdout: '0.18.1\n' };
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: '' };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.add({ target: 'user@host', remotePath: 'C:\\Users\\me\\demo', localPath: local, mode: 'two-way' });
    assert.equal(r.ok, true);
    const create = calls.find((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'create');
    assert.ok(create);
    assert.equal(create![1][create![1].length - 1], 'user@host:C:/Users/me/demo');
    assert.equal(calls.some((c) => c[0] === 'scp'), false);
  } finally {
    cleanup();
  }
});

test('add windows server installs missing agent then syncs', async () => {
  const { home, cleanup } = makeHome();
  const tmp = mkdtempSync(path.join(tmpdir(), 'mutagen-dir-'));
  try {
    const mutagen = path.join(tmp, 'mutagen');
    writeFileSync(mutagen, '');
    writeFileSync(path.join(tmp, 'mutagen-agents.tar.gz'), '');
    const local = path.join(home, 'GodotMirrors', 'demo');
    let sshCalls = 0;
    const { exec, calls } = fakeExec((file, args) => {
      if (file === 'ssh') {
        sshCalls++;
        if (sshCalls === 1) return { code: 1 };
        if (args[args.length - 1].startsWith('powershell -NoProfile -NonInteractive -EncodedCommand ')) {
          return { code: 0, stdout: 'gb-missing' };
        }
        return { code: 0 };
      }
      if (file === 'tar') return { code: 0 };
      if (file === 'scp') return { code: 0 };
      if (file === mutagen && args[0] === 'version') return { code: 0, stdout: '0.18.1\n' };
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout: '' };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home, mutagen));
    const r = await m.add({ target: 'user@host', remotePath: 'C:\\Users\\me\\demo', localPath: local, mode: 'two-way' });
    assert.equal(r.ok, true);
    const scp = calls.find((c) => c[0] === 'scp');
    assert.ok(scp);
    assert.equal(
      scp![1][scp![1].length - 1],
      'user@host:.mutagen/agents/0.18.1/mutagen-agent.exe',
    );
    const create = calls.find((c) => c[0] === mutagen && c[1][0] === 'sync' && c[1][1] === 'create');
    assert.ok(create);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    cleanup();
  }
});

test('windowsProjectCheck quotes and encodes path', async () => {
  const { exec, calls } = fakeExec(() => ({ code: 0 }));
  const m = createMirrors(baseDeps(exec, '/tmp'));
  (m as any).windowsProjectCheck ??= windowsProjectCheck;
  const cmd = windowsProjectCheck("~/a b/it's");
  assert.ok(cmd.startsWith('powershell '));
  const b64 = cmd.trim().split(' ').pop()!;
  const decoded = Buffer.from(b64, 'base64').toString('utf16le');
  assert.ok(decoded.includes(`'~/a b/it''s'`));
  assert.ok(decoded.includes('USERPROFILE'));
  void calls;
});

test('add success calls sync create', async () => {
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
    assert.equal(r.localPath, local);
    const create = calls.find((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'create');
    assert.ok(create);
    const args = create![1];
    assert.ok(args.includes('two-way-safe'));
    assert.ok(args.includes('.godot/'));
    const li = args.indexOf(local);
    assert.equal(args[li + 1], 'user@host:~/games/demo');
    const ssh = calls.find((c) => c[0] === 'ssh');
    assert.ok(ssh);
    const cmd = ssh![1][ssh![1].length - 1];
    assert.ok(cmd.includes(`"$HOME"/'games/demo'/project.godot`));
  } finally {
    cleanup();
  }
});

test('add refuses already mirrored local folder', async () => {
  const { home, cleanup } = makeHome();
  try {
    const local = path.join(home, 'GodotMirrors', 'demo');
    const stdout = JSON.stringify([
      {
        name: 'gb-demo-abc123',
        status: 'watching',
        alpha: { path: local, connected: true },
        beta: { user: 'user', host: 'host', path: '~/games/demo', connected: true },
      },
    ]);
    const { exec, calls } = fakeExec((file, args) => {
      if (file === 'ssh') return { code: 0 };
      if (args[0] === 'sync' && args[1] === 'list') return { code: 0, stdout };
      return { code: 0 };
    });
    const m = createMirrors(baseDeps(exec, home));
    const r = await m.add({ target: 'user@host', remotePath: '~/games/demo', localPath: local, mode: 'two-way' });
    assert.equal(r.ok, false);
    assert.match(r.message, /already mirrored/);
    assert.equal(calls.some((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'create'), false);
  } finally {
    cleanup();
  }
});

test('remove validates name and calls terminate', async () => {
  const { home, cleanup } = makeHome();
  try {
    const { exec, calls } = fakeExec(() => ({ code: 0 }));
    const m = createMirrors(baseDeps(exec, home));
    const bad = await m.remove('../etc');
    assert.equal(bad.ok, false);
    assert.equal(calls.length, 0);
    const good = await m.remove('gb-demo-abc123');
    assert.equal(good.ok, true);
    const term = calls.find((c) => c[0] === '/x/mutagen' && c[1][0] === 'sync' && c[1][1] === 'terminate');
    assert.ok(term);
    assert.equal(term![1][2], 'gb-demo-abc123');
  } finally {
    cleanup();
  }
});
