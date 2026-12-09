/**
 * crew's record of the full-stack's work on a PRD and the git that keeps it:
 * the branch and worktree crew made, the task worktrees, the QA worktree, and
 * the commits crew has seen. Moved out of register.tsx, which is near the size
 * a hooks file may have; the helpers it shares with register come from there.
 */

import { atom, read } from 'claude-code'

import type { Tracker } from './board'
import { prdTasksOf } from './board'
import { sizeTold } from './boardsize'
import { decisionsOf, withDecisions } from './designs'
import type { FeatureWork } from './feature'
import { BASE, BASE_IN, branchesOf, featureBranchOf, featureOf, featureOn, intoOf, legacyIn, NEED_IN, perFeature, ranOn, readFeatures, splitOn, withRanOn } from './feature'
import type { Ran, Reviewed, Seen } from './git'
import {
  branchOf,
  commitsOf,
  fetchArgv,
  freshTo,
  heldSaid,
  leftOut,
  leftOutSaid,
  marksOf,
  mergedWork,
  newlyLeft,
  nonesOf,
  OWN_WORK_SAID,
  ranOf,
  recordSeen,
  remoteSaid,
  resultsMarkOf,
  reviewsOf,
  startOf,
  stuckMoveSaid,
  tasksUnder,
  withCommits,
  withNones,
  withResults,
  withReviews,
  withUnmerged,
  workdirOf,
} from './git'
import { emptyLive } from './live'
import { redact } from './memory'
import { allNeedsOf } from './needs'
import { cut, earlierPaths, fingerprint } from './prd'
import {
  alignedElsewhere,
  atRoot,
  backOnBranch,
  BoardRefused,
  builderLanes,
  changeBoard,
  changesIn,
  decidedFor,
  files,
  gitIn,
  laneRole,
  loadBoard,
  loadVerify,
  merges,
  mergesUnderWay,
  note,
  prepDone,
  prepping,
  relativeOf,
  serial,
  sharedHeld,
  squeeze,
  startPrep,
  staysIn,
  tellBrain,
  testsDetach,
  toast,
} from './register'
import { REMOTE_ENV } from './staging'
import { keptNote } from './sweep'
import { syslog } from './syslog'
import { mergedTasksIn, withBaseUntested } from './untested'
import { withVerify } from './verify'

/**
 * What git wrote when it could not make a worktree, kept to `max` characters: its first words and its last, a cut between
 * them. git names the cause last, after the folder it could not make, whose full name may be long.
 */
const ends = (text: string, max: number): string => {
  const all = [...text]
  if (all.length <= max) return text
  const head = Math.min(60, Math.floor(max / 3))
  return `${all.slice(0, head).join('')}…${all.slice(all.length - (max - head - 1)).join('')}`
}

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** crew's git in the person's checkout. */
function git($: any, args: readonly string[]) {
  return gitIn($, files.root, args)
}

/**
 * crew's own record of the full-stack's work on a PRD, on this machine and not
 * in the repo: the branch and worktree it made, the commit it made them from,
 * and the commits it has seen on that branch, each tied to the tasks it did. A
 * board or branch a repo brings is neither crew's branch nor crew's record.
 */
/** `onBranch`: the commits crew saw on its current branch, so one an amend, a rebase or a reset takes off it loses its task. */
/**
 * crew's record of the PRD's branch: the worktree and branch the builds merge
 * into, its base, the commits seen and the reviews and test run recorded; and
 * the branch and worktree of each task built on its own, made from it; and
 * QA's worktree (`qa`), where crew starts the app for a check.
 */
/** `qaBack`: the run in QA's worktree that sent a task's approved commit back; it becomes `qaRan` if the person lets that commit stand. */
/**
 * `mergeBack`: by task, the run in crew's worktree that last took its merge back (its commit `sha`) and what it found
 * broken (`worse`, the test cases and commands its question named); those alone are let stand if the person says so.
 * A record written before `worse` was kept has none: what its question named is read back from the review then (`namedWorse`).
 */
export type Work = {
  branch: string
  dir: string
  base: string
  seen: Seen
  reviewed: Reviewed
  ran?: Ran
  qaRan?: Ran
  qaBack?: { task: string; ran: Ran }
  mergeBack?: Record<string, { sha: string; ran: Ran; worse?: Waived }>
  waived?: Record<string, Waived>
  last?: string
  onBranch?: string[]
  tasks?: Record<string, TaskWork>
  qa?: string
  /**
   * Each feature's branch (and the shared tasks', under BASE), for a PRD whose
   * features each go on a branch of their own; none for one from before, all of
   * whose work goes on the PRD's branch (crew's worktree's own).
   */
  features?: Record<string, FeatureWork>
  /**
   * How a PRD begun on the PRD's branch alone moved to a branch per feature:
   * from which commit of it; why it could not, when none could (`whole`); and
   * the features still to move once nothing of theirs is under way (`pending`),
   * whose work goes on the PRD's branch till then.
   */
  split?: { from: string; whole?: string; pending?: string[]; clash?: string }
}

/**
 * What the run that took a task's merge back found broken by it (the test
 * cases and commands its question named, not what failed before it too),
 * which the person let stand: its merge is not taken back for these again.
 * Once it merges, the branch's run holds them as they are, failing.
 */
export type Waived = { cases: string[]; commands: string[] }

/** A task's own branch and worktree, made from the branch it merges back into (`into`; crew's own when none) and merged back by crew once approved. */
export type TaskWork = { branch: string; dir: string; into?: string }

export const workKey = (path: string): string => `work:${files.root}:${path}`

/** The most commits crew follows on its branch. */
export const HELD = 5000

export const SHA = /^[0-9a-f]{7,64}$/

