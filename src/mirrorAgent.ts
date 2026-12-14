import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import type { Exec } from './mirror.ts';

export async function installWindowsAgent(deps: {
  exec: Exec;
  env: NodeJS.ProcessEnv;
  mutagen: string;
  ssh: string;
  target: string;
  platform?: NodeJS.Platform;
}): Promise<{ ok: boolean; message: string }> {
  const { exec, env, mutagen, ssh, target } = deps;
  const platform = deps.platform ?? process.platform;

  const versionResult = await exec(mutagen, ['version'], env, 30000);
  const versionMatch = versionResult.stdout.trim().match(/^\d+\.\d+\.\d+/);
  if (!versionMatch) {
    return { ok: false, message: 'Could not read the Mutagen version' };
  }
  const version = versionMatch[0];

  const script = `$d = Join-Path $env:USERPROFILE '.mutagen\\agents\\${version}'; New-Item -ItemType Directory -Force $d | Out-Null; if (Test-Path (Join-Path $d 'mutagen-agent.exe')) { 'gb-present' } else { 'gb-missing' }`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const cmd = `powershell -NoProfile -NonInteractive -EncodedCommand ${encoded}`;

  const queryResult = await exec(
    ssh,
    ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', target, cmd],
    env,
    30000
  );

  if (queryResult.stdout.includes('gb-present')) {
    return { ok: true, message: '' };
  }
  if (!queryResult.stdout.includes('gb-missing')) {
    return { ok: false, message: `Could not prepare the Mutagen agent on ${target}` };
  }

  const bundle = join(dirname(mutagen), 'mutagen-agents.tar.gz');
  if (!existsSync(bundle)) {
    return { ok: false, message: 'mutagen-agents.tar.gz must sit next to mutagen' };
  }

  const tmp = mkdtempSync(join(tmpdir(), 'mutagen-agent-'));
  try {
    // shortcut: assumes an x64 Windows server
    const extractResult = await exec('tar', ['-xzf', bundle, '-C', tmp, 'windows_amd64'], env, 60000);
    if (extractResult.code !== 0) {
      return { ok: false, message: 'Extracting mutagen-agents.tar.gz failed' };
    }

    const scp =
      platform === 'win32'
        ? `${env.SystemRoot || 'C:\\Windows'}\\System32\\OpenSSH\\scp.exe`
        : 'scp';

    const copyResult = await exec(
      scp,
      [
        '-B',
        '-q',
        '-o',
        'ConnectTimeout=10',
        join(tmp, 'windows_amd64'),
        `${target}:.mutagen/agents/${version}/mutagen-agent.exe`,
      ],
      env,
      180000
    );

    if (copyResult.code !== 0) {
      const lines = copyResult.stderr
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      const last = lines.length > 0 ? lines[lines.length - 1] : '';
      return { ok: false, message: `Copying the agent failed: ${last}` };
    }

    return { ok: true, message: '' };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
