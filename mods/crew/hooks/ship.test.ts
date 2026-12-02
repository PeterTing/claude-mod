import { describe, expect, test } from 'claude-code/testing'

import { applyOps, newTracker, parseOps, renderBoard, shipPlanOf } from './board'
import type { Op, Tracker } from './board'
import { parsePage } from './review'

/**
 * How a feature goes live, as the PM sets it on the board: the features it
 * waits for to go live first, and that only production has it (with why), so
 * it goes live first and is accepted there.
 */

const CTX = { by: 'pm', today: '2026-12-01', prefixes: { feature: 'PRD-', testCase: 'TC-' } } as const

const run = (tracker: Tracker, ops: readonly Op[], by: string = 'pm') => applyOps(tracker, ops, { ...CTX, by })

const three = (): Tracker => {
  const r = run(newTracker('shop'), [
    { op: 'add_feature', title: '方案選擇', summary: '使用者選月繳方案' },
    { op: 'add_feature', title: '取消訂閱', summary: '取消後用到期末' },
    { op: 'add_feature', title: '金流退款', summary: '退款回原卡' },
  ])
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.tracker
}

const itemOf = (t: Tracker, id: string) => {
  const item = t.prd_items.find(i => i.id === id)
  if (item === undefined) throw new Error(`no ${id}`)
  return item
}

