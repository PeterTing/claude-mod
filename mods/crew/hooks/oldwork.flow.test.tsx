import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { applyOps, DEFAULT_PREFIXES, newTracker, tasksOf } from './board'
import type { Op, Tracker } from './board'
import { taskMark } from './git'
import { HEARTBEAT_MS } from './live'
import { logOf } from './logbook'
import { command, NOW, PLAN, PRD, REQ, ROOT, SPLIT, start, world } from './world'

/**
 * The worktrees an earlier PRD left (oldwork.ts): once every feature of it is
 * live and nothing in them would be lost, the heartbeat's daily look, or a PRD
 * starting, renames each with `git worktree move` and removes it with `git
 * worktree remove`. Branches stay; what is not sure stays, said once.
 */

type W = ReturnType<typeof world>

const OLD = 'docs/OLD.md'
const NEW = 'docs/NEW.md'
const WORK = `${ROOT}/.crew/work`
const MAIN = `${WORK}/old`
const QA = `${WORK}/old-qa`
const T1 = `${WORK}/old-t001`
const T2 = `${WORK}/old-t002`
const BASE_SHA = 'c0ffee'.padEnd(40, '0')
const DAY = 24 * 3_600_000
/** The PRD under way: a requirement of its own, none of OLD's. */
const NEW_TEXT = '# 會員點數\n\n使用者可以查詢點數餘額。'

/** The board planned for SPLIT and PLAN, each task's commits as given, the PRD under way NEW and OLD the one before it. */
const boardOf = (commits: Record<string, string[]>, extra?: (t: Tracker) => Tracker): Tracker => {
  let t = newTracker('repo')
  for (const [by, ops] of [
    ['pm', SPLIT],
    ['techlead', PLAN],
  ] as const) {
    const r = applyOps(t, ops as unknown as Op[], { by, today: '2026-10-15', prefixes: DEFAULT_PREFIXES })
    if (!r.ok) throw new Error(r.errors.join())
    t = r.tracker
  }
  const items = t.prd_items.map(i => ({ ...i, tasks: (i.tasks ?? []).map(x => ((x as { id: string }).id in commits ? { ...(x as object), crew_commits: commits[(x as { id: string }).id] } : x)) }))
  const board = { ...t, prd_items: items, crew_prd: { path: NEW, requirements: [], synced_at: '2026-10-15', earlier: [{ path: OLD, ids: [REQ] }] } } as Tracker
  return extra === undefined ? board : extra(board)
}

/** What crew saw done on OLD's branch: each task's commits tied to it. */
const seenOf = (board: Tracker, commits: Record<string, string[]>) => {
  const tasks = new Map(board.prd_items.flatMap(i => tasksOf(i)).map(t => [t.id, t]))
  const seen: Record<string, Record<string, string>> = {}
  for (const [id, shas] of Object.entries(commits)) for (const sha of shas) seen[sha] = { ...seen[sha], [id]: taskMark(tasks.get(id) as never) }
  return seen
}

/** A worktree crew opened, on the disk and on git's list. */
const opened = (w: W, dir: string, branch: string) => {
  w.git.worktrees.set(dir, branch)
  w.disk.set(`${dir}/.git`, `gitdir: ${ROOT}/.git/worktrees/${dir.split('/').at(-1) ?? ''}`)
  w.disk.set(`${dir}/src/a.ts`, 'export const a = 1\n')
}

type Laid = { t1: string; t2: string; board: Tracker; record: Record<string, unknown> }

/**
 * OLD built and merged: two tasks, each on its branch, crew's branch holding
 * both, and the remote's mainline holding it all (as fetched; `first`, only
 * the first task's; `none`, neither). Its worktrees:
 * crew's, QA's (detached) and each task's. NEW under way, nothing of it built.
 */
const lay = (w: W, o: { mainline?: 'all' | 'first' | 'none'; remote?: boolean; board?: (t1: string, t2: string) => Tracker; record?: (r: Record<string, unknown>) => Record<string, unknown> } = {}): Laid => {
  const base = w.git.branches.get('HEAD') ?? []
  w.git.branches.set('crew/old-task-001', [...base])
  const t1 = w.commit('TASK-001: 方案頁', 'crew/old-task-001')
  w.git.branches.set('crew/old-task-002', [...(w.git.branches.get('crew/old-task-001') ?? [])])
  const t2 = w.commit('TASK-002: 取消流程', 'crew/old-task-002')
  w.git.branches.set('crew/old', [...(w.git.branches.get('crew/old-task-002') ?? [])])
  if (o.remote !== false) {
    w.git.config.set('remote.origin.url', 'git@github.com:acme/shop.git')
    const main = o.mainline === 'none' ? [...base] : o.mainline === 'first' ? [...(w.git.branches.get('crew/old-task-001') ?? [])] : [...(w.git.branches.get('crew/old') ?? [])]
    w.git.remote.set('main', main)
    w.git.branches.set('refs/remotes/origin/main', [...main])
  }
  w.git.branches.set(`HEAD@${QA}`, [...(w.git.branches.get('crew/old') ?? [])])
  opened(w, MAIN, 'crew/old')
  opened(w, QA, `HEAD@${QA}`)
  opened(w, T1, 'crew/old-task-001')
  opened(w, T2, 'crew/old-task-002')
  const commits = { 'TASK-001': [t1], 'TASK-002': [t2] }
  const board = o.board?.(t1, t2) ?? boardOf(commits)
  w.disk.set(`${ROOT}/.crew/prd-tracker.json`, JSON.stringify(board))
  w.disk.set(`${ROOT}/${OLD}`, PRD)
  w.disk.set(`${ROOT}/${NEW}`, NEW_TEXT)
  const plain = {
    branch: 'crew/old',
    dir: MAIN,
    base: BASE_SHA,
    seen: seenOf(board, commits),
    reviewed: {},
    qa: QA,
    tasks: { 'TASK-001': { branch: 'crew/old-task-001', dir: T1 }, 'TASK-002': { branch: 'crew/old-task-002', dir: T2 } },
  }
  const record = o.record?.(plain) ?? plain
  w.store.set(`work:${ROOT}:${OLD}`, record)
  w.store.set(`state:${ROOT}`, { prdPath: NEW, flow: { stage: 'idle', round: 0, retries: 0 }, questions: [], lead: 'person' })
  return { t1, t2, board, record }
}

