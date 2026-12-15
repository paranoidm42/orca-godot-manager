import { relative, isAbsolute } from 'node:path';
import type { Exec, MirrorInfo } from './mirror.ts';

export type GitInfo = {
  branch: string;
  branches: string[];
  dirty: number;
  remote: string;
  serverTarget: string;
  readOnly: boolean;
  serverWorktrees: { path: string; branch: string; current: boolean }[];
};

export function createGitRepo(deps: {
  list: () => Promise<{ mirrors: MirrorInfo[] }>;
  exec: Exec;
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  now?: () => number;
}): {
  info(localPath: string): Promise<GitInfo | null>;
  switchTo(localPath: string, branch: string): Promise<{ ok: boolean; message: string }>;
} {
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { at: number; value: GitInfo | null }>();

  function posixQuote(path: string): string {
    if (path.startsWith('~/')) {
      return '"$HOME"/' + "'" + path.slice(2).replace(/'/g, "'\\''") + "'";
    }
    return "'" + path.replace(/'/g, "'\\''") + "'";
  }

  function posixArg(arg: string): string {
    if (/^[A-Za-z0-9_./=-]+$/.test(arg)) {
      return arg;
    }
    return "'" + arg.replace(/'/g, "'\\''") + "'";
  }

  function powershellQuote(s: string): string {
    return "'" + s.replace(/['\u2018\u2019\u201A\u201B]/g, (c) => c + c) + "'";
  }

  function powershellCommand(path: string, args: string[]): string {
    const parts: string[] = [];
    parts.push('[Console]::OutputEncoding=[Text.Encoding]::UTF8');
    let emitPath: string;
    if (path.startsWith('~/')) {
      const quotedRest = powershellQuote(path.slice(2));
      emitPath = '((Join-Path $env:USERPROFILE ' + quotedRest + '))';
    } else {
      emitPath = powershellQuote(path);
    }
    const qargs = args.map((a) => powershellQuote(a)).join(' ');
    parts.push('git -C ' + emitPath + ' ' + qargs + '; exit $LASTEXITCODE');
    const script = parts.join('; ');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    return 'powershell -NoProfile -NonInteractive -EncodedCommand ' + encoded;
  }

  function sshExe(): string {
    const platform = deps.platform ?? process.platform;
    if (platform === 'win32') {
      return `${deps.env.SystemRoot || 'C:\\Windows'}\\System32\\OpenSSH\\ssh.exe`;
    }
    return 'ssh';
  }

  function findMirror(mirrors: MirrorInfo[], localPath: string): { mirror: MirrorInfo; rel: string } | null {
    for (const mirror of mirrors) {
      const r = relative(mirror.localPath, localPath);
      if (r === '' || (!r.startsWith('..') && !isAbsolute(r))) {
        return { mirror, rel: r };
      }
    }
    return null;
  }

  function remoteFolderFor(mirror: MirrorInfo, rel: string): string {
    if (rel === '') {
      return mirror.remotePath;
    }
    return mirror.remotePath.replace(/[\\/]+$/, '') + '/' + rel.split(/[\\/]+/).join('/');
  }

  async function runRemote(target: string, remoteFolder: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    const isDrive = /^[A-Za-z]:[\\/]/.test(remoteFolder);
    const exe = sshExe();

    async function run(cmd: string): Promise<{ code: number; stdout: string; stderr: string }> {
      const res = await deps.exec(exe, [
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=10',
        target,
        cmd,
      ], deps.env, 30000);
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    }

    let command: string;
    if (isDrive) {
      command = powershellCommand(remoteFolder, args);
    } else {
      command = 'git -C ' + posixQuote(remoteFolder) + ' ' + args.map(posixArg).join(' ');
    }

    let out = await run(command);
    if (!isDrive && out.code !== 0 && out.code !== 255) {
      const retry = powershellCommand(remoteFolder, args);
      const again = await run(retry);
      if (again.code === 0) out = again;
    }
    return out;
  }

  async function runLocal(localPath: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    const res = await deps.exec('git', ['-C', localPath, ...args], deps.env, 30000);
    return { code: res.code, stdout: res.stdout, stderr: res.stderr };
  }

  function parseBranch(statusStdout: string): { branch: string; dirty: number } | null {
    const lines = statusStdout.split(/\r?\n/);
    let branch: string | null = null;
    let others = 0;
    let found = false;
    for (const line of lines) {
      if (!found && line.startsWith('## ')) {
        found = true;
        const rest = line.slice(3);
        if (rest.startsWith('HEAD (no branch)')) {
          branch = 'detached';
        } else if (rest.startsWith('No commits yet on ')) {
          branch = rest.slice('No commits yet on '.length).trim();
        } else {
          const idx = rest.indexOf('...');
          branch = idx >= 0 ? rest.slice(0, idx) : rest;
        }
      } else if (found) {
        if (line.trim() !== '') {
          others++;
        }
      }
    }
    if (!found || branch === null) {
      return null;
    }
    return { branch, dirty: others };
  }

  async function readInfo(localPath: string): Promise<GitInfo | null> {
    let mirrorCtx: { mirror: MirrorInfo; rel: string } | null = null;
    try {
      const { mirrors } = await deps.list();
      mirrorCtx = findMirror(mirrors, localPath);
    } catch {
      mirrorCtx = null;
    }

    const statusArgs = ['status', '--porcelain', '--branch'];
    const refArgs = ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'];
    const wtArgs = ['worktree', 'list', '--porcelain'];

    let runner: (a: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
    let target = '';
    let serverTarget = '';
    const readOnly = !!mirrorCtx?.mirror.oneWay;
    if (mirrorCtx) {
      const remoteFolder = remoteFolderFor(mirrorCtx.mirror, mirrorCtx.rel);
      target = mirrorCtx.mirror.target;
      serverTarget = target;
      runner = (a: string[]) => runRemote(target, remoteFolder, a);
    } else {
      runner = (a: string[]) => runLocal(localPath, a);
    }

    let statusRes: { code: number; stdout: string; stderr: string };
    let refRes: { code: number; stdout: string; stderr: string };
    let wtRes: { code: number; stdout: string; stderr: string };
    try {
      [statusRes, refRes, wtRes] = await Promise.all([
        runner(statusArgs),
        runner(refArgs),
        runner(wtArgs),
      ]);
    } catch {
      return null;
    }

    if (statusRes.code !== 0) {
      return null;
    }
    const parsed = parseBranch(statusRes.stdout);
    if (!parsed) {
      return null;
    }

    const remoteName = (() => {
      const line = statusRes.stdout.split(/\r?\n/).find((l) => l.startsWith('## '));
      if (!line) {
        return '';
      }
      const rest = line.slice(3);
      const idx = rest.indexOf('...');
      if (idx < 0) {
        return '';
      }
      const after = rest.slice(idx + 3);
      const slash = after.indexOf('/');
      return slash >= 0 ? after.slice(0, slash) : '';
    })();

    const branchSet = new Set<string>();
    if (refRes.code === 0) {
      for (const raw of refRes.stdout.split(/\r?\n/)) {
        const name = raw.trim();
        if (name.startsWith('refs/heads/')) {
          branchSet.add(name.slice('refs/heads/'.length));
        } else if (remoteName && name.startsWith('refs/remotes/' + remoteName + '/')) {
          const b = name.slice(('refs/remotes/' + remoteName + '/').length);
          if (b !== 'HEAD') {
            branchSet.add(b);
          }
        }
      }
    }
    // A read-only copy must not switch the branch other people are working on.
    const branches = readOnly ? [] : Array.from(branchSet).sort();

    let serverWorktrees: { path: string; branch: string; current: boolean }[] = [];
    if (mirrorCtx) {
      const topSeg = (() => {
        const segs = mirrorCtx.mirror.remotePath.split(/[\\/]+/).filter((s) => s !== '');
        return segs.length ? segs[segs.length - 1] : '';
      })();
      if (wtRes.code === 0) {
        const worktrees: { path: string; branch: string }[] = [];
        let curPath: string | null = null;
        let curBranch = '';
        const flush = () => {
          if (curPath !== null) {
            worktrees.push({ path: curPath, branch: curBranch });
          }
          curPath = null;
          curBranch = '';
        };
        for (const raw of wtRes.stdout.split(/\r?\n/)) {
          const line = raw;
          if (line.startsWith('worktree ')) {
            flush();
            curPath = line.slice('worktree '.length);
          } else if (line.startsWith('branch ')) {
            const b = line.slice('branch '.length);
            if (b.startsWith('refs/heads/')) {
              curBranch = b.slice('refs/heads/'.length);
            } else {
              curBranch = b;
            }
          } else if (line.trim() === '') {
            flush();
          }
        }
        flush();
        serverWorktrees = worktrees.map((w) => {
          const segs = w.path.split(/[\\/]+/).filter((s) => s !== '');
          const last = segs.length ? segs[segs.length - 1] : '';
          return {
            path: w.path,
            branch: w.branch,
            current: last === topSeg && w.branch === parsed.branch,
          };
        });
      }
    }

    return {
      branch: parsed.branch,
      branches,
      dirty: parsed.dirty,
      remote: mirrorCtx ? target : '',
      serverTarget,
      serverWorktrees,
      readOnly,
    };
  }

  async function info(localPath: string): Promise<GitInfo | null> {
    try {
      const cached = cache.get(localPath);
      if (cached && now() - cached.at < 20000) {
        return cached.value;
      }
      let result: GitInfo | null;
      try {
        result = await readInfo(localPath);
      } catch {
        result = null;
      }
      cache.set(localPath, { at: now(), value: result });
      return result;
    } catch {
      return null;
    }
  }

  async function switchTo(localPath: string, branch: string): Promise<{ ok: boolean; message: string }> {
    try {
      cache.delete(localPath);
      const fresh = await info(localPath);
      if (!fresh || !fresh.branches.includes(branch)) {
        return { ok: false, message: 'Unknown branch.' };
      }

      let mirrorCtx: { mirror: MirrorInfo; rel: string } | null = null;
      try {
        const { mirrors } = await deps.list();
        mirrorCtx = findMirror(mirrors, localPath);
      } catch {
        mirrorCtx = null;
      }

      let res: { code: number; stdout: string; stderr: string };
      if (mirrorCtx) {
        const remoteFolder = remoteFolderFor(mirrorCtx.mirror, mirrorCtx.rel);
        res = await runRemote(mirrorCtx.mirror.target, remoteFolder, ['switch', branch]);
      } else {
        res = await runLocal(localPath, ['switch', branch]);
      }

      if (res.code === 0) {
        cache.delete(localPath);
        return { ok: true, message: 'Switched to ' + branch + '.' };
      }

      const lines = res.stderr.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() !== '').slice(0, 3);
      const message = lines.length ? lines.join('\n') : 'git switch failed.';
      return { ok: false, message };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, message: msg.trim() !== '' ? msg.split(/\r?\n/).slice(0, 3).join('\n') : 'git switch failed.' };
    }
  }

  return { info, switchTo };
}
