import { describe, expect, test } from 'claude-code/testing'

import { applyOps, designsOf, newTracker } from './board'
import type { Op, Tracker } from './board'
import { withDecisions } from './designs'
import { acceptsOf, step } from './flow'
import type { FlowAction, FlowEvent, FlowState } from './flow'
import { withCommits, withResults, withReviews } from './git'

/**
 * A project with no app to start (a command-line tool, a library): on the
 * person's own word QA checks each finished feature in a terminal, running
 * commands by its test cases, before it goes to them; no look for the app and
 * no picture. With no such word nothing changes: the features wait for the app.
 */

const ctx = (by: string) => ({ by, today: '2026-12-07', prefixes: { feature: 'PRD-', testCase: 'TC-' } })

const ops = (t: Tracker, list: readonly Op[], by: string): Tracker => {
  const r = applyOps(t, list, ctx(by))
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.tracker
}

/** Two features, one criterion, one test case and one task each; every design approved. */
const plannedBoard = (): Tracker => {
  const split = ops(
    newTracker('greeter'),
    [
      { op: 'add_feature', title: '打招呼', summary: '' },
      { op: 'add_feature', title: '說再見', summary: '' },
      { op: 'add_criterion', feature: 'PRD-001', text: '印出 Hello 加名字' },
      { op: 'add_criterion', feature: 'PRD-002', text: '印出 Bye 加名字' },
    ] as Op[],
    'pm',
  )
  const cased = ops(
    split,
    [
      { op: 'add_test_case', criteria: ['AC-001'], title: 't1', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-002'], title: 't2', steps: ['s'], expected: 'e' },
    ] as Op[],
    'qa',
  )
  const drawn = ops(cased, cased.prd_items.map(i => ({ op: 'add_design', feature: i.id, title: `${i.title} 畫面`, kind: 'none', body: '沒有畫面' }) as Op), 'uiux')
  const approved = withDecisions(drawn, new Map(drawn.prd_items.flatMap(i => designsOf(i)).map(d => [d.id, { verdict: 'approved' as const }]))) ?? drawn
  return ops(
    approved,
    [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '印 Hello', detail: '', size: 'S' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '印 Bye', detail: '', size: 'S' },
    ] as Op[],
    'techlead',
  )
}

/** Every task committed at the commits given (default: one each), approved and merged. */
const built = (b: Tracker, shas: Record<string, string> = { 'TASK-001': 'abc0001', 'TASK-002': 'abc0002' }): Tracker => {
  const committed = withCommits(b, new Map(Object.entries(shas).map(([id, sha]) => [id, [sha]]))) ?? b
  return withReviews(committed, new Map(Object.entries(shas).map(([id, sha]) => [id, { sha, verdict: 'approve' as const }]))) ?? committed
}

/** The test commands' results: those named passed, in crew's latest run. */
const ran = (b: Tracker, passed: readonly string[]): Tracker => withResults(b, new Map(passed.map(id => [id, { result: 'passed' as const, sha: 'run0001', run: 'r1' }] as const))) ?? b

/** The board with these test cases set to be verified that way: by QA in the app, or by the person at acceptance. */
const setTo = (b: Tracker, ids: readonly string[], method: 'qa' | 'accept'): Tracker => ({ ...b, prd_items: b.prd_items.map(i => ({ ...i, test_cases: i.test_cases.map(c => (ids.includes(c.id) ? { ...c, crew_method: method } : c)) })) })
const setToQa = (b: Tracker, ids: readonly string[]): Tracker => setTo(b, ids, 'qa')

const BUILDING: FlowState = { stage: 'building', round: 0, retries: 0 }
const kinds = (actions: readonly FlowAction[]): string[] => actions.map(a => a.type)
const texts = (actions: readonly FlowAction[]): string => actions.map(a => ('text' in a ? a.text : '')).join('\n')
/** An event as crew feeds it once the person said the project has no app (not typed on the event in the version before). */
const noApp = (e: FlowEvent): FlowEvent => ({ ...e, noApp: true }) as FlowEvent

