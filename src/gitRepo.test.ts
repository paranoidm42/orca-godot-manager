import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitRepo } from './gitRepo.ts';
import type { Exec } from './mirror.ts';

type Call = { exe: string; args: string[] };

function makeExec(
  handler: (exe: string, args: string[]) => { code: number; stdout: string; stderr: string } | Promise<{ code: number; stdout: string; stderr: string }>,
): Exec & { calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (exe: string, args: string[], _env: NodeJS.ProcessEnv, _timeout?: number) => {
    calls.push({ exe, args });
    return await handler(exe, args);
  }) as Exec & { calls: Call[] };
  fn.calls = calls;
  return fn;
}

function joined(args: string[]): string {
  return args.join(' ');
}

test('local folder gives branch, dirty count, sorted deduped branches, serverTarget empty', async () => {
  const exec = makeExec((exe, args) => {
    assert.equal(exe, 'git');
    assert.equal(args[0], '-C');
    const rest = args.slice(2).join(' ');
    if (rest.startsWith('status ')) {
      return { code: 0, stdout: '## main...origin/main\n M a\n?? b\n', stderr: '' };
    }
    if (rest.startsWith('for-each-ref')) {
      return {
        code: 0,
        stdout:
          'refs/heads/zeta\nrefs/heads/main\nrefs/remotes/origin/HEAD\nrefs/remotes/origin/main\nrefs/remotes/origin/dev\nrefs/heads/main\n',
        stderr: '',
      };
    }
    if (rest.startsWith('worktree ')) {
      return { code: 0, stdout: '', stderr: '' };
    }
    throw new Error('unexpected ' + rest);
  });
  const repo = createGitRepo({
    list: async () => ({ mirrors: [] }),
    exec,
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  const res = await repo.info('/local/repo');
  assert.ok(res);
  assert.equal(res.branch, 'main');
  assert.equal(res.dirty, 2);
  assert.deepEqual(res.branches, ['dev', 'main', 'zeta']);
  assert.equal(res.serverTarget, '');
  assert.equal(res.remote, '');
  assert.deepEqual(res.serverWorktrees, []);
});

test('status failing -> null', async () => {
  const exec = makeExec((_exe, args) => {
    const rest = args.slice(2).join(' ');
    if (rest.startsWith('status ')) {
      return { code: 128, stdout: '', stderr: 'boom' };
    }
    return { code: 0, stdout: '', stderr: '' };
  });
  const repo = createGitRepo({
    list: async () => ({ mirrors: [] }),
    exec,
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  const res = await repo.info('/local/repo');
  assert.equal(res, null);
});

test('switchTo unknown branch refuses without running switch', async () => {
  const exec = makeExec((_exe, args) => {
    const rest = args.slice(2).join(' ');
    if (rest.startsWith('status ')) {
      return { code: 0, stdout: '## main...origin/main\n', stderr: '' };
    }
    if (rest.startsWith('for-each-ref')) {
      return { code: 0, stdout: 'refs/heads/main\n', stderr: '' };
    }
    if (rest.startsWith('worktree ')) {
      return { code: 0, stdout: '', stderr: '' };
    }
    if (rest.startsWith('switch ')) {
      throw new Error('switch should not run');
    }
    throw new Error('unexpected ' + rest);
  });
  const repo = createGitRepo({
    list: async () => ({ mirrors: [] }),
    exec,
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  const res = await repo.switchTo('/local/repo', 'nope');
  assert.equal(res.ok, false);
  assert.equal(exec.calls.some((c) => c.args.join(' ').includes('switch')), false);
});

test('switchTo runs switch without --force and reports success', async () => {
  let switchArgs: string[] | null = null;
  const exec = makeExec((_exe, args) => {
    const rest = args.slice(2).join(' ');
    if (rest.startsWith('status ')) {
      return { code: 0, stdout: '## main...origin/main\n', stderr: '' };
    }
    if (rest.startsWith('for-each-ref')) {
      return { code: 0, stdout: 'refs/heads/main\nrefs/heads/dev\n', stderr: '' };
    }
    if (rest.startsWith('worktree ')) {
      return { code: 0, stdout: '', stderr: '' };
    }
    if (rest.startsWith('switch ')) {
      switchArgs = args.slice(2);
      return { code: 0, stdout: '', stderr: '' };
    }
    throw new Error('unexpected ' + rest);
  });
  const repo = createGitRepo({
    list: async () => ({ mirrors: [] }),
    exec,
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  const res = await repo.switchTo('/local/repo', 'dev');
  assert.equal(res.ok, true);
  assert.ok(switchArgs);
  assert.deepEqual(switchArgs, ['switch', 'dev']);
  assert.equal((switchArgs as unknown as string[]).includes('--force'), false);
});

test('switch failure returns git stderr', async () => {
  const exec = makeExec((_exe, args) => {
    const rest = args.slice(2).join(' ');
    if (rest.startsWith('status ')) {
      return { code: 0, stdout: '## main...origin/main\n', stderr: '' };
    }
    if (rest.startsWith('for-each-ref')) {
      return { code: 0, stdout: 'refs/heads/main\nrefs/heads/dev\n', stderr: '' };
    }
    if (rest.startsWith('worktree ')) {
      return { code: 0, stdout: '', stderr: '' };
    }
    if (rest.startsWith('switch ')) {
      return { code: 1, stdout: '', stderr: 'error: pathspec did not match\nsecond line\n' };
    }
    throw new Error('unexpected ' + rest);
  });
  const repo = createGitRepo({
    list: async () => ({ mirrors: [] }),
    exec,
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  const res = await repo.switchTo('/local/repo', 'dev');
  assert.equal(res.ok, false);
  assert.ok(res.message.includes('pathspec did not match'));
});

test('mirror: posix command and serverWorktrees with current flag', async () => {
  const exec = makeExec((exe, args) => {
    assert.equal(exe, 'ssh');
    const cmd = args[args.length - 1];
    if (cmd.startsWith("git -C '/srv/m' status ")) {
      return { code: 0, stdout: '## main...origin/main\n', stderr: '' };
    }
    if (cmd.startsWith("git -C '/srv/m' for-each-ref ")) {
      return { code: 0, stdout: 'refs/heads/main\nrefs/heads/dev\n', stderr: '' };
    }
    if (cmd.startsWith("git -C '/srv/m' worktree ")) {
      return {
        code: 0,
        stdout:
          'worktree /srv/m\nbranch refs/heads/main\n\nworktree /srv/m-dev\nbranch refs/heads/dev\n\n',
        stderr: '',
      };
    }
    throw new Error('unexpected cmd ' + cmd);
  });
  const repo = createGitRepo({
    list: async () => ({ mirrors: [{ localPath: '/home/u/m', remotePath: '/srv/m', target: 'host' }] as any }),
    exec,
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  const res = await repo.info('/home/u/m');
  assert.ok(res);
  assert.equal(res.branch, 'main');
  assert.equal(res.serverTarget, 'host');
  assert.equal(res.remote, 'host');
  assert.deepEqual(res.serverWorktrees, [
    { path: '/srv/m', branch: 'main', current: true },
    { path: '/srv/m-dev', branch: 'dev', current: false },
  ]);
  const cmds = exec.calls.map((c) => c.args[c.args.length - 1]);
  assert.ok(cmds.every((c) => c.startsWith('git -C ')));
});

test('mirror: posix switch failing with code 1 whose powershell retry also fails keeps original git error', async () => {
  let stage = 0;
  const exec = makeExec((exe, args) => {
    assert.equal(exe, 'ssh');
    const cmd = args[args.length - 1];
    if (stage === 0 || (!cmd.includes(' switch ') && !cmd.startsWith('powershell '))) {
      if (cmd.startsWith("git -C '/srv/m' status ")) {
        return { code: 0, stdout: '## main...origin/main\n', stderr: '' };
      }
      if (cmd.startsWith("git -C '/srv/m' for-each-ref ")) {
        return { code: 0, stdout: 'refs/heads/main\nrefs/heads/dev\n', stderr: '' };
      }
      if (cmd.startsWith("git -C '/srv/m' worktree ")) {
        return { code: 0, stdout: 'worktree /srv/m\nbranch refs/heads/main\n\n', stderr: '' };
      }
      throw new Error('unexpected cmd ' + cmd);
    }
    if (cmd.startsWith("git -C '/srv/m' switch ")) {
      return { code: 1, stdout: '', stderr: 'original git error\n' };
    }
    if (cmd.startsWith('powershell ')) {
      return { code: 1, stdout: '', stderr: 'powershell retry error\n' };
    }
    throw new Error('unexpected cmd ' + cmd);
  });
  const repo = createGitRepo({
    list: async () => ({ mirrors: [{ localPath: '/home/u/m', remotePath: '/srv/m', target: 'host' }] as any }),
    exec,
    env: {},
    platform: 'linux',
    now: () => 0,
  });
  await repo.info('/home/u/m');
  stage = 1;
  const res = await repo.switchTo('/home/u/m', 'dev');
  assert.equal(res.ok, false);
  assert.ok(res.message.includes('original git error'));
  assert.equal(res.message.includes('powershell retry error'), false);
});