/** The session, at the repo's root unless moved. */
const at = (on: On, where: { here: string }) => on('session.cwd', () => ({ value: where.here }) as never)

/** Lets crew's look, which runs off the heartbeat's path, finish. */
const settle = async (w: W) => {
  for (let i = 0; i < 30; i += 1) await w.clock.advance(1)
}

/** One heartbeat, and the look it asks for. */
const beat = async (w: W) => {
  await w.clock.advance(HEARTBEAT_MS)
  await settle(w)
}

/** The next day's look: crew's record of its last look put a day back, and a heartbeat. */
const nextDay = async (w: W) => {
  const o = oldWork(w)
  w.store.set(`oldWork:${ROOT}`, { ...o, at: (o.at ?? 0) - DAY })
  await beat(w)
}

const moves = (w: W) => w.git.commands.filter(c => c.includes('worktree') && c.includes('move'))
const removes = (w: W) => w.git.commands.filter(c => c.includes('worktree') && c.includes('remove'))
/** The worktree moves and removals naming a folder or its renamed one. */
const named = (w: W, dir: string) => w.git.commands.filter(c => c.includes('worktree') && (c.includes('move') || c.includes('remove')) && (c.includes(dir) || c.includes(goneOf(dir))))
const goneOf = (dir: string) => `${WORK}/.gone-${dir.slice(WORK.length + 1)}`
const said = (w: W, re: RegExp) => w.toasts.filter(t => re.test(t))
const oldWork = (w: W) => (w.store.get(`oldWork:${ROOT}`) ?? {}) as { at?: number; told?: Record<string, string>; gone?: Record<string, { from: string; prd: string; since: number }> }
const dayLog = (w: W): string =>
  [...w.disk.entries()]
    .filter(([k]) => k.includes('/.crew/log/'))
    .map(([, v]) => v)
    .join('\n')

/** What crew adds when a folder it renamed to remove keeps uncommitted or ignored files. */
const MOVE_OUT = '這個資料夾是 crew 改了名、準備要刪的：要留的檔案請先搬到別的地方。要在裡面 commit 的話，先用 git switch -c <新分支名稱> 開一條分支再 commit，分支會留著。'
/** What crew adds when a folder it renamed to remove is at a commit that is not in the mainline. */
const keepCommit = (g: string) => `要留下這個 commit，請在裡面用 git switch -c <新分支名稱> 開一條分支，分支會留著。確定不要了可以自己刪：在 repo 裡跑 git worktree remove ${g.slice(ROOT.length + 1)}。`

/** The toast: short, with where the rest is. */
const ALL_GONE = 'crew：刪掉之前的 PRD 留下的 4 個工作目錄，空出約 3.0 GB，分支都留著。細節在「記錄」分頁。'
/** All of it, on the log tab's row of that look. */
const ALL_GONE_LOGGED =
  '刪掉了之前的 PRD 留下的工作目錄，空出約 3.0 GB：docs/OLD.md（.crew/work/old-qa、.crew/work/old、.crew/work/old-t001、.crew/work/old-t002）。這些 PRD 的功能都上線了，工作目錄裡也沒有還沒進主幹的 commit 或還沒 commit 的修改。分支都留著，程式還在分支上。'
/** The log tab's rows of crew's looks at the earlier PRDs' worktrees, newest first. */
const logRows = (w: W) => logOf(dayLog(w).split('\n').filter(l => l.trim() !== ''), NOW).filter(e => e.word === '刪工作目錄' || e.word === '先不刪')

/** du's answer for each renamed folder: crew's and QA's a gigabyte each, each task's half. */
const sized = (w: W) => {
  for (const [dir, kb] of [
    [MAIN, 1_048_576],
    [QA, 1_048_576],
    [T1, 524_288],
    [T2, 524_288],
  ] as const) {
    const g = `${WORK}/.gone-${dir.slice(WORK.length + 1)}`
    w.tests.by.set(`/usr/bin/du -sk -x ${g}`, { exitCode: 0, stdout: `${kb}\t${g}\n` })
  }
}

describe('an earlier PRD whose features are all live', () => {
  test('T1: each of its worktrees is renamed, then removed without --force; branches and records stay; said once with the space', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const laid = lay(w)
    sized(w)
    await start($)
    await beat(w)
    for (const dir of [MAIN, QA, T1, T2]) {
      const g = goneOf(dir)
      expect(w.git.worktrees.has(dir)).toBe(false)
      expect(w.git.worktrees.has(g)).toBe(false)
      expect([...w.disk.keys()].some(k => k.startsWith(`${dir}/`) || k.startsWith(`${g}/`))).toBe(false)
      const mine = named(w, dir)
      // First the rename, then the removal of the renamed folder: never forced, never rm.
      expect(mine.map(c => c.slice(c.indexOf('worktree')))).toEqual([
        ['worktree', 'move', dir, g],
        ['worktree', 'remove', g],
      ])
      expect(mine[1]).toEqual(expect.arrayContaining(['-c', 'status.showUntrackedFiles=normal']))
    }
    expect(removes(w).some(c => c.includes('--force'))).toBe(false)
    expect(w.app.calls.some(c => c[0] === '/bin/rm')).toBe(false)
    for (const b of ['crew/old', 'crew/old-task-001', 'crew/old-task-002']) expect(w.git.branches.has(b)).toBe(true)
    expect(w.store.get(`work:${ROOT}:${OLD}`)).toEqual(laid.record)
    expect(oldWork(w).gone).toEqual({})
    expect(said(w, /刪掉之前的 PRD/)).toEqual([ALL_GONE])
    // The log tab has all of it, in one row.
    expect(logRows(w).map(e => [e.word, e.who, e.text])).toEqual([['刪工作目錄', 'crew', ALL_GONE_LOGGED]])
    expect(dayLog(w)).toMatch(/"kind":"oldwork","removed":"\.crew\/work\/old","prd":"docs\/OLD\.md","kb":1048576/)
    // The next day there is nothing left to look at: nothing more is said.
    await nextDay(w)
    expect(said(w, /之前的 PRD/)).toHaveLength(1)
  })
})

