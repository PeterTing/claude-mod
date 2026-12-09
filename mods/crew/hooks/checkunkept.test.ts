import { describe, expect, test } from 'claude-code/testing'

import { applyOps, designsOf, newTracker } from './board'
import type { Op, Tracker } from './board'
import { withDecisions } from './designs'
import { step } from './flow'
import type { FlowAction, FlowState } from './flow'
import { withCommits, withResults, withReviews } from './git'

/**
 * QA's check ended with its screenshots not kept: crew could not write its
 * checks folder (a full disk, a folder it may not write, a link out of the
 * project). That is crew's own problem, which no run of QA's mends: QA is not
 * run again for it, the person is asked with the cause and what to see to,
 * and QA runs again on their answer. A report crew sent back for what QA
 * wrote is another matter, and runs QA again on its own once, as before.
 */

const ctx = (by: string) => ({ by, today: '2026-10-15', prefixes: { feature: 'PRD-', testCase: 'TC-' } })

const applied = (t: Tracker, ops: readonly Op[], by: string): Tracker => {
  const r = applyOps(t, ops, ctx(by))
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.tracker
}

/** Two features, each with a criterion, a test case, an approved design and one task: built, reviewed and tested. */
const built = (): Tracker => {
  const split = applied(
    newTracker('shop'),
    [
      { op: 'add_feature', title: '方案選擇', summary: '' },
      { op: 'add_feature', title: '訂閱紀錄', summary: '' },
      { op: 'add_criterion', feature: 'PRD-001', text: '可以選月繳方案' },
      { op: 'add_criterion', feature: 'PRD-002', text: '可以看到每一期的紀錄' },
    ],
    'pm',
  )
  const cased = applied(split, [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' }, { op: 'add_test_case', criteria: ['AC-002'], title: 't', steps: ['s'], expected: 'e' }], 'qa')
  const drawn = applied(cased, cased.prd_items.map(i => ({ op: 'add_design', feature: i.id, title: `${i.title} 畫面`, kind: 'none', body: '沒有畫面' }) as Op), 'uiux')
  const designed = withDecisions(drawn, new Map(drawn.prd_items.flatMap(i => designsOf(i)).map(d => [d.id, { verdict: 'approved' as const }]))) ?? drawn
  const planned = applied(
    designed,
    [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '任務 1', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '任務 2', detail: '', size: 'S' },
    ],
    'techlead',
  )
  const shas = new Map(planned.prd_items.flatMap(i => (Array.isArray(i.tasks) ? i.tasks : []).map((t, n) => [(t as { id: string }).id, `abcd${i.id.slice(-1)}0${n}`] as [string, string])))
  const committed = withCommits(planned, new Map([...shas].map(([id, sha]) => [id, [sha]]))) ?? planned
  const approved = withReviews(committed, new Map([...shas].map(([id, sha]) => [id, { sha, verdict: 'approve' as const }]))) ?? committed
  return withResults(approved, new Map(approved.prd_items.flatMap(i => i.test_cases.map(c => [c.id, { result: 'passed' as const, sha: 'run0001', run: 'r1' }] as const)))) ?? approved
}

const checksIn = (actions: readonly FlowAction[]) => actions.filter((a): a is Extract<FlowAction, { type: 'check' }> => a.type === 'check')
const asksIn = (actions: readonly FlowAction[]) => actions.filter((a): a is Extract<FlowAction, { type: 'ask_person' }> => a.type === 'ask_person')

/** The flow with the app set and QA's first check under way: the feature it is on. */
const checking = (b: Tracker): { state: FlowState; feature: string } => {
  const first = step({ stage: 'planning', round: 0, retries: 0 }, { type: 'role_done', role: 'techlead', board: b })
  const set = step(first.state, { type: 'look', board: b, app: true })
  const check = checksIn(set.actions)[0]
  if (check === undefined) throw new Error('no check started')
  return { state: set.state, feature: check.feature }
}

const UNKEPT = 'crew 沒辦法把這一輪的截圖存進 .crew/designs/docs-PRD/checks：寫不進去（cp: No space left on device）'

describe('QA’s check ended with its screenshots not kept', () => {
  test('does not run QA again on its own: the person is asked once, with the folder and the cause, and told it is crew’s own problem', () => {
    const b = built()
    const { state, feature } = checking(b)
    const ended = step(state, { type: 'checked', feature, board: b, app: true, error: UNKEPT, unkept: true })
    // No run of QA's, of this feature or the other: each would end the same while the folder is as it is.
    expect(checksIn(ended.actions)).toEqual([])
    const asked = asksIn(ended.actions)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ item: feature, alone: true })
    const question = asked[0]?.question ?? ''
    expect(question).toContain('.crew/designs/docs-PRD/checks')
    expect(question).toContain('No space left on device')
    expect(question).toMatch(/crew 這邊存檔的問題，不是 QA 的問題/)
    expect(question).toMatch(/QA 這一輪的回報 crew 沒有收/)
    expect(question).toMatch(/處理好之後回覆這一題，crew 才會請 QA 重做一次/)
    expect(question).not.toMatch(/你不用處理任何事|QA 回報的問題|QA 沒辦法在 app 裡實際操作|自動再請 QA/)
    expect(question).toMatch(/其他功能也等這個資料夾處理好/)
    expect(ended.actions.some(a => a.type === 'status' && /自動再請 QA/.test(a.text))).toBe(false)
    const check = ended.state.checks?.[feature]
    expect(check).toMatchObject({ state: 'error', unkept: true, asked: {} })
    expect(check?.redo).toBeUndefined()
    // While the question is open, a look starts no check of the other feature.
    const looked = step(ended.state, { type: 'look', board: b, app: true })
    expect(checksIn(looked.actions)).toEqual([])
    expect(asksIn(looked.actions)).toEqual([])
  })

  test('on the person’s answer QA runs again, the same round, told nothing of a report sent back', () => {
    const b = built()
    const { state, feature } = checking(b)
    const ended = step(state, { type: 'checked', feature, board: b, app: true, error: UNKEPT, unkept: true })
    const answered = step(ended.state, { type: 'answered', question: asksIn(ended.actions)[0]?.question ?? '', answer: '磁碟清好了', escalation: true, item: feature, board: b, app: true })
    const again = checksIn(answered.actions)
    expect(again).toHaveLength(1)
    expect(again[0]).toMatchObject({ feature, round: 1 })
    expect(again[0]?.prompt).not.toMatch(/上一次 crew 沒有收到你在 app 裡實際操作的回報|被退回就照回覆改好/)
    expect(answered.state.checks?.[feature]).toMatchObject({ state: 'running', round: 1 })
    expect(answered.state.checks?.[feature]?.unkept).toBeUndefined()
    // Not kept again: asked again, never run again on its own.
    const twice = step(answered.state, { type: 'checked', feature, board: b, app: true, error: UNKEPT, unkept: true })
    expect(checksIn(twice.actions)).toEqual([])
    expect(asksIn(twice.actions)).toHaveLength(1)
    // Kept this time: the check passes, and the other feature is checked next.
    const kept = step(answered.state, { type: 'checked', feature, board: b, app: true, ok: true, shown: 1 })
    expect(kept.state.checks?.[feature]).toMatchObject({ state: 'passed' })
    expect(checksIn(kept.actions).map(c => c.feature)).toEqual([feature === 'PRD-001' ? 'PRD-002' : 'PRD-001'])
  })

  test('a report crew sent back for what QA wrote still runs QA again on its own, once', () => {
    const b = built()
    const { state, feature } = checking(b)
    const ended = step(state, { type: 'checked', feature, board: b, app: true, error: 'QA 做完了，但沒有用 check_report 回報結果', resend: '沒有用 check_report 送出回報' })
    expect(asksIn(ended.actions)).toEqual([])
    expect(ended.actions.some(a => a.type === 'status' && /crew 自動再請 QA 做一次，你不用處理/.test(a.text))).toBe(true)
    expect(checksIn(ended.actions)).toHaveLength(1)
    expect(checksIn(ended.actions)[0]).toMatchObject({ feature, round: 1 })
  })
})
