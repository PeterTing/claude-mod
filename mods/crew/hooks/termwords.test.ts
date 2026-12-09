import { describe, expect, test } from 'claude-code/testing'

import { applyOps, designsOf, newTracker } from './board'
import type { Op, Tracker } from './board'
import { withDecisions } from './designs'
import { retryWhen, step, UNTASKED_RECHECK, UNTASKED_TASK } from './flow'
import type { FlowAction, FlowEvent, FlowState } from './flow'
import { withCommits, withResults, withReviews } from './git'
import { termReply } from './termrun'

/**
 * crew's words on QA's checks of a project with no app, QA checking each
 * feature in a terminal (the person's own word): every sentence that said
 * 「在 app 裡」 of such a check says the terminal instead, and a project with
 * an app reads word for word as before.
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

/** Every task committed, approved and merged; every test case passed by the test commands. */
const ready = (): Tracker => {
  const shas = { 'TASK-001': 'abc0001', 'TASK-002': 'abc0002' }
  const b = plannedBoard()
  const committed = withCommits(b, new Map(Object.entries(shas).map(([id, sha]) => [id, [sha]]))) ?? b
  const built = withReviews(committed, new Map(Object.entries(shas).map(([id, sha]) => [id, { sha, verdict: 'approve' as const }]))) ?? committed
  return withResults(built, new Map(['TC-001', 'TC-002'].map(id => [id, { result: 'passed' as const, sha: 'run0001', run: 'r1' }] as const))) ?? built
}

const BUILDING: FlowState = { stage: 'building', round: 0, retries: 0 }
const texts = (actions: readonly FlowAction[]): string => actions.map(a => ('text' in a ? a.text : '')).join('\n')
const questionOf = (actions: readonly FlowAction[]): string => actions.map(a => (a.type === 'ask_person' ? a.question : '')).join('\n')
/** An event as crew feeds it once the person said the project has no app. */
const noApp = (e: FlowEvent): FlowEvent => ({ ...e, noApp: true }) as FlowEvent
/** An event as crew feeds it with the app set. */
const withApp = (e: FlowEvent): FlowEvent => ({ ...e, app: true }) as FlowEvent
const checked = (feature: string, board: Tracker, how: Partial<Extract<FlowEvent, { type: 'checked' }>> = { ok: true, shown: 0 }): FlowEvent => ({ type: 'checked', feature, board, ...how }) as FlowEvent

/** Both features checked by QA and passed, each event as `as` makes it: the flow's last actions, the finish among them. */
const finished = (as: (e: FlowEvent) => FlowEvent, b: Tracker, was: FlowState = BUILDING): StepResult => {
  const r = step(was, as({ type: 'look', board: b }))
  let s = r.state
  let last = r
  for (let n = 0; n < 4 && s.stage !== 'done'; n++) {
    const running = Object.entries(s.checks ?? {}).find(([, c]) => c.state === 'running')?.[0]
    if (running === undefined) break
    last = step(s, as(checked(running, b)))
    s = last.state
  }
  return last
}
type StepResult = ReturnType<typeof step>


