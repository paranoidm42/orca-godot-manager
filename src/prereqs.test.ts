import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrereqs } from './prereqs.ts';

interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

interface ExecCall {
  file: string;
  args: string[];
}

interface FakeExec {
  (file: string, args: string[], env: NodeJS.ProcessEnv, timeout?: number): Promise<ExecResult>;
  calls: ExecCall[];
}

function makeExec(
  handler: (file: string, args: string[]) => ExecResult | Promise<ExecResult>,
): FakeExec {
  const calls: ExecCall[] = [];
  const fn = (async (file: string, args: string[]): Promise<ExecResult> => {
    calls.push({ file, args });
    return handler(file, args);
  }) as unknown as FakeExec;
  fn.calls = calls;
  return fn;
}

test('status on win32 reports installed tools correctly', async () => {
  const exec = makeExec((file, args) => {
    if (file === 'git' && args[0] === '--version') {
      return { code: 0, stdout: 'git version 2.50.0', stderr: '' };
    }
    if (file === 'ssh' && args[0] === '-V') {
      return { code: 0, stdout: '', stderr: 'OpenSSH_9.5' };
    }
    if (file === 'mutagen') {
      return { code: -1, stdout: '', stderr: '' };
    }
    if (file === 'mutagen.exe') {
      return { code: -1, stdout: '', stderr: '' };
    }
    return { code: -1, stdout: '', stderr: '' };
  });

  const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({
    adb: { path: 'A' },
  });

  const exists = (_p: string): boolean => false;

  const prereqs = createPrereqs({
    env: {},
    home: '/h',
    platform: 'win32',
    exec,
    detect,
    exists,
  });

  const status = await prereqs.status();
  assert.equal(status.platform, 'win32');

  const byId = new Map(status.items.map((it) => [it.id, it]));

  const git = byId.get('git');
  assert.ok(git);
  assert.equal(git.installed, true);
  assert.ok(git.detail.includes('git version 2.50.0'));

  const ssh = byId.get('ssh');
  assert.ok(ssh);
  assert.equal(ssh.installed, true);
  assert.equal(ssh.canInstall, false);

  const adb = byId.get('adb');
  assert.ok(adb);
  assert.equal(adb.installed, true);
  assert.equal(adb.detail, 'A');
  assert.equal(adb.canInstall, true);

  const scrcpy = byId.get('scrcpy');
  assert.ok(scrcpy);
  assert.equal(scrcpy.installed, false);
  assert.equal(scrcpy.canInstall, true);

  const godot = byId.get('godot');
  assert.ok(godot);
  assert.equal(godot.installed, false);
  assert.equal(godot.canInstall, true);

  const mutagen = byId.get('mutagen');
  assert.ok(mutagen);
  assert.equal(mutagen.installed, false);
  assert.equal(mutagen.canInstall, true);
});

test('status on linux marks all canInstall false and gives hint for missing tool', async () => {
  const exec = makeExec(() => ({ code: -1, stdout: '', stderr: '' }));
  const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({});
  const exists = (_p: string): boolean => false;

  const prereqs = createPrereqs({
    env: {},
    home: '/h',
    platform: 'linux',
    exec,
    detect,
    exists,
  });

  const status = await prereqs.status();
  assert.equal(status.platform, 'linux');
  for (const it of status.items) {
    assert.equal(it.canInstall, false);
  }

  const scrcpy = status.items.find((it) => it.id === 'scrcpy');
  assert.ok(scrcpy);
  assert.equal(scrcpy.installed, false);
  assert.ok(scrcpy.hint.length > 0);
});

test('install scrcpy on win32 runs winget with correct args and succeeds', async () => {
  const exec = makeExec((file, args) => {
    if (file === 'winget' && args.includes('Genymobile.scrcpy')) {
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: -1, stdout: '', stderr: '' };
  });
  const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({});
  const exists = (_p: string): boolean => false;

  const prereqs = createPrereqs({
    env: {},
    home: '/h',
    platform: 'win32',
    exec,
    detect,
    exists,
  });

  const res = await prereqs.install('scrcpy');
  assert.equal(res.ok, true);

  const wingetCall = exec.calls.find((c) => c.file === 'winget');
  assert.ok(wingetCall);
  assert.equal(wingetCall.file, 'winget');
  assert.ok(wingetCall.args.includes('Genymobile.scrcpy'));
  assert.ok(wingetCall.args.includes('--silent'));
});

