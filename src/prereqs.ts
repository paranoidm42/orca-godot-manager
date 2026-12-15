import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Exec, defaultExec } from './mirror.ts';

export type PrereqId = 'git' | 'ssh' | 'adb' | 'scrcpy' | 'mutagen' | 'godot';
export interface PrereqItem {
  id: PrereqId;
  label: string;
  installed: boolean;
  detail: string;
  canInstall: boolean;
  hint: string;
}
export interface PrereqDeps {
  env: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
  exec?: Exec;
  detect: () => Promise<Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>>>;
  exists?: (p: string) => boolean;
}

const MUTAGEN_VERSION = '0.18.1';

const LABELS: Record<PrereqId, string> = {
  git: 'Git',
  ssh: 'OpenSSH client',
  adb: 'adb (Android platform-tools)',
  scrcpy: 'scrcpy (phone mirror)',
  mutagen: 'Mutagen (folder sync)',
  godot: 'Godot engine',
};

const ORDER: PrereqId[] = ['git', 'ssh', 'adb', 'scrcpy', 'mutagen', 'godot'];

const WINGET_IDS: Partial<Record<PrereqId, string>> = {
  git: 'Git.Git',
  adb: 'Google.PlatformTools',
  scrcpy: 'Genymobile.scrcpy',
  godot: 'GodotEngine.GodotEngine',
};

function nonWinHint(id: PrereqId): string {
  switch (id) {
    case 'git':
      return 'sudo dnf install git  (or apt install git / brew install git)';
    case 'ssh':
      return 'sudo dnf install openssh-clients (or apt install openssh-client)';
    case 'adb':
      return 'sudo dnf install android-tools (or apt install adb / brew install android-platform-tools)';
    case 'scrcpy':
      return 'sudo dnf install scrcpy (or apt install scrcpy / brew install scrcpy)';
    case 'mutagen':
      return 'github.com/mutagen-io/mutagen/releases';
    case 'godot':
      return 'godotengine.org/download';
  }
}

const WIN_SSH_HINT = 'Windows Settings > Optional features > OpenSSH Client (needs admin)';

