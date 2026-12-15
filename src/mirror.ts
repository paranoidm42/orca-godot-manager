import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { windowsProjectCheck } from './mirrorWindows.ts';
import { installWindowsAgent } from './mirrorAgent.ts';

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Exec = (file: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, detachedOutput?: boolean) => Promise<ExecResult>;
export type MirrorInfo = { name: string; target: string; remotePath: string; localPath: string; status: string; paused: boolean; connected: boolean; conflicts: number; conflictPaths: string[]; error: string; ready: boolean; oneWay: boolean };
export type MirrorResult = { ok: boolean; message: string };

const CAP = 1024 * 1024;
const TARGET_RE = /^(?!-)[A-Za-z0-9._@:\[\]-]+$/;
const NAME_RE = /^gb-[a-z0-9-]+$/;

export const defaultExec: Exec = (file, args, env, timeoutMs, detachedOutput) => {
  return new Promise((resolve) => {
    let settled = false;
    let code = -1;
    let stdout = '';
    let stderr = '';
    let timer: NodeJS.Timeout | null = null;

    const finish = (result: ExecResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    const append = (cur: string, chunk: Buffer): string => {
      if (cur.length >= CAP) return cur;
      const next = cur + chunk.toString('utf8');
      return next.length > CAP ? next.slice(0, CAP) : next;
    };

    let child;
    try {
      child = spawn(file, args, {
        env,
        windowsHide: true,
        stdio: detachedOutput ? 'ignore' : ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({ code: -1, stdout: '', stderr: err instanceof Error ? err.message : String(err) });
      return;
    }

    if (!detachedOutput) {
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = append(stdout, chunk);
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = append(stderr, chunk);
      });
    }

    child.on('error', (err) => {
      finish({ code: -1, stdout, stderr: err instanceof Error ? err.message : String(err) });
    });

    child.on('close', (exitCode) => {
      code = exitCode === null ? -1 : exitCode;
      finish({ code, stdout, stderr });
    });

    timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
      finish({ code: -1, stdout, stderr: stderr || 'Timed out' });
    }, timeoutMs);
  });
};

function lastNonEmptyLine(text: string): string {
  const lines = text.split(/[\r\n]+/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i].trim();
    if (s) return s;
  }
  return '';
}

