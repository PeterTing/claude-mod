import { applyOps, DEFAULT_PREFIXES, newTracker } from './board'
import type { Design, Op, Task, Tracker } from './board'
import { designMark } from './designs'
import { taskMark } from './git'
import { testMark } from './runs'
import { PLAN, ROOT, SPLIT, world } from './world'

/**
 * A repo whose crew record was kept with both of the world PRD's features
 * handed over for the person's acceptance, as a real run of crew leaves it
 * (the flow at `accepting`, the board, crew's branch record, the design
 * decisions and QA's reports): for tests of a restart and of another copy's
 * record taken over. Not a test file itself, so the kit does not run it.
 */

/** The designs of the world PRD's features, as world.ts's `designed` writes them: no new screen. */
const DESIGNS = [
  { op: 'add_design', feature: 'PRD-001', title: '方案選擇 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
  { op: 'add_design', feature: 'PRD-002', title: '取消訂閱 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
]

/** The world PRD's board as crew left it with both features handed over: designs approved, each task built and approved, the tests passed. */
export const handedBoard = (): string => {
  let t = newTracker('repo')
  for (const [by, ops] of [
    ['pm', SPLIT],
    ['qa', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }]],
    ['uiux', DESIGNS],
    ['techlead', PLAN],
  ] as const) {
    const r = applyOps(t, ops as unknown as Op[], { by, today: '2026-10-15', prefixes: DEFAULT_PREFIXES })
    if (!r.ok) throw new Error(r.errors.join())
    t = r.tracker
  }
  const shas: Record<string, string> = { 'TASK-001': 'abc0001', 'TASK-002': 'abc0002' }
  return JSON.stringify({
    ...t,
    prd_items: t.prd_items.map(i => ({
      ...i,
      crew_designs: ((i.crew_designs ?? []) as Design[]).map(d => ({ ...d, crew_decision: { verdict: 'approved' } })),
      tasks: (i.tasks as Task[]).map(k => ({ ...k, crew_commits: [shas[k.id] ?? ''], crew_review: { sha: shas[k.id] ?? '', verdict: 'approve' } })),
      test_cases: i.test_cases.map(c => ({ ...c, automated_status: 'passed', crew_result: { result: 'passed', sha: 'abc0002', run: '20261015-060000', by: 'npm test' } })),
    })),
  })
}

/** The flow as finish keeps it once QA checked both features and they wait for the person (a real run's record, register.tsx saveState). */
export const ACCEPTING_FLOW = {
  stage: 'accepting',
  round: 0,
  retries: 0,
  room: { limit: 1 },
  tested: { found: 0, ran: 0, user: 1, out: [] },
  accepts: {
    'PRD-001': { state: 'waiting', round: 1, seq: 1, tips: 'TASK-001:abc0001', announced: 1 },
    'PRD-002': { state: 'waiting', round: 1, seq: 1, tips: 'TASK-002:abc0002', announced: 1 },
  },
  checks: {
    'PRD-001': { round: 1, tips: 'TASK-001:abc0001', state: 'passed' },
    'PRD-002': { round: 1, tips: 'TASK-002:abc0002', state: 'passed' },
  },
}

/** The person's approval of each design, as crew keeps it in its store (designs.ts): the board's own word counts for nothing. */
export const designsKept = (board: string): Record<string, { verdict: string; mark: string }> =>
  Object.fromEntries((JSON.parse(board) as Tracker).prd_items.flatMap(i => (i.crew_designs ?? []) as Design[]).map(d => [d.id, { verdict: 'approved', mark: designMark(d) }]))

/**
 * crew's record of its branch for the PRD, as a real run left it: each task's commit seen and approved there, and the
 * tests run on the last one (the board's commits, reviews and results are read from it).
 */
export const workKept = (board: string) => {
  const t = JSON.parse(board) as Tracker
  const tasks = t.prd_items.flatMap(i => i.tasks as Task[])
  const cases = t.prd_items.flatMap(i => i.test_cases)
  const sha = (id: string) => (id === 'TASK-001' ? 'abc0001' : 'abc0002')
  const results = Object.fromEntries(cases.map(c => [c.id, { result: 'passed', mark: testMark(c), by: 0 }]))
  const parts = [{ cmd: 'npm test', exit: 0, ms: 0, sum: 'exit 0，輸出裡找不到測試總數', counted: false }]
  return {
    branch: 'crew/prd',
    dir: `${ROOT}/.crew/work/prd`,
    base: 'c0ffee0000000000000000000000000000000000',
    seen: Object.fromEntries(tasks.map(k => [sha(k.id), { [k.id]: taskMark(k) }])),
    reviewed: Object.fromEntries(tasks.map(k => [k.id, { sha: sha(k.id), verdict: 'approve', mark: taskMark(k) }])),
    last: 'abc0002',
    onBranch: ['abc0001', 'abc0002'],
    qa: `${ROOT}/.crew/work/prd-qa`,
    ran: { sha: 'abc0002', at: 0, exit: 0, run: '20261015-060000', dir: `${ROOT}/.crew/work/prd`, results, parts, counted: false },
  }
}

/** QA's report on each feature's check in the app, as crew keeps it beside the PRD's designs (one round each). */
export const reportsKept = (): string => {
  const report = (feature: string, criterion: string) => ({
    feature,
    round: 1,
    at: 0,
    ok: true,
    cases: [{ id: 'TC-001', result: 'passed' }],
    items: [{ criterion, ask: '看第 1 件', saw: '照驗收條件做到了', api: { request: 'GET /api/items', response: '{"ok":true}', lit: ['ok'] } }],
    console: { errors: 0, sample: [] },
    failed: [],
    where: { page: '/' },
    sha: 'abc0002',
  })
  return JSON.stringify({ features: { 'PRD-001': [report('PRD-001', 'AC-001')], 'PRD-002': [report('PRD-002', 'AC-002')] } })
}

/**
 * The repo as crew left it with both features handed over: each task's commit on crew's branch (abc0001, abc0002), the
 * board and QA's reports on disk. What crew kept in its store besides the flow (the design decisions, crew's branch
 * record) is returned, by key, for the test to put in this copy's store or another copy's.
 */
export const handedRepo = (w: ReturnType<typeof world>): Record<string, unknown> => {
  const board = handedBoard()
  for (const id of ['TASK-001', 'TASK-002']) w.commit(`${id}: 完成 ${id}`)
  w.disk.set(`${ROOT}/.crew/prd-tracker.json`, board)
  w.disk.set(`${ROOT}/.crew/designs/docs-PRD/acceptance.json`, reportsKept())
  return { [`designs:${ROOT}:docs/PRD.md`]: designsKept(board), [`work:${ROOT}:docs/PRD.md`]: workKept(board) }
}