/** The flow's checks asked for. */
const checksOf = (actions: readonly FlowAction[]): Extract<FlowAction, { type: 'check' }>[] => actions.filter((a): a is Extract<FlowAction, { type: 'check' }> => a.type === 'check')
/** QA's report on a terminal check, as crew feeds it. */
const checked = (feature: string, board: Tracker, how: Partial<Extract<FlowEvent, { type: 'checked' }>> = { ok: true, shown: 0 }): FlowEvent => noApp({ type: 'checked', feature, board, ...how } as FlowEvent)

describe('a project with no app, on the person’s word', () => {
  test('checks each feature done and through its tests in a terminal, one at a time, with no look for the app; passed, it goes to the person', () => {
    const b = ran(built(plannedBoard()), ['TC-001', 'TC-002'])
    const r = step(BUILDING, noApp({ type: 'look', board: b }))
    expect(kinds(r.actions)).not.toContain('find_app')
    expect(checksOf(r.actions)).toMatchObject([{ feature: 'PRD-001', round: 1 }])
    expect(checksOf(r.actions)[0]?.prompt).toMatch(/^請在終端機照 test case 執行指令，驗證 PRD-001 打招呼。/)
    expect(checksOf(r.actions)[0]?.prompt).not.toMatch(/在 app 裡|瀏覽器|截圖/)
    expect(r.state.checks?.['PRD-001']).toMatchObject({ round: 1, state: 'running', terminal: true })
    expect(r.state.checks?.['PRD-002']).toBeUndefined()
    expect(r.state.appAsked).toBeUndefined()
    expect(r.state.accepts).toBeUndefined()
    // The word is told on each event: it is no part of the stored state.
    expect((r.state as { noApp?: true }).noApp).toBeUndefined()
    // Passed: told in the terminal's words, it goes to the person (nothing on it for them: crew passes it), and QA checks the next.
    const one = step(r.state, checked('PRD-001', b))
    expect(texts(one.actions)).toMatch(/QA 在終端機執行指令驗證 PRD-001 打招呼（第 1 輪）：通過/)
    expect(texts(one.actions)).not.toMatch(/在 app 裡/)
    expect(acceptsOf(one.state, b)['PRD-001']).toMatchObject({ state: 'passed', auto: true })
    expect(checksOf(one.actions)).toMatchObject([{ feature: 'PRD-002', round: 1 }])
    const two = step(one.state, checked('PRD-002', b))
    expect(two.state.stage).toBe('done')
    expect(texts(two.actions)).toMatch(/crew 完成[\s\S]*QA 檢查通過 2\/2 個功能/)
    expect(texts(two.actions)).not.toMatch(/沒有設定 app 的啟動指令或網址|QA 沒有在 app 裡操作/)
    // The same commits are never checked twice.
    const again = step(two.state, noApp({ type: 'look', board: b }))
    expect(again.actions).toEqual([])
    expect(again.state.accepts?.['PRD-001']?.seq).toBe(two.state.accepts?.['PRD-001']?.seq)
  })

  test('with no such word nothing changes: the features wait for the app, and QA is asked once to find it', () => {
    const b = ran(built(plannedBoard()), ['TC-001', 'TC-002'])
    const r = step(BUILDING, { type: 'look', board: b })
    expect(r.actions).toEqual([{ type: 'find_app', feature: 'PRD-001' }])
    expect(Object.keys(r.state.accepts ?? {})).toEqual([])
    expect(r.state.checks).toBeUndefined()
    // The word counts only while no app is set: with one set, QA checks in it as before.
    const set = step(BUILDING, { ...noApp({ type: 'look', board: b }), app: true })
    expect(set.actions).toMatchObject([{ type: 'check', feature: 'PRD-001', round: 1 }])
    expect(set.state.checks?.['PRD-001']?.terminal).toBeUndefined()
    expect(Object.keys(set.state.accepts ?? {})).toEqual([])
  })

  test('checks only what is through its own tests: with a test case not passed the tests run first, and QA checks each once they pass', () => {
    const half = ran(built(plannedBoard()), ['TC-001'])
    const r = step(BUILDING, noApp({ type: 'look', board: half }))
    expect(kinds(r.actions)).not.toContain('find_app')
    expect(checksOf(r.actions)).toEqual([])
    expect(r.state.accepts?.['PRD-002']).toBeUndefined()
    // Its tests still to pass: the flow runs them, as with an app.
    expect(r.state.stage).toBe('testing')
    const all = ran(half, ['TC-001', 'TC-002'])
    const next = step({ ...r.state, stage: 'building' }, noApp({ type: 'look', board: all }))
    expect(checksOf(next.actions)).toMatchObject([{ feature: 'PRD-001', round: 1 }])
    expect(next.state.checks?.['PRD-001']).toMatchObject({ state: 'running', terminal: true })
  })

  test('a test case set to QA in the app is run in the terminal, passes only with a command, and is never set to the person’s', () => {
    const b = setToQa(ran(built(plannedBoard()), ['TC-001', 'TC-002']), ['TC-001'])
    const r = step(BUILDING, noApp({ type: 'look', board: b }))
    expect(kinds(r.actions)).not.toContain('own_cases')
    expect(checksOf(r.actions)[0]?.prompt).toMatch(/其中 TC-001 由你在終端機執行指令來驗證（使用者設定的，沒有自動測試）[\s\S]*填 passed 的一定要在 cmds 附你執行的指令/)
    // QA could not run it: the person is asked once, in the terminal's words, with the two ways on; QA is not run again meanwhile.
    const stuck = step(r.state, checked('PRD-001', b, { blocked: [{ case: 'TC-001', what: '在終端機做不到：要看畫面' }], passed: 0, shown: 0 }))
    const q = stuck.actions.find((a): a is Extract<FlowAction, { type: 'ask_person' }> => a.type === 'ask_person')
    expect(q?.options).toEqual(['已經處理好，請 QA 再試一次', '這些改成我驗收時自己確認'])
    expect(q?.question).toMatch(/在終端機/)
    expect(q?.question).not.toMatch(/在 app 裡/)
    expect(stuck.state.checks?.['PRD-001']).toMatchObject({ state: 'error', terminal: true })
    // Only PRD-001 waits for the answer: the other feature goes on to its own check.
    expect(checksOf(stuck.actions).map(c => c.feature)).toEqual(['PRD-002'])
    expect(checksOf(step(stuck.state, noApp({ type: 'look', board: b })).actions).filter(c => c.feature === 'PRD-001')).toEqual([])
  })

  test('checks a feature again, a round on, once it has new commits; and with an app set since, QA checks in it the ones not passed yet', () => {
    const b = setToQa(ran(built(plannedBoard()), ['TC-001', 'TC-002']), ['TC-001'])
    const first = step(BUILDING, noApp({ type: 'look', board: b }))
    expect(first.state.checks?.['PRD-001']).toMatchObject({ round: 1, tips: 'TASK-001:abc0001', terminal: true })
    const one = step(first.state, checked('PRD-001', b))
    expect(one.state.checks?.['PRD-001']).toMatchObject({ round: 1, state: 'passed', terminal: true })
    const passed = step(one.state, checked('PRD-002', b))
    // A new commit on its task, merged and tested: QA checks it in the terminal again as round 2.
    const moved = setToQa(ran(built(plannedBoard(), { 'TASK-001': 'def0001', 'TASK-002': 'abc0002' }), ['TC-001', 'TC-002']), ['TC-001'])
    const second = step({ ...passed.state, stage: 'building' }, noApp({ type: 'look', board: moved }))
    expect(checksOf(second.actions)).toMatchObject([{ feature: 'PRD-001', round: 2 }])
    expect(second.state.checks?.['PRD-001']).toMatchObject({ round: 2, tips: 'TASK-001:def0001', state: 'running', terminal: true })
    const done2 = step(second.state, checked('PRD-001', moved))
    // The person set the app since (crew tells which features have no pictures): the one not passed is checked in it.
    const set = step({ ...done2.state, stage: 'accepting' }, { type: 'look', board: moved, app: true, shotless: ['PRD-001', 'PRD-002'] })
    const inApp = set.actions.find(a => a.type === 'check')
    expect(inApp).toMatchObject({ type: 'check', feature: 'PRD-001', round: 3 })
    expect(set.state.checks?.['PRD-001']?.terminal).toBeUndefined()
  })

  test('says the features QA checked in the terminal wait for the person, QA having looked', () => {
    const b = setToQa(ran(built(plannedBoard()), ['TC-001', 'TC-002']), ['TC-001', 'TC-002'])
    const r = step(BUILDING, noApp({ type: 'look', board: b }))
    const one = step(r.state, checked('PRD-001', b))
    const two = step(one.state, checked('PRD-002', b))
    expect(two.state.accepts?.['PRD-001']).toMatchObject({ state: 'waiting' })
    expect(two.state.accepts?.['PRD-002']).toMatchObject({ state: 'waiting' })
    expect(texts(two.actions)).toMatch(/PRD-001 打招呼、PRD-002 說再見 做好了，QA 也看過，等你驗收。「待你決定」頁的「待你驗收」分頁（或面板的總覽）列出每個功能要你看的地方，看完按「通過」或「要改」。/)
  })

  test('a feature handed over before with no app is left alone, and said apart from one QA checked in the terminal', () => {
    const b = setToQa(ran(built(plannedBoard()), ['TC-001', 'TC-002']), ['TC-002'])
    // PRD-001 went to the person before this version with no QA look (skipped, no app), not yet told.
    const was: FlowState = {
      ...BUILDING,
      checks: { 'PRD-001': { round: 1, tips: 'TASK-001:abc0001', state: 'skipped', unseen: true, noApp: true, why: '這個專案沒有 app（你回答的），QA 沒有在 app 裡操作；證據看測試指令的結果' } },
      accepts: { 'PRD-001': { state: 'waiting', round: 1, seq: 1 } },
    }
    const r = step(was, noApp({ type: 'look', board: b }))
    expect(checksOf(r.actions)).toMatchObject([{ feature: 'PRD-002', round: 1 }])
    const two = step(r.state, checked('PRD-002', b))
    expect(two.state.checks?.['PRD-001']).toMatchObject({ state: 'skipped', noApp: true })
    expect(texts(two.actions)).not.toMatch(/QA 也看過/)
    expect(texts(two.actions)).toMatch(/PRD-001 打招呼、PRD-002 說再見 做好了，等你驗收（其中 PRD-001 QA 沒有在 app 裡操作）。「待你決定」頁/)
  })

  test('says so in the question before the first build, with the two picks; either answer starts the build', () => {
    const b = plannedBoard()
    const asked = step({ stage: 'planning', round: 0, retries: 0 }, { type: 'role_done', role: 'techlead', board: b, unset: ['測試指令', 'app 的啟動指令', 'app 網址'] })
    expect(asked.state).toMatchObject({ stage: 'escalated', setupOpen: true })
    const q = asked.actions.find((a): a is Extract<FlowAction, { type: 'ask_person' }> => a.type === 'ask_person')
    expect(q?.options).toEqual(['先不設定，直接開工', '這個專案沒有 app'])
    expect(q?.question).toMatch(/要開始實作了，還沒設定：app 的啟動指令、app 網址[\s\S]*回「先不設定，直接開工」[\s\S]*回「這個專案沒有 app」：像命令列工具、函式庫、排程這類沒有畫面可以開的專案選這個。做完的功能不附截圖：QA 在 crew 的 QA 工作目錄用終端機照 test case 執行指令驗證（跟全端一樣照你的 Claude Code 權限設定），指令和輸出附在「待你驗收」卡片上，測試指令的結果照樣是證據/)
    expect(q?.question).not.toMatch(/直接交給你驗收/)
    const going = step(asked.state, noApp({ type: 'answered', question: q?.question ?? '', answer: '這個專案沒有 app', escalation: true, board: b }))
    expect(going.state.stage).toBe('building')
    expect(kinds(going.actions)).toContain('spawn')
  })
})