/** crew's record for a PRD: undefined when it has none, or none it can take as its own. */
export async function loadWork($: any, path: string): Promise<Work | undefined> {
  const v = (await $.store.get(workKey(path))) as Partial<Work> | undefined
  if (typeof v !== 'object' || v === null) return undefined
  const { branch, dir, base } = v
  const under = `${files.root}/.crew/work/`
  if (typeof branch !== 'string' || !/^crew\/[a-z0-9-]+$/.test(branch)) return undefined
  if (typeof dir !== 'string' || !dir.startsWith(under) || !/^[a-z0-9-]+$/.test(dir.slice(under.length))) return undefined
  if (typeof base !== 'string' || !SHA.test(base)) return undefined
  const seen: Seen = {}
  if (typeof v.seen === 'object' && v.seen !== null) {
    for (const [sha, did] of Object.entries(v.seen)) {
      if (!SHA.test(sha) || typeof did !== 'object' || did === null) continue
      seen[sha] = Object.fromEntries(Object.entries(did).filter(([id, mark]) => /^TASK-\d+$/.test(id) && typeof mark === 'string'))
    }
  }
  const reviewed: Reviewed = {}
  if (typeof v.reviewed === 'object' && v.reviewed !== null) {
    for (const [id, r] of Object.entries(v.reviewed as Record<string, Partial<Reviewed[string]>>)) {
      if (!/^TASK-\d+$/.test(id) || typeof r !== 'object' || r === null) continue
      if (typeof r.sha !== 'string' || !SHA.test(r.sha) || (r.verdict !== 'approve' && r.verdict !== 'changes') || typeof r.mark !== 'string') continue
      reviewed[id] = { sha: r.sha, verdict: r.verdict, mark: r.mark, ...(typeof r.notes === 'string' ? { notes: r.notes } : {}) }
    }
  }
  const ran = ranOf(v.ran)
  const qaRan = ranOf(v.qaRan)
  const back = v.qaBack as { task?: unknown; ran?: unknown } | undefined
  const backRan = typeof back === 'object' && back !== null && typeof back.task === 'string' && /^TASK-\d+$/.test(back.task) ? ranOf(back.ran) : undefined
  const qaBack = backRan === undefined ? undefined : { task: String(back?.task), ran: backRan }
  const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, HELD) : [])
  const refusedRuns: NonNullable<Work['mergeBack']> = {}
  if (typeof v.mergeBack === 'object' && v.mergeBack !== null) {
    for (const [id, x] of Object.entries(v.mergeBack as Record<string, { sha?: unknown; ran?: unknown; worse?: { cases?: unknown; commands?: unknown } }>).slice(0, HELD)) {
      const r = typeof x === 'object' && x !== null && /^TASK-\d+$/.test(id) && typeof x.sha === 'string' && SHA.test(x.sha) ? ranOf(x.ran) : undefined
      // What it found broken, as its question named it; a record from before it was kept has none, and is read from the review.
      const worse = typeof x?.worse === 'object' && x.worse !== null ? { cases: strings(x.worse.cases), commands: strings(x.worse.commands) } : undefined
      if (r !== undefined) refusedRuns[id] = { sha: String(x.sha), ran: r, ...(worse === undefined ? {} : { worse }) }
    }
  }
  const mergeBack = Object.keys(refusedRuns).length === 0 ? undefined : refusedRuns
  const waivedRuns: Record<string, Waived> = {}
  if (typeof v.waived === 'object' && v.waived !== null) {
    for (const [id, x] of Object.entries(v.waived as Record<string, { cases?: unknown; commands?: unknown }>).slice(0, HELD)) {
      if (/^TASK-\d+$/.test(id) && typeof x === 'object' && x !== null) waivedRuns[id] = { cases: strings(x.cases), commands: strings(x.commands) }
    }
  }
  const waived = Object.keys(waivedRuns).length === 0 ? undefined : waivedRuns
  const onBranch = Array.isArray(v.onBranch) ? v.onBranch.filter((x): x is string => typeof x === 'string' && SHA.test(x)).slice(0, HELD) : undefined
  // Each task's own: a branch named after crew's, and a worktree beside crew's.
  const tasks: Record<string, TaskWork> = {}
  if (typeof v.tasks === 'object' && v.tasks !== null) {
    for (const [id, t] of Object.entries(v.tasks as Record<string, Partial<TaskWork>>)) {
      if (!/^TASK-\d+$/.test(id) || typeof t !== 'object' || t === null) continue
      if (typeof t.branch !== 'string' || !t.branch.startsWith(`${branch}-task-`) || !/^crew\/[a-z0-9-]+$/.test(t.branch)) continue
      if (typeof t.dir !== 'string' || !t.dir.startsWith(under) || !/^[a-z0-9-]+$/.test(t.dir.slice(under.length))) continue
      const into = typeof t.into === 'string' && t.into !== branch && /^crew\/[a-z0-9-]+$/.test(t.into) && t.into.startsWith(`${branch}-`) && !t.into.startsWith(`${branch}-task-`) ? t.into : undefined
      tasks[id] = { branch: t.branch, dir: t.dir, ...(into === undefined ? {} : { into }) }
    }
  }
  const features = readFeatures(v.features, branch)
  const pending = Array.isArray(v.split?.pending) ? (v.split.pending as unknown[]).filter((x): x is string => typeof x === 'string' && /^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(x)).slice(0, 200) : []
  const split = typeof v.split === 'object' && v.split !== null && typeof v.split.from === 'string' && SHA.test(v.split.from) ? { from: v.split.from, ...(typeof v.split.whole === 'string' ? { whole: v.split.whole.slice(0, 600) } : {}), ...(pending.length === 0 ? {} : { pending }), ...(typeof v.split.clash === 'string' ? { clash: v.split.clash.slice(0, 600) } : {}) } : undefined
  const qa = typeof v.qa === 'string' && v.qa.startsWith(under) && /^[a-z0-9-]+$/.test(v.qa.slice(under.length)) ? v.qa : undefined
  return { branch, dir, base, seen, reviewed, ...(ran === undefined ? {} : { ran }), ...(qaRan === undefined ? {} : { qaRan }), ...(qaBack === undefined ? {} : { qaBack }), ...(mergeBack === undefined ? {} : { mergeBack }), ...(waived === undefined ? {} : { waived }), ...(typeof v.last === 'string' && SHA.test(v.last) ? { last: v.last } : {}), ...(onBranch === undefined ? {} : { onBranch }), ...(Object.keys(tasks).length === 0 ? {} : { tasks }), ...(qa === undefined ? {} : { qa }), ...(features === undefined ? {} : { features }), ...(split === undefined ? {} : { split }) }
}

/**
 * crew's branch is still the one crew saw: it holds the commit crew last saw on
 * it, or moved from it, as an amend or a rebase does, by its own reflog. One of
 * the same name made again from elsewhere (a branch deleted, then checked out
 * from a remote) has a reflog of its own, and is not crew's.
 */
export async function stillOwn($: any, work: Work): Promise<boolean> {
  if (work.last === undefined) return true
  const ref = `refs/heads/${work.branch}`
  if ((await git($, ['merge-base', '--is-ancestor', work.last, ref])).exitCode === 0) return true
  const moves = await git($, ['log', '-g', '--format=%H', '-n', '1000', ref, '--'])
  return moves.exitCode === 0 && moves.stdout.split('\n').some((line: string) => line.trim() === work.last)
}

/** Branches crew has said are no longer its own: said once each. */
export const disowned = new Set<string>()

export function saveWork($: any, path: string, work: Work) {
  return $.store.set(workKey(path), work)
}

/** A run kept from a worktree made again: its results stay to compare with, but it says nothing of what is installed there now. Pure. */
export const unplaced = (r: Ran | undefined): Ran | undefined => {
  if (r?.dir === undefined && r?.through === undefined) return r
  const { dir: _d, through: _t, ...rest } = r
  return rest
}

/** crew's worktree made again: the runs kept from it (its latest, and each that took a task's merge back) say nothing of what is installed there now. Pure. */
export const unplacedMain = (w: Work): Pick<Work, 'ran' | 'mergeBack'> => ({
  ...(w.ran === undefined ? {} : { ran: unplaced(w.ran) as Ran }),
  ...(w.mergeBack === undefined ? {} : { mergeBack: Object.fromEntries(Object.entries(w.mergeBack).map(([id, x]) => [id, { ...x, ran: unplaced(x.ran) as Ran }])) }),
})

/** crew's record for the PRD the session follows. */
export async function currentWork($: any): Promise<Work | undefined> {
  const l = await read($, live)
  return l.prdPath === null ? undefined : loadWork($, relativeOf(l.prdPath))
}

/** Each crew branch's move up (freshen), once a load: a build that asks for the worktree meanwhile waits for it. */
export const freshened = new Map<string, Promise<boolean>>()

/** crew's worktrees a move up left half done and could not put back: no build starts there this load (stuckMoveSaid). */
export const stuckMoves = new Map<string, string>()

/** Why each crew branch did not move up this load (freshTo), for tellLeftOut. */
export const stayed = new Map<string, string>()
export const stay = (branch: string, why: string): false => (stayed.set(branch, why), false)

