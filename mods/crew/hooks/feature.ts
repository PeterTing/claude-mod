/**
 * Each feature of a PRD on its own branch: its tasks merge into it, QA checks
 * it and the person accepts it there, without waiting for the PRD's other
 * features. Shared tasks (station base) go on a branch of their own, which a
 * feature takes in once it needs them. A feature that cannot move stays on
 * the PRD's branch, the old way, and says why. Pure.
 */

import type { Tracker } from './board'
import { approvedNow, prdTasksOf, tasksOf, tipOf, unmergedNow } from './board'
import type { Ran } from './git'
import { ranOf, SUBJECT } from './git'

/** The feature crew keeps the shared tasks (station base) under. */
export const BASE = 'base'

/** A feature id as part of a branch name: `PRD-001` → `prd-001`. */
const partOf = (feature: string): string => {
  const plain = feature
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return plain === '' ? 'feature' : plain
}

/**
 * The branch a feature's tasks merge into, beside the PRD's (`crew/<slug>`):
 * `crew/<slug>-<feature>`, and `crew/<slug>-base` for the shared tasks. Not a
 * ref under the PRD's branch, which git cannot keep beside it.
 */
export const featureBranchOf = (prdBranch: string, feature: string): string => `${prdBranch}-${feature === BASE ? 'base' : partOf(feature)}`

/** Which feature a task's work goes on: its feature's id, BASE for a shared task, none for a task not on the board. */
export function featureOf(board: Tracker, taskId: string): string | undefined {
  for (const item of board.prd_items) for (const t of tasksOf(item)) if (t.id === taskId) return t.crew_station === 'base' ? BASE : item.id
  return undefined
}

/**
 * A feature's branch as crew keeps it: the branch; why it stays on the PRD's
 * branch when it does; the latest run of the tests on it, which the next merge
 * into it is compared with; and why the shared tasks could not be taken in.
 */
export type FeatureWork = { branch: string; legacy?: string; ran?: Ran; clash?: string }

/** A feature id crew keeps a branch for: BASE, or one the board gives (`PRD-001`, `F-7`). */
const FEATURE_KEY = /^(base|[A-Za-z][A-Za-z0-9-]{0,39})$/

/** A branch of crew's: `crew/` and lower-case words. */
const CREW_BRANCH = /^crew\/[a-z0-9-]+$/

/** The features' branches crew kept for a PRD on `prdBranch`, as read back: each a branch beside the PRD's. undefined for a record from before. */
export const readFeatures = (v: unknown, prdBranch: string): Record<string, FeatureWork> | undefined => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const out: Record<string, FeatureWork> = {}
  for (const [id, x] of Object.entries(v as Record<string, Partial<FeatureWork>>).slice(0, 200)) {
    if (!FEATURE_KEY.test(id) || typeof x !== 'object' || x === null) continue
    const { branch } = x
    if (typeof branch !== 'string' || !CREW_BRANCH.test(branch) || !branch.startsWith(`${prdBranch}-`) || branch.startsWith(`${prdBranch}-task-`)) continue
    const ran = ranOf(x.ran)
    out[id] = { branch, ...(typeof x.legacy === 'string' ? { legacy: x.legacy.slice(0, 600) } : {}), ...(ran === undefined ? {} : { ran }), ...(typeof x.clash === 'string' ? { clash: x.clash.slice(0, 600) } : {}) }
  }
  return out
}

/** Whether a new PRD's features each get a branch of their own: CREW_SPLIT=off keeps every feature on the PRD's branch, the old way. */
export async function splitOn($: any): Promise<boolean> {
  return String((await $.env.get('CREW_SPLIT')) ?? '') !== 'off'
}

/** The branch a task merges back into: the one kept with it, or the PRD's for one made the old way. */
export const intoOf = (work: { branch: string; tasks?: Record<string, { into?: string }> }, task: string): string => work.tasks?.[task]?.into ?? work.branch

/** The feature whose branch this is: none for the PRD's own. */
export const featureOn = (work: { branch: string; features?: Record<string, FeatureWork> }, branch: string): string | undefined =>
  branch === work.branch ? undefined : Object.entries(work.features ?? {}).find(([, f]) => f.branch === branch)?.[0]

/** The latest run of the tests on a branch of crew's: the PRD's own, or a feature's. */
export const ranOn = (work: { branch: string; ran?: Ran; features?: Record<string, FeatureWork> }, branch: string): Ran | undefined => {
  const f = featureOn(work, branch)
  return f === undefined ? work.ran : work.features?.[f]?.ran
}

/**
 * crew's latest run of the tests on any of a PRD's branches: the PRD's own,
 * or a feature's (each feature on a branch of its own keeps its run there,
 * not on the PRD's). The newest by when it ran; the PRD's own on a tie. Pure.
 */
export const latestRan = (work: { ran?: Ran; features?: Record<string, FeatureWork> } | undefined): Ran | undefined =>
  work === undefined ? undefined : [work.ran, ...Object.values(work.features ?? {}).map(f => f.ran)].reduce<Ran | undefined>((a, r) => (r !== undefined && (a === undefined || r.at > a.at) ? r : a), undefined)

