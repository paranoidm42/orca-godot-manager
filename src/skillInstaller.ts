import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SkillTarget {
  id: string;
  label: string;
  file: string;
  installed: boolean;
  upToDate: boolean;
}

export function createSkillInstaller(opts: { home?: string; source?: string } = {}) {
  const home = opts.home ?? homedir();
  const source = opts.source ?? fileURLToPath(new URL('../skills/godot-mobile-test/SKILL.md', import.meta.url));
  const skillFile = (...base: string[]) => path.join(home, ...base, 'skills', 'godot-mobile-test', 'SKILL.md');
  // Shared folder (Codex, Gemini, Copilot) is always offered; per-agent folders only when that agent exists on this machine.
  const targets = [
    { id: 'agents', label: 'Codex, Gemini, Copilot (~/.agents)', file: skillFile('.agents'), dir: '' },
    { id: 'claude', label: 'Claude Code', file: skillFile('.claude'), dir: path.join(home, '.claude') },
    { id: 'antigravity', label: 'Antigravity', file: path.join(home, '.gemini', 'config', 'skills', 'godot-mobile-test', 'SKILL.md'), dir: path.join(home, '.gemini', 'config') },
    { id: 'codex', label: 'Codex (~/.codex)', file: skillFile('.codex'), dir: path.join(home, '.codex') }
  ].filter((t) => t.dir === '' || existsSync(t.dir)).map(({ dir: _dir, ...t }) => t);

  const read = (f: string): string | null => {
    try {
      if (!existsSync(f)) return null;
      return readFileSync(f, 'utf8');
    } catch {
      return null;
    }
  };

  const status = (): { available: boolean; targets: SkillTarget[] } => {
    const src = read(source);
    const available = src !== null;
    return {
      available,
      targets: targets.map((t) => {
        const text = read(t.file);
        const installed = text !== null;
        const upToDate = installed && available && text === src;
        return { id: t.id, label: t.label, file: t.file, installed, upToDate };
      }),
    };
  };

  const install = (id?: string): { ok: boolean; message: string } => {
    const src = read(source);
    if (src === null) return { ok: false, message: 'The skill file is missing from this plugin install.' };
    const selected = id ? targets.filter((t) => t.id === id) : targets;
    if (selected.length === 0) return { ok: false, message: 'Unknown target' };
    try {
      for (const t of selected) {
        mkdirSync(path.dirname(t.file), { recursive: true });
        writeFileSync(t.file, src);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, message: `Could not write the skill: ${msg}` };
    }
    return { ok: true, message: `Installed godot-mobile-test for ${selected.map((t) => t.label).join(', ')}.` };
  };

  // Called on worker start, i.e. after every plugin update: refresh copies the user already installed.
  const sync = (): number => {
    const src = read(source);
    if (src === null) return 0;
    let n = 0;
    for (const t of targets) {
      const cur = read(t.file);
      if (cur === null || cur === src) continue;
      try { writeFileSync(t.file, src); n++; } catch { /* best effort */ }
    }
    return n;
  };

  return { status, install, sync };
}
