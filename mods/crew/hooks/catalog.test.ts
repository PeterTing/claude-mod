import { describe, expect, test } from 'claude-code/testing'

import { claudeCatalog, CODEX_LIST_MS, codexListDue, codexListed, codexUpdateOf, codexUpdateSaid, newerVersion } from './catalog'
import { codexModels, codexUpdateFor, useCatalog } from './router'

/** The parts of reading Codex's list and its update check that touch nothing: what crew takes from Codex's output, and when it reads again. */

const doctorWith = (details: Record<string, unknown>) => JSON.stringify({ checks: { 'updates.status': { id: 'updates.status', details } } })

describe('codexListed', () => {
  test('keeps the models Codex lists for the person, by slug and its own name', () => {
    const out = JSON.stringify({
      models: [
        { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', visibility: 'list' },
        { slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list' },
        { slug: 'gpt-reserve', display_name: 'GPT-Reserve', visibility: 'hide' },
        { slug: 'codex-auto-review', display_name: 'Codex Auto Review', visibility: 'list' },
        { slug: 'gpt-6-luna', display_name: 'x'.repeat(41), visibility: 'list' },
        { slug: 'gpt-6-astra', visibility: 'list' },
        'gpt-6-sol',
        null,
      ],
    })
    expect(codexListed(out)).toEqual([
      { slug: 'gpt-6.2-sol', label: '6.2 Sol' },
      { slug: 'gpt-6.1-terra', label: '6.1 Terra' },
      { slug: 'gpt-6-luna', label: '6 luna' },
      { slug: 'gpt-6-astra', label: '6 astra' },
    ])
  })

  test('nothing from output that is not its list', () => {
    expect(codexListed('')).toEqual([])
    expect(codexListed('not json')).toEqual([])
    expect(codexListed('{"models":{}}')).toEqual([])
    expect(codexListed('[]')).toEqual([])
  })
})

describe('newerVersion', () => {
  test('by each number in turn, a pre-release taken as its release', () => {
    expect(newerVersion('0.172.0', '0.162.1')).toBe(true)
    expect(newerVersion('0.162.10', '0.162.9')).toBe(true)
    expect(newerVersion('1.0.0', '0.999.999')).toBe(true)
    expect(newerVersion('0.162.1', '0.162.1')).toBe(false)
    expect(newerVersion('0.162.1', '0.172.0')).toBe(false)
    expect(newerVersion('0.169.0', '0.169.0-alpha.11.1')).toBe(false)
    expect(newerVersion('0.170.0', '0.169.0-alpha.11.1')).toBe(true)
    expect(newerVersion('soon', '0.162.1')).toBe(false)
    expect(newerVersion('0.172.0', '')).toBe(false)
  })
})

describe('codexUpdateOf', () => {
  test('the newer Codex and the command Codex gives for this install', () => {
    expect(codexUpdateOf(doctorWith({ 'latest version': '0.172.0', 'update action': 'npm install -g @openai/codex' }), '0.162.1')).toEqual({ latest: '0.172.0', action: 'npm install -g @openai/codex' })
    expect(codexUpdateOf(doctorWith({ 'latest version': '0.172.0', 'update action': 'brew upgrade --cask codex' }), '0.162.1')).toEqual({ latest: '0.172.0', action: 'brew upgrade --cask codex' })
    expect(codexUpdateOf(doctorWith({ 'latest version': '0.172.0', 'update action': '  bun add -g @openai/codex@latest ' }), '0.162.1')).toEqual({ latest: '0.172.0', action: 'bun add -g @openai/codex@latest' })
  })

  test('Codex’s own codex update for any other command, or none given', () => {
    for (const said of ['curl -fsSL https://example.invalid/i.sh | sh', 'npm install -g @openai/codex; rm -rf ~', 'npm install -g @openai/codex && echo', 'npm install -g other', '', 42])
      expect(codexUpdateOf(doctorWith({ 'latest version': '0.172.0', 'update action': said }), '0.162.1')).toEqual({ latest: '0.172.0', action: 'codex update' })
    expect(codexUpdateOf(doctorWith({ 'latest version': '0.172.0' }), '0.162.1')).toEqual({ latest: '0.172.0', action: 'codex update' })
  })

  test('none when Codex is up to date, ahead, or the report is not one crew reads', () => {
    expect(codexUpdateOf(doctorWith({ 'latest version': '0.162.1', 'update action': 'npm install -g @openai/codex' }), '0.162.1')).toBeUndefined()
    expect(codexUpdateOf(doctorWith({ 'latest version': '0.162.1' }), '0.169.0')).toBeUndefined()
    expect(codexUpdateOf(doctorWith({ 'latest version': '0.172.0-beta.1' }), '0.162.1')).toBeUndefined()
    expect(codexUpdateOf(doctorWith({ 'latest version': 172 }), '0.162.1')).toBeUndefined()
    expect(codexUpdateOf(doctorWith({}), '0.162.1')).toBeUndefined()
    expect(codexUpdateOf(JSON.stringify({ checks: [] }), '0.162.1')).toBeUndefined()
    expect(codexUpdateOf(JSON.stringify({ checks: { 'updates.status': 'ok' } }), '0.162.1')).toBeUndefined()
    expect(codexUpdateOf('not json', '0.162.1')).toBeUndefined()
    expect(codexUpdateOf('null', '0.162.1')).toBeUndefined()
  })
})

describe('codexUpdateSaid', () => {
  test('none newer apart from cannot tell: only a report of an up-to-date Codex clears what was said', () => {
    expect(codexUpdateSaid(doctorWith({ 'latest version': '0.162.1' }), '0.162.1')).toBeNull()
    expect(codexUpdateSaid(doctorWith({ 'latest version': '0.162.1' }), '0.169.0-alpha.11.1')).toBeNull()
    expect(codexUpdateSaid(doctorWith({ 'latest version': '0.172.0' }), '0.162.1')).toEqual({ latest: '0.172.0', action: 'codex update' })
    for (const out of ['', 'not json', 'null', doctorWith({}), doctorWith({ 'latest version': '0.172.0-beta.1' }), JSON.stringify({ checks: [] })]) expect(codexUpdateSaid(out, '0.162.1')).toBeUndefined()
    expect(codexUpdateSaid(doctorWith({ 'latest version': '0.172.0' }), 'dev')).toBeUndefined()
  })
})

describe('codexListDue', () => {
  const at = 1_000_000_000
  test('read when none is kept, Codex is of another version, or the list is six hours old', () => {
    expect(codexListDue(undefined, '0.162.1', at)).toBe(true)
    expect(codexListDue({ version: '0.162.1', at }, '0.172.0', at)).toBe(true)
    expect(codexListDue({ version: '0.162.1', at }, '0.162.1', at + CODEX_LIST_MS)).toBe(true)
    expect(codexListDue({ version: '0.162.1', at }, '0.162.1', at + CODEX_LIST_MS - 1)).toBe(false)
    expect(codexListDue({ version: '0.162.1', at }, '0.162.1', at)).toBe(false)
  })

  test('read when when it was read is not known, or the clock went back since', () => {
    expect(codexListDue({ version: '0.162.1' }, '0.162.1', at)).toBe(true)
    expect(codexListDue({ version: '0.162.1', at: 'yesterday' }, '0.162.1', at)).toBe(true)
    expect(codexListDue({ version: '0.162.1', at }, '0.162.1', at - 1)).toBe(true)
  })

  test('read when what is kept is not in its shape', () => {
    expect(codexListDue(null, '0.162.1', at)).toBe(true)
    expect(codexListDue('0.162.1' as unknown as undefined, '0.162.1', at)).toBe(true)
  })
})

describe('the newer Codex in the catalog', () => {
  test('said for the Codex it was checked on alone', () => {
    useCatalog({ codex: [{ slug: 'gpt-6.1-sol', label: '6.1 Sol' }], codexUpdate: { version: '0.162.1', latest: '0.172.0', action: 'npm install -g @openai/codex' } })
    expect(codexUpdateFor('0.162.1')).toEqual({ latest: '0.172.0', action: 'npm install -g @openai/codex' })
    expect(codexUpdateFor('0.172.0')).toBeUndefined()
    expect(codexUpdateFor(undefined)).toBeUndefined()
    expect(codexModels()).toEqual(['gpt-6.1-sol'])
    useCatalog()
  })

  test('none from a stored value not in its shape', () => {
    for (const codexUpdate of [{ version: '0.162.1', latest: '0.172.0' }, { version: '0.162.1', latest: '0.172.0', action: 'x'.repeat(81) }, { version: '0.162.1', latest: '0.172.0', action: 'npm i\n-g' }, 'update', null, []]) {
      useCatalog({ codexUpdate })
      expect(codexUpdateFor('0.162.1')).toBeUndefined()
    }
    useCatalog()
  })
})

/**
 * A host as claudeCatalog sees it, written by hand: its env answers as the
 * host's does (a promise), and every `claude -p` it runs is noted and fails,
 * or throws for a path that is not there.
 */
const catalogHost = (env: Record<string, string | undefined>, missing: readonly string[] = []) => {
  const store = new Map<string, unknown>()
  const runs: string[][] = []
  const $ = {
    session: { version: async () => ({ version: '9.9.9' }) },
    clock: { now: async () => 1_000_000 },
    store: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v) },
    env: { get: async (name: string) => env[name] },
    process: {
      run: async (argv: string[]) => {
        runs.push([...argv])
        if (missing.includes(argv[0] ?? '')) throw new Error(`spawn ${argv[0]} ENOENT`)
        return { exitCode: 1, stdout: '', stderr: 'no' }
      },
    },
    ui: { log: () => undefined },
  }
  return { $, runs, store }
}

