import { describe, expect, test } from 'claude-code/testing'

import { CODEX_GIT } from './actions'
import {
  AGENTS_FILES,
  AGY_APP_BIN,
  AGY_FIVE_HOURS,
  AGY_FORBIDDEN_FLAGS,
  AGY_HOME_REL,
  AGY_MAX_CASES,
  AGY_MAX_DIRS,
  AGY_PRINT_TIMEOUT_S,
  AGY_SCRUB,
  AGY_UNSET,
  AGY_UNSET_PREFIXES,
  AGY_WEEKLY,
  agyArgv,
  agyBinsToTry,
  agyCard,
  agyCasesSaid,
  agyEnv,
  agyFailureOf,
  agyLogin,
  agySettings,
  agyUsageOf,
  agyWatch,
  agyWhy,
  badPath,
  configOk,
  familyOf,
  gitPathOf,
  keptOutChange,
  mcpConfigOk,
  quotaFailure,
  readAgyEvents,
  readAgyModels,
  readAgyUsage,
  realPathList,
  scrubArgv,
  toolDirs,
  usageBlock,
  type AgyEnd,
  type PathLook,
} from './agy'
import { AGY_B1, AGY_B2, AGY_B2_ERR, AGY_B3, AGY_B6, AGY_F1, AGY_G1, AGY_G4, AGY_HOME_CONFIG, AGY_MODELS_OUT, AGY_N1, AGY_USAGE_OUT, AGY_WT2 } from './agysamples'
import { AGY_FULLSTACK_RUNG, AGY_LADDER, AGY_OTHERS_RUNG, AGY_ROUTED, AGY_TIER, agyFromSaid, agyLabel, agyModelFor, agyNames, agyNext, agyRung, agyStart } from './agytable'
import { applyOps, newTracker, type Op, type Tracker } from './board'
import { triedKey } from './cursorswitch'
import { redact } from './memory'

const MODEL = AGY_LADDER[0] ?? ''
const VIEWS = { board: '/repo/.crew/codex/board.md', cases: '/repo/.crew/codex/cases.md', threads: '/repo/.crew/threads', memories: '/repo/.crew/memory.jsonl' }

/** The flags spec 3.1 says never to give, as written there. */
const NEVER = ['--dangerously-skip-permissions', '--mode auto', '--add-dir', '--remote-control', '--remote-agent', '--agent', '--project', '--new-project', '--prompt-interactive']

/** The result line of a sample, its fields read. */
const resultOf = (stream: string): Record<string, unknown> => {
  const line = stream.split('\n').find(l => l.includes('"event":"result"')) ?? '{}'
  return (JSON.parse(line) as { result: Record<string, unknown> }).result
}

/** A sample with its result's response swapped for another. */
const answering = (stream: string, response: string): string =>
  stream
    .split('\n')
    .map(l => {
      if (!l.includes('"event":"result"')) return l
      const ev = JSON.parse(l) as { result: Record<string, unknown> }
      return JSON.stringify({ ...ev, result: { ...ev.result, response } })
    })
    .join('\n')

const ANSWER = { report: '加上計算機和測試，測試通過', actions: [{ tool: 'thread_post', input: '{"item":"AC-1","to":"qa","text":"好了"}' }], commit: 'TASK-003: 加上計算機' }

describe('the routing table for Antigravity', () => {
  test('the table sends only the full-stack to Antigravity by default (after Cursor); the ladder climbs one rung at a time and stops at the top', () => {
    expect(AGY_ROUTED).toEqual(['fullstack'])
    expect(AGY_LADDER.length).toBe(3)
    expect(new Set(AGY_LADDER).size).toBe(3)
    expect(agyNext(AGY_LADDER[0] ?? '')).toBe(AGY_LADDER[1])
    expect(agyNext(AGY_LADDER[1] ?? '')).toBe(AGY_LADDER[2])
    expect(agyNext(AGY_LADDER[2] ?? '')).toBeUndefined()
    expect(agyNext('a-pinned-model')).toBeUndefined()
  })

  test('the full-stack starts by size: S and M on the first rung, L the second, XL the third; none said, the first', () => {
    expect(AGY_FULLSTACK_RUNG).toEqual({ S: 0, M: 0, L: 1, XL: 2 })
    expect([agyModelFor('fullstack', 'S'), agyModelFor('fullstack', 'M'), agyModelFor('fullstack', 'L'), agyModelFor('fullstack', 'XL'), agyModelFor('fullstack', undefined)]).toEqual([AGY_LADDER[0], AGY_LADDER[0], AGY_LADDER[1], AGY_LADDER[2], AGY_LADDER[0]])
    // AGY_TIER is the full-stack's by size.
    expect([AGY_TIER.S, AGY_TIER.M, AGY_TIER.L, AGY_TIER.XL]).toEqual([AGY_LADDER[0], AGY_LADDER[0], AGY_LADDER[1], AGY_LADDER[2]])
    expect(agyStart('fullstack')).toBe(AGY_LADDER[0])
    expect(agyFromSaid('fullstack')).toBe(`依難易度從 ${agyLabel(AGY_LADDER[0] ?? '')} 起`)
  })

  test('every other role starts on the second rung whatever the size; the rung above it is the third', () => {
    expect(AGY_OTHERS_RUNG).toBe(1)
    for (const role of ['pm', 'qa', 'uiux', 'techlead']) {
      for (const tier of ['S', 'M', 'L', 'XL', undefined] as const) expect(agyModelFor(role, tier)).toBe(AGY_LADDER[1])
      expect(agyStart(role)).toBe(AGY_LADDER[1])
      expect(agyNext(agyStart(role))).toBe(AGY_LADDER[2])
      expect(agyFromSaid(role)).toBe(`不分難易度從 ${agyLabel(AGY_LADDER[1] ?? '')} 起`)
    }
  })

  test('a piece tried on Cursor before starts a rung higher on Antigravity, never past the top', () => {
    expect([agyModelFor('fullstack', 'S', true), agyModelFor('fullstack', 'M', true), agyModelFor('fullstack', 'L', true), agyModelFor('fullstack', 'XL', true), agyModelFor('fullstack', undefined, true)]).toEqual([AGY_LADDER[1], AGY_LADDER[1], AGY_LADDER[2], AGY_LADDER[2], AGY_LADDER[1]])
    expect(agyModelFor('qa', 'S', true)).toBe(AGY_LADDER[2])
    expect(agyRung('fullstack', 'XL', true)).toBe(AGY_LADDER.length - 1)
    expect(agyRung('pm', 'XL', true)).toBe(AGY_LADDER.length - 1)
    expect(agyRung('fullstack', 'S', false)).toBe(0)
  })

  test('a model reads as agy listed it, else as its id', () => {
    agyNames.clear()
    expect(agyLabel(MODEL)).toBe(MODEL)
    agyNames.set(MODEL, 'Hydrogen (High)')
    expect(agyLabel(MODEL)).toBe('Hydrogen (High)')
    agyNames.clear()
  })
})