/** The record with the latest run on a branch of crew's: the PRD's own, or a feature's. Pure. */
export const withRanOn = <W extends { branch: string; ran?: Ran; features?: Record<string, FeatureWork> }>(work: W, branch: string, ran: Ran): W => {
  const f = featureOn(work, branch)
  if (f === undefined) return { ...work, ran }
  const was = work.features?.[f]
  return was === undefined ? work : { ...work, features: { ...work.features, [f]: { ...was, ran } } }
}

/** The branches of crew's a PRD's work is on: the PRD's own, then each feature's that is not on the old way. */
export const branchesOf = (work: { branch: string; features?: Record<string, FeatureWork> }): string[] => [
  work.branch,
  ...Object.values(work.features ?? {})
    .filter(f => f.legacy === undefined)
    .map(f => f.branch),
]

/**
 * Where a feature's work is now: its own branch; the PRD's when it stays on
 * the old way or waits to move; for one with no branch of its own yet (none of
 * its tasks' own work begun, or all of its tasks shared ones), the shared
 * tasks' branch, which its own is made from.
 */
export const branchFor = (work: { branch: string; features?: Record<string, FeatureWork>; split?: { pending?: readonly string[] } }, feature: string | undefined): string => {
  if (feature === undefined || work.features === undefined) return work.branch
  const own = work.features[feature]
  if (own !== undefined) return own.legacy === undefined ? own.branch : work.branch
  const shared = work.features[BASE]
  return shared === undefined || shared.legacy !== undefined || work.split?.pending?.includes(feature) === true ? work.branch : shared.branch
}

/** One commit on the PRD's branch, oldest first, as `git log --first-parent --reverse --format=%H%x09%P%x09%s` gives it. */
export type MainCommit = { sha: string; parents: string[]; subject: string }

/** The PRD branch's commits since its base, oldest first, from that log. */
export const mainlineOf = (log: string): MainCommit[] =>
  log.split('\n').flatMap(line => {
    const [sha = '', parents = '', ...rest] = line.split('\t')
    if (!/^[0-9a-f]{7,64}$/.test(sha)) return []
    return [{ sha, parents: parents.split(' ').filter(p => p !== ''), subject: rest.join('\t').trim() }]
  })

/** A commit to move onto a feature's branch: a merge of crew's is taken against its first parent. */
export type Move = { sha: string; merge: boolean }

/**
 * How the PRD's branch splits into features' branches: each feature's commits
 * to move, oldest first; the features that stay on the old way, with why; and,
 * when none can move, why. crew's merges back (`crew: 合回 TASK-n`) and the
 * full-stack's own commits (their subject starts with task ids) belong to their
 * tasks' features; a commit for tasks of two features keeps both on the old
 * way; anything else on the branch (a commit of the person's, one for no task
 * on the board) keeps the whole PRD on it.
 */
export type SplitPlan = { moves: Record<string, Move[]>; legacy: Record<string, string>; whole?: string }

/** The subject of crew's merge of a task's branch back into its feature's branch (or the PRD's). */
export const MERGE_BACK = /^crew: 合回 (TASK-\d{3,})$/

/** The subject of crew's merge of the shared tasks' branch into another of its branches (bringBase). */
export const BASE_IN = 'crew: 帶進共用基礎'

/** The subject of crew's merge of a feature's branch into the branch of a feature that needs it (needs.ts, bringBase). */
export const NEED_IN = (feature: string): string => `crew: 帶進 ${feature}`

/** crew's merge of a needed feature's branch (NEED_IN), with the feature it took in. */
export const NEED_IN_OF = /^crew: 帶進 ([A-Za-z][A-Za-z0-9-]{0,39})$/

/** The split of a PRD's branch into its features' branches, from its commits since its base, oldest first. */
export function planSplit(mainline: readonly MainCommit[], board: Tracker): SplitPlan {
  const moves: Record<string, Move[]> = {}
  const legacy: Record<string, string> = {}
  const short = (sha: string): string => sha.slice(0, 7)
  for (const c of mainline) {
    const merge = c.parents.length > 1
    // The shared tasks' work, taken in from their branch: each feature's branch is made from that branch, so it has it already.
    if (merge && c.subject === BASE_IN) continue
    const back = MERGE_BACK.exec(c.subject)
    const own = merge ? null : SUBJECT.exec(c.subject)
    const ids = back !== null ? [back[1] ?? ''] : own !== null ? [...new Set((own[1] ?? '').split(/\s*[,，、]\s*/))] : []
    if (ids.length === 0) return { moves: {}, legacy: {}, whole: `crew 的分支上有一個不屬於任何任務的 commit（${short(c.sha)}「${c.subject.slice(0, 80)}」）` }
    const features = ids.map(id => featureOf(board, id))
    if (features.some(f => f === undefined)) return { moves: {}, legacy: {}, whole: `crew 的分支上有一個 commit 做的任務不在看板上（${short(c.sha)}，${ids.join('、')}）` }
    const of = [...new Set(features as string[])]
    // The shared tasks' work, in a commit with a feature's: every feature's branch is made from theirs, so none can move without it.
    if (of.length > 1 && of.includes(BASE)) return { moves: {}, legacy: {}, whole: `一個 commit（${short(c.sha)}）同時做了共用基礎（station base）和 ${of.filter(f => f !== BASE).join('、')} 的任務，分不開` }
    if (of.length > 1) {
      for (const f of of) legacy[f] ??= `一個 commit（${short(c.sha)}）同時做了 ${of.join('、')} 的任務，分不開`
      continue
    }
    const f = of[0] as string
    moves[f] = [...(moves[f] ?? []), { sha: c.sha, merge }]
  }
  for (const f of Object.keys(legacy)) delete moves[f]
  return { moves, legacy }
}