/** Fetches one branch for startOf (fetchArgv): whether it went through. */
export async function fetchOne($: any, remote: string, branch: string): Promise<boolean> {
  // GIT_SSH_COMMAND wins over core.sshCommand by itself; GIT_SSH does not: only whether it is set is read.
  const own = (await git($, ['config', '--get', 'core.sshCommand'])).exitCode === 0 || (await $.process.run(['printenv', 'GIT_SSH'], { ...atRoot(), timeoutMs: 5_000 }).then((r: { exitCode: number }) => r.exitCode === 0, () => false))
  // REMOTE_ENV, as crew's other reads of the remote: no askpass window either (a GIT_ASKPASS the person set, HTTPS with no credential kept).
  return $.process.run(fetchArgv(files.root, remote, branch, own), { ...atRoot(), timeoutMs: 60_000, env: REMOTE_ENV }).then((r: { exitCode: number }) => r.exitCode === 0, () => false)
}

/** Told once a load: an earlier PRD's work this PRD's branch does not start from (leftOut). */
export const toldLeft = new Set<string>()
export async function tellLeftOut($: any, path: string) {
  const work = await loadWork($, path)
  const board = await loadBoard($)
  if (work === undefined || board === null || toldLeft.has(work.branch)) return
  toldLeft.add(work.branch)
  // An earlier PRD's features built on branches of their own: each one's newest commit is that PRD's work too.
  const earlier = await earlierWork($, path, board)
  const records = (await Promise.all(earlier.map(async r => (r === undefined ? [] : [r, ...(await Promise.all(branchesOf(r).slice(1).map(async b => ({ branch: b, last: await branchTip($, b) }))))])))).flat()
  const left = await leftOut(args => git($, args), records, work.base)
  if (left.length === 0) return
  const why = stayed.get(work.branch)
  toast($, `crew：${leftOutSaid(left, work.branch, why, false)}`)
  // The brain asks the person once for the same work, not every load.
  const key = `told:${workKey(path)}`
  if ((await read($, live)).lead === 'brain' && newlyLeft(left, await $.store.get(key))) tellBrain(leftOutSaid(left, work.branch, why, true))
  await $.store.set(key, left)
}

