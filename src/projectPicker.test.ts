import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolvePicked, rememberProject, pickFolder } from './projectPicker.ts'
import type { Run } from './projectPicker.ts'

function memStorage(): { get(k: string): Promise<unknown>; set(k: string, v: any): Promise<unknown>; delete(k: string): Promise<unknown>; map: Map<string, unknown> } {
  const map = new Map<string, unknown>()
  return {
    map,
    async get(k) { return map.get(k) },
    async set(k, v) { map.set(k, v); return v },
    async delete(k) { map.delete(k); return true },
  }
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'pp-test-'))
}

test('empty storage and no configured root resolves empty and run never called', async () => {
  const storage = memStorage()
  let calls = 0
  const run: Run = async () => { calls++; return { code: 0, stdout: '', stderr: '' } }
  const res = await resolvePicked(storage, run, '')
  assert.deepEqual(res.projects, [])
  assert.equal(res.activePath, '')
  assert.equal(res.branch, '')
  assert.equal(calls, 0)
})

test('missing selectedProject is deleted and legacy lastGodotProject with project.godot is used', async () => {
  const dir = tempDir()
  try {
    const valid = join(dir, 'legacy')
    mkdirSync(valid)
    writeFileSync(join(valid, 'project.godot'), '')
    const storage = memStorage()
    storage.map.set('selectedProject', join(dir, 'gone'))
    storage.map.set('lastGodotProject', valid)
    const run: Run = async () => ({ code: 1, stdout: '', stderr: '' })
    const res = await resolvePicked(storage, run, '')
    assert.equal(storage.map.has('selectedProject'), false)
    assert.equal(res.activePath, valid)
    assert.equal(res.projects.length, 1)
    assert.equal(res.projects[0].path, valid)
    assert.equal(res.projects[0].active, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('git worktrees listed with branch and active branch returned', async () => {
  const dir = tempDir()
  try {
    const repo = join(dir, 'repo')
    const wt2 = join(dir, 'wt2')
    mkdirSync(repo)
    mkdirSync(wt2)
    const porcelain = [
      `worktree ${repo}`,
      'HEAD abc',
      'branch refs/heads/main',
      '',
      `worktree ${wt2}`,
      'HEAD def',
      'branch refs/heads/feature',
      '',
    ].join('\n')
    const run: Run = async (cmd, args) => {
      if (cmd === 'git' && args[2] === 'rev-parse') {
        return { code: 0, stdout: repo + '\n', stderr: '' }
      }
      if (cmd === 'git' && args[2] === 'worktree') {
        return { code: 0, stdout: porcelain, stderr: '' }
      }
      return { code: 1, stdout: '', stderr: '' }
    }
    const storage = memStorage()
    storage.map.set('selectedProject', repo)
    const res = await resolvePicked(storage, run, '')
    assert.equal(res.activePath, repo)
    assert.equal(res.branch, 'main')
    assert.equal(res.projects.length, 2)
    const byPath = new Map(res.projects.map((p) => [p.path, p]))
    assert.equal(byPath.get(repo)?.branch, 'main')
    assert.equal(byPath.get(repo)?.active, true)
    assert.equal(byPath.get(wt2)?.branch, 'feature')
    assert.equal(byPath.get(wt2)?.active, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rememberProject keeps newest first without duplicates max 8', async () => {
  const storage = memStorage()
  const dirs: string[] = []
  const dir = tempDir()
  try {
    for (let i = 0; i < 10; i++) {
      const p = join(dir, `p${i}`)
      mkdirSync(p)
      dirs.push(p)
    }
    for (const p of dirs) {
      await rememberProject(storage, p)
    }
    const recent = storage.map.get('recentProjects') as string[]
    assert.equal(recent.length, 8)
    assert.equal(recent[0], dirs[9])
    assert.equal(recent[1], dirs[8])
    assert.equal(recent[7], dirs[2])
    await rememberProject(storage, dirs[5])
    const recent2 = storage.map.get('recentProjects') as string[]
    assert.equal(recent2.length, 8)
    assert.equal(recent2[0], dirs[5])
    const uniq = new Set(recent2)
    assert.equal(uniq.size, recent2.length)
    assert.equal(storage.map.get('selectedProject'), dirs[5])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('pickFolder on linux uses kdialog only when zenity returns code -1', async () => {
  const calls: string[] = []
  const run: Run = async (cmd) => {
    calls.push(cmd)
    if (cmd === 'zenity') return { code: -1, stdout: '', stderr: '' }
    if (cmd === 'kdialog') return { code: 0, stdout: '/picked\n', stderr: '' }
    return { code: 1, stdout: '', stderr: '' }
  }
  const res = await pickFolder(run, 'linux')
  assert.deepEqual(calls, ['zenity', 'kdialog'])
  assert.equal(res.ok, true)
  assert.equal(res.path, '/picked')
})

test('pickFolder on linux code 1 with empty stdout means No folder chosen', async () => {
  const calls: string[] = []
  const run: Run = async (cmd) => {
    calls.push(cmd)
    return { code: 1, stdout: '', stderr: '' }
  }
  const res = await pickFolder(run, 'linux')
  assert.deepEqual(calls, ['zenity'])
  assert.equal(res.ok, false)
  assert.equal(res.path, '')
  assert.equal(res.message, 'No folder chosen.')
})
