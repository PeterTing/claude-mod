import { describe, expect, test } from 'claude-code/testing'

import { accLeft, accTicksOf, webShell } from './review'

/** The person's ticks on a feature's card (你驗收時確認): held for the card's version, never carried into a new round. */

const CONFIRM = [{ id: 'TC-011' }, { id: 'TC-012' }]
// The card's code as crew gives it (feature:seq:round:state:asks): each round and each hand-over has its own.
const ROUND_1 = { feature: 'F-003', code: 'F-003:4:1:waiting:2' }
const ROUND_2 = { feature: 'F-003', code: 'F-003:6:2:again:2' }

describe('the ticks on a feature’s card', () => {
  test('a new round after 要改 starts with none ticked, and 通過 waits for every one again', () => {
    const store: Record<string, unknown> = {}
    const first = accTicksOf(store, ROUND_1)
    first['TC-011'] = true
    first['TC-012'] = true
    expect(accLeft(CONFIRM, accTicksOf(store, ROUND_1))).toEqual([])
    // The card comes back for round 2, redrawn in place.
    const second = accTicksOf(store, ROUND_2)
    expect(second).toEqual({})
    expect(accLeft(CONFIRM, second).map(c => c.id)).toEqual(['TC-011', 'TC-012'])
  })

  test('a redraw of the same version keeps what was ticked halfway', () => {
    const store: Record<string, unknown> = {}
    accTicksOf(store, ROUND_2)['TC-011'] = true
    const again = accTicksOf(store, { ...ROUND_2 })
    expect(again).toEqual({ 'TC-011': true })
    expect(accLeft(CONFIRM, again).map(c => c.id)).toEqual(['TC-012'])
  })

  test('ticks held by feature alone, as before they had a version, are read as the round before', () => {
    const store: Record<string, unknown> = { 'F-003': { 'TC-011': true, 'TC-012': true } }
    const ticks = accTicksOf(store, ROUND_1)
    expect(ticks).toEqual({})
    expect(accLeft(CONFIRM, ticks)).toHaveLength(2)
    expect(store['F-003']).toEqual({ code: ROUND_1.code, ids: {} })
  })

  test('the page’s script holds them as written, and its card reads them by version', () => {
    const page = webShell('docs/PRD.md')
    expect(page).toContain(`var accTicksOf = ${String(accTicksOf)};`)
    expect(page).toContain(`var accLeft = ${String(accLeft)};`)
    expect(page).toContain('var ticks = accTicksOf(accTicks, a);')
    expect(page).toContain('var left = accLeft(confirm, ticks);')
    expect(page).not.toContain('accTicks[a.feature] ||')
    // Plain functions: nothing the page would not have (a bundler's helper, a type left in).
    expect(String(accTicksOf)).toMatch(/^function accTicksOf\(store, a\) \{/)
    expect(String(accTicksOf) + String(accLeft)).not.toMatch(/__name|: Record|\bas \{/)
  })
})