/** crew's worktree may move: on its branch at its base, clean, no builder at work, nothing merging, set aside or prepping there. */
export async function stillEmpty($: any, work: Work): Promise<boolean | 'busy'> {
  const l = await read($, live)
  // A builder on its own task's branch too: its work goes on from the base crew's branch is at.
  if (mergesUnderWay() || builderLanes(l).some(r => laneRole(l, r).state === 'working') || sharedHeld(l) || prepping.has(work.dir)) return 'busy'
  // Its features' branches were made from its base: crew's work is under way there, though its own holds none.
  if (Object.keys(work.features ?? {}).length > 0) return stay(work.branch, OWN_WORK_SAID)
  if ((await gitIn($, work.dir, ['symbolic-ref', '--quiet', 'HEAD'])).stdout.trim() !== `refs/heads/${work.branch}`) return stay(work.branch, `${work.dir} 不在 ${work.branch} 上`)
  if ((await gitIn($, work.dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).stdout.trim() !== work.base) return stay(work.branch, OWN_WORK_SAID)
  const status = await gitIn($, work.dir, ['status', '--porcelain'])
  return (status.exitCode === 0 && (await changesIn($, work.dir, status.stdout)).length === 0) || stay(work.branch, OWN_WORK_SAID)
}

/**
 * crew's branch with nothing of its own yet moves up to where a new one would
 * start (freshTo), once a load: no build starts on a checkout that was behind.
 * One busy there is asked again at the next build. Whether it was looked at.
 */
export function freshen($: any, path: string, work: Work): Promise<boolean> {
  const was = freshened.get(work.branch)
  if (was !== undefined) return was
  const now = moveUp($, path, work).then(
    busy => {
      if (busy) freshened.delete(work.branch)
      return !busy
    },
    (err: unknown) => {
      freshened.delete(work.branch)
      syslog($, `crew: could not move ${work.branch} up: ${redact(String(err))}`, { to: 'debug' })
      return false
    },
  )
  freshened.set(work.branch, now)
  return now
}

/**
 * One move up (freshen): whether crew was busy there. Looked at again in the
 * board's turn, after the fetch, and moved there with its base, so what the
 * remote holds is not taken for crew's work; the runs from the old base go.
 */
export async function moveUp($: any, path: string, work: Work): Promise<boolean> {
  const ready = await stillEmpty($, work)
  if (ready !== true) return ready === 'busy'
  const board = await loadBoard($)
  const ours = new Set(board === null ? [] : prdTasksOf(board).map(t => t.id))
  const branches = Object.entries(work.tasks ?? {}).filter(([id]) => ours.has(id)).map(([, t]) => t.branch)
  const to = await freshTo(args => git($, args), (r, b) => fetchOne($, r, b), work.base, work.base, branches)
  if ('why' in to) return stay(work.branch, to.why)
  const moved = await serial('board', async (): Promise<boolean | 'busy'> => {
    const latest = await loadWork($, path)
    if (latest?.branch !== work.branch || latest.base !== work.base) return false
    const again = await stillEmpty($, work)
    if (again !== true) return again
    const held = await tasksUnder(args => git($, args), branches, to.sha, work.base)
    if (held !== true) return stay(work.branch, heldSaid(held))
    const head = async () => (await gitIn($, work.dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).stdout.trim()
    try {
      // git refuses before it changes anything: the worktree stays as it was.
      const ff = await gitIn($, work.dir, ['merge', '--ff-only', '--quiet', to.sha], undefined, 300_000)
      if (ff.exitCode !== 0) return stay(work.branch, `git 沒有快轉：${cut(squeeze(ff.stderr), 200)}`)
    } catch {
      // Killed at its time, files half moved and nobody else at work there: back to its base, or on as moved if git got that far.
      const at = await head().catch(() => '')
      const back = at === work.base && (await gitIn($, work.dir, ['reset', '--hard', '--quiet', work.base], undefined, 300_000).then(r => r.exitCode === 0, () => false))
      if (at === '' || (at === work.base && !back)) {
        const said = stuckMoveSaid(work.branch, work.dir, work.base)
        stuckMoves.set(work.branch, said)
        toast($, `crew：${said}`)
        if ((await read($, live)).lead === 'brain') tellBrain(said)
      }
      if (at !== to.sha) return false
    }
    const { ran: _r, qaRan: _q, mergeBack: _m, ...rest } = latest
    await saveWork($, path, { ...rest, base: to.sha, last: to.sha })
    stayed.delete(work.branch)
    return true
  })
  if (moved !== true) return moved === 'busy'
  toast($, `crew：${work.branch} 還沒有自己的 commit，已經移到${remoteSaid(to.fetched, to.sha)}：你的 checkout 落後遠端，全端從那裡開始做。`)
  // Set up again: as new, with CREW_AGAIN, as the prep set it up before.
  await startPrep($, work.dir, undefined, 'again')
  return false
}

/**
 * The worktree and branch the full-stack builds this PRD in: made from the
 * checkout's commit the first time, and crew's own from then on. A branch of
 * the name that crew did not make is left alone: crew makes one of its own
 * beside it. Once crew's branch is gone (merged and deleted), the next build
 * gets a new one, and what crew saw built stays seen.
 */
export async function ensureWorkdir($: any): Promise<{ dir: string; branch: string } | { error: string }> {
  const l = await read($, live)
  if (l.prdPath === null) return { error: '還沒有開始的 PRD。' }
  const path = relativeOf(l.prdPath)
  const work = await loadWork($, path)
  try {
    const inside = await git($, ['rev-parse', '--is-inside-work-tree'])
    if (inside.exitCode !== 0 || inside.stdout.trim() !== 'true') return { error: '這個資料夾不是 git repo：全端要在 crew 自己的分支上 commit。' }
    if (work !== undefined && (await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${work.branch}`])).exitCode === 0 && (await stillOwn($, work))) {
      if (!(await staysIn($, work.dir))) return { error: `${work.dir} 是連結，或指到 repo 外。` }
      if (await $.fs.exists(`${work.dir}/.git`)) {
        // Off its branch only by a merge cut short: no builder starts on a detached HEAD. Tests under way on a feature's
        // branch there (a test run's, a move's) have it detached on purpose: it goes back on its branch as they end.
        if (merges.busy === 0 && !testsDetach()) await backOnBranch($, work.dir, work.branch)
        if (await freshen($, path, work)) await tellLeftOut($, path)
        const stuck = stuckMoves.get(work.branch)
        if (stuck !== undefined) return { error: stuck }
        return { dir: work.dir, branch: work.branch }
      }
      // A worktree deleted by hand is still on git's list, and git refuses its folder till that entry goes: crew's own alone, not the person's other worktrees.
      await git($, ['worktree', 'remove', '--force', work.dir])
      const back = await git($, ['worktree', 'add', '--quiet', work.dir, work.branch])
      if (back.exitCode !== 0) return { error: `建立工作目錄失敗：${ends(squeeze(back.stderr), 200)}` }
      // Made again: what ran to its end there before says nothing of what is installed in it now.
      await serial('board', async () => {
        const latest = await loadWork($, path)
        if (latest !== undefined) await saveWork($, path, { ...latest, ...unplacedMain(latest) })
      })
      await startPrep($, work.dir)
      return { dir: work.dir, branch: work.branch }
    }
    const head = await git($, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
    if (head.exitCode !== 0 || !SHA.test(head.stdout.trim())) return { error: '這個 repo 還沒有 commit：全端要從一個 commit 開出 crew 的分支。' }
    const start = await startOf(args => git($, args), (r, b) => fetchOne($, r, b), head.stdout.trim())
    const base = start.sha
    let branch = branchOf(path)
    let dir = workdirOf(files.root, path)
    const taken = await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    if (taken.exitCode === 0 || (await $.fs.exists(dir))) {
      const mark = fingerprint(`${path}${await $.clock.now()}`)
      branch = `${branch}-${mark}`
      dir = `${dir}-${mark}`
    }
    if (!(await staysIn($, dir))) return { error: `${dir} 是連結，或指到 repo 外。` }
    const split = await splitOn($)
    const made = await git($, ['worktree', 'add', '--quiet', '-b', branch, dir, base])
    if (made.exitCode !== 0) return { error: `建立工作目錄失敗：${ends(squeeze(made.stderr), 200)}` }
    // In the board's turn, as every write of the record is: what crew saw and the reviews it holds carry over.
    await serial('board', async () => {
      const latest = (await loadWork($, path)) ?? work
      // The runs kept say what passed on the old branch's base: from another base (the remote's), none.
      // A PRD crew starts now puts each feature on a branch of its own (features): its tasks merge into it, and it is checked and accepted there.
      await saveWork($, path, { branch, dir, base, last: base, onBranch: [], seen: latest?.seen ?? {}, reviewed: latest?.reviewed ?? {}, ...(latest === undefined || latest.base !== base ? {} : unplacedMain(latest)), ...(split ? { features: {} } : {}) })
    })
    await note($, { kind: 'workdir', dir, branch, base })
    if (start.why !== undefined) stayed.set(branch, start.why)
    toast($, `crew：全端開始在 ${dir}（分支 ${branch}${base === head.stdout.trim() ? '' : `，從${remoteSaid(start.fetched, base)}開始：你的 checkout 落後遠端`}）寫程式。它照你的權限模式執行；crew 要它不 push，合併由你決定。`)
    await tellLeftOut($, path)
    await startPrep($, dir)
    return { dir, branch }
  } catch (err) {
    return { error: `git 沒辦法執行：${cut(String(err), 200)}` }
  }
}

/**
 * The worktree and branch a task is built in when builds run side by side:
 * its own, made from crew's branch the first time and merged back by crew
 * once approved. A task branch whose work is all merged catches up with crew's
 * branch before new work, so a fix starts from what was merged since.
 */
export async function ensureTaskWork($: any, task: string, idle = true): Promise<{ dir: string; branch: string } | { error: string }> {
  const main = await ensureWorkdir($)
  if ('error' in main) return main
  const l = await read($, live)
  if (l.prdPath === null) return { error: '還沒有開始的 PRD。' }
  const path = relativeOf(l.prdPath)
  const work = await loadWork($, path)
  if (work === undefined) return { error: 'crew 的分支紀錄不見了。' }
  const n = /^TASK-(\d+)$/.exec(task)?.[1]
  if (n === undefined) return { error: `${cut(task, 20)} 不是任務編號。` }
  const kept = work.tasks?.[task]
  try {
    if (kept !== undefined && (await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${kept.branch}`])).exitCode === 0) {
      if (!(await staysIn($, kept.dir))) return { error: `${kept.dir} 是連結，或指到 repo 外。` }
      if (!(await $.fs.exists(`${kept.dir}/.git`))) {
        await git($, ['worktree', 'remove', '--force', kept.dir])
        const back = await git($, ['worktree', 'add', '--quiet', kept.dir, kept.branch])
        if (back.exitCode !== 0) return { error: `建立 ${task} 的工作目錄失敗：${ends(squeeze(back.stderr), 200)}` }
        await startPrep($, kept.dir, task)
      }
      const into = kept.into ?? work.branch
      if (idle) {
        if (merges.busy === 0) await bringBase($, path, into)
        await catchUp($, kept.dir, into)
      }
      return { dir: kept.dir, branch: kept.branch }
    }
    // Made from the branch it merges back into: its feature's, or crew's own the old way.
    const into = await intoFor($, path, task)
    if (typeof into !== 'string') return into
    if (merges.busy === 0) await bringBase($, path, into)
    let branch = `${work.branch}-task-${n}`
    let dir = `${work.dir}-t${n}`
    // A branch or folder of the name that crew did not make is left alone: crew makes one of its own beside it.
    if ((await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).exitCode === 0 || (await $.fs.exists(dir))) {
      const mark = fingerprint(`${path}${task}${await $.clock.now()}`)
      branch = `${branch}-${mark}`
      dir = `${dir}-${mark}`
    }
    if (!(await staysIn($, dir))) return { error: `${dir} 是連結，或指到 repo 外。` }
    const made = await git($, ['worktree', 'add', '--quiet', '-b', branch, dir, `refs/heads/${into}`])
    if (made.exitCode !== 0) return { error: `建立 ${task} 的工作目錄失敗：${ends(squeeze(made.stderr), 200)}` }
    await serial('board', async () => {
      const latest = await loadWork($, path)
      if (latest !== undefined) await saveWork($, path, { ...latest, tasks: { ...latest.tasks, [task]: { branch, dir, ...(into === work.branch ? {} : { into }) } } })
    })
    await note($, { kind: 'workdir', dir, branch, base: into, task })
    await startPrep($, dir, task)
    return { dir, branch }
  } catch (err) {
    return { error: `git 沒辦法執行：${cut(String(err), 200)}` }
  }
}