describe('F7-1 the finish of a project with no app', () => {
  test('QA checked every feature in the terminal: the finish says so and where the commands are, and nothing of QA in the app', () => {
    const r = finished(noApp, ready())
    expect(r.state.stage).toBe('done')
    const said = texts(r.actions)
    expect(said).toMatch(/crew 完成[\s\S]*QA 檢查通過 2\/2 個功能。這個專案沒有 app（你回答的），QA 照 test case 在終端機執行指令驗證每個功能，指令和輸出附在驗收卡片上。/)
    expect(said).not.toMatch(/QA 沒有在 app 裡操作|沒有設定 app 的啟動指令或網址/)
  })

  test('a feature handed over before with no QA look keeps its own words; the terminal sentence names only the one QA checked there', () => {
    const b = ready()
    const why = '這個專案沒有 app（你回答的），QA 沒有在 app 裡操作；證據看測試指令的結果'
    const was: FlowState = {
      ...BUILDING,
      checks: { 'PRD-001': { round: 1, tips: 'TASK-001:abc0001', state: 'skipped', unseen: true, noApp: true, why } },
      accepts: { 'PRD-001': { state: 'passed', round: 1, seq: 1 } },
    }
    const r = finished(noApp, b, was)
    expect(r.state.stage).toBe('done')
    const said = texts(r.actions)
    expect(said).toMatch(/QA 檢查通過 1\/1 個功能，PRD-001 交給你的時候這個專案沒有 app，QA 沒有在 app 裡操作（證據看測試指令的結果）。這個專案沒有 app（你回答的），QA 照 test case 在終端機執行指令驗證 PRD-002，指令和輸出附在驗收卡片上。/)
  })

  test('a project with an app: the finish reads as before, with no word of the terminal', () => {
    const r = finished(withApp, ready())
    expect(r.state.stage).toBe('done')
    const said = texts(r.actions)
    expect(said).toMatch(/QA 檢查通過 2\/2 個功能。$/)
    expect(said).not.toMatch(/終端機|這個專案沒有 app/)
  })
})

/** QA saw criteria of PRD-001 fail that no task covers (`criteria`), and crew asked the person: the state as their answer finds it. */
const untaskedAsked = (criteria: readonly string[], terminal: boolean): FlowState => ({
  ...BUILDING,
  checks: { 'PRD-001': { round: 1, tips: 'TASK-001:abc0001', state: 'failed', why: '印出的不是 Hello', untasked: { criteria }, asked: {}, ...(terminal ? { terminal: true as const } : {}) } },
})
const answered = (answer: string, b: Tracker): FlowEvent => ({ type: 'answered', question: 'QA 看到沒有開發工作負責的驗收條件沒過', answer, escalation: true, item: 'PRD-001', board: b }) as FlowEvent
const statusOf = (r: StepResult): string => r.actions.flatMap(a => (a.type === 'status' ? [a.text] : [])).join('\n')

