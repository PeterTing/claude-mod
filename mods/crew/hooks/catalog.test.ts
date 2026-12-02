import { describe, expect, test } from 'claude-code/testing'

import { CODEX_LIST_MS, codexListDue, codexListed, codexUpdateOf, codexUpdateSaid, newerVersion } from './catalog'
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
