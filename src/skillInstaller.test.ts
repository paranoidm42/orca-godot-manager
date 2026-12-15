import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSkillInstaller } from './skillInstaller.ts';

test('skill installer writes, detects drift and reports missing source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skill-'));
  try {
    const source = join(dir, 'SKILL.md');
    writeFileSync(source, 'v1');
    mkdirSync(join(dir, '.claude'));

    const installer = createSkillInstaller({ home: dir, source });
    assert.deepEqual(installer.status().targets.map((x) => x.id), ['agents', 'claude']);

    const target = join(dir, '.claude', 'skills', 'godot-mobile-test', 'SKILL.md');
    assert.equal(existsSync(target), false);

    const installRes = installer.install('claude');
    assert.equal(installRes.ok, true);
    assert.equal(existsSync(target), true);
    assert.ok(readFileSync(target, 'utf8').includes('v1'));

    const status = installer.status();
    const claude = status.targets.find((s) => s.id === 'claude');
    assert.ok(claude);
    assert.equal(claude.upToDate, true);
    const agents = status.targets.find((s) => s.id === 'agents');
    assert.ok(agents);
    assert.equal(agents.installed, false);

    writeFileSync(source, 'v2');
    const status2 = installer.status();
    const claude2 = status2.targets.find((s) => s.id === 'claude');
    assert.ok(claude2);
    assert.equal(claude2.upToDate, false);

    const nope = installer.install('nope');
    assert.equal(nope.ok, false);

    const missing = createSkillInstaller({ home: dir, source: join(dir, 'does-not-exist.md') });
    const missingRes = missing.install('claude');
    assert.equal(missingRes.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
