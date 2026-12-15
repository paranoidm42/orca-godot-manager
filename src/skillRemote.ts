import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Exec } from './mirror.ts';

import { SSH_TARGET_RE } from './validate.ts';

export async function installServerSkill(opts: {
  target: string;
  exec: Exec;
  env: NodeJS.ProcessEnv;
  ssh?: string;
  source?: string;
}): Promise<{ ok: boolean; message: string }> {
  const target = (opts.target ?? '').trim();
  if (!SSH_TARGET_RE.test(target)) {
    return { ok: false, message: 'Invalid server' };
  }

  const source =
    opts.source ?? fileURLToPath(new URL('../skills/godot-mobile-test-server/SKILL.md', import.meta.url));

  let content: string;
  try {
    content = readFileSync(source, 'utf8');
  } catch {
    return { ok: false, message: 'The server skill file is missing from this plugin install.' };
  }

  const base64 = Buffer.from(content, 'utf8').toString('base64');
  const dirs = ['.claude/skills/godot-mobile-test-server', '.agents/skills/godot-mobile-test-server'];
  const command = dirs
    .map(
      (dir) =>
        `mkdir -p "$HOME/${dir}" && printf %s '${base64}' | base64 -d > "$HOME/${dir}/SKILL.md"`,
    )
    .join(' && ');

  const ssh = opts.ssh ?? 'ssh';

  try {
    const res = await opts.exec(
      ssh,
      ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '--', target, command],
      opts.env,
      30000,
    );
    if (res.code === 0) {
      return {
        ok: true,
        message: `Installed godot-mobile-test-server on ${target} (~/.claude and ~/.agents).`,
      };
    }
    let detail = (res.stderr || res.stdout || '').trim();
    if (detail.length > 200) detail = detail.slice(-200);
    if (!detail) detail = 'ssh failed';
    let message = `Could not install on ${target}: ${detail}`;
    if (/Permission denied|Host key verification failed/i.test(res.stderr)) {
      message += ' Check key login for this server.';
    }
    return { ok: false, message };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Could not install on ${target}: ${detail}` };
  }
}
