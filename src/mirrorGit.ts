import { relative, isAbsolute } from 'node:path';
import type { Exec, MirrorInfo } from './mirror.ts';

export function createMirrorGit(deps: {
  list: () => Promise<{ mirrors: MirrorInfo[] }>;
  exec: Exec;
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  now?: () => number;
}): (localPath: string) => Promise<{ branch: string; remote: string } | null> {
  const now = deps.now ?? Date.now;
  const cache = new Map<string, { at: number; value: { branch: string; remote: string } | null }>();

  function posixQuote(path: string): string {
    if (path.startsWith('~/')) {
      return '"$HOME"/' + "'" + path.slice(2).replace(/'/g, "'\\''") + "'";
    }
    return "'" + path.replace(/'/g, "'\\''") + "'";
  }

  function powershellQuote(path: string): string {
    return "'" + path.replace(/['\u2018\u2019\u201A\u201B]/g, (c) => c + c) + "'";
  }

  function powershellCommand(path: string, expandHome: boolean): string {
    let parts: string[] = [];
    parts.push('[Console]::OutputEncoding=[Text.Encoding]::UTF8');
    let emitPath: string;
    if (expandHome && path.startsWith('~/')) {
      const quotedRest = powershellQuote(path.slice(2));
      emitPath = '((Join-Path $env:USERPROFILE ' + quotedRest + '))';
    } else {
      emitPath = powershellQuote(path);
    }
    parts.push('git -C ' + emitPath + ' status --porcelain --branch');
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

  function parse(stdout: string): { branch: string; changes: number } | null {
    const lines = stdout.split(/\r?\n/);
    let branch: string | null = null;
    let others = 0;
    let found = false;
    for (const line of lines) {
      if (!found && line.startsWith('## ')) {
        found = true;
        let rest = line.slice(3);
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
    return { branch, changes: others };
  }


  return async function gitForLocalPath(localPath: string): Promise<{ branch: string; remote: string } | null> {
    try {
      const cached = cache.get(localPath);
      if (cached && now() - cached.at < 20000) {
        return cached.value;
      }

      let result: { branch: string; remote: string } | null = null;
      try {
        const { mirrors } = await deps.list();
        let found: MirrorInfo | undefined;
        let rel = '';
        for (const mirror of mirrors) {
          const r = relative(mirror.localPath, localPath);
          if (r === '' || (!r.startsWith('..') && !isAbsolute(r))) {
            found = mirror;
            rel = r;
            break;
          }
        }
        if (found) {
          let remoteFolder = found.remotePath;
          if (rel !== '') {
            remoteFolder = remoteFolder.replace(/[\\/]+$/, '') + '/' + rel.split(/[\\/]+/).join('/');
          }
          const isDrive = /^[A-Za-z]:\//.test(remoteFolder);

          let command: string;
          if (isDrive) {
            command = powershellCommand(remoteFolder, false);
          } else {
            command = 'git -C ' + posixQuote(remoteFolder) + ' status --porcelain --branch';
          }

          const exe = sshExe();
          const target = (found as MirrorInfo).target;

          async function run(cmd: string): Promise<{ code: number; stdout: string }> {
            const res = await deps.exec(exe, [
              '-o', 'BatchMode=yes',
              '-o', 'ConnectTimeout=10',
              target,
              cmd,
            ], deps.env, 30000);
            return { code: res.code, stdout: res.stdout };
          }

          let out = await run(command);
          if (!isDrive && out.code !== 0 && out.code !== 255) {
            const retry = powershellCommand(remoteFolder, true);
            out = await run(retry);
          }

          if (out.code === 0) {
            const parsed = parse(out.stdout);
            if (parsed) {
              result = {
                branch: parsed.branch,
                remote: `${target} · ${parsed.changes ? parsed.changes + ' uncommitted' : 'clean'}`,
              };
            }
          }
        }
      } catch {
        result = null;
      }

      cache.set(localPath, { at: now(), value: result });
      return result;
    } catch {
      return null;
    }
  };
}
