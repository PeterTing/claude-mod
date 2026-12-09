/**
 * What crew leaves on the disk and nobody took away: the worktrees of tasks
 * merged back, and the old logs of its runs.
 *
 * A task's worktree goes when it merges back (tidyTask), tried that once: one
 * the session was in then, or with a file not committed, stayed for good, and
 * so did one merged by hand. `.crew/work` grew to 4–11 GB in the projects crew
 * ran on (2026-12-06). So after each merge and on 接續, in crew's worktree's
 * turn and off any hook's answer, crew looks again at the task worktrees it
 * made, of this PRD and the earlier ones the board keeps, and takes away those
 * whose task is merged back for sure:
 *
 * - the folder is under `.crew/work`, in crew's record as that task's own
 *   (never the PRD's worktree, nor QA's: those are the person's to decide);
 * - the board says the task's newest commit is approved and merged, and git
 *   says the branch and the worktree's HEAD are in the branch it merges into;
 * - no lane is at work on it, nothing waits for it, no merge of it is asked;
 * - the session is not in it, and nothing there is uncommitted but what the
 *   person's prep left.
 *
 * One that stays for the session or for changes is noted once a load, with
 * why. The removal itself is tidyTask's (`git worktree remove`, forced only
 * for what the prep left): nothing is deleted by path here.
 *
 * The logs in `.crew/runs` are only ever written. Those crew named itself,
 * older than fourteen days, that no record, open question, review or board
 * mark names and that are no setup log of a worktree still there, are
 * removed one by one. A `shelf-*.patch` and any file crew does not know by
 * name stay.
 */

import { atom, read } from 'claude-code'

import type { Tracker } from './board'
import { approvedNow, tasksOf, unmergedNow } from './board'
import { emptyLive } from './live'
import { redact } from './memory'
import { cut, earlierPaths } from './prd'
import { atRoot, changesIn, files, gitIn, laneRole, lanesOf, loadBoard, loadPrep, note, relativeOf, serial, staysIn, toast } from './register'
import { syslog } from './syslog'
import { branchTip, loadWork, tidyTask } from './workgit'
import type { TaskWork, Work } from './workgit'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** How long a log nothing names is kept. */
export const RUNS_KEPT_MS = 14 * 86_400_000

/** The most logs one look removes: each is a process of its own. */
const RUNS_AT_ONCE = 300

/** One look waits its turn at a time; and what stayed and why, noted once a load. */
const looking = { queued: false }
const toldKept = new Set<string>()

/**
 * Why crew leaves a task's worktree alone before asking git anything, or
 * undefined when git decides next. `foreign`: not a task worktree crew made
 * under `.crew/work` (never noted, never touched). Pure.
 */
export const staysWhy = (o: { crew: string; main: string; qa?: string; dir: string; done: boolean; atWork: boolean; here: string }): 'foreign' | 'not-merged' | 'at-work' | 'session-cwd' | undefined => {
  const under = `${o.crew}/work/`
  const name = o.dir.startsWith(under) ? o.dir.slice(under.length) : ''
  if (o.crew === '' || name === '' || name.includes('/') || name === '.' || name === '..' || o.dir === o.main || o.dir === o.qa) return 'foreign'
  if (!o.done) return 'not-merged'
  if (o.atWork) return 'at-work'
  if (o.here !== '' && (o.here === o.dir || o.here.startsWith(`${o.dir}/`))) return 'session-cwd'
  return undefined
}

/** The board says the task is done: its newest commit approved, and merged back. Pure. */
export const mergedOnBoard = (board: Tracker, task: string): boolean => {
  const t = board.prd_items.flatMap(i => tasksOf(i)).find(x => x.id === task)
  return t !== undefined && approvedNow(t) && !unmergedNow(t)
}

type Lanes = Parameters<typeof lanesOf>[0]

/** Something of the task is under way: a lane not idle on it or in its worktree, work waiting for it, its review, or its merge asked. Pure. */
export const taskAtWork = (l: Lanes, task: string, dir: string): boolean =>
  lanesOf(l).some(lane => {
    const r = laneRole(l, lane)
    return r.state !== 'idle' && (r.item === task || r.dir === dir || (r.dir ?? '').startsWith(`${dir}/`))
  }) ||
  Object.values(l.pending).some(ws => ws.some(w => w.item === task)) ||
  l.flow.reviewing?.task === task ||
  (l.flow.merging ?? []).some(k => k.startsWith(`${task}:`)) ||
  l.flow.jobs?.[task]?.slot !== undefined

