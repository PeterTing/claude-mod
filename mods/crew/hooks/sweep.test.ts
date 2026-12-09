import { describe, expect, test } from 'claude-code/testing'

import { applyOps, DEFAULT_PREFIXES, newTracker } from './board'
import type { Op, Tracker } from './board'
import { emptyLive } from './live'
import { mergedOnBoard, namesRun, runLogTime, RUNS_KEPT_MS, runsToDrop, staysWhy, taskAtWork } from './sweep'

/** What crew takes off the disk, and what it leaves (sweep.ts): the parts that ask nothing of git or the disk. */

const CREW = '/repo/.crew'
const at = { crew: CREW, main: `${CREW}/work/prd`, qa: `${CREW}/work/prd-qa`, dir: `${CREW}/work/prd-t001`, done: true, atWork: false, here: '/repo' }

describe('a task’s worktree crew made', () => {
  test('is git’s to decide only when it is crew’s own under .crew/work, its task is merged, nothing is at work on it and the session is elsewhere', () => {
    expect(staysWhy(at)).toBeUndefined()
    expect(staysWhy({ ...at, here: '' })).toBeUndefined()
  })

  test('is never the PRD’s worktree, QA’s, or a folder outside .crew/work', () => {
    expect(staysWhy({ ...at, dir: at.main })).toBe('foreign')
    expect(staysWhy({ ...at, dir: at.qa })).toBe('foreign')
    expect(staysWhy({ ...at, dir: '/repo/src' })).toBe('foreign')
    expect(staysWhy({ ...at, dir: '/repo/.crew/work' })).toBe('foreign')
    expect(staysWhy({ ...at, dir: '/repo/.crew/work/' })).toBe('foreign')
    expect(staysWhy({ ...at, dir: '/repo/.crew/work/..' })).toBe('foreign')
    expect(staysWhy({ ...at, dir: '/repo/.crew/work/prd-t001/inner' })).toBe('foreign')
    expect(staysWhy({ ...at, dir: '/elsewhere/.crew/work/prd-t001' })).toBe('foreign')
    // crew does not know its own folder yet: nothing is its own.
    expect(staysWhy({ ...at, crew: '' })).toBe('foreign')
  })

  test('stays while its task is not merged back, whatever else', () => {
    expect(staysWhy({ ...at, done: false })).toBe('not-merged')
    expect(staysWhy({ ...at, done: false, atWork: true, here: at.dir })).toBe('not-merged')
  })

  test('stays while something is at work on it, or the session is in it', () => {
    expect(staysWhy({ ...at, atWork: true })).toBe('at-work')
    expect(staysWhy({ ...at, here: at.dir })).toBe('session-cwd')
    expect(staysWhy({ ...at, here: `${at.dir}/src` })).toBe('session-cwd')
    // A folder that only begins the same is another.
    expect(staysWhy({ ...at, here: `${at.dir}0` })).toBeUndefined()
  })
})