/** The words for the folders to remove by hand, all four of OLD's. */
const BY_HAND = '確定不要了可以自己刪：在 repo 裡跑 git worktree remove <資料夾>（分支會留著），要刪的資料夾是 .crew/work/old-t001、.crew/work/old-t002、.crew/work/old-qa、.crew/work/old。'

/** Each of OLD's four folders still there, on git's list, never renamed or removed. */
const allStay = (w: W) => {
  for (const dir of [MAIN, QA, T1, T2]) {
    expect(w.git.worktrees.has(dir)).toBe(true)
    expect(w.disk.has(`${dir}/.git`)).toBe(true)
  }
  expect(moves(w)).toEqual([])
  expect(removes(w).filter(c => c.some(x => x.startsWith(WORK)))).toEqual([])
}

/** A folder gone the way crew removes one: renamed, then removed. */
const wentAway = (w: W, dir: string) => {
  expect(w.git.worktrees.has(dir)).toBe(false)
  expect(w.git.worktrees.has(goneOf(dir))).toBe(false)
  expect(named(w, dir).map(c => c.slice(c.indexOf('worktree'), c.indexOf('worktree') + 2))).toEqual([
    ['worktree', 'move'],
    ['worktree', 'remove'],
  ])
}

describe('which earlier PRD is live', () => {
  test('T2: squash-merged and shipped: the branch tips are not in the mainline, but each is the version that went live', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const { t1, t2 } = lay(w, { record: r => ({ ...r, features: { 'PRD-001': { branch: 'crew/old-prd-001' }, 'PRD-002': { branch: 'crew/old-prd-002' } } }) })
    w.git.branches.set('crew/old-prd-001', [...(w.git.branches.get('crew/old-task-001') ?? [])])
    w.git.branches.set('crew/old-prd-002', [...(w.git.branches.get('crew/old-task-002') ?? [])])
    // Each went live by a squash merge of its own: the mainline holds new commits, none of crew's.
    const squashed = [{ sha: '5a'.repeat(20), subject: '方案選擇 (#2)' }, { sha: '5b'.repeat(20), subject: '取消訂閱 (#1)' }, ...(w.git.branches.get('HEAD') ?? [])]
    w.git.remote.set('main', squashed)
    w.git.branches.set('refs/remotes/origin/main', [...squashed])
    w.store.set(`shipped:${ROOT}:${OLD}`, {
      'PRD-001': { seq: 2, from: 'crew/old-prd-001', at: NOW - DAY, state: 'merged', sha: t1, merged: '5a'.repeat(20) },
      'PRD-002': { seq: 1, from: 'crew/old-prd-002', at: NOW - DAY, state: 'merged', sha: t2, merged: '5b'.repeat(20) },
    })
    await start($)
    await beat(w)
    for (const dir of [MAIN, QA, T1, T2]) wentAway(w, dir)
    expect(said(w, /刪掉之前的 PRD 留下的 \d+ 個工作目錄/)).toHaveLength(1)
  })

  test('T3: the PRD under way’s folders, a folder of another tool and one under .crew/work on no record are never touched', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    // The PRD under way names OLD's first task folder as its QA's: it is the PRD under way's now.
    w.git.branches.set('crew/new', [...(w.git.branches.get('HEAD') ?? [])])
    opened(w, `${WORK}/new`, 'crew/new')
    w.store.set(`work:${ROOT}:${NEW}`, { branch: 'crew/new', dir: `${WORK}/new`, base: BASE_SHA, seen: {}, reviewed: {}, qa: T1 })
    w.git.branches.set('feat/x', [...(w.git.branches.get('HEAD') ?? [])])
    opened(w, `${ROOT}/.claude/worktrees/x`, 'feat/x')
    w.git.branches.set('crew/stray', [...(w.git.branches.get('HEAD') ?? [])])
    opened(w, `${WORK}/stray`, 'crew/stray')
    await start($)
    await beat(w)
    for (const dir of [T1, `${WORK}/new`, `${ROOT}/.claude/worktrees/x`, `${WORK}/stray`]) {
      expect(w.git.worktrees.has(dir)).toBe(true)
      expect(named(w, dir)).toEqual([])
    }
    for (const dir of [MAIN, QA, T2]) wentAway(w, dir)
  })

  test('T4: a feature not live keeps every folder, said once; the next day it is not said again', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w, { mainline: 'first' })
    await start($)
    await beat(w)
    allStay(w)
    const words = `crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：還有 1 個功能還沒進主幹 origin/main（PRD-002）。用 squash 合併之後主幹又改過同一段程式的功能，crew 也會當成還沒進。${BY_HAND}`
    expect(said(w, /之前那份 PRD/)).toEqual([words])
    // The log tab has the reason whole.
    expect(logRows(w).map(e => [e.word, e.text])).toEqual([['先不刪', words.replace(/^crew：/, '')]])
    expect(oldWork(w).told).toEqual({ 'docs/OLD.md': 'not-live' })
    await nextDay(w)
    allStay(w)
    expect(said(w, /之前那份 PRD/)).toEqual([words])
    expect(dayLog(w).split('\n').filter(l => /"kind":"oldwork","kept":"docs\/OLD\.md","why":"not-live"/.test(l))).toHaveLength(1)
  })

  test('T5: done before features went live one by one: each task’s newest commit on the mainline by a squash (git says merging it changes nothing)', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const { t1, t2 } = lay(w, { mainline: 'none' })
    const squashed = [{ sha: '5c'.repeat(20), subject: '會員訂閱', tree: 'ee'.repeat(20), has: [t1, t2] }, ...(w.git.branches.get('HEAD') ?? [])]
    w.git.remote.set('main', squashed)
    w.git.branches.set('refs/remotes/origin/main', [...squashed])
    await start($)
    await beat(w)
    for (const dir of [MAIN, QA, T1, T2]) wentAway(w, dir)
  })

  test('T6: a fix on the PRD’s branch after it went live, not live itself, keeps every folder', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.commit('fix: 取消按鈕的文字', 'crew/old')
    await start($)
    await beat(w)
    allStay(w)
    expect(said(w, /之前那份 PRD/)).toEqual([
      `crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：分支 crew/old 上有 crew 確認不了已經進了主幹（origin/main）的 commit。用 squash 合併之後主幹又改過同一段程式時，crew 也會確認不了。${BY_HAND}`,
    ])
  })

  test('T10: no remote: no mainline to measure by, nothing removed', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w, { remote: false })
    await start($)
    await beat(w)
    allStay(w)
    expect(said(w, /之前那份 PRD/)).toEqual([
      `crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：crew 不知道這個 repo 的主幹是哪一條分支（沒有遠端，或 git 沒記下遠端的預設分支），沒辦法確認它的 commit 都進了主幹。${BY_HAND}`,
    ])
  })

  test('T19: a task branch moved out of scope, never merged: only its folder stays', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.commit('TASK-002: 多做的退款畫面', 'crew/old-task-002')
    await start($)
    await beat(w)
    for (const dir of [MAIN, QA, T1]) wentAway(w, dir)
    expect(w.git.worktrees.get(T2)).toBe('crew/old-task-002')
    expect(named(w, T2)).toEqual([])
    expect(said(w, /先不刪/)).toEqual([
      'crew：先不刪 .crew/work/old-t002：任務 TASK-002 的分支 crew/old-task-002 上有沒有合回、也沒有進主幹 origin/main 的 commit（例如任務被移出範圍或沒有核准）。確定不要了可以自己刪：在 repo 裡跑 git worktree remove <資料夾>（分支會留著），要刪的資料夾是 .crew/work/old-t002。',
    ])
  })

  test('T20: a record crew never took live (held, ready) goes by the tasks’ commits on the mainline; one rolled back, or a task with no commit, is not live', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const { t1, t2 } = lay(w, { record: r => ({ ...r, features: { 'PRD-001': { branch: 'crew/old-prd-001' }, 'PRD-002': { branch: 'crew/old-prd-002' } } }) })
    w.git.branches.set('crew/old-prd-001', [...(w.git.branches.get('crew/old-task-001') ?? [])])
    w.git.branches.set('crew/old-prd-002', [...(w.git.branches.get('crew/old-task-002') ?? [])])
    w.store.set(`shipped:${ROOT}:${OLD}`, {
      'PRD-001': { seq: 1, from: 'crew/old-prd-001', at: NOW - DAY, state: 'held', sha: t1 },
      'PRD-002': { seq: 2, from: 'crew/old-prd-002', at: NOW - DAY, state: 'ready', sha: t2 },
    })
    await start($)
    await beat(w)
    for (const dir of [MAIN, QA, T1, T2]) wentAway(w, dir)
  })

  test('T20: rolled back after it went live: not live, though its work is in the mainline’s history', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const { t1, t2 } = lay(w, { record: r => ({ ...r, features: { 'PRD-001': { branch: 'crew/old-prd-001' }, 'PRD-002': { branch: 'crew/old-prd-002' } } }) })
    w.git.branches.set('crew/old-prd-001', [...(w.git.branches.get('crew/old-task-001') ?? [])])
    w.git.branches.set('crew/old-prd-002', [...(w.git.branches.get('crew/old-task-002') ?? [])])
    w.store.set(`shipped:${ROOT}:${OLD}`, {
      'PRD-001': { seq: 1, from: 'crew/old-prd-001', at: NOW - DAY, state: 'merged', sha: t1 },
      'PRD-002': { seq: 2, from: 'crew/old-prd-002', at: NOW - DAY, state: 'merged', sha: t2, down: true },
    })
    await start($)
    await beat(w)
    allStay(w)
    expect(said(w, /之前那份 PRD/)).toEqual([expect.stringContaining('還有 1 個功能還沒進主幹 origin/main（PRD-002）')])
  })

  test('T20: a task with no commit: its feature is not live', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    // Neither on the board nor in what crew saw on its branch.
    lay(w, { board: t1 => boardOf({ 'TASK-001': [t1] }), record: r => ({ ...r, seen: Object.fromEntries(Object.entries(r.seen as Record<string, Record<string, string>>).filter(([, did]) => !('TASK-002' in did))) }) })
    await start($)
    await beat(w)
    allStay(w)
    expect(said(w, /之前那份 PRD/)).toEqual([expect.stringContaining('（PRD-002）')])
  })
})