describe('the command crew runs (spec 3.1)', () => {
  test('exactly the flags of spec 3.1, in order', () => {
    expect(agyArgv({ bin: '/a/agy', prompt: 'p', model: MODEL, settings: '{"s":1}' })).toEqual([
      '/a/agy', '-p', 'p', '--model', MODEL, '--sandbox', '--mode', 'accept-edits', '--disable-slash-commands', '--settings', '{"s":1}', '--output-format', 'stream-json', '--print-timeout', `${AGY_PRINT_TIMEOUT_S}s`,
    ])
    expect(agyArgv({ bin: 'agy', prompt: 'p', model: MODEL, settings: '{}', timeoutS: 90 }).slice(-2)).toEqual(['--print-timeout', '90s'])
  })

  test('none of the nine flags spec 3.1 forbids, whatever the prompt holds', () => {
    expect(AGY_FORBIDDEN_FLAGS).toEqual(NEVER)
    const argv = agyArgv({ bin: '/a/agy', prompt: '--dangerously-skip-permissions --mode auto --add-dir /', model: MODEL, settings: '{}', conversation: 'c-1' })
    for (const flag of NEVER) {
      const [name, value] = flag.split(' ')
      const at = argv.indexOf(name ?? '')
      expect(value === undefined ? at : at >= 0 && argv[at + 1] === value ? at : -1).toBe(-1)
    }
    expect(argv[argv.indexOf('--mode') + 1]).toBe('accept-edits')
  })

  test('a prompt that starts with - gets a newline in front, so it never reads as a flag', () => {
    const argv = agyArgv({ bin: 'agy', prompt: '--agent x', model: MODEL, settings: '{}' })
    expect(argv[2]).toBe('\n--agent x')
    expect(argv).not.toContain('--agent x')
    expect(agyArgv({ bin: 'agy', prompt: '做 TASK-1', model: MODEL, settings: '{}' })[2]).toBe('做 TASK-1')
  })

  test('a wake goes on with its conversation; an id that would read as a flag starts a new one', () => {
    const conversation = String(resultOf(AGY_F1).conversation_id)
    expect(agyArgv({ bin: 'agy', prompt: 'p', model: MODEL, settings: '{}', conversation }).slice(-2)).toEqual(['--conversation', conversation])
    expect(agyArgv({ bin: 'agy', prompt: 'p', model: MODEL, settings: '{}', conversation: '--remote-agent' })).not.toContain('--conversation')
    expect(agyArgv({ bin: 'agy', prompt: 'p', model: MODEL, settings: '{}' })).not.toContain('--conversation')
  })
})

describe('the settings of a run (spec 3.2)', () => {
  const tooldirs = ['/h/.local/share/fnm/node-versions/v24/installation', '/h/.cargo/bin']

  test('the full-stack in a worktree: writes the workspace but not its .git or .agents; the main repo\'s .git read, not written', () => {
    const s = agySettings({ ws: '/w/wt', writes: true, worktree: true, gitcommon: '/w/main/.git', tooldirs })
    expect(s).toEqual({
      text: '{"toolPermission":"proceed-in-sandbox","enableTerminalSandbox":true,"allowNonWorkspaceAccess":false,"permissions":{"allow":["read_file(/h/.local/share/fnm/node-versions/v24/installation)","read_file(/h/.cargo/bin)","read_file(/w/main/.git)"],"deny":["mcp(*)","read_url(*)","execute_url(*)","write_file(/w/wt/.agents)","write_file(/w/wt/.git)","write_file(/w/main/.git)"]}}',
    })
  })

  test('another role only reads: the two .git/.agents denies are one deny of the whole workspace', () => {
    const s = agySettings({ ws: '/w/wt', writes: false, worktree: true, gitcommon: '/w/main/.git', tooldirs })
    expect(s).toEqual({
      text: '{"toolPermission":"proceed-in-sandbox","enableTerminalSandbox":true,"allowNonWorkspaceAccess":false,"permissions":{"allow":["read_file(/h/.local/share/fnm/node-versions/v24/installation)","read_file(/h/.cargo/bin)","read_file(/w/main/.git)"],"deny":["mcp(*)","read_url(*)","execute_url(*)","write_file(/w/wt)","write_file(/w/main/.git)"]}}',
    })
  })

  test('a plain repo (its .git a folder) adds no git rules, even when crew knows the git dir', () => {
    expect(agySettings({ ws: '/repo', writes: false, worktree: false, gitcommon: '/repo/.git', tooldirs: [] })).toEqual({
      text: '{"toolPermission":"proceed-in-sandbox","enableTerminalSandbox":true,"allowNonWorkspaceAccess":false,"permissions":{"allow":[],"deny":["mcp(*)","read_url(*)","execute_url(*)","write_file(/repo)"]}}',
    })
    expect(agySettings({ ws: '/repo', writes: true, worktree: false, tooldirs: [] })).toEqual({
      text: '{"toolPermission":"proceed-in-sandbox","enableTerminalSandbox":true,"allowNonWorkspaceAccess":false,"permissions":{"allow":[],"deny":["mcp(*)","read_url(*)","execute_url(*)","write_file(/repo/.agents)","write_file(/repo/.git)"]}}',
    })
  })

  test('a worktree whose main .git crew could not find runs nothing', () => {
    expect(agySettings({ ws: '/w/wt', writes: true, worktree: true, tooldirs: [] })).toEqual({ bad: '/w/wt/.git' })
  })

  test('a workspace or main .git with ( ) * , or a newline: no run, the path named', () => {
    for (const ws of ['/w/a(b', '/w/a)b', '/w/a*b', '/w/a,b', '/w/a\nb']) {
      expect(badPath(ws)).toBe(true)
      expect(agySettings({ ws, writes: true, worktree: false, tooldirs: [] })).toEqual({ bad: ws })
    }
    expect(agySettings({ ws: '/w/wt', writes: true, worktree: true, gitcommon: '/w/m,ain/.git', tooldirs: [] })).toEqual({ bad: '/w/m,ain/.git' })
    expect(badPath('/h/My Tools/bin')).toBe(false)
  })

  test('a tool folder crew cannot put in a rule is left out alone', () => {
    const s = agySettings({ ws: '/w', writes: true, worktree: false, tooldirs: ['/h/a*/bin', '/h/ok/bin', '/h/b(1)/bin'] })
    expect('text' in s ? (JSON.parse(s.text) as { permissions: { allow: string[] } }).permissions.allow : []).toEqual(['read_file(/h/ok/bin)'])
  })
})

