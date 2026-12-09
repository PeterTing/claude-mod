import { describe, expect, test } from 'claude-code/testing'

import type { CrewLiveRole, CrewModelAsk, CrewTuning } from '../types'
import { CODEX_WAIT } from './model'
import { codexModel, isCodexAsk, noCodexTuning, offEngine, offEngines, tunedHasCodex, tunedWithoutCodex, waitsOnCodex, withOffChange, type RoleEngine } from './codexswitch'

/** What crew kept of Codex, read as Claude's while the Codex module is off, and kept for when it is on again. */

const tuning = (t: Record<string, unknown>): CrewTuning => t as CrewTuning
const ask = (a: Record<string, unknown>): CrewModelAsk =>
  ({ id: 'M-1', kind: 'switch', role: 'fullstack', text: 't', yes: 'y', no: 'n', from: 'crew', at: 0, ...a }) as CrewModelAsk
const lane = (state: string, doing: string): CrewLiveRole => ({ state, doing }) as unknown as CrewLiveRole

const CLAUDE_PICK = { engine: 'claude', model: 'sonnet', label: 'Sonnet 5.5', effort: 'high' }
const CODEX_PICK = { engine: 'codex', model: 'gpt-6.1-sol', label: '6.1 Sol', effort: 'xhigh' }