describe('what is in a folder', () => {
  test('T7: a file not committed keeps its folder; one the prep left goes, forced once; one that turns up after the rename stays renamed and is said 20 minutes on', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.git.dirtyIn.set(QA, '?? notes.txt')
    w.git.dirtyIn.set(T1, '?? .env.local')
    w.store.set(`setupRuns:${ROOT}`, { left: { [T1]: ['.env.local'] } })
    // Written there by something else between crew's look and git's removal.
    w.git.dirtyIn.set(goneOf(T2), '?? late.txt')
    await start($)
    await beat(w)
    expect(w.git.worktrees.has(QA)).toBe(true)
    expect(named(w, QA)).toEqual([])
    expect(said(w, /先不刪 \.crew\/work\/old-qa/)).toEqual(['crew：先不刪 .crew/work/old-qa：裡面有還沒 commit 的修改或新檔案（notes.txt）。'])
    wentAway(w, T1)
    expect(removes(w).filter(c => c.includes('--force'))).toEqual([expect.arrayContaining(['remove', '--force', goneOf(T1)])])
    wentAway(w, MAIN)
    // git refused: renamed, never moved back, its branch let go.
    expect(w.git.worktrees.has(T2)).toBe(false)
    expect(w.git.worktrees.get(goneOf(T2))).toMatch(/^HEAD@/)
    expect(oldWork(w).gone?.['.gone-old-t002']).toMatchObject({ from: 'old-t002', prd: OLD })
    expect(said(w, /\.gone-old-t002/)).toEqual([])
    // Twenty minutes on, the look finishes it: still not clean, said once, not forced.
    for (let i = 0; i < 4; i += 1) await beat(w)
    expect(said(w, /\.gone-old-t002/)).toEqual([`crew：先不刪 .crew/work/.gone-old-t002：裡面有還沒 commit 的修改或新檔案（late.txt）。${MOVE_OUT}`])
    expect(w.git.worktrees.has(goneOf(T2))).toBe(true)
    expect(removes(w).filter(c => c.includes('--force') && c.includes(goneOf(T2)))).toEqual([])
    expect(said(w, /先不刪 \.crew\/work\/old-qa/)).toHaveLength(1)
  })

  test('T8: packages and a copy of the checkout’s own ignored file go with the folder; an ignored file of the person’s keeps it', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.disk.set(`${ROOT}/.env`, 'API=http://localhost\n')
    for (const dir of [MAIN, QA]) {
      w.disk.set(`${dir}/.env`, 'API=http://localhost\n')
      w.disk.set(`${dir}/node_modules/x/index.js`, 'module.exports = 1\n')
    }
    w.disk.set(`${QA}/dev.db`, 'SQLite format 3')
    w.git.dirtyIn.set(MAIN, '!! .env\n!! node_modules/')
    w.git.dirtyIn.set(QA, '!! .env\n!! dev.db\n!! node_modules/')
    await start($)
    await beat(w)
    wentAway(w, MAIN)
    expect(w.git.worktrees.has(QA)).toBe(true)
    expect(said(w, /先不刪/)).toEqual(['crew：先不刪 .crew/work/old-qa：裡面有被 .gitignore 忽略、但不是套件或建置產物的檔案（dev.db），可能是你自己放的。不要了就把它們刪掉，crew 每天會再看一次。'])
    expect(removes(w).some(c => c.includes('--force'))).toBe(false)
  })

  test('T18: status.showUntrackedFiles=no in the repo: crew’s own status still sees the new file and the ignored one', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.git.config.set('status.showUntrackedFiles', 'no')
    w.git.dirtyIn.set(QA, '?? notes.txt\n!! dev.db')
    w.disk.set(`${QA}/dev.db`, 'SQLite format 3')
    await start($)
    await beat(w)
    expect(w.git.worktrees.has(QA)).toBe(true)
    expect(said(w, /先不刪/)).toEqual(['crew：先不刪 .crew/work/old-qa：裡面有還沒 commit 的修改或新檔案（notes.txt）。'])
    const looked = w.git.commands.filter(c => c.includes(QA) && c.includes('status'))
    expect(looked.length).toBeGreaterThan(0)
    for (const c of looked) expect(c).toEqual(expect.arrayContaining(['--porcelain', '--untracked-files=normal', '--ignored=traditional', '--ignore-submodules=none']))
    for (const c of removes(w)) expect(c).toEqual(expect.arrayContaining(['-c', 'status.showUntrackedFiles=normal']))
    for (const dir of [MAIN, T1, T2]) wentAway(w, dir)
  })

  test('T9: a program at work in one folder and the session in another keep each', async ($, on) => {
    const w = world($, on)
    at(on, { here: `${T2}/src` })
    lay(w)
    w.cursorCli.left = { dir: T1, pids: ['77'], killed: [] }
    await start($)
    await beat(w)
    expect(w.git.worktrees.has(T1)).toBe(true)
    expect(w.git.worktrees.has(T2)).toBe(true)
    expect(said(w, /先不刪/).sort()).toEqual(['crew：先不刪 .crew/work/old-t001：有程式正在裡面執行（另一個對話、你開的 app 或終端機）。', 'crew：先不刪 .crew/work/old-t002：這個對話的工作目錄就在裡面。'].sort())
    for (const dir of [MAIN, QA]) wentAway(w, dir)
  })

  test('T11: a folder that is a link is left alone without a word', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    for (const k of [...w.disk.keys()]) if (k.startsWith(`${MAIN}/`)) w.disk.delete(k)
    w.links.set(MAIN, '/elsewhere/old')
    w.disk.set('/elsewhere/old/.git', `gitdir: ${ROOT}/.git/worktrees/old`)
    w.disk.set('/elsewhere/old/src/a.ts', 'export const a = 1\n')
    await start($)
    await beat(w)
    expect(named(w, MAIN)).toEqual([])
    expect(w.disk.has('/elsewhere/old/src/a.ts')).toBe(true)
    expect(said(w, /先不刪/)).toEqual([])
    for (const dir of [QA, T1, T2]) wentAway(w, dir)
  })
})