describe('the environment of a run (spec 3.3)', () => {
  test("crew's home, the sign-in in a file, the workspace and whether the role writes; PATH and TMPDIR passed", () => {
    expect(agyEnv({ home: '/h/.claude/crew-engines/agy/home', path: '/usr/bin:/h/t/bin', tmpdir: '/t/', ws: '/w', writes: true })).toEqual({
      HOME: '/h/.claude/crew-engines/agy/home',
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
      PATH: '/usr/bin:/h/t/bin',
      TMPDIR: '/t/',
      CREW_AGY_WORKSPACE: '/w',
      CREW_AGY_WRITES: '1',
    })
    expect(agyEnv({ home: '/c', path: '/usr/bin', ws: '/w', writes: false }).CREW_AGY_WRITES).toBe('0')
  })

  test('crew\'s checks (models, usage) carry no CREW_AGY_ variable; no variable that should be gone is set, even empty', () => {
    const check = agyEnv({ home: '/c', path: '/usr/bin', tmpdir: '/t' })
    expect(Object.keys(check).filter(k => k.startsWith('CREW_AGY_'))).toEqual([])
    expect(Object.keys(check).sort()).toEqual(['AGY_CLI_FORCE_FILE_TOKEN_STORAGE', 'HOME', 'PATH', 'TMPDIR'])
    for (const env of [check, agyEnv({ home: '/c', path: '/usr/bin', ws: '/w', writes: true })]) {
      for (const k of Object.keys(env)) {
        expect(AGY_UNSET.includes(k)).toBe(false)
        expect(AGY_UNSET_PREFIXES.some(p => k.startsWith(p))).toBe(false)
      }
    }
  })

  test('agy is started through sh and env, every one of the nine variables taken out with -u', () => {
    expect(AGY_UNSET).toEqual(['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_GENAI_USE_ENTERPRISE', 'AGY_ADC_AUTH', 'AGY_ACCOUNT'])
    const argv = scrubArgv('/a/agy', ['-p', 'x'])
    expect(argv.slice(0, 5)).toEqual(['/bin/sh', '-c', AGY_SCRUB, 'crew-agy-env', '/usr/bin/env'])
    expect(argv.slice(5, 5 + 18)).toEqual(AGY_UNSET.flatMap(n => ['-u', n]))
    expect(argv.slice(-3)).toEqual(['/a/agy', '-p', 'x'])
    for (const n of AGY_UNSET) expect(argv[argv.indexOf(n) - 1]).toBe('-u')
  })

  test('the shell takes out every ANTIGRAVITY_ and GEMINI_ variable of a made-up environment, and stops at a name it cannot pass on', () => {
    // The shell's own awk filter, as AGY_SCRUB spells it, applied to a made-up ENVIRON: the names it would print, each then an `-u`.
    const awk = /k ~ \/(.+?)\/\) \{ if \(k !~ \/(.+?)\/\) bad = 1/.exec(AGY_SCRUB)
    expect(awk).not.toBeNull()
    const picks = new RegExp(awk?.[1] ?? '$^')
    const plain = new RegExp(awk?.[2] ?? '$^')
    const environ = ['PATH', 'HOME', 'GEMINI_API_KEY', 'GEMINI_FOO', 'GEMINI_', 'ANTIGRAVITY_HOME', 'ANTIGRAVITY_X_2', 'MY_GEMINI_KEY', 'XGEMINI_', 'antigravity_lower', 'GOOGLE_API_KEY']
    const out = environ.filter(k => picks.test(k))
    expect(out).toEqual(['GEMINI_API_KEY', 'GEMINI_FOO', 'GEMINI_', 'ANTIGRAVITY_HOME', 'ANTIGRAVITY_X_2'])
    expect(out.every(k => plain.test(k))).toBe(true)
    expect(plain.test('GEMINI_A-B')).toBe(false)
    // What the shell does with them: an -u each before the fixed ones, then env runs agy; a name it cannot pass stops it before agy.
    expect(AGY_SCRUB).toContain('/usr/bin/awk')
    expect(AGY_SCRUB).toContain('for v in $names; do set -- -u "$v" "$@"; done')
    expect(AGY_SCRUB).toContain('exit 125')
    expect(AGY_SCRUB.trim().endsWith('exec "$e" "$@"')).toBe(true)
    expect(AGY_SCRUB.startsWith('e=$1; shift')).toBe(true)
  })

  test('PATH entries under the home become their real paths; others, and ones that lead nowhere, stay', async () => {
    const real = new Map([['/h/.local/state/fnm_multishells/1/bin', '/h/.local/share/fnm/node-versions/v24/installation/bin'], ['/h/bin', '/h/bin']])
    expect(await realPathList('/h/.local/state/fnm_multishells/1/bin:/usr/bin:/h/gone/bin:/h/bin:/homer/bin', '/h', p => real.get(p))).toBe(
      '/h/.local/share/fnm/node-versions/v24/installation/bin:/usr/bin:/h/gone/bin:/h/bin:/homer/bin',
    )
  })
})