describe('what crew kept of Codex, with the module off', () => {
  test('a Codex model is one of OpenAI’s GPT models or one named for Codex; a Claude model is not', () => {
    expect(codexModel('gpt-6.1-sol')).toBe(true)
    expect(codexModel('gpt-5.4-mini')).toBe(true)
    expect(codexModel('codex-mini-latest')).toBe(true)
    expect(codexModel('sonnet')).toBe(false)
    expect(codexModel('claude-opus-5-5')).toBe(false)
    expect(codexModel(undefined)).toBe(false)
  })

  test('the brain’s move to Codex is dropped with its model, effort and reason; its rotation threshold stays', () => {
    expect(noCodexTuning(tuning({ engine: 'codex', model: 'gpt-6-astra', effort: 'xhigh', why: 'w', limit: 120_000 }))).toEqual({ limit: 120_000 })
    expect(noCodexTuning(tuning({ engine: 'codex', limit: 300_000, raise: true }))).toEqual({ limit: 300_000, raise: true })
    expect(noCodexTuning(tuning({ engine: 'codex', effort: 'xhigh' }))).toBeUndefined()
    // A Codex model with no engine named is Codex's too.
    expect(noCodexTuning(tuning({ model: 'gpt-6.1-sol' }))).toBeUndefined()
    // A tuning with no Codex in it is itself.
    const claude = tuning({ engine: 'claude', model: 'opus', effort: 'max' })
    expect(noCodexTuning(claude)).toBe(claude)
    const limit = tuning({ limit: 150_000 })
    expect(noCodexTuning(limit)).toBe(limit)
  })

  test('the brain’s tunings by role keep each role’s Claude part, and a role left with nothing has none', () => {
    const tuned = {
      fullstack: tuning({ engine: 'codex', effort: 'xhigh' }),
      pm: tuning({ engine: 'codex', model: 'gpt-6-astra', effort: 'high', limit: 120_000 }),
      techlead: tuning({ limit: 150_000 }),
      qa: tuning({ model: 'opus', effort: 'high' }),
    }
    expect(tunedHasCodex(tuned)).toBe(true)
    expect(tunedWithoutCodex(tuned)).toEqual({ pm: { limit: 120_000 }, techlead: { limit: 150_000 }, qa: { model: 'opus', effort: 'high' } })
    expect(tunedHasCodex(tunedWithoutCodex(tuned))).toBe(false)
    expect(tunedHasCodex({ techlead: tuning({ limit: 150_000 }) })).toBe(false)
    expect(tunedHasCodex(undefined)).toBe(false)
  })

  test('a question on a role’s model is Codex’s when only Codex could answer it', () => {
    expect(isCodexAsk(ask({ from: 'brain', change: { engine: 'codex', effort: 'xhigh' } }))).toBe(true)
    expect(isCodexAsk(ask({ from: 'brain', change: { model: 'gpt-6.1-sol' } }))).toBe(true)
    expect(isCodexAsk(ask({ kind: 'climb', pick: CODEX_PICK, keep: CLAUDE_PICK }))).toBe(true)
    expect(isCodexAsk(ask({ kind: 'climb', pick: CLAUDE_PICK, keep: CODEX_PICK }))).toBe(true)
    expect(isCodexAsk(ask({ pick: CLAUDE_PICK, fallback: 'Codex 還沒登入', onlyThis: true }))).toBe(true)
    // Claude's own: the brain's move on Claude, and crew's climb on Claude.
    expect(isCodexAsk(ask({ from: 'brain', change: { model: 'opus', effort: 'max' } }))).toBe(false)
    expect(isCodexAsk(ask({ kind: 'climb', pick: { ...CLAUDE_PICK, model: 'opus' }, keep: CLAUDE_PICK }))).toBe(false)
  })

  test('a lane stopped for Codex is one told to wait for it or fixed on it out of reach; anything else is not', () => {
    expect(waitsOnCodex(lane('blocked', `${CODEX_WAIT}登入`))).toBe(true)
    expect(waitsOnCodex(lane('blocked', 'UI/UX 固定用 Codex，但 Codex 還沒登入'))).toBe(true)
    expect(waitsOnCodex(lane('working', `${CODEX_WAIT}登入`))).toBe(false)
    expect(waitsOnCodex(lane('blocked', '等你在「模型的事」決定（M-1）'))).toBe(false)
    expect(waitsOnCodex(lane('idle', '—'))).toBe(false)
  })

  test('a role set on Codex runs on Claude; one fixed on it is on auto; its Codex floor is not used; Claude settings stay', () => {
    const terra = { engine: 'codex' as const, model: 'gpt-6.1-terra', effort: 'high' }
    const opus = { model: 'opus', effort: 'max' }
    expect(offEngine({ mode: 'fixed', fixed: terra })).toEqual({})
    expect(offEngine({ engine: 'codex', floors: { claude: opus, codex: { model: 'gpt-6.1-sol', effort: 'medium' } } })).toEqual({ floors: { claude: opus } })
    expect(offEngine({ mode: 'auto', fixed: terra, engine: 'claude' })).toEqual({ mode: 'auto', engine: 'claude' })
    // Claude's own settings are themselves.
    const fixedClaude: RoleEngine = { mode: 'fixed', fixed: { engine: 'claude', model: 'opus', effort: 'high' }, floors: { claude: opus } }
    expect(offEngine(fixedClaude)).toEqual(fixedClaude)
    expect(offEngines({ pm: { mode: 'fixed', fixed: terra }, qa: { engine: 'codex' } })).toEqual({ pm: {}, qa: {} })
  })

  test('a change made while off is made to the Claude settings, with the Codex ones kept for when the module is on', () => {
    const terra = { engine: 'codex' as const, model: 'gpt-6.1-terra', effort: 'high' }
    const sol = { model: 'gpt-6.1-sol', effort: 'medium' }
    const opus = { model: 'opus', effort: 'max' }
    // A Claude floor set while off: the Codex floor and the role set on Codex stay.
    expect(withOffChange({ engine: 'codex', floors: { codex: sol } }, was => ({ ...was, floors: { ...was.floors, claude: opus } }))).toEqual({ engine: 'codex', floors: { claude: opus, codex: sol } })
    // A role fixed on Codex, its Claude floor changed while off: still fixed on Codex for when the module is on.
    expect(withOffChange({ mode: 'fixed', fixed: terra }, was => ({ ...was, floors: { claude: opus } }))).toEqual({ mode: 'fixed', fixed: terra, floors: { claude: opus } })
    // Fixed on Claude while off: the person's new choice stands, and the Codex pick is not put back.
    const claude = { engine: 'claude' as const, model: 'opus', effort: 'high' }
    expect(withOffChange({ mode: 'fixed', fixed: terra }, was => ({ ...was, mode: 'fixed', fixed: claude }))).toEqual({ mode: 'fixed', fixed: claude })
    // 系統預設 pressed while off, where a role fixed on Codex already shows on auto: nothing changes, still fixed on Codex for when the module is on.
    expect(withOffChange({ mode: 'fixed', fixed: terra }, was => ({ ...was, mode: 'auto' }))).toEqual({ mode: 'fixed', fixed: terra })
    // On auto with a Codex pick kept beside it, 系統預設 pressed again: as it was.
    expect(withOffChange({ mode: 'auto', fixed: terra }, was => ({ ...was, mode: 'auto' }))).toEqual({ mode: 'auto', fixed: terra })
    // 自己挑選 while off: fixed on the Claude model the person now sees; the Codex pick is replaced by that choice.
    expect(withOffChange({ mode: 'auto', fixed: terra }, was => ({ ...was, mode: 'fixed', fixed: claude }))).toEqual({ mode: 'fixed', fixed: claude })
    // Nothing of Codex: the change alone.
    expect(withOffChange({ floors: { claude: opus } }, was => ({ ...was, mode: 'auto' }))).toEqual({ mode: 'auto', floors: { claude: opus } })
  })

  test('a role the person set on Cursor first stays on Cursor while the Codex module is off: Cursor is a module of its own', () => {
    const terra = { engine: 'codex' as const, model: 'gpt-6.1-terra', effort: 'high' }
    const sol = { model: 'gpt-6.1-sol', effort: 'medium' }
    const opus = { model: 'opus', effort: 'max' }
    expect(offEngine({ engine: 'cursor' })).toEqual({ engine: 'cursor' })
    // Its Codex parts go as any role's; Cursor and the Claude floor stay.
    expect(offEngine({ engine: 'cursor', mode: 'fixed', fixed: terra, floors: { claude: opus, codex: sol } })).toEqual({ engine: 'cursor', floors: { claude: opus } })
    expect(offEngines({ qa: { engine: 'cursor' }, uiux: { engine: 'cursor', floors: { codex: sol } }, pm: { engine: 'codex' } })).toEqual({ qa: { engine: 'cursor' }, uiux: { engine: 'cursor' }, pm: {} })
  })

  test('a change made while off to a role set on Cursor first keeps it on Cursor, with what it had on Codex kept for when the module is on', () => {
    const terra = { engine: 'codex' as const, model: 'gpt-6.1-terra', effort: 'high' }
    const sol = { model: 'gpt-6.1-sol', effort: 'medium' }
    const opus = { model: 'opus', effort: 'max' }
    // A Claude floor set while off: still on Cursor first, the Codex floor kept.
    expect(withOffChange({ engine: 'cursor', floors: { codex: sol } }, was => ({ ...was, floors: { ...was.floors, claude: opus } }))).toEqual({ engine: 'cursor', floors: { claude: opus, codex: sol } })
    // Fixed on Codex as well: still on Cursor first, and still fixed on Codex for when the module is on.
    expect(withOffChange({ engine: 'cursor', mode: 'fixed', fixed: terra }, was => ({ ...was, floors: { claude: opus } }))).toEqual({ engine: 'cursor', mode: 'fixed', fixed: terra, floors: { claude: opus } })
    // The person moves it to Claude first while off: their choice stands.
    expect(withOffChange({ engine: 'cursor' }, was => ({ ...was, engine: 'claude' }))).toEqual({ engine: 'claude' })
  })
})
