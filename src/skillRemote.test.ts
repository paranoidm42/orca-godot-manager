import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installServerSkill } from './skillRemote.ts';

test('success: code 0 => ok true and correct ssh args', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skillremote-'));
  try {
    const src = join(dir, 'SKILL.md');
    writeFileSync(src, 'hello skill');
    const calls: Array<[string, string[]]> = [];
    const exec = async (file: string, args: string[]) => {
      calls.push([file, args]);
      return { code: 0, stdout: '', stderr: '' };
    };
    const result = await installServerSkill({
      source: src,
      target: 'dev@host',
      exec,
      env: {},
    });
    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    const [file, args] = calls[0]!;
    assert.equal(file, 'ssh');
    assert.ok(args.includes('BatchMode=yes'));
    const ddIdx = args.indexOf('--');
    assert.ok(ddIdx >= 0);
    assert.equal(args[ddIdx + 1], 'dev@host');
    const cmd = args[ddIdx + 2] ?? '';
    assert.ok(cmd.includes('.claude/skills/godot-mobile-test-server'));
    assert.ok(cmd.includes('.agents/skills/godot-mobile-test-server'));
    assert.ok(cmd.includes(Buffer.from('hello skill').toString('base64')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid target => ok false and exec never called', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skillremote-'));
  try {
    const src = join(dir, 'SKILL.md');
    writeFileSync(src, 'hello skill');
    let called = 0;
    const exec = async () => {
      called += 1;
      return { code: 0, stdout: '', stderr: '' };
    };
    for (const target of ['-oProxyCommand=x', 'a b']) {
      const result = await installServerSkill({
        source: src,
        target,
        exec,
        env: {},
      });
      assert.equal(result.ok, false);
    }
    assert.equal(called, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('code 255 with Permission denied => ok false with informative message', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skillremote-'));
  try {
    const src = join(dir, 'SKILL.md');
    writeFileSync(src, 'hello skill');
    const exec = async () => ({
      code: 255,
      stdout: '',
      stderr: 'Permission denied (publickey).',
    });
    const result = await installServerSkill({
      source: src,
      target: 'dev@host',
      exec,
      env: {},
    });
    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.ok(result.message.includes('Permission denied'));
      assert.ok(result.message.includes('key login'));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing source path => ok false with missing message and exec not called', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skillremote-'));
  try {
    const src = join(dir, 'does-not-exist.md');
    let called = 0;
    const exec = async () => {
      called += 1;
      return { code: 0, stdout: '', stderr: '' };
    };
    const result = await installServerSkill({
      source: src,
      target: 'dev@host',
      exec,
      env: {},
    });
    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.ok(result.message.toLowerCase().includes('missing'));
    }
    assert.equal(called, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('exec that throws => ok false', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'skillremote-'));
  try {
    const src = join(dir, 'SKILL.md');
    writeFileSync(src, 'hello skill');
    const exec = async () => {
      throw new Error('boom');
    };
    const result = await installServerSkill({
      source: src,
      target: 'dev@host',
      exec,
      env: {},
    });
    assert.equal(result.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