/** A file in `.crew/runs`, as the listing gives it. */
export type RunFile = { name: string; kind?: string; mtimeMs?: number }

/** crew's own logs, by the names it gives them: a test run's (and each command's part), a merge's, a prep's, the app's. */
const RUN_LOG = /^(\d{8})-(\d{6})(?:-[a-z0-9-]+)?\.log$/
const SETUP_LOG = /^setup-(.+)-(\d{8})-(\d{6})\.log$/
const APP_LOG = /^(?:app-[A-Za-z0-9_-]+-r\d+|accept-app)-(\d{8})-(\d{6})\.log$/

/** When a log was made, by the time in its name (UTC, as runName writes it); undefined for a name crew does not give. Pure. */
export const runLogTime = (name: string): number | undefined => {
  const m = RUN_LOG.exec(name) ?? APP_LOG.exec(name)
  const s = SETUP_LOG.exec(name)
  const [day, time] = m !== null ? [m[1] ?? '', m[2] ?? ''] : s !== null ? [s[2] ?? '', s[3] ?? ''] : ['', '']
  if (day === '') return undefined
  const t = Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}Z`)
  return Number.isNaN(t) ? undefined : t
}

/** Whether a text names a run: its name there whole, not as the start of a longer one (a part's, another task's). Pure. */
export const namesRun = (text: string, run: string): boolean => {
  for (let i = text.indexOf(run); i !== -1; i = text.indexOf(run, i + 1)) if (!/[A-Za-z0-9-]/.test(text[i + run.length] ?? '')) return true
  return false
}

/**
 * The logs of `.crew/runs` to remove: crew's own by name, a file, made and
 * last written more than fourteen days ago, named by nothing in `named` (the
 * records, open questions, reviews and board marks, as text: a run's name, or
 * that of the run a part belongs to), and no setup log of a worktree still
 * there (`dirs`: `crew` for the PRD's, each task's id). Everything else
 * stays: a `shelf-*.patch`, a name crew does not give, a file whose age it
 * cannot tell. Oldest first, `most` at most. Pure.
 */
export const runsToDrop = (entries: readonly RunFile[], named: string, dirs: ReadonlySet<string>, now: number, most = RUNS_AT_ONCE): string[] =>
  entries
    .flatMap(e => {
      if (e.kind !== undefined && e.kind !== 'file') return []
      const made = runLogTime(e.name)
      if (made === undefined || typeof e.mtimeMs !== 'number' || !(e.mtimeMs > 0)) return []
      const at = Math.max(made, e.mtimeMs)
      if (now - at <= RUNS_KEPT_MS) return []
      const setup = SETUP_LOG.exec(e.name)?.[1]
      if (setup !== undefined && dirs.has(setup)) return []
      const stem = e.name.slice(0, -'.log'.length)
      // A command's part of a run (`<run>-2`) is kept with its run.
      const whole = /^(\d{8}-\d{6}.*)-\d+$/.exec(stem)?.[1]
      if (namesRun(named, stem) || (whole !== undefined && namesRun(named, whole))) return []
      return [{ name: e.name, at }]
    })
    .sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : 1))
    .slice(0, most)
    .map(e => e.name)

/** Notes why a task's worktree stays: once a load for each reason, however often crew looks at it. */
export async function keptNote($: any, dir: string, task: string, why: string): Promise<void> {
  if (toldKept.has(`${dir}\n${why}`)) return
  toldKept.add(`${dir}\n${why}`)
  await note($, { kind: 'workdir', kept: dir, task, why })
}

/** One task worktree of a record: taken away when its task is merged back for sure and nothing is in it. True when it went. */
async function sweepTask($: any, path: string, work: Work, task: string, t: TaskWork, board: Tracker, here: string): Promise<boolean> {
  const l = await read($, live)
  const early = staysWhy({ crew: files.crew, main: work.dir, ...(work.qa === undefined ? {} : { qa: work.qa }), dir: t.dir, done: mergedOnBoard(board, task), atWork: taskAtWork(l, task, t.dir), here })
  // At work is a moment, not a state (the look right after a merge finds the merge itself still under way): the next look decides.
  if (early === 'foreign' || early === 'not-merged' || early === 'at-work') return false
  if (early !== undefined) {
    await keptNote($, t.dir, task, early)
    return false
  }
  // Gone by hand already, or a link out of the repo: not crew's to remove.
  if (!(await $.fs.exists(`${t.dir}/.git`)) || !(await staysIn($, t.dir)) || !(await $.fs.exists(`${work.dir}/.git`))) return false
  const into = `refs/heads/${t.into ?? work.branch}`
  const tip = await branchTip($, t.branch)
  if (tip === undefined || (await gitIn($, files.root, ['merge-base', '--is-ancestor', tip, into])).exitCode !== 0) return false
  // What the worktree is on, too: a commit made there off the branch is not merged.
  if ((await gitIn($, t.dir, ['merge-base', '--is-ancestor', 'HEAD', into])).exitCode !== 0) return false
  const status = await gitIn($, t.dir, ['status', '--porcelain'])
  if (status.exitCode !== 0) return false
  const changed = await changesIn($, t.dir, status.stdout)
  if (changed.length > 0) {
    await keptNote($, t.dir, task, 'changes')
    return false
  }
  await tidyTask($, path, task, work.dir)
  if ((await loadWork($, path))?.tasks?.[task] !== undefined) return false
  for (const k of [...toldKept]) if (k.startsWith(`${t.dir}\n`)) toldKept.delete(k)
  await note($, { kind: 'workdir', swept: t.dir, task })
  return true
}

/** The task worktrees of this PRD and the earlier ones the board keeps. */
async function sweepWork($: any): Promise<string[]> {
  const l = await read($, live)
  if (l.prdPath === null || files.crew === '') return []
  const board = await loadBoard($)
  if (board === null) return []
  const path = relativeOf(l.prdPath)
  let here = ''
  try {
    here = String(await $.session.cwd())
  } catch {
    // A session that cannot say where it is: as tidyTask, crew goes on.
  }
  const gone: string[] = []
  for (const p of [path, ...earlierPaths(board).map(relativeOf).filter(x => x !== path)]) {
    const work = await loadWork($, p)
    for (const [task, t] of Object.entries(work?.tasks ?? {})) {
      try {
        if (work !== undefined && (await sweepTask($, p, work, task, t, board, here))) gone.push(task)
      } catch (err) {
        syslog($, `crew: could not look at ${task}'s worktree: ${redact(String(err))}`, { to: 'debug' })
      }
    }
  }
  return gone
}