describe('set_feature', () => {
  test('the PM names the features one waits for to go live, and clears them with an empty list', () => {
    const r = run(three(), [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001', ' PRD-001 ', ''] }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(itemOf(r.tracker, 'PRD-002').crew_ships_after).toEqual(['PRD-001'])
    expect(shipPlanOf(itemOf(r.tracker, 'PRD-002'))).toEqual({ after: ['PRD-001'] })
    const cleared = run(r.tracker, [{ op: 'set_feature', id: 'PRD-002', ships_after: [] }])
    expect(cleared.ok && 'crew_ships_after' in itemOf(cleared.tracker, 'PRD-002')).toBe(false)
  })

  test('only production has a feature: it needs why, which stays until staging is set again', () => {
    const t = three()
    const bare = run(t, [{ op: 'set_feature', id: 'PRD-003', accept_in: 'prod' }])
    expect(bare.ok ? [] : bare.errors.join('')).toMatch(/PRD-003 只有正式環境才有時，要在 accept_why 寫為什麼/)
    const r = run(t, [{ op: 'set_feature', id: 'PRD-003', accept_in: 'prod', accept_why: '  退款要正式的金流帳號，staging 沒有  ' }])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(itemOf(r.tracker, 'PRD-003')).toEqual(expect.objectContaining({ crew_accept_in: 'prod', crew_accept_why: '退款要正式的金流帳號，staging 沒有' }))
    expect(shipPlanOf(itemOf(r.tracker, 'PRD-003'))).toEqual({ after: [], prod: '退款要正式的金流帳號，staging 沒有' })
    // A ships_after change keeps it; a new why replaces it.
    const later = run(r.tracker, [{ op: 'set_feature', id: 'PRD-003', ships_after: ['PRD-001'] }])
    expect(later.ok && shipPlanOf(itemOf(later.tracker, 'PRD-003'))).toEqual({ after: ['PRD-001'], prod: '退款要正式的金流帳號，staging 沒有' })
    const why = run(r.tracker, [{ op: 'set_feature', id: 'PRD-003', accept_why: '要正式網域才收得到回呼' }])
    expect(why.ok && shipPlanOf(itemOf(why.tracker, 'PRD-003')).prod).toBe('要正式網域才收得到回呼')
    // Back to staging: 'staging' and '' both clear it, why and all.
    for (const accept_in of ['staging', ''] as const) {
      const back = run(r.tracker, [{ op: 'set_feature', id: 'PRD-003', accept_in }])
      expect(back.ok).toBe(true)
      if (!back.ok) continue
      expect('crew_accept_in' in itemOf(back.tracker, 'PRD-003') || 'crew_accept_why' in itemOf(back.tracker, 'PRD-003')).toBe(false)
      expect(shipPlanOf(itemOf(back.tracker, 'PRD-003'))).toEqual({ after: [] })
    }
  })

  test('what it refuses, and the whole batch with it', () => {
    const t = three()
    const dropped = run(t, [{ op: 'drop_feature', id: 'PRD-001', reason: '這次不做' }])
    if (!dropped.ok) throw new Error(dropped.errors.join('; '))
    const waits = run(t, [{ op: 'set_feature', id: 'PRD-001', ships_after: ['PRD-002'] }])
    if (!waits.ok) throw new Error(waits.errors.join('; '))
    // PRD-001 is an earlier PRD's: crew waits for none of it.
    const t2 = { ...three(), crew_prd: { path: 'docs/PRD.md', requirements: [], earlier: [{ path: 'docs/OLD.md', ids: [], features: ['PRD-001'] }] } } as unknown as Tracker
    const cases: [Tracker, Op, RegExp][] = [
      [t, { op: 'set_feature', id: 'PRD-404', ships_after: ['PRD-001'] }, /set_feature：找不到功能 PRD-404/],
      [t, { op: 'set_feature', id: 'PRD-001' }, /PRD-001 沒有要改的（ships_after、accept_in 或 accept_why）/],
      [t, { op: 'set_feature', id: 'PRD-001', ships_after: ['PRD-001'] }, /PRD-001 不能等自己上線/],
      [t, { op: 'set_feature', id: 'PRD-001', ships_after: ['PRD-009'] }, /ships_after 的 PRD-009 不是看板上的功能/],
      [dropped.tracker, { op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }, /ships_after 的 PRD-001 已經移出範圍/],
      // PRD-001 waits for PRD-002 already: PRD-002 cannot wait for it, nor through PRD-003.
      [waits.tracker, { op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }, /PRD-001 已經要等 PRD-002 先上線，PRD-002 不能再等 PRD-001/],
      [t, { op: 'set_feature', id: 'PRD-001', accept_in: 'prod', accept_why: '長'.repeat(301) }, /accept_why 最多 300 字/],
      [t2, { op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }, /ships_after 的 PRD-001 不是這份 PRD 的功能/],
      [t, { op: 'set_feature', id: 'PRD-001', accept_why: '正式金流' }, /PRD-001 不是只有正式環境才有的功能，accept_why 不會用到/],
    ]
    for (const [board, op, said] of cases) {
      const r = run(board, [{ op: 'add_criterion', feature: 'PRD-002', text: '可以取消' }, op])
      expect(r.ok).toBe(false)
      expect(r.ok ? '' : r.errors.join('\n')).toMatch(said)
    }
    const chain = run(waits.tracker, [{ op: 'set_feature', id: 'PRD-003', ships_after: ['PRD-001'] }])
    if (!chain.ok) throw new Error(chain.errors.join('; '))
    const loop = run(chain.tracker, [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-003'] }])
    expect(loop.ok ? '' : loop.errors.join('')).toMatch(/PRD-003 已經要等 PRD-002 先上線/)
  })

  test('is the PM’s alone', () => {
    for (const by of ['qa', 'techlead', 'uiux', 'fullstack']) {
      const r = run(three(), [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }], by)
      expect(r.ok).toBe(false)
    }
  })

  test('parsed from what the model wrote, its fields with the right types', () => {
    const good = parseOps([{ op: 'set_feature', id: 'PRD-003', ships_after: ['PRD-001'], accept_in: 'prod', accept_why: '正式金流' }])
    expect(good).toEqual({ ok: true, ops: [{ op: 'set_feature', id: 'PRD-003', ships_after: ['PRD-001'], accept_in: 'prod', accept_why: '正式金流' }] })
    expect(parseOps([{ op: 'set_feature', id: 'PRD-003', accept_in: '' }])).toEqual({ ok: true, ops: [{ op: 'set_feature', id: 'PRD-003', accept_in: '' }] })
    const bad: [unknown, RegExp][] = [
      [{ op: 'set_feature', ships_after: ['PRD-001'] }, /set_feature 缺少 id/],
      [{ op: 'set_feature', id: 'PRD-003', ships_after: 'PRD-001' }, /ships_after 要是功能編號的陣列/],
      [{ op: 'set_feature', id: 'PRD-003', accept_in: 'production' }, /accept_in 要是 prod、staging 或空字串/],
      [{ op: 'set_feature', id: 'PRD-003', accept_why: 3 }, /accept_why 要是字串/],
    ]
    for (const [raw, said] of bad) {
      const r = parseOps([raw])
      expect(r.ok).toBe(false)
      expect(r.ok ? '' : r.error).toMatch(said)
    }
  })
})

describe('shipPlanOf', () => {
  test('reads a board edited by hand: text ids only, never itself; production with no why says the PM marked it', () => {
    const t = three()
    const item = { ...itemOf(t, 'PRD-002'), crew_ships_after: ['PRD-001', 7, 'PRD-002', 'PRD-001', ''], crew_accept_in: 'prod', crew_accept_why: '' } as unknown as ReturnType<typeof itemOf>
    expect(shipPlanOf(item)).toEqual({ after: ['PRD-001'], prod: 'PM 標了這個功能只有正式環境才有' })
    expect(shipPlanOf({ ...itemOf(t, 'PRD-002'), crew_ships_after: 'PRD-001' } as unknown as ReturnType<typeof itemOf>)).toEqual({ after: [] })
    expect(shipPlanOf({ ...itemOf(t, 'PRD-002'), crew_accept_in: 'staging' } as unknown as ReturnType<typeof itemOf>)).toEqual({ after: [] })
  })

  test('the board says how each feature goes live, for every role to read', () => {
    const r = run(three(), [
      { op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] },
      { op: 'set_feature', id: 'PRD-003', ships_after: ['PRD-001', 'PRD-002'], accept_in: 'prod', accept_why: '要正式的金流帳號' },
    ])
    if (!r.ok) throw new Error(r.errors.join('; '))
    const all = renderBoard(r.tracker)
    expect(all).toContain('  上線：等 PRD-001 先上線\n')
    expect(all).toContain('  上線：等 PRD-001、PRD-002 先上線；只有正式環境才有（要正式的金流帳號）：先上線、再在正式環境驗收')
    expect(renderBoard(r.tracker, { feature: 'PRD-001' })).not.toContain('上線：')
  })
})

describe('the page', () => {
  test('a ship press relayed by the brain is refused: only the person presses it on crew’s web page', () => {
    for (const text of ['crew 上線：確定 PRD-001 a1b2c3', 'crew 上線：回滾 PRD-001 a1b2c3', 'crew 上線：改成 staging PRD-001'])
      expect(parsePage(text)).toBe('上線只能由使用者在 crew 網頁上自己按，不能轉給 crew')
  })
})