describe('when crew looks', () => {
  test('T12: once a day by the heartbeat; a PRD starting looks at once', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w, { mainline: 'first' })
    await start($)
    await beat(w)
    const first = oldWork(w).at
    expect(first).toBeDefined()
    await beat(w)
    await beat(w)
    expect(oldWork(w).at).toBe(first)
    await $.command.run(command(`start ${NEW}`))
    await settle(w)
    expect(oldWork(w).at).toBeGreaterThan(first ?? 0)
    // What was said is not said again.
    expect(said(w, /之前那份 PRD/)).toHaveLength(1)
  })
})

describe('a removal that does not go through', () => {
  test('T13: the folder gone by the time crew renames it (another conversation got there first): nothing said, nothing kept', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.slow.git = { has: `worktree move ${T1}`, ms: 60_000, held: 0 }
    await start($)
    await beat(w)
    expect(w.slow.git.held).toBe(1)
    w.git.worktrees.delete(T1)
    for (const k of [...w.disk.keys()]) if (k.startsWith(`${T1}/`)) w.disk.delete(k)
    await w.clock.advance(60_000)
    await settle(w)
    expect(said(w, /old-t001/)).toEqual([])
    expect(oldWork(w).gone?.['.gone-old-t001']).toBeUndefined()
    for (const dir of [MAIN, QA, T2]) wentAway(w, dir)
  })

  test('T14: git refuses the rename (locked): the folder is as it was, on its branch, never detached or forced', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.git.moveFails.set(T1, "fatal: cannot move a locked working tree, lock reason: 在用\nuse 'move -f -f' to override or unlock first")
    await start($)
    await beat(w)
    expect(w.git.worktrees.get(T1)).toBe('crew/old-task-001')
    expect(w.disk.has(`${T1}/src/a.ts`)).toBe(true)
    expect(w.git.commands.some(c => c.includes('checkout') && c.includes(T1))).toBe(false)
    expect(w.git.commands.some(c => c.includes('--force'))).toBe(false)
    expect(oldWork(w).gone?.['.gone-old-t001']).toBeUndefined()
    expect(said(w, /先不刪/)).toEqual(["crew：先不刪 .crew/work/old-t001：git 沒有讓 crew 刪（fatal: cannot move a locked working tree, lock reason: 在用 use 'move -f -f' to override or unlock first）。"])
    for (const dir of [MAIN, QA, T2]) wentAway(w, dir)
  })

  test('T15: a removal cut part way stays renamed; a look 20 minutes on finishes it, forced, and says what went', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.git.removeCut.set(goneOf(T1), 'kept')
    await start($)
    await beat(w)
    expect(w.git.worktrees.has(T1)).toBe(false)
    expect(w.git.worktrees.get(goneOf(T1))).toMatch(/^HEAD@/)
    expect(oldWork(w).gone?.['.gone-old-t001']).toMatchObject({ from: 'old-t001', prd: OLD })
    expect(said(w, /old-t001/)).toEqual([])
    // What git took off before it was cut.
    w.git.dirtyIn.set(goneOf(T1), ' D src/a.ts')
    const before = removes(w).length
    for (let i = 0; i < 3; i += 1) await beat(w)
    expect(removes(w)).toHaveLength(before)
    await beat(w)
    expect(removes(w).slice(before)).toEqual([expect.arrayContaining(['worktree', 'remove', '--force', goneOf(T1)])])
    expect(w.git.worktrees.has(goneOf(T1))).toBe(false)
    expect(oldWork(w).gone).toEqual({})
    expect(dayLog(w)).toMatch(/"kind":"oldwork","removed":"\.crew\/work\/old-t001","prd":"docs\/OLD\.md"/)
    expect(said(w, /刪掉之前的 PRD 留下的 1 個工作目錄/)).toHaveLength(1)
    expect(logRows(w).filter(e => /docs\/OLD\.md（\.crew\/work\/old-t001）/.test(e.text))).toHaveLength(1)
  })

  test('T15: a folder another conversation renamed a moment ago is left to it', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    const g = goneOf(T1)
    w.git.worktrees.delete(T1)
    w.git.worktrees.set(g, 'crew/old-task-001')
    for (const k of [...w.disk.keys()]) if (k.startsWith(`${T1}/`)) {
      w.disk.set(`${g}${k.slice(T1.length)}`, w.disk.get(k) ?? '')
      w.disk.delete(k)
    }
    w.store.set(`oldWork:${ROOT}`, { told: {}, gone: { '.gone-old-t001': { from: 'old-t001', prd: OLD, since: NOW } } })
    await start($)
    await beat(w)
    expect(w.git.worktrees.get(g)).toBe('crew/old-task-001')
    expect(w.git.commands.some(c => c.includes(g))).toBe(false)
  })

  test('T16: cut after git took its .git: said once, no rm; once the person deletes the folder, git’s entry goes', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.disk.set(`${T1}/src/b.ts`, 'export const b = 2\n')
    w.git.removeCut.set(goneOf(T1), 'lost')
    await start($)
    await beat(w)
    for (let i = 0; i < 4; i += 1) await beat(w)
    const cutWords = 'crew：先不刪 .crew/work/old-t001：crew 刪這個目錄刪到一半被打斷了，剩下的部分在 .crew/work/.gone-old-t001。裡面只剩 crew 刪除前確認過不用留的檔案，git 已經不認得它，crew 不會用 rm 去刪。不要了可以自己刪掉這個資料夾，crew 之後會把 git 的登記一起清掉。'
    expect(said(w, /刪到一半/)).toEqual([cutWords])
    expect(w.app.calls.some(c => c[0] === '/bin/rm')).toBe(false)
    expect(removes(w).filter(c => c.includes(goneOf(T1)))).toHaveLength(1)
    for (const k of [...w.disk.keys()]) if (k.startsWith(`${goneOf(T1)}/`)) w.disk.delete(k)
    await nextDay(w)
    expect(removes(w).filter(c => c.includes(goneOf(T1))).at(-1)).toEqual(expect.arrayContaining(['remove', '--force', goneOf(T1)]))
    expect(w.git.worktrees.has(goneOf(T1))).toBe(false)
    expect(oldWork(w).gone).toEqual({})
    expect(said(w, /刪到一半/)).toHaveLength(1)
  })

  test('T17: crew’s own folder cut part way: the PRD started again makes it anew from its branch', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    w.git.removeCut.set(goneOf(MAIN), 'kept')
    w.git.addHeld = true
    await start($)
    await beat(w)
    expect(w.git.worktrees.has(MAIN)).toBe(false)
    expect(w.git.worktrees.get(goneOf(MAIN))).toMatch(/^HEAD@/)
    expect([...w.git.worktrees.values()]).not.toContain('crew/old')
    await $.command.run(command(`start ${OLD}`))
    w.store.set(`setup:${ROOT}`, { argv: ['npm', 'ci'] })
    const said2 = (await $.command.run(command('setup-run'))).text
    await settle(w)
    expect(said2).not.toMatch(/建立工作目錄失敗/)
    expect(w.git.worktrees.get(MAIN)).toBe('crew/old')
  })

  test('T21: cut between the rename and letting go of the branch: the look 20 minutes on lets it go first, then says what keeps it', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    const g = goneOf(T2)
    w.git.worktrees.delete(T2)
    w.git.worktrees.set(g, 'crew/old-task-002')
    for (const k of [...w.disk.keys()]) if (k.startsWith(`${T2}/`)) {
      w.disk.set(`${g}${k.slice(T2.length)}`, w.disk.get(k) ?? '')
      w.disk.delete(k)
    }
    w.git.dirtyIn.set(g, '?? notes.txt')
    w.store.set(`oldWork:${ROOT}`, { told: {}, gone: { '.gone-old-t002': { from: 'old-t002', prd: OLD, since: NOW - 20 * 60_000 } } })
    await start($)
    await beat(w)
    expect(w.git.worktrees.get(g)).toMatch(/^HEAD@/)
    expect([...w.git.worktrees.values()]).not.toContain('crew/old-task-002')
    expect(said(w, /\.gone-old-t002/)).toEqual([`crew：先不刪 .crew/work/.gone-old-t002：裡面有還沒 commit 的修改或新檔案（notes.txt）。${MOVE_OUT}`])
    expect(removes(w).some(c => c.includes(g))).toBe(false)
  })
})