/** The old logs of `.crew/runs` nothing names: removed one by one, by their own names alone. */
async function sweepRuns($: any): Promise<number> {
  const l = await read($, live)
  const dir = `${files.crew}/runs`
  if (files.crew === '' || !(await $.fs.exists(dir)) || !(await staysIn($, dir))) return 0
  const entries = (await $.fs.list(dir)) as RunFile[]
  const now: number = await $.clock.now()
  // Nothing old enough by its name: no record is read.
  if (!entries.some(e => (runLogTime(e.name) ?? now) < now - RUNS_KEPT_MS)) return 0
  const board = await loadBoard($)
  const paths = l.prdPath === null ? [] : [relativeOf(l.prdPath), ...(board === null ? [] : earlierPaths(board).map(relativeOf))]
  const works = await Promise.all([...new Set(paths)].map(p => loadWork($, p)))
  const dirs = new Set(['crew', ...works.flatMap(w => Object.keys(w?.tasks ?? {}))])
  const named = JSON.stringify([works, await loadPrep($), l.questions.filter(q => q.status === 'open'), l.flow, l.pending, board])
  let n = 0
  for (const name of runsToDrop(entries, named, dirs, now)) {
    const out = (await $.process.run(['/bin/rm', '-f', '--', `${dir}/${name}`], { ...atRoot(), timeoutMs: 10_000 })) as { exitCode: number }
    if (out?.exitCode === 0) n += 1
  }
  if (n > 0) await note($, { kind: 'runs', swept: n })
  return n
}

/**
 * Asks for a look, in crew's worktree's turn and off the caller's own path:
 * after a merge, and on 接續 once its own checks are done (they open again a
 * task worktree that is gone while its branch is there: a look in the middle
 * of them had its worktree made anew). One asked for while another waits its
 * turn is that one.
 */
export function sweep($: any): void {
  if (looking.queued) return
  looking.queued = true
  void serial('integrate', async () => {
    looking.queued = false
    try {
      const gone = await sweepWork($)
      const logs = await sweepRuns($)
      const said = [...(gone.length === 0 ? [] : [`${gone.length} 個已經合回的任務留下的工作目錄（${cut(gone.join('、'), 120)}）`]), ...(logs === 0 ? [] : [`${logs} 份超過 14 天、沒有地方用到的測試紀錄（.crew/runs）`])]
      if (said.length > 0) toast($, `crew：清掉了 ${said.join('，和 ')}`)
    } catch (err) {
      syslog($, `crew: could not tidy what crew left on the disk: ${redact(String(err))}`, { to: 'debug' })
    }
  })
}