function shellQuoteSingle(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function quoteRemote(rawPath: string): string {
  if (rawPath.startsWith('~/')) {
    const rest = rawPath.slice(2);
    return `"$HOME"/${shellQuoteSingle(rest)}`;
  }
  return shellQuoteSingle(rawPath);
}

type MutagenSession = {
  name?: string;
  mode?: string;
  paused?: boolean;
  status?: string;
  lastError?: string;
  conflicts?: { root?: string; alphaChanges?: { path?: string }[]; betaChanges?: { path?: string }[] }[];
  alpha?: { user?: string; host?: string; path?: string; connected?: boolean; scanProblems?: unknown[]; transitionProblems?: unknown[] };
  beta?: { user?: string; host?: string; path?: string; connected?: boolean; scanProblems?: unknown[]; transitionProblems?: unknown[] };
};

export function createMirrors(deps: {
  env: NodeJS.ProcessEnv;
  home?: string;
  exec?: Exec;
  mutagenPath?: string | null;
  platform?: NodeJS.Platform;
}) {
  const env = deps.env;
  const home = deps.home ?? homedir();
  const platform = deps.platform ?? process.platform;
  const exec = deps.exec ?? defaultExec;
  const isWin = platform === 'win32';
  const exeName = isWin ? 'mutagen.exe' : 'mutagen';

  const callEnv: NodeJS.ProcessEnv = { ...env };
  if (isWin && !callEnv.MUTAGEN_SSH_PATH) {
    callEnv.MUTAGEN_SSH_PATH = `${env.SystemRoot || 'C:\\Windows'}\\System32\\OpenSSH`;
  }

  const defaultRoot = path.join(home, 'GodotMirrors');
  const installHint =
    'Install Mutagen (github.com/mutagen-io/mutagen/releases) and put mutagen and mutagen-agents.tar.gz on PATH or in ' +
    `${path.join(home, '.godot-builder', 'mutagen')}`;

  let resolvedMutagen: string | null | undefined = undefined;
  const resolveMutagen = (): string | null => {
    if (resolvedMutagen !== undefined) return resolvedMutagen;
    if (deps.mutagenPath !== undefined) {
      resolvedMutagen = deps.mutagenPath;
      return resolvedMutagen;
    }
    const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
    const candidates: string[] = [];
    for (const dir of dirs) candidates.push(path.join(dir, exeName));
    candidates.push(path.join(home, '.godot-builder', 'mutagen', exeName));
    for (const candidate of candidates) {
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          resolvedMutagen = candidate;
          return resolvedMutagen;
        }
      } catch {}
    }
    resolvedMutagen = null;
    return resolvedMutagen;
  };

  const sshExe = (): string => {
    if (isWin) return `${env.SystemRoot || 'C:\\Windows'}\\System32\\OpenSSH\\ssh.exe`;
    return 'ssh';
  };

  const ensureDaemon = async (): Promise<void> => {
    const mg = resolveMutagen();
    if (!mg) return;
    try {
      await exec(mg, ['daemon', 'start'], callEnv, 30000, true);
    } catch {}
  };

  const parseSessions = (stdout: string): MutagenSession[] => {
    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed as MutagenSession[];
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as { sessions?: unknown };
      if (Array.isArray(obj.sessions)) return obj.sessions as MutagenSession[];
    }
    throw new Error('Unexpected JSON');
  };

  const mapSession = (s: MutagenSession): MirrorInfo => {
    // A one-way mirror has the server as alpha; from here on beta = server, alpha = this PC.
    const oneWay = !!s.alpha?.host;
    const beta = (oneWay ? s.alpha : s.beta) ?? {};
    const alpha = (oneWay ? s.beta : s.alpha) ?? {};
    const user = beta.user ?? '';
    const host = beta.host ?? '';
    const target = user ? `${user}@${host}` : host;
    const remotePath = beta.path ?? '';
    const localPath = alpha.path ?? '';
    const connected = !!beta.connected;
    const conflictList = Array.isArray(s.conflicts) ? s.conflicts : [];
    const conflicts = conflictList.length;
    const conflictPaths: string[] = [];
    for (let i = 0; i < conflictList.length && conflictPaths.length < 5; i++) {
      const c = conflictList[i];
      let p = c.root ?? '';
      if (!p) {
        const first =
          (Array.isArray(c.alphaChanges) && c.alphaChanges[0]?.path) ||
          (Array.isArray(c.betaChanges) && c.betaChanges[0]?.path) ||
          '';
        p = first;
      }
      conflictPaths.push(p);
    }
    let problemCount = 0;
    const scanA = Array.isArray(alpha.scanProblems) ? alpha.scanProblems.length : 0;
    const transA = Array.isArray(alpha.transitionProblems) ? alpha.transitionProblems.length : 0;
    const scanB = Array.isArray(beta.scanProblems) ? beta.scanProblems.length : 0;
    const transB = Array.isArray(beta.transitionProblems) ? beta.transitionProblems.length : 0;
    problemCount = scanA + transA + scanB + transB;
    let error = s.lastError ?? '';
    if (!error && problemCount > 0) {
      error = `${problemCount} file problem(s)`;
    }
    const status = typeof s.status === 'string' ? s.status : '';
    let ready = false;
    if (localPath) {
      try {
        ready = existsSync(path.join(localPath, 'project.godot'));
      } catch {}
    }
    return {
      name: s.name ?? '',
      target,
      remotePath,
      localPath,
      status,
      paused: !!s.paused,
      connected,
      conflicts,
      conflictPaths,
      error,
      ready,
      oneWay,
    };
  };

  const listSessions = async (): Promise<{ mirrors: MirrorInfo[]; message: string; ok: boolean }> => {
    const mg = resolveMutagen();
    if (!mg) return { mirrors: [], message: '', ok: false };
    const res = await exec(
      mg,
      ['sync', 'list', '--label-selector', 'godot-builder=1', '--template', '{{json .}}'],
      callEnv,
      30000,
    );
    if (res.code !== 0) {
      const msg = lastNonEmptyLine(res.stderr) || 'Could not read mirrors';
      return { mirrors: [], message: msg, ok: false };
    }
    try {
      const sessions = parseSessions(res.stdout);
      return { mirrors: sessions.map(mapSession), message: '', ok: true };
    } catch {
      const fallback = lastNonEmptyLine(res.stderr) || 'Could not read mirrors';
      return { mirrors: [], message: fallback, ok: false };
    }
  };

  const list = async (): Promise<{
    installed: boolean;
    installHint: string;
    defaultRoot: string;
    mirrors: MirrorInfo[];
    message: string;
  }> => {
    const mg = resolveMutagen();
    if (!mg) {
      return { installed: false, installHint, defaultRoot, mirrors: [], message: '' };
    }
    await ensureDaemon();
    const r = await listSessions();
    return { installed: true, installHint, defaultRoot, mirrors: r.mirrors, message: r.message };
  };

  const add = async (input: { target: string; remotePath: string; localPath?: string; mode?: string }): Promise<MirrorResult & { localPath: string | null }> => {
    const mg = resolveMutagen();
    if (!mg) {
      return { ok: false, message: installHint, localPath: null };
    }
    const target = (input.target ?? '').trim();
    if (!TARGET_RE.test(target)) {
      return { ok: false, message: 'Invalid target', localPath: null };
    }
    let remotePath = (input.remotePath ?? '').trim();
    // Windows servers: accept C:\dir and ~\dir as pasted.
    if (/^([A-Za-z]:|~)\\/.test(remotePath)) remotePath = remotePath.replace(/\\/g, '/');
    remotePath = remotePath.replace(/\/+$/, '');
    if (!/^(~\/|\/|[A-Za-z]:\/)/.test(remotePath)) {
      return { ok: false, message: 'Remote path must start with ~/, / or a drive like C:\\', localPath: null };
    }
    if (/[\u0000-\u001f\u007f]/.test(remotePath)) {
      return { ok: false, message: 'Remote path contains control characters', localPath: null };
    }
    if (remotePath === '~' || remotePath === '/') {
      return { ok: false, message: 'Remote path must be a folder inside the home directory or root', localPath: null };
    }
    let localPath: string;
    if (input.localPath && input.localPath.trim()) {
      localPath = input.localPath.trim();
    } else {
      const base = path.basename(remotePath);
      localPath = path.join(defaultRoot, base);
    }
    if (!path.isAbsolute(localPath)) {
      return { ok: false, message: 'Local folder must be an absolute path', localPath: null };
    }
    try {
      if (existsSync(localPath)) {
        const st = statSync(localPath);
        if (!st.isDirectory()) {
          return { ok: false, message: `Choose a new or empty folder: ${localPath}`, localPath: null };
        }
        const entries = readdirSync(localPath);
        if (entries.length > 0) {
          return { ok: false, message: `Choose a new or empty folder: ${localPath}`, localPath: null };
        }
      }
    } catch {
      return { ok: false, message: `Choose a new or empty folder: ${localPath}`, localPath: null };
    }

    await ensureDaemon();

    const quotedPath = quoteRemote(remotePath);
    const cmd = `test -f ${quotedPath}/project.godot`;
    const remote = (command: string) =>
      exec(sshExe(), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', target, command], callEnv, 30000);
    let isWindows = false;
    let sshRes = await remote(cmd);
    // A Windows server has no `test`: ask again in PowerShell. 255 means SSH itself failed.
    if (sshRes.code !== 0 && sshRes.code !== 255) {
      const windows = await remote(windowsProjectCheck(remotePath));
      if (windows.code === 0 || windows.code === 1) { sshRes = windows; isWindows = true; }
    }
    if (sshRes.code === 1) {
      return { ok: false, message: `No project.godot in ${remotePath} on ${target}`, localPath: null };
    }
    if (sshRes.code !== 0) {
      const detail = lastNonEmptyLine(sshRes.stderr) || 'unknown error';
      return { ok: false, message: `SSH to ${target} failed: ${detail}`, localPath: null };
    }

    const existing = await listSessions();
    const norm = (p: string): string => {
      const r = path.resolve(p);
      return isWin ? r.toLowerCase() : r;
    };
    const targetLocal = norm(localPath);
    for (const m of existing.mirrors) {
      if (m.localPath && norm(m.localPath) === targetLocal) {
        return { ok: false, message: 'That folder is already mirrored', localPath: null };
      }
    }

    const baseName = path.basename(remotePath);
    let slug = baseName.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/^-+|-+$/g, '');
    if (slug.length > 30) slug = slug.slice(0, 30);
    if (!slug) slug = 'project';
    const hex = createHash('sha256')
      .update(`${target}\n${remotePath}\n${localPath}`)
      .digest('hex')
      .slice(0, 6);
    const name = `gb-${slug}-${hex}`;

    try {
      mkdirSync(localPath, { recursive: true });
    } catch (err) {
      return {
        ok: false,
        message: `Could not create local folder: ${err instanceof Error ? err.message : String(err)}`,
        localPath: null,
      };
    }

    if (isWindows) {
      const agent = await installWindowsAgent({ exec, env: callEnv, mutagen: mg, ssh: sshExe(), target, platform });
      if (!agent.ok) return { ok: false, message: agent.message, localPath: null };
    }

    const createRes = await exec(
      mg,
      [
        'sync',
        'create',
        '--name',
        name,
        '--label',
        'godot-builder=1',
        '--sync-mode',
        input.mode === 'two-way' ? 'two-way-safe' : 'one-way-replica',
        '--ignore-vcs',
        '--ignore',
        '.godot/',
        '--ignore',
        '.game-ops-backups/',
        '--ignore',
        '/build/',
        '--ignore',
        '/android/build/',
        ...(input.mode === 'two-way' ? [localPath, `${target}:${remotePath}`] : [`${target}:${remotePath}`, localPath]),
      ],
      callEnv,
      300000,
    );
    if (createRes.code !== 0) {
      const detail = lastNonEmptyLine(createRes.stderr) || lastNonEmptyLine(createRes.stdout) || 'Sync create failed';
      const hint = isWindows ? ' (A Windows server needs PowerShell as its SSH default shell; see the README.)' : '';
      return { ok: false, message: detail + hint, localPath: null };
    }
    return {
      ok: true,
      message: `Mirroring ${target}:${remotePath} into ${localPath}${input.mode === 'two-way' ? '' : ' (read-only copy: local changes are overwritten)'}. The first copy can take a while.`,
      localPath,
    };
  };

  const runSyncCommand = async (verb: string, name: string, successMessage: string): Promise<MirrorResult> => {
    if (!NAME_RE.test(name)) {
      return { ok: false, message: 'Invalid mirror name' };
    }
    const mg = resolveMutagen();
    if (!mg) {
      return { ok: false, message: installHint };
    }
    await ensureDaemon();
    const res = await exec(mg, ['sync', verb, name], callEnv, 60000);
    if (res.code !== 0) {
      const detail = lastNonEmptyLine(res.stderr) || lastNonEmptyLine(res.stdout) || 'Command failed';
      return { ok: false, message: detail };
    }
    return { ok: true, message: successMessage };
  };

  const pause = async (name: string): Promise<MirrorResult> => runSyncCommand('pause', name, 'Sync paused');
  const resume = async (name: string): Promise<MirrorResult> => runSyncCommand('resume', name, 'Sync resumed');
  const remove = async (name: string): Promise<MirrorResult> =>
    runSyncCommand('terminate', name, 'Sync removed. The local folder was kept.');

  return { list, add, pause, resume, remove };
}