/**
 * QA's worktree for a check: crew's branch as merged, at its newest commit,
 * detached and apart from where the builders write, so QA sees the features
 * merged and nothing half done. Made once beside crew's worktree and prepped
 * as a builder's is; moved to the newest commit before each check. A folder of
 * the name that crew did not make is left alone.
 */
/** The files that say a project's packages: one changed, a worktree's packages are set up again. */
export const DEPENDENCY_FILES = new Set(['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'requirements.txt', 'pyproject.toml', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'Gemfile.lock', 'go.mod', 'go.sum', 'Cargo.lock', 'composer.lock'])

export async function ensureQaDir($: any, at?: string, on?: string): Promise<{ dir: string; sha: string } | { error: string }> {
  const main = await ensureWorkdir($)
  if ('error' in main) return main
  const l = await read($, live)
  if (l.prdPath === null) return { error: '還沒有開始的 PRD。' }
  const path = relativeOf(l.prdPath)
  const work = await loadWork($, path)
  if (work === undefined) return { error: 'crew 的分支紀錄不見了。' }
  const dir = work.qa ?? `${main.dir}-qa`
  if (!(await staysIn($, dir))) return { error: `${dir} 是連結，或指到 repo 外。` }
  try {
    // A feature's branch, when it has one: QA sees that feature as merged and nothing of the others'.
    const branch = on ?? main.branch
    const tip = await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`])
    const sha = at !== undefined && SHA.test(at) ? at : tip.stdout.trim()
    if (tip.exitCode !== 0 || !SHA.test(sha)) return { error: `讀不到 crew 分支 ${branch} 的最新 commit。` }
    if (work.qa === undefined || !(await $.fs.exists(`${dir}/.git`))) {
      if (work.qa === undefined && (await $.fs.exists(dir))) return { error: `${dir} 已經有東西，但不是 crew 開的：crew 不動它。` }
      // A worktree deleted by hand is still on git's list, and git refuses its folder till that entry goes: crew's own alone.
      if (work.qa !== undefined) await git($, ['worktree', 'remove', '--force', dir])
      const made = await git($, ['worktree', 'add', '--quiet', '--detach', dir, sha])
      if (made.exitCode !== 0) return { error: `建立 QA 的工作目錄失敗：${ends(squeeze(made.stderr), 200)}` }
      await serial('board', async () => {
        const latest = await loadWork($, path)
        if (latest !== undefined) await saveWork($, path, { ...latest, qa: dir, ...(latest.qaRan === undefined ? {} : { qaRan: unplaced(latest.qaRan) as Ran }), ...(latest.qaBack === undefined ? {} : { qaBack: { ...latest.qaBack, ran: unplaced(latest.qaBack.ran) as Ran } }) })
      })
      await startPrep($, dir, 'QA')
    } else {
      // Only QA reads here, and crew alone moves it: what the app wrote to files git tracks goes.
      const was = (await gitIn($, dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).stdout.trim()
      const moved = await gitIn($, dir, ['checkout', '--detach', '--force', sha])
      if (moved.exitCode !== 0) return { error: `QA 的工作目錄切不到 ${sha.slice(0, 7)}：${cut(squeeze(moved.stderr), 200)}` }
      // The packages changed since QA last ran the app here: the person's prep sets them up again.
      if (SHA.test(was) && was !== sha) {
        const changed = await gitIn($, dir, ['diff', '--name-only', was, sha])
        if (changed.exitCode !== 0 || changed.stdout.split('\n').some((f: string) => DEPENDENCY_FILES.has(f.trim().split('/').pop() ?? ''))) await startPrep($, dir, 'QA')
      }
    }
    await prepDone(dir)
    return { dir, sha }
  } catch (err) {
    return { error: `git 沒辦法執行：${cut(String(err), 200)}` }
  }
}

/**
 * A task merged back: its worktree and branch go, as git allows, so a long
 * plan does not leave a checkout per task. One with anything not committed,
 * or not merged, stays. More work on the task makes them again from crew's branch.
 */
export async function tidyTask($: any, path: string, task: string, dir: string) {
  const kept = (await loadWork($, path))?.tasks?.[task]
  if (kept === undefined) return
  try {
    // The session works in it (the brain cd'd there): it stays, as removing it leaves the session in a folder that is gone.
    let here = ''
    try {
      here = String(await $.session.cwd())
    } catch {
      // A session that cannot say where it is: crew tidies as before.
    }
    if (here !== '' && (here === kept.dir || here.startsWith(`${kept.dir}/`))) {
      await keptNote($, kept.dir, task, 'session-cwd')
      return
    }
    if ((await gitIn($, dir, ['worktree', 'remove', kept.dir])).exitCode !== 0) {
      // Refused for what the person's prep left there alone (a link to the packages): nothing of anyone's work goes with it.
      const status = await gitIn($, kept.dir, ['status', '--porcelain'])
      if (status.exitCode !== 0 || status.stdout.trim() === '' || (await changesIn($, kept.dir, status.stdout)).length > 0) {
        // Why it stays is noted: crew looks at it again after later merges and on 接續 (sweep.ts).
        await keptNote($, kept.dir, task, status.exitCode === 0 && status.stdout.trim() !== '' ? 'changes' : 'git')
        return
      }
      if ((await gitIn($, dir, ['worktree', 'remove', '--force', kept.dir])).exitCode !== 0) return
    }
    // Run in crew's worktree, `-d` deletes only a branch crew's branch holds all of; one merged into a feature's, only once that holds all of it.
    if (kept.into === undefined) await gitIn($, dir, ['branch', '-d', kept.branch])
    else {
      const at = await branchTip($, kept.branch)
      if (at === undefined || (await git($, ['merge-base', '--is-ancestor', at, `refs/heads/${kept.into}`])).exitCode !== 0) return
      await git($, ['branch', '-D', kept.branch])
    }
    await serial('board', async () => {
      const latest = await loadWork($, path)
      if (latest?.tasks?.[task] === undefined) return
      const { [task]: _, ...tasks } = latest.tasks
      await saveWork($, path, { ...latest, tasks })
    })
  } catch (err) {
    syslog($, `crew: could not tidy ${task}'s worktree: ${redact(String(err))}`, { to: 'debug' })
  }
}

/** A task branch with nothing of its own left unmerged moves up to crew's branch: clean, and only forward. */
export async function catchUp($: any, dir: string, branch: string) {
  try {
    const status = await gitIn($, dir, ['status', '--porcelain'])
    if (status.exitCode !== 0 || (await changesIn($, dir, status.stdout)).length > 0) return
    if ((await gitIn($, dir, ['merge-base', '--is-ancestor', 'HEAD', `refs/heads/${branch}`])).exitCode !== 0) return
    await gitIn($, dir, ['merge', '--ff-only', '--quiet', `refs/heads/${branch}`])
  } catch (err) {
    syslog($, `crew: a task branch could not catch up: ${String(err)}`, { to: 'debug' })
  }
}

/** crew's records of the earlier PRDs the board keeps, newest first. */
export function earlierWork($: any, path: string, board: Tracker) {
  return Promise.all(earlierPaths(board).map(relativeOf).filter(p => p !== path).reverse().map(p => loadWork($, p)))
}

/**
 * The commits that do tasks, as crew has seen them on its own branch: only
 * those made after crew made the branch, and on no other branch, so the
 * checkout's own history is not crew's work. Each is tied to the task it did
 * when crew first saw it, and stays seen through a merge or a deleted branch.
 * The tech lead's reviews of those commits come from crew's record too: the
 * board's marks follow crew's record, not what the board was given.
 *
 * False when the board would not take the marks for its size (boardsize.ts):
 * the board then lacks what crew saw, and whoever goes on from it must not
 * take a commit crew could not mark for one that was never made.
 */
export async function syncCommits($: any): Promise<boolean> {
  const l = await read($, live)
  if (l.prdPath === null) return true
  const path = relativeOf(l.prdPath)
  try {
    // A board aligned to another PRD carries that PRD's marks: crew's record of its own PRD holds none of them, and would take them all off.
    if (alignedElsewhere(await loadBoard($), path)) return true
    const work = await loadWork($, path)
    let commits: { sha: string; ids: string[] }[] = []
    // The branch's newest commit: a test run on an older one is out of date.
    let tip: string | undefined
    const head = work === undefined ? undefined : await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${work.branch}^{commit}`])
    // A branch that is gone has nothing to read; one that is there must still hold what crew last saw on it.
    const own = work === undefined || head === undefined || head.exitCode !== 0 || (await stillOwn($, work))
    if (work !== undefined && !own && !disowned.has(work.branch)) {
      disowned.add(work.branch)
      toast($, `crew：${work.branch} 已經不是 crew 自己的分支（不包含 crew 上次看到的 commit ${work.last?.slice(0, 7) ?? ''}），crew 不讀它的 commit；全端下次開工時會開新的分支。`)
    }
    // Every commit on crew's branch since its base, crew's own or not: what the branch still holds.
    let held: Set<string> | undefined
    // Each branch's newest commit: crew's own, and each feature's.
    const tips = new Map<string, string>()
    if (work !== undefined && own && head !== undefined && head.exitCode === 0) {
      tip = SHA.test(head.stdout.trim()) ? head.stdout.trim() : undefined
      if (tip !== undefined) tips.set(work.branch, tip)
      // The features' branches and the tasks' own, as they stand: what their builders committed is crew's work too, merged back or not yet.
      const featureBranches: string[] = []
      for (const b of branchesOf(work).slice(1)) {
        const at = await branchTip($, b)
        if (at === undefined) continue
        tips.set(b, at)
        featureBranches.push(b)
      }
      const taskRefs: string[] = featureBranches.map(b => `refs/heads/${b}`)
      for (const t of Object.values(work.tasks ?? {})) if ((await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${t.branch}`])).exitCode === 0) taskRefs.push(`refs/heads/${t.branch}`)
      // With --branches, git takes an --exclude pattern without its refs/heads/.
      const log = await git($, ['log', '--format=%H%x09%s', '-n', '2000', `refs/heads/${work.branch}`, ...taskRefs, '--not', work.base, `--exclude=${work.branch}`, ...featureBranches.map(b => `--exclude=${b}`), `--exclude=${work.branch}-task-*`, '--branches', '--'])
      if (log.exitCode === 0) commits = commitsOf(log.stdout)
      const all = await git($, ['log', '--format=%H', '-n', String(HELD), `refs/heads/${work.branch}`, ...taskRefs, '--not', work.base, '--'])
      if (all.exitCode === 0) held = new Set(all.stdout.split('\n').map((line: string) => line.split('\t')[0]?.trim() ?? '').filter((x: string) => x !== ''))
    }
    await changeBoard($, async board => {
      // Looked at again in the board's turn: another crew may have aligned it to its PRD meanwhile.
      if (board === null || alignedElsewhere(board, path)) return { value: undefined }
      // Read again in the board's turn: a review recorded since the log was read is kept.
      const now = await loadWork($, path)
      let seen = now?.seen ?? {}
      if (now !== undefined) {
        // The log was read from the base then: one moved since (freshen) would take the remote's commits for crew's.
        const same = now.branch === work?.branch && now.base === work?.base
        // A commit crew saw on its branch that the branch holds no longer was amended, rebased or reset away:
        // its work is not there, and it does no task. One on a branch merged and deleted stays seen.
        const was = same ? [...new Set([...(now.onBranch ?? []), ...commits.map(c => c.sha)])].slice(0, HELD) : (now.onBranch ?? [])
        const gone = same && held !== undefined ? new Set(was.filter(sha => !held.has(sha))) : new Set<string>()
        const kept = gone.size === 0 ? seen : Object.fromEntries(Object.entries(seen).filter(([sha]) => !gone.has(sha)))
        const next = recordSeen(kept, same ? commits : [], board)
        const onBranch = was.filter(sha => !gone.has(sha))
        // The tip crew saw becomes the commit its branch must hold from now on.
        const last = same && tip !== undefined ? tip : now.last
        const moved = onBranch.length !== (now.onBranch ?? []).length || onBranch.some((sha, i) => sha !== now.onBranch?.[i])
        if (next !== seen || last !== now.last || moved) await saveWork($, path, { ...now, seen: next, onBranch, ...(last === undefined ? {} : { last }) })
        seen = next
      }
      // An earlier PRD's tasks were built and reviewed under it, on its branch: what crew saw of them there stays (mergedWork).
      const ours = new Set(prdTasksOf(board).map(t => t.id))
      const all = mergedWork(board, [{ seen, reviewed: now?.reviewed ?? {} }, ...(await earlierWork($, path, board))], ours)
      const shas = marksOf(board, all.seen)
      // A task of this PRD built on its own branch whose newest commit crew's branch does not hold yet: crew merges it back once approved.
      const unmerged = new Map<string, string>()
      if (tip !== undefined) {
        for (const id of Object.keys(now?.tasks ?? {}).filter(id => ours.has(id))) {
          const last = shas.get(id)?.[0]
          // Merged into the branch it merges back into: its feature's, or crew's own.
          if (last !== undefined && now !== undefined && (await git($, ['merge-base', '--is-ancestor', last, `refs/heads/${intoOf(now, id)}`])).exitCode === 1) unmerged.set(id, last)
        }
      }
      const marked = withCommits(board, shas)
      const reviewed = withReviews(marked ?? board, reviewsOf(board, all.reviewed, shas))
      // A feature on a branch of its own has its results from the runs there: another feature's commit puts none of them out of date.
      const results = now === undefined ? resultsMarkOf(board, undefined, tip) : perFeature(board, now, resultsMarkOf(board, now.ran, tip), b => resultsMarkOf(board, ranOn(now, b), tips.get(b)))
      const resulted = withResults(reviewed ?? marked ?? board, results)
      // Why the latest run gave a test case no result goes with it, for the person and the question on it.
      const nones = now === undefined ? nonesOf(board, undefined) : perFeature(board, now, nonesOf(board, now.ran), b => nonesOf(board, ranOn(now, b)))
      const tested = withNones(resulted ?? reviewed ?? marked ?? board, nones) ?? resulted
      const decided = withDecisions(tested ?? reviewed ?? marked ?? board, decisionsOf(board, await decidedFor($, path, board)))
      const parted = withUnmerged(decided ?? tested ?? reviewed ?? marked ?? board, unmerged)
      // How the person set each test case to be verified, and its evidence, from crew's own record: after the commits, as QA's goes out of date with them.
      const verified = withVerify(parted ?? decided ?? tested ?? reviewed ?? marked ?? board, await loadVerify($, path))
      const next = verified ?? parted ?? decided ?? tested ?? reviewed ?? marked
      return next === null ? { value: undefined } : { board: next, value: undefined }
    })
  } catch (err) {
    // Refused for the board's size: crew said so itself, and the marks are not on the board.
    if (sizeTold(err)) return false
    if (!(err instanceof BoardRefused)) syslog($, `crew: could not read the commits: ${String(err)}`, { to: 'debug' })
  }
  return true
}