/**
 * Marks per test case (results, or why none) with each feature's own from the
 * runs on its branch: a feature on a branch of its own takes them from there,
 * and only for its own test cases; the others keep those of the PRD's branch.
 */
export const perFeature = <T>(board: Tracker, work: { branch: string; features?: Record<string, FeatureWork> }, whole: ReadonlyMap<string, T>, of: (branch: string) => ReadonlyMap<string, T>): Map<string, T> => {
  const out = new Map(whole)
  if (work.features === undefined) return out
  for (const item of board.prd_items) {
    const branch = branchFor(work, item.id)
    if (branch === work.branch) continue
    const own = of(branch)
    for (const tc of item.test_cases) {
      const r = own.get(tc.id)
      if (r === undefined) out.delete(tc.id)
      else out.set(tc.id, r)
    }
  }
  return out
}

/**
 * The branches the PRD's own test run covers, each feature's test cases on the
 * branch it is on (branchFor): each feature's own, the shared tasks' for one
 * with none of its own yet, and the PRD's while a feature stays or waits there.
 * None besides the PRD's for a record from before.
 */
export const testedBranchesOf = (board: Tracker, work: { branch: string; features?: Record<string, FeatureWork>; split?: { pending?: readonly string[] } }): string[] => {
  if (work.features === undefined) return []
  const own = [...new Set(board.prd_items.map(i => branchFor(work, i.id)))].filter(b => b !== work.branch)
  return own.length === 0 ? [] : [...own, ...(legacyIn(work) ? [work.branch] : [])]
}

/** Whether a feature of the PRD is on the PRD's branch still: one that stays there, the old way, or one to move once nothing of it is under way. */
export const legacyIn = (work: { features?: Record<string, FeatureWork>; split?: { pending?: readonly string[] } }): boolean =>
  Object.values(work.features ?? {}).some(f => f.legacy !== undefined) || (work.split?.pending ?? []).length > 0

/**
 * The tasks of a PRD under way, each with the feature it goes on (BASE for a
 * shared one): begun (a commit, or a job crew keeps for it) and not done (its
 * newest commit approved and merged). What crew moves to a branch per feature
 * waits for these.
 */
export const underWay = (board: Tracker, jobs: Readonly<Record<string, unknown>>): Map<string, string> => {
  const out = new Map<string, string>()
  for (const t of prdTasksOf(board)) {
    if (approvedNow(t) && !unmergedNow(t)) continue
    if (tipOf(t) === undefined && jobs[t.id] === undefined) continue
    const f = featureOf(board, t.id)
    if (f !== undefined) out.set(t.id, f)
  }
  return out
}

/**
 * Where a feature handed to the person is, as its card says it: on a branch of
 * its own, or on the PRD's with the others and why (it shares commits with
 * another, its tests did worse alone, its tasks are still under way, or the
 * whole PRD stays there); and why the shared tasks' work is not in its branch,
 * when it is not. None for a PRD on its branch alone, as before.
 */
export type BranchCard = { name: string; own: boolean; why?: string; clash?: string }
export const branchCard = (work: { branch: string; features?: Record<string, FeatureWork>; split?: { whole?: string; pending?: readonly string[]; clash?: string } } | undefined, feature: string): BranchCard | undefined => {
  if (work === undefined) return undefined
  if (work.split?.whole !== undefined) return { name: work.branch, own: false, why: work.split.whole }
  if (work.features === undefined) return undefined
  const clash = work.split?.clash === undefined ? {} : { clash: work.split.clash }
  if (work.split?.pending?.includes(feature) === true) return { name: work.branch, own: false, why: 'crew 還沒把它搬到自己的分支（等它的任務做完、任務的工作目錄收掉，或 crew 開著的 app 關掉），搬好之前它的工作照舊在這條分支上', ...clash }
  const f = work.features[feature]
  // None of its own yet: all of its tasks shared ones, it is on theirs.
  if (f === undefined) return branchFor(work, feature) === work.branch ? undefined : { name: branchFor(work, feature), own: true }
  if (f.legacy !== undefined) return { name: work.branch, own: false, why: f.legacy, ...clash }
  return { name: f.branch, own: true, ...(f.clash === undefined ? {} : { clash: f.clash }) }
}