describe('F7-2 crew’s replies on the person’s answer when no work fixes what QA saw fail', () => {
  test('a tech lead task: in the terminal, QA is said to check again in the terminal; with an app, word for word as before', () => {
    const b = ready()
    // No task covers AC-009: the tech lead is asked to add one.
    const term = statusOf(step(untaskedAsked(['AC-009'], true), noApp(answered(UNTASKED_TASK, b))))
    expect(term).toContain('修好、有新的 commit 之後，crew 再請 QA 用終端機驗證一次 PRD-001 打招呼。在那之前 PRD-001 不會交給你驗收。')
    expect(term).not.toMatch(/實際操作|在 app 裡/)
    const app = statusOf(step(untaskedAsked(['AC-009'], false), withApp(answered(UNTASKED_TASK, b))))
    expect(app).toBe('收到：crew 請 Tech lead 在 PRD-001 底下補一項開發工作修 AC-009；修好、有新的 commit 之後，crew 再請 QA 實際操作一次 PRD-001 打招呼。在那之前 PRD-001 不會交給你驗收。')
    // A task covers AC-001 by now: crew waits for it.
    const covered = statusOf(step(untaskedAsked(['AC-001'], true), noApp(answered(UNTASKED_TASK, b))))
    expect(covered).toContain('做好、有新的 commit 之後，crew 再請 QA 用終端機驗證一次 PRD-001 打招呼。')
    expect(covered).not.toMatch(/實際操作/)
    const coveredApp = statusOf(step(untaskedAsked(['AC-001'], false), withApp(answered(UNTASKED_TASK, b))))
    expect(coveredApp).toBe('收到：PRD-001 底下已經有開發工作負責 AC-001（Tech lead 補排的），crew 不再另外請 Tech lead 補；做好、有新的 commit 之後，crew 再請 QA 實際操作一次 PRD-001 打招呼。在那之前 PRD-001 不會交給你驗收。')
  })

  test('QA to look again: in the terminal, on the same version in the terminal, and when; with an app, as before', () => {
    const b = ready()
    const term = statusOf(step(untaskedAsked(['AC-009'], true), noApp(answered(UNTASKED_RECHECK, b))))
    expect(term).toMatch(/^收到：PRD-001 打招呼 請 QA 在同一個版本上再用終端機驗證一次（[^）]*用終端機驗證一次）。還是沒過的話，crew 會再問你。$/)
    expect(term).not.toMatch(/實際操作|在 app 裡/)
    const app = statusOf(step(untaskedAsked(['AC-009'], false), withApp(answered(UNTASKED_RECHECK, b))))
    expect(app).toMatch(/^收到：PRD-001 打招呼 請 QA 在同一個版本上再實際操作一次（[^）]*實際操作一次）。還是沒過的話，crew 會再問你。$/)
    // A task covers it by now: QA on the same version would see the same.
    const covered = statusOf(step(untaskedAsked(['AC-001'], true), noApp(answered(UNTASKED_RECHECK, b))))
    expect(covered).toContain('在同一個版本上再驗證也一樣：crew 等它做好、有新的 commit，再請 QA 用終端機驗證一次。')
    expect(covered).not.toMatch(/實際操作|再操作/)
    const coveredApp = statusOf(step(untaskedAsked(['AC-001'], false), withApp(answered(UNTASKED_RECHECK, b))))
    expect(coveredApp).toBe('收到：你請 QA 再檢查一次 PRD-001 打招呼。PRD-001 底下已經有開發工作負責 AC-001（Tech lead 補排的），在同一個版本上再操作也一樣：crew 等它做好、有新的 commit，再請 QA 實際操作一次。在那之前 PRD-001 不會交給你驗收。')
  })

  test('when QA tries again: each wait in the terminal’s words for a terminal check, as before for one in the app', () => {
    const check = (terminal: boolean, state: 'running' | 'error' = 'error') => ({ round: 1, tips: 'TASK-001:abc0001', state, ...(terminal ? { terminal: true as const } : {}) })
    const cases: [FlowState, string, string][] = [
      [{ ...BUILDING, checks: { 'PRD-001': check(true, 'running') } }, 'QA 現在再用終端機驗證一次', 'QA 現在再實際操作一次'],
      [{ ...BUILDING, stage: 'testing', checks: { 'PRD-001': check(true) } }, '現在正在跑測試指令，這一輪跑完後 QA 會再用終端機驗證一次', '現在正在跑測試指令，這一輪跑完後 QA 會再實際操作一次'],
      [{ ...BUILDING, stage: 'escalated', checks: { 'PRD-001': check(true) } }, '流程在等你回答另一題，回答之後 QA 會再用終端機驗證一次', '流程在等你回答另一題，回答之後 QA 會再實際操作一次'],
      [{ ...BUILDING, checks: { 'PRD-001': check(true), 'PRD-002': check(true, 'running') } }, 'QA 正在終端機驗證另一個功能，驗完後接著再用終端機驗證一次', 'QA 正在實際操作另一個功能，看完後接著再實際操作一次'],
      [{ ...BUILDING, room: { limit: 1, usage: 'pause' }, checks: { 'PRD-001': check(true) } }, '用量保護讓角色暫停中，恢復後 QA 會再用終端機驗證一次', '用量保護讓角色暫停中，恢復後 QA 會再實際操作一次'],
      [{ ...BUILDING, checks: { 'PRD-001': check(true) } }, '等手上的工作告一段落，QA 會接著再用終端機驗證一次', '等手上的工作告一段落，QA 會接著再實際操作一次'],
    ]
    for (const [s, term, app] of cases) {
      expect(retryWhen(s, 'PRD-001')).toBe(term)
      // The same check in the app: its terminal mark gone, every check of the state as one in the app.
      const inApp: FlowState = { ...s, checks: Object.fromEntries(Object.entries(s.checks ?? {}).map(([f, c]) => [f, { ...c, terminal: undefined }])) }
      expect(retryWhen(inApp, 'PRD-001')).toBe(app)
      // The person's word that the project has no app, on the event: the terminal's words, whatever ran last.
      expect(retryWhen({ ...inApp, noApp: true }, 'PRD-001')).toBe(term)
    }
  })
})