/**
 * The branch a task's work merges back into, made the first time a task of its
 * feature needs it: crew's own for a record from before, a task not on the
 * board, or a feature that stays on the old way; else the feature's (BASE's for
 * a shared task), made from the shared tasks' branch as it stands, or from the
 * PRD's base for the shared tasks themselves and while they have none.
 */
export function intoFor($: any, path: string, task: string): Promise<string | { error: string }> {
  return serial('features', async () => {
    const work = await loadWork($, path)
    if (work === undefined) return { error: 'crew 的分支紀錄不見了。' }
    if (work.features === undefined) return work.branch
    const board = await loadBoard($)
    const feature = board === null ? undefined : featureOf(board, task)
    // One still to move: its work goes on the PRD's branch, with what of it is there, till crew moves it.
    if (feature === undefined || work.split?.pending?.includes(feature) === true) return work.branch
    const kept = work.features[feature]
    if (kept?.legacy !== undefined) return work.branch
    if (kept !== undefined && (await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${kept.branch}`])).exitCode === 0) return kept.branch
    const shared = feature === BASE ? undefined : work.features[BASE]
    const at = shared === undefined || shared.legacy !== undefined ? undefined : await branchTip($, shared.branch)
    const from = at ?? work.base
    // A branch of the name that crew did not make is left alone: crew makes one of its own beside it.
    let branch = kept?.branch ?? featureBranchOf(work.branch, feature)
    if (kept === undefined && (await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).exitCode === 0) branch = `${branch}-${fingerprint(`${path}${feature}${await $.clock.now()}`)}`
    // Made only where it is not there yet: an empty old value says so to git.
    const made = await git($, ['update-ref', `refs/heads/${branch}`, from, ''])
    if (made.exitCode !== 0) return { error: `建立 ${feature === BASE ? '共用基礎' : feature} 的分支 ${branch} 失敗：${cut(squeeze(made.stderr), 200)}` }
    await serial('board', async () => {
      const latest = await loadWork($, path)
      if (latest?.features !== undefined) await saveWork($, path, { ...latest, features: { ...latest.features, [feature]: { branch } } })
    })
    await note($, { kind: 'workdir', branch, base: from, feature })
    // One crew made before and someone deleted: made again from where a new one starts, its earlier run and clash gone with it.
    if (kept !== undefined) toast($, `crew：${feature === BASE ? '共用基礎' : feature} 的分支 ${branch} 不見了，crew 從${from === work.base ? ' PRD 的起點' : '共用基礎'}重新開了一條；原本在上面、還沒合到別處的工作不在新的分支上。`)
    return branch
  })
}

/** A branch's newest commit, or undefined when it is not there. */
export async function branchTip($: any, branch: string): Promise<string | undefined> {
  const r = await git($, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`])
  const sha = String(r.stdout).trim()
  return r.exitCode === 0 && SHA.test(sha) ? sha : undefined
}

/**
 * The shared tasks' work taken into a feature's branch before a task of it is
 * started or merged back, and once a shared task of it merges back: forward
 * when the feature's branch has nothing of its own past it, else by a merge
 * crew makes without a worktree (git merge-tree). The PRD's branch takes it
 * too while a feature stays or waits there, with crew's worktree, which is on
 * it, moved along: only in that worktree's turn (`here`), and while nothing is
 * changed there. One that clashes is left out and kept on the feature (clash;
 * the PRD's, on the split), till it no longer does. Run in crew's worktree's
 * turn, or with no merge under way. Then, into a feature's branch, the work of
 * the features it needs (bringNeeds).
 */
export async function bringBase($: any, path: string, into: string, here = false): Promise<void> {
  await bringShared($, path, into, here)
  await bringNeeds($, path, into)
}

/** The shared tasks' work taken into a branch (bringBase). */
async function bringShared($: any, path: string, into: string, here: boolean): Promise<void> {
  try {
    const work = await loadWork($, path)
    const shared = work?.features?.[BASE]
    if (work === undefined || shared === undefined || shared.legacy !== undefined || into === shared.branch) return
    const feature = featureOn(work, into)
    const prd = into === work.branch
    // The PRD's branch moves crew's worktree with it: only in that worktree's turn, so no test run or merge there is under way.
    if (feature === BASE || (feature === undefined && !(prd && here && legacyIn(work)))) return
    if (prd) {
      // crew's worktree is on the PRD's branch: moved with it only as it is, nothing changed there, so nothing of anyone's goes.
      const status = await gitIn($, work.dir, ['status', '--porcelain'])
      const on = await gitIn($, work.dir, ['symbolic-ref', '--quiet', 'HEAD'])
      if (status.exitCode !== 0 || (await changesIn($, work.dir, status.stdout)).length > 0 || String(on.stdout).trim() !== `refs/heads/${work.branch}`) return
    }
    const [from, to] = [await branchTip($, shared.branch), await branchTip($, into)]
    if (from === undefined || to === undefined) return
    // All of it there already: what kept it out before is past.
    if ((await git($, ['merge-base', '--is-ancestor', from, `refs/heads/${into}`])).exitCode === 0) return clashed($, path, feature, undefined)
    // The shared tasks whose merges come in now: those merged untested are marked here too (none, when it cannot be told).
    const comes = await git($, ['log', '--format=%H%x09%s', '-n', '2000', `refs/heads/${shared.branch}`, '--not', to, '--'])
    const brought = comes.exitCode === 0 ? mergedTasksIn(String(comes.stdout)) : []
    let next = from
    if ((await git($, ['merge-base', '--is-ancestor', to, `refs/heads/${shared.branch}`])).exitCode !== 0) {
      const tree = await git($, ['merge-tree', '--write-tree', to, from])
      const t = String(tree.stdout).split('\n')[0]?.trim() ?? ''
      if (tree.exitCode !== 0 || !SHA.test(t)) return clashed($, path, feature, `${shared.branch} 和 ${into} 有衝突，crew 沒有把共用基礎合進 ${feature === undefined ? '這條分支' : `${feature} 的分支`}`)
      // Nothing of it missing there (the PRD's branch, whose shared work crew moved to their branch as it was): no merge to make.
      const now = await git($, ['rev-parse', '--verify', '--quiet', `${to}^{tree}`])
      if (now.exitCode === 0 && String(now.stdout).trim() === t) return clashed($, path, feature, undefined)
      const made = await git($, ['commit-tree', t, '-p', to, '-p', from, '-m', BASE_IN])
      const sha = String(made.stdout).trim()
      if (made.exitCode !== 0 || !SHA.test(sha)) return clashed($, path, feature, `git commit-tree 沒有成功：${cut(squeeze(made.stderr), 160)}`)
      next = sha
    }
    if (prd) {
      // crew's worktree, on the branch, forward with it: a file there in the way (one a prep left) stops it, nothing changed.
      const ahead = await gitIn($, work.dir, ['merge', '--ff-only', '--quiet', next])
      if (ahead.exitCode !== 0) return clashed($, path, feature, `crew 的工作目錄 ${work.dir} 裡有檔案擋住，crew 沒有把共用基礎合進這條分支（${cut(squeeze(ahead.stderr), 160)}）`)
      // Moved only from where it was: a merge into it meanwhile wins, and the shared work comes in next time.
    } else if ((await git($, ['update-ref', `refs/heads/${into}`, next, to])).exitCode !== 0) return
    await clashed($, path, feature, undefined)
    // The shared tasks merged untested come with their work: a test on this branch one of them may have broken names them.
    await serial('board', async () => {
      const latest = await loadWork($, path)
      const mine = latest === undefined ? undefined : ranOn(latest, into)
      if (latest === undefined || mine === undefined || brought.length === 0) return
      const marked = withBaseUntested(mine, ranOn(latest, shared.branch), brought)
      if (marked !== mine) await saveWork($, path, withRanOn(latest, into, marked))
    })
    await note($, { kind: 'merge', into, from: shared.branch, commit: next })
  } catch (err) {
    syslog($, `crew: could not take the shared tasks into ${into}: ${redact(String(err))}`, { to: 'debug' })
  }
}

/** The needed work crew could not take into a branch, said once for each version of it (again after a reload). */
const needClashes = new Set<string>()

/**
 * The work of the features a feature needs (needs.ts) taken into its branch,
 * so what its tasks build on, and what its tests and QA check, holds it: each
 * one's branch as it stands, by a merge crew makes without a worktree
 * (`crew: 帶進 <feature>`). A merge even where the branch could just go
 * forward: the feature's own merges stay on its branch's first line, as ship.ts
 * reads them. One that clashes is left out, said once, till it no longer does.
 * Not into the PRD's own branch, the shared tasks' or a feature on the old way;
 * a needed feature with no branch of its own yet, or on the old way, has none
 * to take.
 */
async function bringNeeds($: any, path: string, into: string): Promise<void> {
  try {
    const work = await loadWork($, path)
    const feature = work === undefined ? undefined : featureOn(work, into)
    if (work?.features === undefined || feature === undefined || feature === BASE || work.features[feature]?.legacy !== undefined) return
    const board = await loadBoard($)
    if (board === null) return
    for (const need of allNeedsOf(board, feature)) {
      const kept = work.features[need]
      if (kept === undefined || kept.legacy !== undefined) continue
      const [from, to] = [await branchTip($, kept.branch), await branchTip($, into)]
      if (from === undefined || to === undefined) continue
      // All of it there already, by its commits or by its changes (it took in only what this one has, the shared tasks'):
      // no merge. One that took in nothing would hold the feature at going live as work of that one not live (ship.ts).
      const t = await mergedTree($, to, from)
      if (t === undefined) continue
      if (t === 'clash') {
        const key = `${into} ${from}`
        if (!needClashes.has(key)) {
          needClashes.add(key)
          toast($, `crew：${need} 的分支 ${kept.branch} 和 ${feature} 的分支 ${into} 有衝突，crew 沒有把 ${need} 的程式合進 ${feature}（${feature} 用到 ${need}）：${feature} 用到 ${need} 的測試可能因此沒過。`)
        }
        continue
      }
      const made = await git($, ['commit-tree', t, '-p', to, '-p', from, '-m', NEED_IN(need)])
      const sha = String(made.stdout).trim()
      if (made.exitCode !== 0 || !SHA.test(sha)) continue
      // Moved only from where it was: a merge into it meanwhile wins, and the needed work comes in next time.
      if ((await git($, ['update-ref', `refs/heads/${into}`, sha, to])).exitCode !== 0) return
      await note($, { kind: 'merge', into, from: kept.branch, commit: sha, need })
    }
  } catch (err) {
    syslog($, `crew: could not take the needed features into ${into}: ${redact(String(err))}`, { to: 'debug' })
  }
}

/**
 * The tree of `from` merged into `to` (git merge-tree, no worktree), when the
 * merge changes `to`: none when `to` holds all of it already, by its commits or
 * by its changes; 'clash' when the two clash.
 */
async function mergedTree($: any, to: string, from: string): Promise<string | 'clash' | undefined> {
  if ((await git($, ['merge-base', '--is-ancestor', from, to])).exitCode === 0) return undefined
  const tree = await git($, ['merge-tree', '--write-tree', '--no-messages', to, from])
  const t = String(tree.stdout).split('\n')[0]?.trim() ?? ''
  if (tree.exitCode !== 0 || !SHA.test(t)) return 'clash'
  const now = await git($, ['rev-parse', '--verify', '--quiet', `${to}^{tree}`])
  return now.exitCode === 0 && String(now.stdout).trim() === t ? undefined : t
}

/**
 * Whether a task about to get a worktree of its own waits for the merges under
 * way (register.tsx mergeHolds): crew takes the work of the features its
 * feature needs into that feature's branch only with no merge under way
 * (bringBase), and the task's branch is made from it, so made now it would
 * lack that work. Not one with a branch already, nor one whose feature takes in
 * nothing (no need, or all of it there, or a clash crew leaves out anyway).
 */
export async function needsOwed($: any, task: string | undefined): Promise<boolean> {
  if (merges.busy === 0 || task === undefined) return false
  try {
    const l = await read($, live)
    if (l.prdPath === null) return false
    const work = await loadWork($, relativeOf(l.prdPath))
    const board = await loadBoard($)
    if (work?.features === undefined || board === null) return false
    const kept = work.tasks?.[task]
    if (kept !== undefined && (await branchTip($, kept.branch)) !== undefined) return false
    // As intoFor places it: the PRD's own branch (crew's, or a feature still to move or on the old way) takes no needs in.
    const feature = featureOf(board, task)
    if (feature === undefined || feature === BASE || work.split?.pending?.includes(feature) === true || work.features[feature]?.legacy !== undefined) return false
    const own = work.features[feature]
    const to = own === undefined ? undefined : await branchTip($, own.branch)
    for (const need of allNeedsOf(board, feature)) {
      const theirs = work.features[need]
      const from = theirs === undefined || theirs.legacy !== undefined ? undefined : await branchTip($, theirs.branch)
      if (from === undefined) continue
      // Its branch not made yet: made now from the shared tasks' branch or the PRD's base, it would hold none of it.
      if (to === undefined) return true
      const t = await mergedTree($, to, from)
      if (t !== undefined && t !== 'clash') return true
    }
  } catch (err) {
    syslog($, `crew: could not tell whether ${task} waits for the merges: ${redact(String(err))}`, { to: 'debug' })
  }
  return false
}

/** Why the shared tasks are not in a feature's branch, kept on it (on the split for the PRD's own, `feature` none); undefined clears it. */
async function clashed($: any, path: string, feature: string | undefined, why: string | undefined): Promise<void> {
  await serial('board', async () => {
    const latest = await loadWork($, path)
    if (feature === undefined) {
      if (latest?.split === undefined || latest.split.clash === why) return
      const { clash: _c, ...split } = latest.split
      await saveWork($, path, { ...latest, split: { ...split, ...(why === undefined ? {} : { clash: why }) } })
      return
    }
    const f = latest?.features?.[feature]
    if (latest === undefined || f === undefined || f.clash === why) return
    const { clash: _c, ...rest } = f
    await saveWork($, path, { ...latest, features: { ...latest.features, [feature]: { ...rest, ...(why === undefined ? {} : { clash: why }) } } })
  })
}
