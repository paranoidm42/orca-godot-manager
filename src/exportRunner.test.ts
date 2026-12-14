import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  customWebRunner,
  godotWebRunner,
  selectWebRunner,
  splitFirstToken,
} from './exportRunner'
import type { WebExportContext } from './exportRunner'

const linuxRoot = '/home/tester/proj'
const winRoot = 'C:\\Users\\tester\\proj'
const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe'

function baseContext(overrides: Partial<WebExportContext> = {}): WebExportContext {
  return {
    platform: 'linux',
    projectRoot: linuxRoot,
    godot: '/usr/bin/godot',
    preset: 'Web Release',
    outputDir: 'build/web',
    customCommand: '',
    ...overrides,
  }
}

test('selectWebRunner chooses godot-web for blank and whitespace custom command', () => {
  assert.equal(selectWebRunner(baseContext({ customCommand: '' })).id, 'godot-web')
  assert.equal(selectWebRunner(baseContext({ customCommand: '   \t\n' })).id, 'godot-web')
  assert.equal(selectWebRunner(baseContext({ customCommand: 'npm run web' })).id, 'custom-web')
})

test('godot runner creates linux web export plan', () => {
  const plan = godotWebRunner.plan(
    baseContext({
      platform: 'linux',
      projectRoot: linuxRoot,
      outputDir: 'build/web',
      preset: 'Web Release',
    }),
  )

  assert.deepEqual(plan, {
    steps: [
      {
        label: 'Import project',
        command: '/usr/bin/godot',
        args: ['--headless', '--path', linuxRoot, '--import'],
        cwd: linuxRoot,
        env: {},
      },
      {
        label: 'Export Web',
        command: '/usr/bin/godot',
        args: [
          '--headless',
          '--path',
          linuxRoot,
          '--export-release',
          'Web Release',
          '/home/tester/proj/build/web/index.html',
        ],
        cwd: linuxRoot,
        env: {},
      },
    ],
    outputDir: '/home/tester/proj/build/web',
    indexFile: '/home/tester/proj/build/web/index.html',
    error: '',
  })
})

test('godot runner creates win32 web export plan with backslash paths', () => {
  const plan = godotWebRunner.plan(
    baseContext({
      platform: 'win32',
      projectRoot: winRoot,
      outputDir: 'build/web',
      preset: 'Web Release',
    }),
  )

  assert.deepEqual(plan, {
    steps: [
      {
        label: 'Import project',
        command: '/usr/bin/godot',
        args: ['--headless', '--path', winRoot, '--import'],
        cwd: winRoot,
        env: {},
      },
      {
        label: 'Export Web',
        command: '/usr/bin/godot',
        args: [
          '--headless',
          '--path',
          winRoot,
          '--export-release',
          'Web Release',
          'C:\\Users\\tester\\proj\\build\\web\\index.html',
        ],
        cwd: winRoot,
        env: {},
      },
    ],
    outputDir: 'C:\\Users\\tester\\proj\\build\\web',
    indexFile: 'C:\\Users\\tester\\proj\\build\\web\\index.html',
    error: '',
  })
})

const invalidOutputDirs = ['', '/abs', '\\abs', 'C:\\x', '../x', 'a/../../x', 'D:/x']

for (const outputDir of invalidOutputDirs) {
  test(`godot runner rejects invalid outputDir ${JSON.stringify(outputDir)} on win32`, () => {
    const plan = godotWebRunner.plan(
      baseContext({
        platform: 'win32',
        projectRoot: winRoot,
        outputDir,
      }),
    )

    assert.deepEqual(plan, {
      steps: [],
      outputDir: '',
      indexFile: '',
      error: 'Web output folder must be inside the project.',
    })
  })
}

test('godot runner allows nested output folder out/web', () => {
  const plan = godotWebRunner.plan(
    baseContext({
      platform: 'win32',
      projectRoot: winRoot,
      outputDir: 'out/web',
    }),
  )

  assert.equal(plan.error, '')
  assert.equal(plan.outputDir, 'C:\\Users\\tester\\proj\\out\\web')
  assert.equal(plan.indexFile, 'C:\\Users\\tester\\proj\\out\\web\\index.html')
})

test('godot runner rejects missing godot executable', () => {
  const plan = godotWebRunner.plan(baseContext({ godot: '   ' }))

  assert.deepEqual(plan, {
    steps: [],
    outputDir: '',
    indexFile: '',
    error: 'Godot executable is not set.',
  })
})

test('godot runner rejects missing preset', () => {
  const plan = godotWebRunner.plan(baseContext({ preset: '   ' }))

  assert.deepEqual(plan, {
    steps: [],
    outputDir: '',
    indexFile: '',
    error: 'No Web export preset set.',
  })
})