/** T2's folder as crew left it after a rename 20 minutes ago, still on its branch: with the commit crew kept for it, or none (a record from before crew kept one). */
const renamedT2 = (w: W, head: string | undefined) => {
  const g = goneOf(T2)
  w.git.worktrees.delete(T2)
  w.git.worktrees.set(g, 'crew/old-task-002')
  for (const k of [...w.disk.keys()]) if (k.startsWith(`${T2}/`)) {
    w.disk.set(`${g}${k.slice(T2.length)}`, w.disk.get(k) ?? '')
    w.disk.delete(k)
  }
  w.store.set(`oldWork:${ROOT}`, { told: {}, gone: { '.gone-old-t002': { from: 'old-t002', prd: OLD, since: NOW - 20 * 60_000, ...(head === undefined ? {} : { head }) } } })
  return g
}

describe('a renamed folder finished on a later look', () => {
  test('F1: the person commits in a renamed folder crew kept for its changes (on no branch): no later look removes it, said once', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const { t2 } = lay(w)
    const g = goneOf(T2)
    w.git.dirtyIn.set(g, '?? late.txt')
    await start($)
    await beat(w)
    expect(oldWork(w).gone?.['.gone-old-t002']).toMatchObject({ from: 'old-t002', prd: OLD, head: t2 })
    for (let i = 0; i < 4; i += 1) await beat(w)
    const late = `crew：先不刪 .crew/work/.gone-old-t002：裡面有還沒 commit 的修改或新檔案（late.txt）。${MOVE_OUT}`
    expect(said(w, /\.gone-old-t002/)).toEqual([late])
    // The person does as told the wrong way: commits it there, on the detached HEAD crew left.
    const head = w.git.worktrees.get(g) ?? ''
    expect(head).toMatch(/^HEAD@/)
    w.git.dirtyIn.delete(g)
    const mine = w.commit('person: keep late.txt', head)
    await nextDay(w)
    await nextDay(w)
    expect(w.git.worktrees.get(g)).toBe(head)
    expect(removes(w).filter(c => c.includes(g) && c.includes('--force'))).toEqual([])
    expect(oldWork(w).gone?.['.gone-old-t002']).toMatchObject({ head: t2 })
    expect(said(w, /\.gone-old-t002/)).toEqual([late, `crew：先不刪 .crew/work/.gone-old-t002：裡面有 crew 把它改名之後才多出來的 commit（${mine.slice(0, 7)}），crew 不會刪它。${keepCommit(g)}`])
  })

  test('F2: a record from before crew kept the commit: a folder at a commit in the mainline goes; one at a commit not in it stays, said once', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    const g = renamedT2(w, undefined)
    const extra = w.commit('TASK-002: 沒有合回的修改', 'crew/old-task-002')
    await start($)
    await beat(w)
    await nextDay(w)
    expect(w.git.worktrees.has(g)).toBe(true)
    expect(removes(w).filter(c => c.includes(g))).toEqual([])
    expect(said(w, /\.gone-old-t002/)).toEqual([`crew：先不刪 .crew/work/.gone-old-t002：它現在停在的 commit（${extra.slice(0, 7)}）不在任何已經進主幹的版本裡。${keepCommit(g)}`])
  })

  test('F2: a record from before crew kept the commit, at a commit in the mainline: finished as before', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    const g = renamedT2(w, undefined)
    await start($)
    await beat(w)
    expect(removes(w).filter(c => c.includes(g))).toEqual([expect.arrayContaining(['worktree', 'remove', '--force', g])])
    expect(w.git.worktrees.has(g)).toBe(false)
    expect(oldWork(w).gone).toEqual({})
  })

  test('F3: the session in a renamed folder keeps it, said once', async ($, on) => {
    const w = world($, on)
    const where = { here: ROOT }
    at(on, where)
    const { t2 } = lay(w)
    const g = renamedT2(w, t2)
    where.here = `${g}/src`
    await start($)
    await beat(w)
    await nextDay(w)
    expect(w.git.worktrees.has(g)).toBe(true)
    expect(removes(w).filter(c => c.includes(g))).toEqual([])
    expect(said(w, /\.gone-old-t002/)).toEqual(['crew：先不刪 .crew/work/.gone-old-t002：這個對話的工作目錄就在裡面。'])
    // Once the session leaves it, the next look finishes it.
    where.here = ROOT
    await nextDay(w)
    expect(w.git.worktrees.has(g)).toBe(false)
    expect(oldWork(w).gone).toEqual({})
  })

  test('F4: a program at work in a renamed folder keeps it, said once', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const { t2 } = lay(w)
    const g = renamedT2(w, t2)
    w.cursorCli.left = { dir: g, pids: ['77'], killed: [] }
    await start($)
    await beat(w)
    await nextDay(w)
    expect(w.git.worktrees.has(g)).toBe(true)
    expect(removes(w).filter(c => c.includes(g))).toEqual([])
    expect(said(w, /\.gone-old-t002/)).toEqual(['crew：先不刪 .crew/work/.gone-old-t002：有程式正在裡面執行（另一個對話、你開的 app 或終端機）。'])
  })
})