describe('F7-2 crew’s replies said in the terminal’s words when QA checks in one', () => {
  // A new PRD while QA's check of this one is not done (register.tsx, the start verb): the words in its parentheses.
  const NOT_DONE = 'QA 在 app 裡的實際操作還沒做完'
  test('the person’s word that there is no app, or a check that ran in the terminal with no app set: the terminal’s words', () => {
    expect(termReply(NOT_DONE, [], { app: false, noApp: true })).toBe('QA 在終端機的驗證還沒做完')
    expect(termReply(NOT_DONE, [undefined, { terminal: true }], { app: false, noApp: false })).toBe('QA 在終端機的驗證還沒做完')
  })

  test('a project with an app, or no check that ran in the terminal: word for word', () => {
    expect(termReply(NOT_DONE, [{ terminal: true }], { app: true, noApp: false })).toBe(NOT_DONE)
    expect(termReply(NOT_DONE, [{}, undefined], { app: false, noApp: false })).toBe(NOT_DONE)
  })

  test('each reply crew gives in the terminal’s words, with nothing of the app left', () => {
    const on = { app: false, noApp: true }
    expect(termReply('已記下 Q-001 的回答，crew 會再讀一次帳號檔：讀得到才請 QA 在 app 裡操作，還是讀不到就再問你一次。', [], on)).toBe('已記下 Q-001 的回答，crew 會再讀一次帳號檔：讀得到才請 QA 在終端機驗證，還是讀不到就再問你一次。')
    expect(termReply('已記下 Q-001 的回答，crew 會再請 QA 在 app 裡操作一次。', [], on)).toBe('已記下 Q-001 的回答，crew 會再請 QA 在終端機驗證一次。')
    expect(termReply('crew 會再請 QA 在 app 裡實際操作 PRD-001（之前 QA 一直送不出 crew 收得下的回報，crew 停下了）。', [], on)).toBe('crew 會再請 QA 在終端機執行指令驗證 PRD-001（之前 QA 一直送不出 crew 收得下的回報，crew 停下了）。')
    expect(termReply('crew 也會再請 QA 在 app 裡實際操作 PRD-001（之前 crew 停下了）。', [], on)).toBe('crew 也會再請 QA 在終端機執行指令驗證 PRD-001（之前 crew 停下了）。')
  })
})

describe('F7-4 crew’s question when it could not keep a round’s record', () => {
  const running = (terminal: boolean): FlowState => ({ ...BUILDING, checks: { 'PRD-001': { round: 1, tips: 'TASK-001:abc0001', state: 'running', ...(terminal ? { terminal: true as const } : {}) } } })
  const unkept = (b: Tracker): FlowEvent => checked('PRD-001', b, { error: 'crew 存不進 .crew/designs/docs-PRD/checks：No space left on device', unkept: true })

  test('in the terminal: what crew could not keep is the commands’ record, not screenshots', () => {
    const q = questionOf(step(running(true), noApp(unkept(ready()))).actions)
    expect(q).toMatch(/^\*\*crew 存不了 QA 的指令紀錄：PRD-001 打招呼\*\*/)
    expect(q).toContain('PRD-001 等 QA 的指令紀錄存好，才會交給你驗收。')
    expect(q).not.toMatch(/截圖|在 app 裡/)
  })

  test('with an app: word for word as before', () => {
    const q = questionOf(step(running(false), withApp(unkept(ready()))).actions)
    expect(q).toMatch(/^\*\*crew 存不了 QA 的截圖：PRD-001 打招呼\*\*\n\nQA 在 app 裡實際操作完了/)
    expect(q).toContain('PRD-001 等 QA 的截圖存好，才會交給你驗收。')
  })
})