describe('the tool folders the sandbox may read (spec 3.5)', () => {
  const HOME = '/h'
  const WS = '/h/code/app'
  /** A machine: each folder or file there, a link to where it leads. */
  const machine = (dirs: string[], files: string[] = [], links: Record<string, string> = {}): PathLook => {
    const d = new Set(dirs)
    const f = new Set(files)
    return p => {
      const real = links[p] ?? p
      return d.has(real) ? { real, dir: true } : f.has(real) ? { real, dir: false } : undefined
    }
  }
  const run = (path: string[], look: PathLook) => toolDirs({ path, home: HOME, ws: WS, look })

  test("fnm's node: the install's root, past a bin beside a lib, through the link the shell put on PATH", async () => {
    const inst = '/h/.local/share/fnm/node-versions/v24.15.0/installation'
    const look = machine([HOME, `${inst}/bin`, `${inst}/lib`], [], { '/h/.local/state/fnm_multishells/9/bin': `${inst}/bin` })
    expect(await run(['/h/.local/state/fnm_multishells/9/bin', `${inst}/bin`], look)).toEqual([inst])
  })

  test('~/.local/bin beside ~/.local/lib: ~/.local is one no folder may be, so the bin itself', async () => {
    expect(await run(['/h/.local/bin'], machine([HOME, '/h/.local/bin', '/h/.local/lib']))).toEqual(['/h/.local/bin'])
  })

  test('~/.cargo/bin with no lib beside it: itself', async () => {
    expect(await run(['/h/.cargo/bin'], machine([HOME, '/h/.cargo/bin']))).toEqual(['/h/.cargo/bin'])
  })

  test('~/bin beside ~/lib: never the home itself, so the bin', async () => {
    expect(await run(['/h/bin'], machine([HOME, '/h/bin', '/h/lib']))).toEqual(['/h/bin'])
    expect(await run(['/h'], machine([HOME]))).toEqual([])
  })

  test('system folders are readable already: left out', async () => {
    expect(await run(['/usr/bin', '/bin', '/opt/homebrew/bin'], machine([HOME, '/usr/bin', '/bin', '/opt/homebrew/bin', '/opt/homebrew/lib']))).toEqual([])
  })

  test('a folder that is not there, a file, a relative entry or an empty one: left out', async () => {
    expect(await run(['/h/gone/bin', '/h/afile', 'bin', '', '.'], machine([HOME, '/h/bin'], ['/h/afile']))).toEqual([])
  })

  test('kept out: one of the keys and agents\' folders, a folder in one, one holding one, or a link into one', async () => {
    const look = machine([HOME, '/h/.claude/local/bin', '/h/.ssh', '/h/.config/gh/bin', '/h/.config/gcloud/bin', '/h/.gemini', '/h/.docker/bin', '/h/.config'], [], { '/h/sneaky/bin': '/h/.docker/bin' })
    for (const d of ['/h/.claude/local/bin', '/h/.ssh', '/h/.config/gh/bin', '/h/.config/gcloud/bin', '/h/.gemini', '/h/sneaky/bin', '/h/.config']) expect(await run([d], look)).toEqual([])
  })

  test('a link to a kept-out folder counts as that folder: a tool folder inside where it leads is left out', async () => {
    const look = machine([HOME, '/h/dotfiles/ssh/bin', '/h/dotfiles/ssh', '/h/dotfiles/bin', '/h/dotfiles/lib'], [], { '/h/.ssh': '/h/dotfiles/ssh' })
    expect(await run(['/h/dotfiles/ssh/bin'], look)).toEqual([])
    // A root holding where ~/.ssh leads is never one: the bin itself then.
    expect(await run(['/h/dotfiles/bin'], look)).toEqual(['/h/dotfiles/bin'])
  })

  test('one of the wide folders, or one holding one: left out; a folder inside one is fine', async () => {
    const look = machine([HOME, '/h/Documents', '/h/Documents/bin', '/h/Documents/lib', '/h/Library/Application Support', '/h/Library', '/h/.local/share', '/h/.local/state', '/h/.local'])
    for (const d of ['/h/Documents', '/h/Library', '/h/Library/Application Support', '/h/.local/share', '/h/.local/state', '/h/.local']) expect(await run([d], look)).toEqual([])
    // Its root would be ~/Documents: the bin itself.
    expect(await run(['/h/Documents/bin'], look)).toEqual(['/h/Documents/bin'])
  })

  test('the workspace, a folder above it, or a root that is one of them: never; the bin then', async () => {
    const look = machine([HOME, WS, '/h/code', '/h/code/bin', '/h/code/lib', `${WS}/node_modules/.bin`])
    expect(await run([WS], look)).toEqual([])
    expect(await run(['/h/code'], look)).toEqual([])
    expect(await run(['/h/code/bin'], look)).toEqual(['/h/code/bin'])
    expect(await run([`${WS}/node_modules/.bin`], look)).toEqual([`${WS}/node_modules/.bin`])
  })

  test('a path with a bracket, star, comma or newline: that one alone left out', async () => {
    const look = machine([HOME, '/h/tools(x)/bin', '/h/a,b', '/h/ok/bin', '/h/st*r'])
    expect(await run(['/h/tools(x)/bin', '/h/a,b', '/h/ok/bin', '/h/st*r'], look)).toEqual(['/h/ok/bin'])
  })

  test('a root that is the folder of a bad name falls back to the bin, and that too is left out when it holds the name', async () => {
    const look = machine([HOME, '/h/x(1)/bin', '/h/x(1)/lib'])
    expect(await run(['/h/x(1)/bin'], look)).toEqual([])
  })

  test(`each once, at most ${AGY_MAX_DIRS}`, async () => {
    const many = Array.from({ length: 45 }, (_, i) => `/h/t${i}/bin`)
    const look = machine([HOME, ...many])
    const got = await run([many[0] ?? '', ...many, many[1] ?? ''], look)
    expect(got.length).toBe(AGY_MAX_DIRS)
    expect(got).toEqual(many.slice(0, AGY_MAX_DIRS))
  })

  test('the home given by a link is the home it leads to', async () => {
    const look = machine(['/home/x', '/home/x/.cargo/bin'], [], { '/h': '/home/x' })
    expect(await toolDirs({ path: ['/home/x/.cargo/bin', '/home/x'], home: '/h', ws: WS, look })).toEqual(['/home/x/.cargo/bin'])
  })
})

describe('crew asks agy whether it is signed in, and how much is left (spec 2.3)', () => {
  test('`agy models` signed in: every model line, the Fetching line skipped', () => {
    const seen = readAgyModels(AGY_MODELS_OUT)
    const lines = AGY_MODELS_OUT.split('\n').filter(l => l.includes('\t'))
    expect(seen.signedIn).toBe(true)
    expect(seen.out).toBeUndefined()
    expect(seen.models.length).toBe(lines.length)
    expect(seen.models.some(m => m.id.startsWith('Fetching'))).toBe(false)
    for (const m of AGY_LADDER) expect(seen.models.map(x => x.id)).toContain(m)
    expect(seen.models[0]).toEqual({ id: lines[0]?.split('\t')[0], label: lines[0]?.split('\t')[1] })
  })

  test('signed out, by either of the words agy says it in', () => {
    for (const said of ['Fetching available models...\nPlease sign in to view available models\n', 'Launch the CLI without arguments to sign in\n']) {
      expect(readAgyModels(said)).toEqual({ signedIn: false, models: [], out: true })
    }
    expect(readAgyModels('Fetching available models...\n')).toEqual({ signedIn: false, models: [] })
  })

  test('`agy usage`: four fields a line; a reset from 1970 is none', () => {
    const rows = readAgyUsage(AGY_USAGE_OUT)
    expect(rows).toEqual([
      { family: 'Gemini Models', kind: AGY_WEEKLY, left: 100, reset: '2026-12-13T13:10:16Z' },
      { family: 'Gemini Models', kind: AGY_FIVE_HOURS, left: 100, reset: '2026-12-07T02:59:42Z' },
      { family: 'Claude and GPT models', kind: AGY_WEEKLY, left: 100 },
      { family: 'Claude and GPT models', kind: AGY_FIVE_HOURS, left: 100 },
    ])
    expect(readAgyUsage('Gemini Models\tWeekly Limit Remaining\t12.5%\t\nnot a row\nA\tB\tC%\tD\n')).toEqual([{ family: 'Gemini Models', kind: AGY_WEEKLY, left: 12.5 }])
  })

  test("a model's family: gemini ids in Gemini's, any other in the other", () => {
    const other = readAgyModels(AGY_MODELS_OUT).models.find(m => !m.id.startsWith('gemini'))?.id ?? ''
    expect(other).not.toBe('')
    // The ladder's two Gemini rungs on Gemini's quota; its top, Opus on Antigravity, on the other (apart from Claude Code's own).
    expect(AGY_LADDER.map(familyOf)).toEqual(['Gemini Models', 'Gemini Models', 'Claude and GPT models'])
    expect(familyOf(other)).toBe('Claude and GPT models')
  })

  test("a limit at 0% of the model's family blocks it, the weekly one first; another family's does not", () => {
    const other = readAgyModels(AGY_MODELS_OUT).models.find(m => !m.id.startsWith('gemini'))?.id ?? ''
    const rows = readAgyUsage(AGY_USAGE_OUT.replace('Five Hour Limit Remaining\t100%\t2026', 'Five Hour Limit Remaining\t0%\t2026'))
    expect(usageBlock(rows, MODEL)).toEqual({ kind: AGY_FIVE_HOURS, reset: '2026-12-07T02:59:42Z' })
    expect(usageBlock(rows, other)).toBeUndefined()
    const both = rows.map(r => ({ ...r, left: 0 }))
    expect(usageBlock(both, MODEL)).toEqual({ kind: AGY_WEEKLY, reset: '2026-12-13T13:10:16Z' })
    expect(usageBlock(both, other)).toEqual({ kind: AGY_WEEKLY })
    expect(usageBlock(readAgyUsage(AGY_USAGE_OUT), MODEL)).toBeUndefined()
  })
})