describe('another conversation open on this repo', () => {
  test('F5: a session that follows another (decision 4) renames, removes and says nothing, at a PRD’s start too; once the leader lets go, it leads and its next look removes them', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    const { t2 } = lay(w)
    const g = renamedT2(w, t2)
    // Another session leads crew on this repo, renewing its record every half minute while the test goes on.
    const other = { v: 1, seat: 'other-seat', name: '終端機（~/repo）', since: NOW, gen: 1, why: 'start' }
    w.store.set(`helm:${ROOT}`, { ...other, at: NOW })
    const leads = async (ms: number) => {
      for (let done = 0; done < ms; done += 30_000) {
        w.store.set(`helm:${ROOT}`, { ...other, at: w.clock.now() })
        await w.clock.advance(30_000)
      }
    }
    await start($)
    await leads(HEARTBEAT_MS + 60_000)
    await settle(w)
    const untouched = () => {
      for (const dir of [MAIN, QA, T1]) expect(w.git.worktrees.has(dir)).toBe(true)
      expect(w.git.worktrees.get(g)).toBe('crew/old-task-002')
      expect(moves(w)).toEqual([])
      expect(removes(w).filter(c => c.some(x => x.startsWith(WORK)))).toEqual([])
      expect(w.git.commands.some(c => c.includes(g))).toBe(false)
      expect(oldWork(w).gone?.['.gone-old-t002']).toMatchObject({ head: t2 })
      expect(oldWork(w).at).toBeUndefined()
    }
    untouched()
    expect(said(w, /之前那份 PRD|先不刪/)).toEqual([])
    // A PRD started here is handed to the session that leads (decision 4 step 3): nothing is looked at here.
    // The command waits ten seconds of the clock for the leader's word; this leader never answers.
    let r: { text?: string } | undefined
    void ($.command.run(command(`start ${NEW}`)) as Promise<{ text?: string }>).then(x => {
      r = x
    })
    for (let n = 0; n < 20 && r === undefined; n += 1) await w.clock.advance(1_000)
    expect(r?.text).toBe('crew 由另一個 session（終端機（~/repo））主控，已交給它做，還在做。做完的結果會用 crew 的通知告訴你。')
    expect(((w.store.get(`helmInbox:${ROOT}`) as { items?: { kind: string; verb?: string }[] } | undefined)?.items ?? []).map(i => [i.kind, i.verb])).toEqual([['verb', 'start']])
    await leads(60_000)
    await settle(w)
    untouched()
    // The leader lets go (its session ended): this one leads at its next look, and its first look removes them all.
    w.store.delete(`helm:${ROOT}`)
    await w.clock.advance(5_000)
    await settle(w)
    expect((w.store.get(`helm:${ROOT}`) as { seat?: string } | undefined)?.seat).not.toBe('other-seat')
    await beat(w)
    await settle(w)
    for (const dir of [MAIN, QA, T1]) wentAway(w, dir)
    expect(w.git.worktrees.has(g)).toBe(false)
    expect(oldWork(w).gone).toEqual({})
    expect(said(w, /刪掉之前的 PRD 留下的 \d+ 個工作目錄/)).toHaveLength(1)
  })
})

