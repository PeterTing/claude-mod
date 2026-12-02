import { describe, expect, test } from 'claude-code/testing'

import { applyOps, newTracker } from './board'
import type { Op, Tracker } from './board'
import { allNeedsOf, needsOf } from './needs'

/**
 * What a feature needs of the PRD's other features: the PM's word (ships
 * after) and the tech lead's (a task of it after a task of another feature),
 * none leading back to it.
 */

const CTX = { today: '2026-12-02', prefixes: { feature: 'PRD-', testCase: 'TC-' } } as const

const run = (t: Tracker, ops: readonly Op[], by: 'pm' | 'techlead'): Tracker => {
  const r = applyOps(t, ops, { ...CTX, by })
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.tracker
}

/** Three features with a task each: TASK-001 of PRD-001, TASK-002 of PRD-002, TASK-003 of PRD-003. */
const three = (): Tracker => {
  const t = run(
    newTracker('greeter'),
    [
      { op: 'add_feature', title: '打招呼', summary: '印出 hello' },
      { op: 'add_feature', title: '大聲', summary: '--shout 印大寫' },
      { op: 'add_feature', title: '原本用法', summary: '舊的參數照樣能用' },
      { op: 'add_criterion', feature: 'PRD-001', text: '印出 hello' },
      { op: 'add_criterion', feature: 'PRD-002', text: '--shout 印大寫' },
      { op: 'add_criterion', feature: 'PRD-003', text: '舊的參數照樣能用' },
    ],
    'pm',
  )
  return run(
    t,
    [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: 'hello', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: 'shout', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-003', criteria: ['AC-003'], title: '相容', detail: '', size: 'S' },
    ],
    'techlead',
  )
}

describe('needsOf', () => {
  test('none while nothing says a feature uses another', () => {
    const t = three()
    expect(['PRD-001', 'PRD-002', 'PRD-003'].map(f => needsOf(t, f))).toEqual([[], [], []])
    expect(needsOf(t, 'PRD-009')).toEqual([])
  })

  test('the PM’s word: the features it ships after', () => {
    const t = run(three(), [{ op: 'set_feature', id: 'PRD-003', ships_after: ['PRD-002'] }], 'pm')
    expect(needsOf(t, 'PRD-003')).toEqual(['PRD-002'])
    expect(needsOf(t, 'PRD-002')).toEqual([])
  })

  test('the tech lead’s word: a task of it after a task of another feature; one after a task of its own is none', () => {
    const t = run(
      three(),
      [
        { op: 'set_task', id: 'TASK-003', after: ['TASK-002'] },
        { op: 'add_task', feature: 'PRD-003', criteria: ['AC-003'], title: '說明', detail: '', size: 'S', after: ['TASK-003'] },
      ],
      'techlead',
    )
    expect(needsOf(t, 'PRD-003')).toEqual(['PRD-002'])
    expect(needsOf(t, 'PRD-002')).toEqual([])
  })

  test('a shared task (station base) is on the shared tasks’ branch: what it waits for, and a task after it, are no feature’s need', () => {
    const t = run(
      three(),
      [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用設定', detail: '', size: 'S', station: 'base', after: ['TASK-002'] },
        { op: 'set_task', id: 'TASK-003', after: ['TASK-004'] },
      ],
      'techlead',
    )
    expect(needsOf(t, 'PRD-001')).toEqual([])
    expect(needsOf(t, 'PRD-003')).toEqual([])
  })

  test('a task or a feature moved out is no need', () => {
    const t = run(three(), [{ op: 'set_task', id: 'TASK-003', after: ['TASK-002'] }], 'techlead')
    expect(needsOf(run(t, [{ op: 'drop_task', id: 'TASK-002', reason: '不做了' }], 'techlead'), 'PRD-003')).toEqual([])
    expect(needsOf(run(t, [{ op: 'drop_feature', id: 'PRD-002', reason: '不做了' }], 'pm'), 'PRD-003')).toEqual([])
  })

  test('two features whose tasks each come after the other’s need neither; the PM’s word is kept over the tech lead’s', () => {
    const t = run(
      three(),
      [
        { op: 'set_task', id: 'TASK-002', after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '大聲的說明', detail: '', size: 'S', after: ['TASK-002'] },
      ],
      'techlead',
    )
    expect([needsOf(t, 'PRD-001'), needsOf(t, 'PRD-002')]).toEqual([[], []])
    const said = run(t, [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }], 'pm')
    expect([needsOf(said, 'PRD-001'), needsOf(said, 'PRD-002')]).toEqual([[], ['PRD-001']])
  })

  test('a loop of the PM’s word, on a board edited by hand, is taken neither way', () => {
    const t = run(three(), [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }], 'pm')
    const edited = JSON.parse(JSON.stringify(t)) as Tracker
    const one = edited.prd_items.find(i => i.id === 'PRD-001')
    if (one !== undefined) one.crew_ships_after = ['PRD-002']
    expect([needsOf(edited, 'PRD-001'), needsOf(edited, 'PRD-002')]).toEqual([[], []])
  })
})

describe('allNeedsOf', () => {
  test('the features it needs through the ones it needs, each once, the ones it needs directly first', () => {
    const t = run(
      three(),
      [
        { op: 'set_task', id: 'TASK-003', after: ['TASK-002'] },
        { op: 'set_task', id: 'TASK-002', after: ['TASK-001'] },
      ],
      'techlead',
    )
    const said = run(t, [{ op: 'set_feature', id: 'PRD-003', ships_after: ['PRD-001'] }], 'pm')
    expect(needsOf(t, 'PRD-003')).toEqual(['PRD-002'])
    expect(allNeedsOf(t, 'PRD-003')).toEqual(['PRD-002', 'PRD-001'])
    expect(allNeedsOf(said, 'PRD-003')).toEqual(['PRD-001', 'PRD-002'])
    expect(allNeedsOf(t, 'PRD-001')).toEqual([])
  })
})