const boardWith = (mark: (t: Record<string, unknown>) => Record<string, unknown>): Tracker => {
  let t = newTracker('repo')
  for (const [by, ops] of [
    ['pm', [{ op: 'add_feature', title: '方案選擇', summary: '選月繳' }, { op: 'add_criterion', feature: 'PRD-001', text: '可以選月繳方案' }]],
    ['techlead', [{ op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S' }]],
  ] as const) {
    const r = applyOps(t, ops as unknown as Op[], { by, today: '2026-10-15', prefixes: DEFAULT_PREFIXES })
    if (!r.ok) throw new Error(r.errors.join())
    t = r.tracker
  }
  return { ...t, prd_items: t.prd_items.map(i => ({ ...i, tasks: (i.tasks as Record<string, unknown>[]).map(mark) })) } as Tracker
}

describe('a task merged back, as the board says it', () => {
  const sha = 'a'.repeat(40)
  test('its newest commit is approved, and no longer only on its own branch', () => {
    expect(mergedOnBoard(boardWith(t => ({ ...t, crew_commits: [sha], crew_review: { sha, verdict: 'approve' } })), 'TASK-001')).toBe(true)
  })

  test('not one waiting for its review, sent back, approved but not merged yet, never begun, or not on the board', () => {
    expect(mergedOnBoard(boardWith(t => ({ ...t, crew_commits: [sha] })), 'TASK-001')).toBe(false)
    expect(mergedOnBoard(boardWith(t => ({ ...t, crew_commits: [sha], crew_review: { sha, verdict: 'changes' } })), 'TASK-001')).toBe(false)
    expect(mergedOnBoard(boardWith(t => ({ ...t, crew_commits: [sha], crew_review: { sha, verdict: 'approve' }, crew_unmerged: sha })), 'TASK-001')).toBe(false)
    // A newer commit than the one approved: more work on it since.
    expect(mergedOnBoard(boardWith(t => ({ ...t, crew_commits: ['b'.repeat(40), sha], crew_review: { sha, verdict: 'approve' } })), 'TASK-001')).toBe(false)
    expect(mergedOnBoard(boardWith(t => t), 'TASK-001')).toBe(false)
    expect(mergedOnBoard(boardWith(t => t), 'TASK-009')).toBe(false)
  })
})

describe('work under way on a task', () => {
  const dir = `${CREW}/work/prd-t001`
  const idle = emptyLive()
  const lane = (over: object) => ({ ...idle, slots: { 'fullstack-2': { state: 'idle' as const, doing: '—', context: 0, ...over } } })
  test('none: every lane idle, nothing waiting', () => {
    expect(taskAtWork(idle, 'TASK-001', dir)).toBe(false)
    // An idle lane keeps what it last worked on: that is no work under way.
    expect(taskAtWork(lane({ item: 'TASK-001', dir }), 'TASK-001', dir)).toBe(false)
  })

  test('a lane not idle on the task or in its worktree', () => {
    expect(taskAtWork(lane({ state: 'working', item: 'TASK-001' }), 'TASK-001', dir)).toBe(true)
    expect(taskAtWork(lane({ state: 'waiting', item: 'TASK-001' }), 'TASK-001', dir)).toBe(true)
    expect(taskAtWork(lane({ state: 'working', item: 'ASK-01', dir }), 'TASK-001', dir)).toBe(true)
    expect(taskAtWork(lane({ state: 'working', item: 'TASK-002', dir: `${CREW}/work/prd-t002` }), 'TASK-001', dir)).toBe(false)
  })

  test('work waiting for it, its review, its merge asked, or a builder’s slot kept on it', () => {
    const route = { tier: 'S' as const, model: 'm', label: 'l', effort: 'e', limit: 1 }
    expect(taskAtWork({ ...idle, pending: { fullstack: [{ kind: 'message', route, text: 'x', item: 'TASK-001' }] } }, 'TASK-001', dir)).toBe(true)
    expect(taskAtWork({ ...idle, flow: { ...idle.flow, reviewing: { task: 'TASK-001', sha: 'a' } } }, 'TASK-001', dir)).toBe(true)
    expect(taskAtWork({ ...idle, flow: { ...idle.flow, merging: ['TASK-001:abc'] } }, 'TASK-001', dir)).toBe(true)
    expect(taskAtWork({ ...idle, flow: { ...idle.flow, merging: ['TASK-0011:abc'] } }, 'TASK-001', dir)).toBe(false)
    expect(taskAtWork({ ...idle, flow: { ...idle.flow, jobs: { 'TASK-001': { slot: 2, retries: 0, reviews: 0 } } } }, 'TASK-001', dir)).toBe(true)
    expect(taskAtWork({ ...idle, flow: { ...idle.flow, jobs: { 'TASK-001': { retries: 0, reviews: 0 } } } }, 'TASK-001', dir)).toBe(false)
  })
})

describe('the logs in .crew/runs', () => {
  const NOW = Date.UTC(2026, 11, 6, 12, 0, 0)
  const OLD = NOW - RUNS_KEPT_MS - 86_400_000
  const file = (name: string, mtimeMs = OLD) => ({ name, kind: 'file', mtimeMs })
  const none = new Set<string>()

  test('crew reads when a log was made from the name it gave it, and knows no other name', () => {
    expect(runLogTime('20261125-103000.log')).toBe(Date.UTC(2026, 10, 25, 10, 30, 0))
    expect(runLogTime('20261125-103000-2.log')).toBe(Date.UTC(2026, 10, 25, 10, 30, 0))
    expect(runLogTime('20261125-103000-task-376.log')).toBe(Date.UTC(2026, 10, 25, 10, 30, 0))
    expect(runLogTime('setup-TASK-001-20261125-103000.log')).toBe(Date.UTC(2026, 10, 25, 10, 30, 0))
    expect(runLogTime('setup-crew-20261125-103000.log')).toBe(Date.UTC(2026, 10, 25, 10, 30, 0))
    expect(runLogTime('app-PRD-001-r2-20261125-103000.log')).toBe(Date.UTC(2026, 10, 25, 10, 30, 0))
    expect(runLogTime('accept-app-20261125-103000.log')).toBe(Date.UTC(2026, 10, 25, 10, 30, 0))
    for (const name of ['shelf-TASK-001-0123456789ab.patch', 'notes.log', '20261125-103000.txt', '20261125.log', 'my-20261125-103000.log', '../20261125-103000.log', '20269925-103000.log']) expect(runLogTime(name)).toBeUndefined()
  })

  test('one older than fourteen days that nothing names is removed, oldest first', () => {
    const entries = [file('20261120-103000-task-002.log', OLD + 5), file('20261120-093000.log'), file('20261120-093000-1.log', OLD + 1), file('app-PRD-001-r1-20261120-100000.log', OLD + 2), file('accept-app-20261120-100500.log', OLD + 3)]
    // Their names say 11-20, written sixteen days and more before this look (12-06 + 1 day past the fourteen).
    const now = Date.UTC(2026, 11, 6, 12, 0, 0)
    expect(runsToDrop(entries, '', none, now)).toEqual(['20261120-093000.log', '20261120-093000-1.log', 'app-PRD-001-r1-20261120-100000.log', 'accept-app-20261120-100500.log', '20261120-103000-task-002.log'])
    expect(runsToDrop(entries, '', none, now, 2)).toEqual(['20261120-093000.log', '20261120-093000-1.log'])
  })

  test('one within fourteen days stays, by its name’s time or by when it was last written', () => {
    const now = Date.UTC(2026, 11, 6, 12, 0, 0)
    // Made 11-30: six days before.
    expect(runsToDrop([file('20261130-103000.log', OLD)], '', none, now)).toEqual([])
    // Named long ago, written again yesterday.
    expect(runsToDrop([file('20261101-103000.log', now - 86_400_000)], '', none, now)).toEqual([])
    // Fourteen days to the millisecond is not yet more than fourteen.
    expect(runsToDrop([file('20261101-103000.log', now - RUNS_KEPT_MS)], '', none, now)).toEqual([])
    expect(runsToDrop([file('20261101-103000.log', now - RUNS_KEPT_MS - 1)], '', none, now)).toEqual(['20261101-103000.log'])
  })

  test('one a record, a question, a review or the board names stays, and so do the parts of a run that is named', () => {
    const now = NOW
    const named = JSON.stringify([{ ran: { run: '20261101-103000' } }, { notes: '（crew 合回時測試退步）…；輸出在 .crew/runs/20261102-110000-task-376.log）。' }])
    const entries = [file('20261101-103000.log'), file('20261101-103000-1.log'), file('20261101-103000-2.log'), file('20261102-110000-task-376.log'), file('20261102-110000-task-377.log'), file('20261103-120000.log')]
    expect(runsToDrop(entries, named, none, now)).toEqual(['20261102-110000-task-377.log', '20261103-120000.log'])
  })

  test('a run is named only by its whole name', () => {
    expect(namesRun('"run":"20261101-103000"', '20261101-103000')).toBe(true)
    expect(namesRun('輸出在 .crew/runs/20261101-103000.log）', '20261101-103000')).toBe(true)
    expect(namesRun('20261101-103000', '20261101-103000')).toBe(true)
    expect(namesRun('.crew/runs/20261101-103000-2.log', '20261101-103000')).toBe(false)
    expect(namesRun('.crew/runs/20261101-103000-task-376.log', '20261101-103000-task-37')).toBe(false)
    expect(namesRun('20261101-103000-2 和 20261101-103000', '20261101-103000')).toBe(true)
    expect(namesRun('', '20261101-103000')).toBe(false)
  })

  test('a setup log stays while the worktree it set up is still there', () => {
    const entries = [file('setup-crew-20261101-103000.log'), file('setup-TASK-001-20261101-103000.log'), file('setup-TASK-002-20261101-103000.log')]
    expect(runsToDrop(entries, '', new Set(['crew', 'TASK-001']), NOW)).toEqual(['setup-TASK-002-20261101-103000.log'])
  })

  test('a shelf patch, a name crew does not give, a folder and a file whose age it cannot tell are never removed', () => {
    const entries = [
      file('shelf-TASK-001-0123456789ab.patch'),
      file('notes.log'),
      file('20261101-103000.txt'),
      file('my-20261101-103000.log'),
      { name: '20261101-103000.log', kind: 'dir', mtimeMs: OLD },
      { name: '20261101-110000.log', kind: 'file' },
      { name: '20261101-120000.log', kind: 'file', mtimeMs: 0 },
    ]
    expect(runsToDrop(entries, '', none, NOW)).toEqual([])
  })
})