describe('a removal git fails after taking its own entry off', () => {
  test('F6: kept with its record, said once with what git said, never rm; once the person deletes the folder the record goes, and nothing more is said', async ($, on) => {
    const w = world($, on)
    at(on, { here: ROOT })
    lay(w)
    const g = goneOf(T1)
    w.git.removeCut.set(g, 'denied')
    await start($)
    await beat(w)
    const gitSaid = `error: failed to delete '${g}/locked': Permission denied`
    expect(oldWork(w).gone?.['.gone-old-t001']).toMatchObject({ from: 'old-t001', prd: OLD, said: gitSaid })
    expect(w.git.worktrees.has(g)).toBe(false)
    expect(w.disk.has(`${g}/.git`)).toBe(true)
    for (let i = 0; i < 4; i += 1) await beat(w)
    const words = `crew：先不刪 .crew/work/old-t001：crew 刪這個目錄時沒有刪完（git 說：${gitSaid}），剩下的部分在 .crew/work/.gone-old-t001。git 已經不認得這個資料夾，crew 不會用 rm 去刪。不要了可以自己刪掉這個資料夾。`
    expect(said(w, /old-t001/)).toEqual([words])
    await nextDay(w)
    expect(said(w, /old-t001/)).toEqual([words])
    expect(oldWork(w).gone?.['.gone-old-t001']).toMatchObject({ from: 'old-t001' })
    expect(w.app.calls.some(c => c[0] === '/bin/rm')).toBe(false)
    // The person deletes it: the record goes, with what was said of it.
    for (const k of [...w.disk.keys()]) if (k.startsWith(`${g}/`)) w.disk.delete(k)
    await nextDay(w)
    expect(oldWork(w).gone).toEqual({})
    expect(Object.keys(oldWork(w).told ?? {}).filter(k => k.includes('old-t001'))).toEqual([])
    await nextDay(w)
    expect(said(w, /old-t001/)).toEqual([words])
  })
})