export function createPrereqs(deps: PrereqDeps): {
  status(): Promise<{ platform: string; items: PrereqItem[] }>;
  install(id: string): Promise<{ ok: boolean; message: string }>;
} {
  const env = deps.env;
  const home = deps.home ?? homedir();
  const platform = deps.platform ?? process.platform;
  const exec = deps.exec ?? defaultExec;
  const detect = deps.detect;
  const exists = deps.exists ?? existsSync;
  const isWin = platform === 'win32';
  const exeName = isWin ? 'mutagen.exe' : 'mutagen';

  const canInstall = (id: PrereqId): boolean => isWin && id !== 'ssh';

  const hintFor = (id: PrereqId): string => {
    if (isWin) {
      if (id === 'ssh') return WIN_SSH_HINT;
      return canInstall(id) ? '' : WIN_SSH_HINT;
    }
    return nonWinHint(id);
  };

  const mutagenDir = join(home, '.godot-builder', 'mutagen');
  const mutagenExe = join(mutagenDir, exeName);
  const mutagenAgents = join(mutagenDir, 'mutagen-agents.tar.gz');

  const checkGit = async (): Promise<{ installed: boolean; detail: string }> => {
    try {
      const r = await exec('git', ['--version'], env, 15000);
      if (r.code === 0) return { installed: true, detail: r.stdout.trim() };
      return { installed: false, detail: '' };
    } catch {
      return { installed: false, detail: '' };
    }
  };

  const checkSsh = async (): Promise<{ installed: boolean; detail: string }> => {
    try {
      let r: { code: number; stdout: string; stderr: string } | null = null;
      if (isWin) {
        try {
          r = await exec(`${env.SystemRoot || 'C:\\Windows'}\\System32\\OpenSSH\\ssh.exe`, ['-V'], env, 15000);
        } catch {
          r = null;
        }
      }
      if (!r || r.code !== 0) {
        r = await exec('ssh', ['-V'], env, 15000);
      }
      if (r.code === 0) {
        const line = (r.stderr || r.stdout).trim().split(/[\r\n]+/)[0] ?? '';
        return { installed: true, detail: line.trim() };
      }
      return { installed: false, detail: '' };
    } catch {
      return { installed: false, detail: '' };
    }
  };

  const checkMutagen = async (): Promise<{ installed: boolean; detail: string }> => {
    try {
      if (exists(mutagenExe) && exists(mutagenAgents)) {
        return { installed: true, detail: mutagenExe };
      }
      try {
        const r = await exec(exeName, ['--version'], env, 15000);
        if (r.code === 0) {
          return { installed: true, detail: r.stdout.trim() };
        }
      } catch {}
      return { installed: false, detail: '' };
    } catch {
      return { installed: false, detail: '' };
    }
  };

  const runStatus = async (): Promise<{ platform: string; items: PrereqItem[] }> => {
    let detected: Partial<Record<'godot' | 'adb' | 'scrcpy', { path: string }>> = {};
    try {
      detected = await detect();
    } catch {
      detected = {};
    }

    const items: PrereqItem[] = [];

    for (const id of ORDER) {
      let installed = false;
      let detail = '';

      if (id === 'adb' || id === 'scrcpy' || id === 'godot') {
        try {
          const d = detected[id];
          if (d && d.path) {
            installed = true;
            detail = d.path;
          }
        } catch {
          installed = false;
          detail = '';
        }
      } else if (id === 'git') {
        const r = await checkGit();
        installed = r.installed;
        detail = r.detail;
      } else if (id === 'ssh') {
        const r = await checkSsh();
        installed = r.installed;
        detail = r.detail;
      } else if (id === 'mutagen') {
        const r = await checkMutagen();
        installed = r.installed;
        detail = r.detail;
      }

      items.push({
        id,
        label: LABELS[id],
        installed,
        detail,
        canInstall: canInstall(id),
        hint: hintFor(id),
      });
    }

    return { platform, items };
  };

  const installWinget = async (id: PrereqId): Promise<{ ok: boolean; message: string }> => {
    const wingetId = WINGET_IDS[id] as string;
    const r = await exec(
      'winget',
      ['install', '-e', '--id', wingetId, '--silent', '--accept-package-agreements', '--accept-source-agreements'],
      env,
      900000,
    );
    const out = (r.stdout + r.stderr).toLowerCase();
    if (r.code === 0) {
      return { ok: true, message: `Installed ${LABELS[id]}. Restart is not needed; press Recheck.` };
    }
    if (out.includes('already installed') || out.includes('no available upgrade') || out.includes('no newer package')) {
      return { ok: true, message: `Installed ${LABELS[id]}. Restart is not needed; press Recheck.` };
    }
    if (r.code === -1 && out.trim() === '') {
      return { ok: false, message: 'winget was not found. Install "App Installer" from the Microsoft Store.' };
    }
    const detail = (r.stderr || r.stdout).trim();
    const tail = detail.slice(Math.max(0, detail.length - 300));
    return { ok: false, message: `winget failed: ${tail}` };
  };

  const installMutagen = async (): Promise<{ ok: boolean; message: string }> => {
    try {
      try {
        mkdirSync(mutagenDir, { recursive: true });
      } catch {}
      const zip = join(mutagenDir, 'mutagen-download.zip');
      const url = `https://github.com/mutagen-io/mutagen/releases/download/v${MUTAGEN_VERSION}/mutagen_windows_amd64_v${MUTAGEN_VERSION}.zip`;
      const dl = await exec('curl.exe', ['-L', '-f', '-s', '-S', '-o', zip, url], env, 900000);
      if (dl.code !== 0) {
        const detail = (dl.stderr || dl.stdout).trim();
        return { ok: false, message: `Download failed: ${detail.slice(Math.max(0, detail.length - 300))}` };
      }
      const ex = await exec('tar', ['-xf', zip, '-C', mutagenDir], env, 120000);
      if (ex.code !== 0) {
        const detail = (ex.stderr || ex.stdout).trim();
        return { ok: false, message: `Extract failed: ${detail.slice(Math.max(0, detail.length - 300))}` };
      }
      try {
        rmSync(zip, { force: true });
      } catch {}
      if (!exists(join(mutagenDir, 'mutagen.exe')) || !exists(mutagenAgents)) {
        return { ok: false, message: 'Mutagen archive did not contain the expected files' };
      }
      return { ok: true, message: `Installed Mutagen ${MUTAGEN_VERSION}` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  };

  const install = async (id: string): Promise<{ ok: boolean; message: string }> => {
    if (!ORDER.includes(id as PrereqId)) {
      return { ok: false, message: 'Unknown tool' };
    }
    const pid = id as PrereqId;

    if (!isWin) {
      return { ok: false, message: hintFor(pid) };
    }
    if (pid === 'ssh') {
      return { ok: false, message: hintFor(pid) };
    }

    const status = await runStatus();
    const current = status.items.find((it) => it.id === pid);
    if (current && current.installed) {
      return { ok: true, message: 'Already installed' };
    }

    if (pid === 'mutagen') {
      return installMutagen();
    }

    return installWinget(pid);
  };

  return { status: runStatus, install };
}