test('install scrcpy winget edge cases', async () => {
  // no available upgrade => ok
  {
    const exec = makeExec((file, args) => {
      if (file === 'winget' && args.includes('Genymobile.scrcpy')) {
        return { code: 1, stdout: 'No available upgrade found', stderr: '' };
      }
      return { code: -1, stdout: '', stderr: '' };
    });
    const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({});
    const prereqs = createPrereqs({
      env: {},
      home: '/h',
      platform: 'win32',
      exec,
      detect,
      exists: () => false,
    });
    const res = await prereqs.install('scrcpy');
    assert.equal(res.ok, true);
  }

  // stderr boom => ok false, message includes boom
  {
    const exec = makeExec((file, args) => {
      if (file === 'winget' && args.includes('Genymobile.scrcpy')) {
        return { code: 1, stdout: '', stderr: 'boom' };
      }
      return { code: -1, stdout: '', stderr: '' };
    });
    const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({});
    const prereqs = createPrereqs({
      env: {},
      home: '/h',
      platform: 'win32',
      exec,
      detect,
      exists: () => false,
    });
    const res = await prereqs.install('scrcpy');
    assert.equal(res.ok, false);
    assert.ok(res.message.includes('boom'));
  }

  // code -1 empty => winget not found
  {
    const exec = makeExec((file, args) => {
      if (file === 'winget' && args.includes('Genymobile.scrcpy')) {
        return { code: -1, stdout: '', stderr: '' };
      }
      return { code: -1, stdout: '', stderr: '' };
    });
    const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({});
    const prereqs = createPrereqs({
      env: {},
      home: '/h',
      platform: 'win32',
      exec,
      detect,
      exists: () => false,
    });
    const res = await prereqs.install('scrcpy');
    assert.equal(res.ok, false);
    assert.ok(res.message.toLowerCase().includes('winget was not found'));
  }
});

test('install adb when detected returns Already installed and no winget', async () => {
  const exec = makeExec(() => ({ code: -1, stdout: '', stderr: '' }));
  const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({
    adb: { path: 'A' },
  });
  const prereqs = createPrereqs({
    env: {},
    home: '/h',
    platform: 'win32',
    exec,
    detect,
    exists: () => false,
  });
  const res = await prereqs.install('adb');
  assert.equal(res.ok, true);
  assert.equal(res.message, 'Already installed');
  const wingetCall = exec.calls.find((c) => c.file === 'winget');
  assert.equal(wingetCall, undefined);
});

test('install bogus returns Unknown tool; install ssh win32 returns false with hint', async () => {
  const exec = makeExec(() => ({ code: -1, stdout: '', stderr: '' }));
  const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({});
  const prereqs = createPrereqs({
    env: {},
    home: '/h',
    platform: 'win32',
    exec,
    detect,
    exists: () => false,
  });

  const bogus = await prereqs.install('bogus');
  assert.equal(bogus.ok, false);
  assert.equal(bogus.message, 'Unknown tool');

  const ssh = await prereqs.install('ssh');
  assert.equal(ssh.ok, false);
  assert.ok(ssh.message.length > 0);
});

test('install mutagen on win32 downloads and extracts into temp home', async () => {
  const home = mkdtempSync(join(tmpdir(), 'prereqs-test-'));
  try {
    const exec = makeExec((file, args) => {
      if (file === 'curl.exe') {
        return { code: 0, stdout: '', stderr: '' };
      }
      if (file === 'tar') {
        const cIndex = args.indexOf('-C');
        const targetDir = cIndex >= 0 ? args[cIndex + 1] : '';
        if (targetDir) {
          mkdirSync(targetDir, { recursive: true });
          writeFileSync(join(targetDir, 'mutagen.exe'), '');
          writeFileSync(join(targetDir, 'mutagen-agents.tar.gz'), '');
        }
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: -1, stdout: '', stderr: '' };
    });
    const detect = async (): Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>> => ({});

    const prereqs = createPrereqs({
      env: {},
      home,
      platform: 'win32',
      exec,
      detect,
      exists: existsSync,
    });

    const res = await prereqs.install('mutagen');
    assert.equal(res.ok, true);

    const curlCall = exec.calls.find((c) => c.file === 'curl.exe');
    assert.ok(curlCall);
    const joined = curlCall.args.join(' ');
    assert.ok(joined.includes('v0.18.1'));
    assert.ok(joined.includes('mutagen_windows_amd64_v0.18.1.zip'));
    assert.ok(joined.includes('https://github.com/mutagen-io/mutagen/releases/download/'));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
