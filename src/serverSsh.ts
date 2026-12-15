import type { Exec } from './mirror.ts';
import { defaultExec } from './mirror.ts';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { SSH_TARGET_RE } from './validate.ts';

export type ConnectResult = { ok: boolean; message: string; target: string; os: 'posix' | 'windows'; home: string };
export type BrowseResult = { ok: boolean; message: string; path: string; parent: string; isProject: boolean; entries: { name: string; path: string; isProject: boolean }[] };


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

function quoteRemotePath(rawPath: string): string {
  if (rawPath === '~') return '"$HOME"';
  if (rawPath.startsWith('~/')) return `"$HOME"/${shellQuoteSingle(rawPath.slice(2))}`;
  return shellQuoteSingle(rawPath);
}

function psQuoteSingle(value: string): string {
  return `'${value.replace(/['\u2018\u2019\u201a\u201b]/g, "''")}'`;
}

function encodePs(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function hasControl(s: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(s);
}

function slugify(s: string): string {
  let out = s.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/^-+|-+$/g, '');
  if (out.length > 40) out = out.slice(0, 40);
  return out;
}

export function createServerSsh(deps: { env: NodeJS.ProcessEnv; home?: string; exec?: Exec; platform?: NodeJS.Platform }): {
  connect(input: { host: string; port?: string; key?: string; jump?: string }): Promise<ConnectResult>;
  browse(input: { target: string; os: 'posix' | 'windows'; path?: string }): Promise<BrowseResult>;
} {
  const env = deps.env;
  const home = deps.home ?? homedir();
  const exec = deps.exec ?? defaultExec;
  const platform = deps.platform ?? process.platform;
  const isWin = platform === 'win32';
  const sshExe = isWin ? `${env.SystemRoot || 'C:\\Windows'}\\System32\\OpenSSH\\ssh.exe` : 'ssh';

  const sshFailMessage = (stderr: string, target: string): string => {
    const line = lastNonEmptyLine(stderr);
    let hint = '';
    if (/Permission denied/i.test(line)) {
      hint = 'Check the key file and that its public key is in authorized_keys on the server.';
    } else if (/Host key verification failed/i.test(line)) {
      hint = `Run "ssh ${target}" once in a terminal to trust the server, then connect again.`;
    } else if (/timed out|refused|no route/i.test(line)) {
      hint = 'Check the address and port.';
    }
    return hint ? `${line || 'SSH failed'} ${hint}` : line || 'SSH failed';
  };

  const writeAlias = (alias: string, host: string, port?: string, key?: string, jump?: string): { ok: true } | { ok: false; message: string } => {
    const at = host.indexOf('@');
    const user = at >= 0 ? host.slice(0, at) : '';
    const hostName = at >= 0 ? host.slice(at + 1) : host;
    const lines: string[] = [];
    lines.push(`# >>> godot-builder alias ${alias}`);
    lines.push(`Host ${alias}`);
    lines.push(`  HostName ${hostName}`);
    if (user) lines.push(`  User ${user}`);
    if (port) lines.push(`  Port ${port}`);
    if (jump) lines.push(`  ProxyJump ${jump}`);
    if (key) {
      lines.push(`  IdentityFile "${key.replace(/\\/g, '/')}"`);
      lines.push('  IdentitiesOnly yes');
    }
    lines.push(`# <<< godot-builder alias ${alias}`);
    const block = lines.join('\n');
    const sshDir = path.join(home, '.ssh');
    const cfg = path.join(sshDir, 'config');
    try {
      mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    let existing = '';
    try {
      if (existsSync(cfg)) existing = readFileSync(cfg, 'utf8');
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    const startMark = `# >>> godot-builder alias ${alias}`;
    const endMark = `# <<< godot-builder alias ${alias}`;
    let updated: string;
    const startIdx = existing.indexOf(startMark);
    const endIdx = startIdx >= 0 ? existing.indexOf(endMark, startIdx) : -1;
    if (startIdx >= 0 && endIdx >= 0) {
      const before = existing.slice(0, startIdx);
      const after = existing.slice(endIdx + endMark.length);
      updated = before + block + after;
    } else {
      const sep = existing.length === 0 ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
      updated = existing + sep + block + '\n';
    }
    try {
      writeFileSync(cfg, updated);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    return { ok: true };
  };

  const connect = async (input: { host: string; port?: string; key?: string; jump?: string }): Promise<ConnectResult> => {
    const fail = (message: string): ConnectResult => ({ ok: false, message, target: '', os: 'posix', home: '' });
    const hostRaw = (input.host ?? '').trim();
    if (!hostRaw || /\s/.test(hostRaw) || !SSH_TARGET_RE.test(hostRaw)) {
      return fail('Invalid server');
    }
    const portRaw = input.port !== undefined ? String(input.port).trim() : '';
    let port: string | undefined;
    if (portRaw) {
      if (!/^\d+$/.test(portRaw)) return fail('Invalid port');
      const n = Number(portRaw);
      if (n < 1 || n > 65535) return fail('Invalid port');
      port = String(n);
    }
    let key: string | undefined;
    if (input.key !== undefined && input.key.trim()) {
      key = input.key.trim();
      if (hasControl(key) || key.includes('"')) return fail('Invalid key path');
      if (key.startsWith('~/')) {
        key = path.join(home, key.slice(2));
      }
      if (!existsSync(key)) return fail(`Key file not found: ${key}`);
    }
    const jump = (input.jump ?? '').trim();
    if (jump && (/\s/.test(jump) || !SSH_TARGET_RE.test(jump))) return fail('Invalid jump host');
    let target = hostRaw;
    let alias: string | undefined;
    if (port || key || jump) {
      if (hostRaw.includes(':') && port) return fail('Invalid server');
      const slugSource = port ? `${hostRaw}-${port}` : hostRaw;
      alias = 'gb-' + (slugify(slugSource) || 'server');
      const written = writeAlias(alias, hostRaw, port, key, jump);
      if (!written.ok) return fail(written.message);
      target = alias;
    }
    const res = await exec(sshExe, ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', target, 'uname -s'], env, 30000);
    let os: 'posix' | 'windows' = 'posix';
    let remoteHome = '';
    if (res.code === 0 && res.stdout.trim()) {
      os = 'posix';
      const homeRes = await exec(sshExe, ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', target, 'printf %s "$HOME"'], env, 30000);
      if (homeRes.code === 0) remoteHome = homeRes.stdout.trim();
      else remoteHome = lastNonEmptyLine(homeRes.stderr) ? '' : '';
    } else if (res.code === 255 || res.code === -1) {
      return fail(sshFailMessage(res.stderr, target));
    } else {
      const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Write-Output $env:USERPROFILE';
      const winRes = await exec(sshExe, ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', target, 'powershell -NoProfile -NonInteractive -EncodedCommand ' + encodePs(script)], env, 30000);
      if (winRes.code === 0 && winRes.stdout.trim()) {
        os = 'windows';
        remoteHome = winRes.stdout.trim().replace(/\\/g, '/');
      } else {
        return fail('Connected, but the server did not run a command.');
      }
    }
    let message = os === 'windows' ? 'Connected (Windows server)' : 'Connected (Linux/macOS server)';
    if (alias) message += ' · saved as ' + alias;
    return { ok: true, message, target, os, home: remoteHome };
  };

  const browse = async (input: { target: string; os: 'posix' | 'windows'; path?: string }): Promise<BrowseResult> => {
    const failResult = (message: string): BrowseResult => ({ ok: false, message, path: '', parent: '', isProject: false, entries: [] });
    const target = (input.target ?? '').trim();
    if (!target || /\s/.test(target) || !SSH_TARGET_RE.test(target)) {
      return failResult('Invalid server');
    }
    const rawPath = input.path && input.path.trim() ? input.path.trim() : '~';
    let remoteCmd: string;
    let isWindows = input.os === 'windows';
    if (isWindows) {
      const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $p=${psQuoteSingle(rawPath)}; if ($p -eq '~') { $p=$env:USERPROFILE } elseif ($p.StartsWith('~/')) { $p=Join-Path $env:USERPROFILE $p.Substring(2) }; try { Set-Location -LiteralPath $p -ErrorAction Stop } catch { exit 3 }; (Get-Location).Path; if (Test-Path -LiteralPath 'project.godot') {'P'} else {'N'}; Get-ChildItem -Directory | ForEach-Object { if (Test-Path -LiteralPath (Join-Path $_.FullName 'project.godot')) {'P:'+$_.Name} else {'D:'+$_.Name} }`;
      remoteCmd = `powershell -NoProfile -NonInteractive -EncodedCommand ${encodePs(script)}`;
    } else {
      const q = quoteRemotePath(rawPath);
      remoteCmd = `cd ${q} 2>/dev/null || exit 3; pwd -P; if [ -f project.godot ]; then echo P; else echo N; fi; for d in */; do [ -d "$d" ] || continue; n="\${d%/}"; if [ -f "$d/project.godot" ]; then echo "P:$n"; else echo "D:$n"; fi; done`;
    }
    const res = await exec(sshExe, ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', target, remoteCmd], env, 30000);
    if (res.code === 3) return failResult('Folder not found on the server');
    if (res.code === 255 || res.code === -1) return failResult(sshFailMessage(res.stderr, target));
    if (res.code !== 0) return failResult(lastNonEmptyLine(res.stderr) || 'Could not list the folder');
    const lines = res.stdout.split(/\r?\n/);
    let idx = 0;
    while (idx < lines.length && !lines[idx].trim()) idx++;
    let remotePath = (lines[idx] ?? '').trim();
    idx++;
    while (idx < lines.length && !lines[idx].trim()) idx++;
    const marker = (lines[idx] ?? '').trim();
    idx++;
    const isProject = marker === 'P';
    const raw: { name: string; isProject: boolean }[] = [];
    for (; idx < lines.length; idx++) {
      const line = lines[idx];
      if (!line) continue;
      let kind = '';
      let name = '';
      if (line.startsWith('P:')) { kind = 'P'; name = line.slice(2); }
      else if (line.startsWith('D:')) { kind = 'D'; name = line.slice(2); }
      else continue;
      if (!name) continue;
      if (hasControl(name)) continue;
      if (name.startsWith('.')) continue;
      raw.push({ name, isProject: kind === 'P' });
    }
    if (isWindows) remotePath = remotePath.replace(/\\/g, '/');
    let normalized: string;
    if (isWindows) {
      normalized = remotePath.replace(/\/+$/, '');
      if (/^[A-Za-z]:$/.test(normalized)) normalized += '/';
    } else {
      normalized = remotePath || '/';
    }
    let parent: string;
    if (isWindows) {
      const trimmed = normalized.replace(/\/+$/, '');
      const slash = trimmed.lastIndexOf('/');
      if (slash <= 0) {
        parent = /^[A-Za-z]:$/.test(trimmed) ? trimmed + '/' : trimmed;
      } else {
        parent = trimmed.slice(0, slash);
        if (/^[A-Za-z]:$/.test(parent)) parent += '/';
      }
    } else {
      if (normalized === '/') parent = '/';
      else {
        const trimmed = normalized.replace(/\/+$/, '');
        const slash = trimmed.lastIndexOf('/');
        parent = slash <= 0 ? '/' : trimmed.slice(0, slash);
      }
    }
    const base = isWindows ? normalized.replace(/\/+$/, '') : normalized;
    const entries = raw
      .map((e) => ({ name: e.name, isProject: e.isProject, path: base === '/' ? '/' + e.name : base + '/' + e.name }))
      .sort((a, b) => {
        if (a.isProject !== b.isProject) return a.isProject ? -1 : 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      })
      .slice(0, 300);
    return { ok: true, message: '', path: normalized, parent, isProject, entries };
  };

  return { connect, browse };
}