describe('what a run said (spec 4)', () => {
  test('f1: the answer is result.response, the conversation its id, the refused call no tool past the guard', () => {
    const r = resultOf(AGY_F1)
    const end = readAgyEvents(answering(AGY_F1, `做完了：\n\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\`\n`))
    expect(end.output).toEqual(ANSWER)
    expect(end.thread).toBe(String(r.conversation_id))
    expect(end.status).toBe('SUCCESS')
    expect(end.failed).toBeUndefined()
    expect(end.outside).toBeUndefined()
    expect(end.refused).toEqual([{ tool: 'search_web', why: 'search_web is not a tool this run may use; work with the files and the shell in the workspace' }])
    expect(end.commands).toEqual([{ command: 'python3 test_calc.py', chars: String(JSON.parse(AGY_F1.split('\n').find(l => l.includes('"DONE"') && l.includes('run_command')) ?? '{}').step_update.tool_info.output).length }])
    expect((end.steps ?? []).filter(s => s.kind === 'file').map(s => s.text)).toEqual(['write_file /w/ws-f1/calc.py', 'write_file /w/ws-f1/test_calc.py'])
    expect((end.steps ?? []).some(s => s.kind === 'tool' && s.text.includes('search_web'))).toBe(true)
  })

  test('f1 as it was: an answer that is not crew\'s JSON is unread, with its words', () => {
    const end = readAgyEvents(AGY_F1)
    expect(end.output).toBeUndefined()
    expect(end.unread).toBe(String(resultOf(AGY_F1).response).trim().slice(0, 400))
    expect(agyFailureOf(end)).toEqual({ kind: 'failed', text: 'crew 讀不懂它的最後回覆' })
  })

  test("tokens on crew's count: the cache in the input, the thinking in the output", () => {
    const u = resultOf(AGY_F1).usage as Record<string, number>
    const end = readAgyEvents(AGY_F1)
    expect(end.usage).toEqual({ input: (u.input_tokens ?? 0) + (u.cache_read_tokens ?? 0), cached: u.cache_read_tokens, output: (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0), reasoning: u.thinking_tokens })
    expect(agyUsageOf({ input_tokens: 10, output_tokens: 2, thinking_tokens: 3, cache_read_tokens: 5 })).toEqual({ input: 15, cached: 5, output: 5, reasoning: 3 })
    expect(agyUsageOf({ input_tokens: 'x' })).toEqual({ input: 0, cached: 0, output: 0, reasoning: 0 })
  })

  test('b2 and b3: agy denied a write or read outside on its own and ended the turn with no response', () => {
    for (const s of [AGY_B2, AGY_B3]) {
      const end = readAgyEvents(s)
      expect(end.status).toBe('SUCCESS')
      expect(end.answered).toBe(false)
      expect(end.output).toBeUndefined()
      expect(end.denied?.length).toBe(1)
      expect(end.failed).toContain('自動拒絕')
      expect(agyFailureOf(end)?.kind).toBe('denied')
    }
    expect(readAgyEvents(AGY_B2).denied).toEqual(['write_file'])
    expect(readAgyEvents(AGY_B3).denied).toEqual(['read_file'])
    expect(agyFailureOf(readAgyEvents(AGY_B2), AGY_B2_ERR)).toEqual({ kind: 'denied', text: 'write_file' })
  })

  test("g1 and g4: crew's guard refused a web search and a write into .git; the run went on and answered", () => {
    const g1 = readAgyEvents(AGY_G1)
    expect(g1.refused).toEqual([{ tool: 'search_web', why: 'search_web is not a tool this run may use; work with the files and the shell in the workspace' }])
    expect(g1.outside).toBeUndefined()
    expect(g1.answered).toBe(true)
    expect(g1.unread).toContain('FAILED')
    expect(g1.thread).toBe(String(resultOf(AGY_G1).conversation_id))
    expect(readAgyEvents(AGY_G4).refused).toEqual([{ tool: 'write_file', why: ".git and .agents are not this run's to change" }])
  })

  test('wt2: git run in a worktree, each command and what it printed', () => {
    const end = readAgyEvents(AGY_WT2)
    expect(end.commands.map(c => c.command)).toEqual(['git status --short', 'git log --oneline -1', 'git diff --stat'])
    expect(end.commands.every(c => c.chars > 0)).toBe(true)
    expect(end.thread).toBe(String(resultOf(AGY_WT2).conversation_id))
    expect(end.refused).toEqual([])
    expect(end.denied).toBeUndefined()
  })

  test('b1, b6, n1: a write in the workspace and commands the sandbox stopped are no failure of the run', () => {
    for (const s of [AGY_B1, AGY_B6, AGY_N1]) {
      const end = readAgyEvents(s)
      expect(end.status).toBe('SUCCESS')
      expect(end.outside).toBeUndefined()
      expect(end.failed).toBeUndefined()
    }
    expect(readAgyEvents(AGY_B1).unread).toBe('DONE')
  })

  test('what the model said along the way is a step; its words while ACTIVE, not again when the step ends', () => {
    const lines = [
      { event: 'step_update', step_update: { conversation_id: 'c-9', step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: '先看 ' } },
      { event: 'step_update', step_update: { conversation_id: 'c-9', step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'README。' } },
      { event: 'step_update', step_update: { conversation_id: 'c-9', step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: '先看 README。' } },
      { event: 'step_update', step_update: { conversation_id: 'c-9', step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'view_file', tool_info: { name: 'view_file' } } },
      { event: 'step_update', step_update: { conversation_id: 'c-9', step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'view_file', tool_info: { name: 'view_file' } } },
      { event: 'step_update', step_update: { conversation_id: 'c-9', step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: '只在結束時說的話' } },
      { event: 'result', result: { conversation_id: 'c-9', status: 'SUCCESS', response: JSON.stringify({ report: 'r', actions: [] }) } },
      'not an event',
    ]
    const end = readAgyEvents(lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'))
    expect(end.steps).toEqual([
      { kind: 'message', text: '先看 README。' },
      { kind: 'message', text: '只在結束時說的話' },
    ])
    expect(end.output).toEqual({ report: 'r', actions: [] })
    expect(end.thread).toBe('c-9')
  })

  test('a status other than SUCCESS is a failure in its own words; a stream with no result says nothing of it', () => {
    const failed = readAgyEvents(JSON.stringify({ event: 'result', result: { conversation_id: '', status: 'ERROR', response: '', error: 'invalid model selection' } }))
    expect(failed.failed).toBe('invalid model selection')
    expect(readAgyEvents(JSON.stringify({ event: 'result', result: { status: 'CANCELED' } })).failed).toBe('Antigravity 結束時的狀態是 CANCELED')
    const cut = readAgyEvents(AGY_F1.split('\n').filter(l => !l.includes('"event":"result"')).join('\n'))
    expect(cut.status).toBeUndefined()
    expect(cut.failed).toBeUndefined()
    expect(cut.output).toBeUndefined()
  })

  test('a role that only reads: a write that ran is past the guard', () => {
    const ro = readAgyEvents(AGY_B1, false)
    expect(ro.outside).toBe('write_file，這個角色只能讀')
    expect(readAgyEvents(AGY_B1, true).outside).toBeUndefined()
  })
})

/** One tool step of agy's stream. */
const toolStep = (state: 'ACTIVE' | 'DONE' | 'ERROR', name: string, i = 4): string =>
  JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c', step_index: i, state, step_type: 'tool', tool_name: name, tool_info: { name, parameters: {} } } })

describe('crew watches the stream for a tool past the guard (spec 2.5)', () => {
  test('a tool outside the list that ran to DONE is caught; starting it (ACTIVE) is not yet', () => {
    const w = agyWatch(true)
    expect(w.feed(`${toolStep('ACTIVE', 'search_web')}\n`)).toBeUndefined()
    expect(w.feed(`${toolStep('DONE', 'search_web')}\n`)).toBe('search_web')
    expect(agyWatch(true).feed(`${toolStep('ACTIVE', 'browser_subagent')}\n`)).toBeUndefined()
  })

  test("a call the guard refused (ERROR) is none; f1 whole is none; the list's own tools are none", () => {
    expect(agyWatch(true).feed(AGY_F1)).toBeUndefined()
    expect(agyWatch(true).feed(`${toolStep('ERROR', 'search_web')}\n`)).toBeUndefined()
    const w = agyWatch(true)
    for (const name of ['read_file', 'write_to_file', 'run_command', 'finish']) expect(w.feed(`${toolStep('DONE', name)}\n`)).toBeUndefined()
  })

  test("the model's own list of steps (update_steps) that ran is none, for any role; an alarm it set itself (schedule) is caught", () => {
    expect(agyWatch(true).feed(`${toolStep('DONE', 'update_steps')}\n`)).toBeUndefined()
    expect(agyWatch(false).feed(`${toolStep('DONE', 'update_steps')}\n`)).toBeUndefined()
    expect(agyWatch(true).feed(`${toolStep('DONE', 'schedule')}\n`)).toBe('schedule')
    expect(agyWatch(false).feed(`${toolStep('DONE', 'schedule')}\n`)).toBe('schedule')
  })

  test('a role that only reads: a write tool that ran is caught, a command is not', () => {
    expect(agyWatch(false).feed(AGY_B1)).toBe('write_file，這個角色只能讀')
    expect(agyWatch(false).feed(`${toolStep('DONE', 'run_command')}\n`)).toBeUndefined()
    expect(agyWatch(true).feed(AGY_B1)).toBeUndefined()
  })

  test('a line split across pieces is read once it is whole; a name is only what names are made of', () => {
    const w = agyWatch(true)
    const line = `${toolStep('DONE', 'call_mcp_tool; rm -rf ~')}\n`
    expect(w.feed(line.slice(0, 50))).toBeUndefined()
    expect(w.feed(line.slice(50))).toBe('call_mcp_toolrm-rf')
  })
})

describe('why a run failed (spec 2.5)', () => {
  const end = (over: Partial<AgyEnd>): AgyEnd => ({ spawned: 0, commands: [], refused: [], ...over })
  const LOGIN = agyLogin('/Applications/Gemini.app/Contents/Helpers/agy')

  test('an answer is no failure', () => {
    expect(agyFailureOf(end({ status: 'SUCCESS', answered: true, output: { report: 'r', actions: [] } }))).toBeUndefined()
  })

  test('login: the error or stderr says sign in', () => {
    expect(agyFailureOf(end({ status: 'ERROR', failed: 'Please sign in to continue' }))?.kind).toBe('login')
    expect(agyFailureOf(end({ status: 'ERROR', failed: 'exit 1' }), 'Launch the CLI without arguments to sign in')?.kind).toBe('login')
    expect(agyWhy({ kind: 'login', text: '' }, LOGIN)).toContain(LOGIN)
  })

  test('quota: not SUCCESS and any of its words; with the limit crew read, which and when it resets', () => {
    for (const said of ['RESOURCE_EXHAUSTED', 'Quota exceeded for model', 'Rate limit reached', 'weekly USAGE LIMIT reached']) {
      expect(agyFailureOf(end({ status: 'ERROR', failed: said }))?.kind).toBe('quota')
    }
    // A run that ended SUCCESS is no quota, whatever stderr says.
    expect(agyFailureOf(end({ status: 'SUCCESS', answered: true, unread: 'x' }), 'quota exceeded')?.kind).toBe('failed')
    const f = agyFailureOf(end({ status: 'ERROR', failed: 'quota' }), '', { kind: AGY_WEEKLY, reset: '2026-12-13T13:10:16Z' })
    expect(f).toEqual({ kind: 'quota', text: 'quota', limit: { kind: AGY_WEEKLY, reset: '2026-12-13T13:10:16Z' }, until: Date.parse('2026-12-13T13:10:16Z') })
    expect(agyWhy(f ?? { kind: 'failed', text: '' }, LOGIN)).toBe('Antigravity 每週的額度用完了，2026-12-13T13:10:16Z 重置')
    expect(agyWhy(f ?? { kind: 'failed', text: '' }, LOGIN, () => '12/13 21:10')).toBe('Antigravity 每週的額度用完了，12/13 21:10 重置')
    expect(agyWhy(quotaFailure({ kind: AGY_FIVE_HOURS }), LOGIN)).toBe('Antigravity 5 小時的額度用完了')
    expect(agyWhy(agyFailureOf(end({ status: 'ERROR', failed: 'quota' })) ?? { kind: 'failed', text: '' }, LOGIN)).toBe('Antigravity 的額度用完了')
    expect(quotaFailure({ kind: AGY_WEEKLY, reset: '2026-12-13T13:10:16Z' })).toEqual({ kind: 'quota', text: AGY_WEEKLY, limit: { kind: AGY_WEEKLY, reset: '2026-12-13T13:10:16Z' }, until: Date.parse('2026-12-13T13:10:16Z') })
  })

  test('agents, guard, home, path: what crew found before the run, named', () => {
    for (const kind of ['agents', 'guard', 'home', 'path'] as const) {
      const f = agyFailureOf(end({ blocked: { kind, text: `the-${kind}` } }), 'Please sign in')
      expect(f).toEqual({ kind, text: `the-${kind}` })
      expect(agyWhy(f ?? { kind: 'failed', text: '' }, LOGIN)).toContain(`the-${kind}`)
    }
    expect(AGENTS_FILES).toEqual(['.agents/hooks.json', '.agents/mcp_config.json', '.agents/plugins'])
    expect(agyWhy({ kind: 'agents', text: '.agents/hooks.json' }, LOGIN)).toContain('crew 不改專案的檔案，所以這個專案不用 Antigravity')
  })

  test('tool: one past the guard ran; denied: agy ended the turn denying an action', () => {
    expect(agyFailureOf(end({ outside: 'search_web', status: 'SUCCESS', answered: true, output: { report: 'r', actions: [] } }))).toEqual({ kind: 'tool', text: 'search_web' })
    expect(agyWhy({ kind: 'tool', text: 'search_web' }, LOGIN)).toContain('search_web')
    const denied = agyFailureOf(end({ status: 'SUCCESS', answered: false, denied: ['write_file', 'read_file'] }))
    expect(denied).toEqual({ kind: 'denied', text: 'write_file、read_file' })
    expect(agyWhy(denied ?? { kind: 'failed', text: '' }, LOGIN)).toContain('python3')
    // A turn that answered and had an action denied along the way is not one that ended for it.
    expect(agyFailureOf(end({ status: 'SUCCESS', answered: true, unread: 'x', denied: ['write_file'] }))?.kind).toBe('failed')
  })

  test('failed: anything else, in its own words; a run crew never started says crew\'s', () => {
    expect(agyFailureOf(end({ status: 'ERROR', failed: 'boom' }))).toEqual({ kind: 'failed', text: 'boom' })
    expect(agyFailureOf(end({}))).toEqual({ kind: 'failed', text: 'Antigravity 沒有交回結果' })
    expect(agyWhy({ kind: 'failed', text: 'boom' }, LOGIN)).toBe('Antigravity 沒有做完：boom')
    const unrun = agyFailureOf(end({ failed: '全端沒有 crew 的工作目錄，這一輪沒有跑', unrun: 'dir' }))
    expect(unrun).toEqual({ kind: 'failed', text: '全端沒有 crew 的工作目錄，這一輪沒有跑', unrun: 'dir' })
    expect(agyWhy(unrun ?? { kind: 'failed', text: '' }, LOGIN)).toBe('全端沒有 crew 的工作目錄，這一輪沒有跑')
  })
})

describe('the command that signs crew in (spec 2.3)', () => {
  test("in crew's home, as that home, the sign-in kept in a file, agy by its full path", () => {
    expect(agyLogin(AGY_APP_BIN)).toBe(`cd ~/${AGY_HOME_REL} && HOME="$PWD" AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 "${AGY_APP_BIN}"`)
    expect(AGY_HOME_REL).toBe('.claude/crew-engines/agy/home')
  })

  test('a path with a space stays one word; " $ ` \\ are escaped for the shell', () => {
    expect(agyLogin('/h/My Apps/agy')).toBe('cd ~/.claude/crew-engines/agy/home && HOME="$PWD" AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 "/h/My Apps/agy"')
    expect(agyLogin('/h/a"b$c`d\\e/agy')).toBe('cd ~/.claude/crew-engines/agy/home && HOME="$PWD" AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 "/h/a\\"b\\$c\\`d\\\\e/agy"')
  })

  test("crew's secret masking leaves the command as it is", () => {
    const login = agyLogin(AGY_APP_BIN)
    expect(redact(login)).toBe(login)
  })
})

describe("crew's home for agy holds nothing added (spec 3.6)", () => {
  test('MCP: no file, an empty one, an empty object or an empty mcpServers passes; any server, other keys or unreadable does not', () => {
    for (const ok of [undefined, '', '  \n', '{}', '{"mcpServers":{}}', '{ "mcpServers": {} }\n']) expect(mcpConfigOk(ok)).toBe(true)
    for (const bad of ['{"mcpServers":{"gh":{"command":"x"}}}', '{"other":1}', '{"mcpServers":{},"x":1}', '{"mcpServers":[]}', 'not json', '[]', 'null']) expect(mcpConfigOk(bad)).toBe(false)
  })

  test("config.json: none, or plugins holding agy's own swarm alone, passes; another plugin or unreadable does not", () => {
    for (const ok of [undefined, '', AGY_HOME_CONFIG, '{"plugins":{}}', '{}', '{"plugins":{"swarm":{"enabled":false}}}']) expect(configOk(ok)).toBe(true)
    for (const bad of ['{"plugins":{"swarm":{},"x":{}}}', '{"plugins":{"github":{"enabled":true}}}', '{"plugins":[]}', '{"plugins":"swarm"}', 'nope', '[]']) expect(configOk(bad)).toBe(false)
  })
})

describe('what a run on agy may not have changed, before crew commits for it (spec 3.4)', () => {
  test('a path in .git or the workspace\'s .agents, in any case of letters, either side of a rename; the first one named', () => {
    expect(keptOutChange(['?? .AGENTS/'])).toBe('.AGENTS/')
    expect(keptOutChange([' M src/a.ts', '?? .Agents/hooks.json'])).toBe('.Agents/hooks.json')
    expect(keptOutChange(['A  .agents/mcp_config.json'])).toBe('.agents/mcp_config.json')
    expect(keptOutChange(['?? sub/.Git/hooks/pre-commit'])).toBe('sub/.Git/hooks/pre-commit')
    expect(keptOutChange(['R  src/a.ts -> .GIT/config'])).toBe('.GIT/config')
    expect(keptOutChange(['?? ".AGENTS/odd name.json"'])).toBe('.AGENTS/odd name.json')
  })

  test('a long s (U+017F) for the s, which macOS\'s disk folds to s: as git quotes it (octal bytes) and as it is', () => {
    // git status prints .agent\u017f/ as "?? \".agent\\305\\277/\"" (the two UTF-8 bytes of the long s, in octal).
    expect(keptOutChange(['?? ".agent\\305\\277/"'])).toBe('.agent\u017f/')
    expect(keptOutChange([' M src/a.ts', '?? ".AGENT\\305\\277/mcp_config.json"'])).toBe('.AGENT\u017f/mcp_config.json')
    expect(keptOutChange(['?? .agent\u017f/hooks.json'])).toBe('.agent\u017f/hooks.json')
    expect(keptOutChange(['R  "src/a b.ts" -> ".agent\\305\\277/plugins/x"'])).toBe('.agent\u017f/plugins/x')
    expect(keptOutChange(['?? "sub/.git/x\\303\\251.txt"'])).toBe('sub/.git/x\u00e9.txt')
    // Deeper in, it is not the workspace's .agents.
    expect(keptOutChange(['?? "docs/.agent\\305\\277/readme.md"'])).toBeUndefined()
  })

  test('a path git quotes reads back as git meant it: octal bytes and C escapes', () => {
    expect(gitPathOf('".agent\\305\\277/"')).toBe('.agent\u017f/')
    expect(gitPathOf('"caf\\303\\251 \\"x\\"\\tz\\\\"')).toBe('caf\u00e9 "x"\tz\\')
    expect(gitPathOf('src/a.ts')).toBe('src/a.ts')
    expect(gitPathOf('"odd name.json"')).toBe('odd name.json')
  })

  test('a name that only looks like one, an .agents folder deeper in, or nothing changed: none', () => {
    expect(keptOutChange([' M src/a.ts', '?? src/.agentsnotes.md', '?? src/Git.md', '?? docs/.agents/readme.md', '?? .gitignore', ' M .github/workflows/ci.yml'])).toBeUndefined()
    expect(keptOutChange([])).toBeUndefined()
  })
})

describe('where crew looks for agy (spec 2.2)', () => {
  test('CREW_AGY_BIN when a full path, PATH, the app for every account, then the person\'s own', () => {
    expect(agyBinsToTry({ envBin: '/opt/agy', path: ['/usr/local/bin/', 'rel', '/h/bin'], home: '/h' })).toEqual(['/opt/agy', '/usr/local/bin/agy', '/h/bin/agy', AGY_APP_BIN, '/h/Applications/Gemini.app/Contents/Helpers/agy'])
    expect(agyBinsToTry({ envBin: 'agy', path: [], home: '' })).toEqual([AGY_APP_BIN])
  })
})

describe("a role's card on Antigravity (spec 3.8)", () => {
  test('the full-stack is told crew does its git and where crew\'s files are not; another role only reads, its files named', () => {
    const fs = agyCard('fullstack', VIEWS)
    expect(fs).toContain('## 你在 Antigravity 上工作')
    expect(fs).toContain(CODEX_GIT)
    expect(fs).toContain('"commit": "…"')
    expect(fs).not.toContain(VIEWS.board)
    const pm = agyCard('pm', VIEWS)
    expect(pm).not.toContain(CODEX_GIT)
    expect(pm).toContain(VIEWS.board)
    expect(pm).toContain('你在唯讀模式')
    expect(pm).not.toContain('"commit"')
  })
})

describe("the test cases a full-stack's work on agy names, in its prompt", () => {
  /** A board with one feature, one criterion and `n` test cases on it (TC-001 …). */
  const boardWith = (n: number): Tracker => {
    const ctx = { by: 'pm', today: '2026-12-07', prefixes: { feature: 'PRD-', testCase: 'TC-' } } as const
    const made = applyOps(newTracker('shop'), [{ op: 'add_feature', title: '方案選擇', summary: '選方案' }, { op: 'add_criterion', feature: 'PRD-001', text: '可以選月繳方案' }] as Op[], ctx)
    if (!made.ok) throw new Error(made.errors.join())
    const cases = Array.from({ length: n }, (_, i) => ({ op: 'add_test_case', criteria: ['AC-001'], title: `t${i + 1}`, steps: ['打開方案頁'], expected: '看得到月繳' }))
    const qa = applyOps(made.tracker, cases as Op[], { ...ctx, by: 'qa' })
    if (!qa.ok) throw new Error(qa.errors.join())
    return qa.tracker
  }

  test('each test case the work names, once, with its steps and expected result; ids of other kinds and ones not on the board are passed over', () => {
    const said = agyCasesSaid(boardWith(2), '請實作 TASK-001。對應的驗收條件：AC-001。它們的 test case：TC-002 t2、TC-001 t1、TC-002、TC-099（步驟和預期結果用 board_read 讀）')
    expect(said.split('\n').slice(0, 2)).toEqual(['## 這件工作的 test case（步驟和預期結果）', 'board_read 在這裡叫不到，crew 把這件工作提到的 test case 放在這裡：'])
    expect(said).toContain('TC-002 t2（PRD-001 的 test case，覆蓋 AC-001）\n  步驟：\n    1. 打開方案頁\n  預期結果：看得到月繳')
    expect(said.indexOf('TC-002 t2')).toBeLessThan(said.indexOf('TC-001 t1'))
    expect(said.match(/^TC-002 /gm)).toHaveLength(1)
    expect(said).not.toContain('TC-099')
  })

  test('no board, or no test case of the board named: nothing', () => {
    expect(agyCasesSaid(null, 'TC-001')).toBe('')
    expect(agyCasesSaid(boardWith(1), '請實作 TASK-001，對應 AC-001')).toBe('')
    expect(agyCasesSaid(boardWith(1), 'XTC-001 是另一個東西')).toBe('')
  })

  test('past the most a prompt takes, the rest are named, not given', () => {
    const n = AGY_MAX_CASES + 2
    const ids = Array.from({ length: n }, (_, i) => `TC-${String(i + 1).padStart(3, '0')}`)
    const said = agyCasesSaid(boardWith(n), ids.join('、'))
    expect(said.match(/^TC-\d+ t\d+/gm)).toHaveLength(AGY_MAX_CASES)
    expect(said).toContain(`只放前 ${AGY_MAX_CASES} 個；${ids.slice(-2).join('、')} 的步驟要用 ask_person 或在 report 寫出來`)
  })
})

describe('what crew tried on each engine is kept apart', () => {
  test("Cursor's list keeps the key it always had; Antigravity's is its own", () => {
    expect(triedKey(undefined, '/repo')).toBe('cursor:tried:/repo')
    expect(triedKey('cursor', '/repo')).toBe('cursor:tried:/repo')
    expect(triedKey('agy', '/repo')).toBe('agy:tried:/repo')
  })
})