test('custom runner uses /bin/sh on linux with export environment', () => {
  const command = 'npm run web'
  const plan = customWebRunner.plan(
    baseContext({
      platform: 'linux',
      projectRoot: linuxRoot,
      outputDir: 'out/web',
      customCommand: command,
    }),
  )

  assert.deepEqual(plan, {
    steps: [
      {
        label: 'Custom web build',
        command: '/bin/sh',
        args: ['-c', command],
        cwd: linuxRoot,
        env: {
          GODOT: '/usr/bin/godot',
          WEB_OUTPUT_DIR: '/home/tester/proj/out/web',
          WEB_PRESET: 'Web Release',
        },
      },
    ],
    outputDir: '/home/tester/proj/out/web',
    indexFile: '/home/tester/proj/out/web/index.html',
    error: '',
  })
})

test('custom runner defaults to cmd.exe on win32', () => {
  const plan = customWebRunner.plan(
    baseContext({
      platform: 'win32',
      projectRoot: winRoot,
      outputDir: 'out/web',
      customCommand: 'npm run web',
    }),
  )

  assert.equal(plan.steps[0].command, 'cmd.exe')
  assert.deepEqual(plan.steps[0].args, ['/d', '/s', '/c', '"npm run web"'])
  assert.equal(plan.steps[0].env.GODOT, '/usr/bin/godot')
  assert.equal(plan.steps[0].env.WEB_OUTPUT_DIR, 'C:\\Users\\tester\\proj\\out\\web')
  assert.equal(plan.steps[0].env.WEB_PRESET, 'Web Release')
})

test('custom runner uses comSpec override on win32', () => {
  const comSpec = 'C:\\Windows\\System32\\cmd.exe'
  const plan = customWebRunner.plan(
    baseContext({
      platform: 'win32',
      projectRoot: winRoot,
      outputDir: 'out/web',
      customCommand: 'npm run web',
      comSpec,
    }),
  )

  assert.equal(plan.steps[0].command, comSpec)
  assert.deepEqual(plan.steps[0].args, ['/d', '/s', '/c', '"npm run web"'])
})

test('custom runner replaces bash and sh first tokens with gitBash on win32', () => {
  const cases = [
    ['bash tools/web_build.sh', ['tools/web_build.sh']],
    ['sh x.sh', ['x.sh']],
    ['BASH.EXE x', ['x']],
    ['bash "my dir/build.sh" --fast', ['my dir/build.sh', '--fast']],
    ['bash', []],
    ['bash a.sh && bash b.sh', ['-c', 'bash a.sh && bash b.sh']],
  ] as const

  for (const [customCommand, args] of cases) {
    const plan = customWebRunner.plan(
      baseContext({
        platform: 'win32',
        projectRoot: winRoot,
        outputDir: 'out/web',
        customCommand,
        gitBash,
      }),
    )

    assert.equal(plan.steps[0].command, gitBash)
    assert.deepEqual(plan.steps[0].args, [...args])
  }
})

test('custom runner does not replace npm command with gitBash on win32', () => {
  const plan = customWebRunner.plan(
    baseContext({
      platform: 'win32',
      projectRoot: winRoot,
      outputDir: 'out/web',
      customCommand: 'npm run web',
      gitBash,
    }),
  )

  assert.equal(plan.steps[0].args[3], '"npm run web"')
})

test('custom runner does not replace bash without gitBash on win32', () => {
  const plan = customWebRunner.plan(
    baseContext({
      platform: 'win32',
      projectRoot: winRoot,
      outputDir: 'out/web',
      customCommand: 'bash tools/web_build.sh',
    }),
  )

  assert.equal(plan.steps[0].args[3], '"bash tools/web_build.sh"')
})

test('custom runner does not replace first token bashful with gitBash on win32', () => {
  const plan = customWebRunner.plan(
    baseContext({
      platform: 'win32',
      projectRoot: winRoot,
      outputDir: 'out/web',
      customCommand: 'bashful x',
      gitBash,
    }),
  )

  assert.equal(plan.steps[0].args[3], '"bashful x"')
})

test('splitFirstToken handles quoted head', () => {
  const command = '"C:\\Program Files\\Git\\bin\\bash.exe" tools/web_build.sh'

  assert.deepEqual(splitFirstToken(command), {
    head: '"C:\\Program Files\\Git\\bin\\bash.exe"',
    rest: 'tools/web_build.sh',
  })
})

test('splitFirstToken handles leading and extra whitespace', () => {
  assert.deepEqual(splitFirstToken('   bash    tools/web_build.sh   '), {
    head: 'bash',
    rest: 'tools/web_build.sh',
  })
})

test('splitFirstToken handles a single token', () => {
  assert.deepEqual(splitFirstToken('bash'), {
    head: 'bash',
    rest: '',
  })
})