describe('claudeCatalog: the claude it runs', () => {
  test('this Claude Code’s own first, then claude on PATH, then the installer’s, for each alias; never a promise read as a path', async () => {
    const h = catalogHost({ HOME: '/h', CLAUDE_CODE_EXECPATH: '/opt/claude/bin/claude' })
    await claudeCatalog(h.$, () => ({}))
    const bins = ['/opt/claude/bin/claude', 'claude', '/h/.local/bin/claude']
    expect(h.runs.map(r => r[0])).toEqual([...bins, ...bins, ...bins, ...bins])
    expect(h.runs.some(r => r.some(a => a.includes('[object')))).toBe(false)
    expect(h.runs.map(r => r[r.indexOf('--model') + 1])).toEqual(['fable', 'fable', 'fable', 'opus', 'opus', 'opus', 'sonnet', 'sonnet', 'sonnet', 'haiku', 'haiku', 'haiku'])
    // None read: the version waits before crew asks again.
    expect((h.store.get('models') as { unread?: unknown }).unread).toEqual({ version: '9.9.9', at: 1_000_000 })
  })

  test('a path to this Claude Code that is not there, or cannot run, falls to the next one', async () => {
    const h = catalogHost({ HOME: '/h', CLAUDE_CODE_EXECPATH: '/gone/claude' }, ['/gone/claude'])
    await claudeCatalog(h.$, () => ({}))
    expect(h.runs.slice(0, 3).map(r => r[0])).toEqual(['/gone/claude', 'claude', '/h/.local/bin/claude'])
    expect(h.runs).toHaveLength(12)
  })

  test('only claude on PATH and full paths: nothing relative to the folder it runs in', async () => {
    const h = catalogHost({ HOME: 'relative-home', CLAUDE_CODE_EXECPATH: 'node_modules/.bin/claude' })
    await claudeCatalog(h.$, () => ({}))
    expect([...new Set(h.runs.map(r => r[0]))]).toEqual(['claude'])
    const bare = catalogHost({})
    await claudeCatalog(bare.$, () => ({}))
    expect([...new Set(bare.runs.map(r => r[0]))]).toEqual(['claude'])
  })
})
