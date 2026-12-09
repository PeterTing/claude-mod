import type { PrdItem, Tracker } from './board'
import { tasksOf, tipOf as taskTip } from './board'
import { earlierPaths } from './prd'
import { files, gitIn, relativeOf } from './register'
import type { Shipped } from './ship'
import { liveSha, loadShipped, wentLive } from './ship'
import { remoteMainOf, remoteOf, tipOf } from './staging'
import { SHA } from './workgit'

/**
 * Whether a feature on the board is live, one rule for every use of it: the
 * board's archive moves the big fields of the steady ones out, and the clean-up
 * of an earlier PRD's work folders goes by all of its features being live.
 *
 * A feature that went live through crew has a record of it (ship.ts): live as
 * that record says, never live once rolled back. One with no record (done
 * before features went live one by one), or whose record crew never took live
 * (held, ready): live when every task of it has a commit and each commit's
 * work is on the remote's mainline as last fetched. Nothing here fetches, and
 * nothing here writes.
 *
 * This module loads amid register's and ship's import cycle: its top level
 * holds only constants, a Map and function declarations.
 */

/**
 * How a feature is live: `shipped`, by crew's record of it going live;
 * `onMain`, by its tasks' commits on the mainline. `steady`, live and not on
 * its way live again (a shipped one whose record stands at merged, or one with
 * no record at all). `shas`, the commits it is live at: the version shipped,
 * or the tasks' commits.
 */
export type LiveHow = { how: 'shipped' | 'onMain'; steady: boolean; shas: string[] }

/** What crew found of a set of commits on the mainline, by the commits and the mainline's: git is asked again only once either moved. */
const seen = new Map<string, boolean>()

/** Past this many, what was found is forgotten all at once (a long session over many mainline moves). */
const SEEN_MAX = 2_000

/** The PRDs whose records say what is live: the one under way, the board's, and the earlier ones the board keeps, each by its path in the repo, once. */
export function prdsOf(board: Tracker, current: string | null): string[] {
  const kept = (board as { crew_prd?: { path?: unknown } }).crew_prd?.path
  const all = [current, typeof kept === 'string' ? kept : null, ...earlierPaths(board)]
  const out: string[] = []
  for (const p of all) {
    if (typeof p !== 'string' || p.trim() === '') continue
    const rel = relativeOf(p)
    if (rel !== '' && !out.includes(rel)) out.push(rel)
  }
  return out
}

/** The remote's mainline as fetched last (remoteOf, remoteMainOf): its ref and commit. None when there is no remote, no mainline, or no commit of it here. */
export async function mainlineOf($: any): Promise<{ ref: string; sha: string } | undefined> {
  try {
    const remote = await remoteOf($)
    if (remote === undefined) return undefined
    const ref = await remoteMainOf($, remote)
    if (ref === undefined) return undefined
    const sha = await tipOf($, ref)
    return sha === undefined ? undefined : { ref, sha }
  } catch {
    return undefined
  }
}

/**
 * What git says of a commit's work on the mainline: true when the commit is in
 * its history, or merging it changes nothing (squashed or rebased in, and that
 * part not changed since); false when it is not; none when git cannot say (a
 * commit this machine lacks, git failing). Only a commit id is asked of git:
 * the board, edited by hand, may hold any text there.
 */
async function mainlineSays($: any, sha: string, main: { ref: string; sha: string }): Promise<boolean | undefined> {
  if (!SHA.test(sha) || !SHA.test(main.sha)) return undefined
  try {
    const anc = await gitIn($, files.root, ['merge-base', '--is-ancestor', sha, main.sha])
    if (anc.exitCode === 0) return true
    if (anc.exitCode !== 1) return undefined
    const tree = await gitIn($, files.root, ['merge-tree', '--write-tree', '--no-messages', main.ref, sha])
    const t = tree.stdout.split('\n')[0]?.trim() ?? ''
    // Exit 1 is a clash: the mainline changed that part since, so its work is not there as it was.
    if (tree.exitCode === 1) return false
    if (tree.exitCode !== 0 || !SHA.test(t)) return undefined
    const now = await gitIn($, files.root, ['rev-parse', '--verify', '--quiet', `${main.ref}^{tree}`])
    if (now.exitCode !== 0 || !SHA.test(now.stdout.trim())) return undefined
    return now.stdout.trim() === t
  } catch {
    return undefined
  }
}

/** Whether a commit's work is on the mainline: in its history, or merging it there writes the mainline's own tree. False too when git cannot say. */
export async function onMainline($: any, sha: string, main: { ref: string; sha: string }): Promise<boolean> {
  return (await mainlineSays($, sha, main)) === true
}

/**
 * Whether every one of a feature's task commits is on the mainline, the first
 * one not ending the look. A definite answer is kept for the same commits on
 * the same mainline; one git could not give is asked again next time.
 */
async function allOnMainline($: any, shas: readonly string[], main: { ref: string; sha: string }): Promise<boolean> {
  const key = `${files.root}\n${main.ref}\n${main.sha}\n${shas.join(',')}`
  const known = seen.get(key)
  if (known !== undefined) return known
  let all: boolean | undefined = true
  for (const sha of shas) {
    const says = await mainlineSays($, sha, main)
    if (says !== true) {
      all = says
      break
    }
  }
  if (all === undefined) return false
  if (seen.size >= SEEN_MAX) seen.clear()
  seen.set(key, all)
  return all
}

/**
 * Whether a feature is done and its work on the mainline `main` as liveFeatures reads one with no record: every task of
 * it has a commit, and each commit's work is on the mainline (allOnMainline). False when a task has none, or none is left.
 */
export async function doneOnMainline($: any, item: PrdItem, main: { ref: string; sha: string }): Promise<boolean> {
  const tasks = tasksOf(item).filter(t => t.crew_dropped === undefined)
  const shas = tasks.map(taskTip)
  if (tasks.length === 0 || shas.some(s => s === undefined)) return false
  return allOnMainline($, shas as string[], main)
}

/**
 * Which features on the board are live (only those in `ids`, when given),
 * none dropped. `unsure`, the features with no record of going live whose
 * every task has a commit, but crew could not confirm each commit's work is on
 * the remote's mainline (there is none here, or a squash merge was changed in
 * the same lines since): the board's archive names how many it left so.
 */
export async function liveFeatures($: any, board: Tracker, prds: readonly string[], ids?: ReadonlySet<string>): Promise<{ live: Map<string, LiveHow>; unsure: string[] }> {
  const live = new Map<string, LiveHow>()
  const unsure: string[] = []
  const records: Record<string, Shipped>[] = []
  for (const p of prds) records.push(await loadShipped($, p))
  let main: { ref: string; sha: string } | undefined | null = null
  for (const item of board.prd_items) {
    if (item.crew_dropped !== undefined || (ids !== undefined && !ids.has(item.id))) continue
    const rec = records.map(r => r[item.id]).find(r => r !== undefined)
    if (rec !== undefined) {
      if (wentLive(rec)) {
        const sha = liveSha(rec)
        live.set(item.id, { how: 'shipped', steady: rec.state === 'merged', shas: sha === undefined ? [] : [sha] })
        continue
      }
      // Rolled back: the revert and the work are both in the mainline's history, so git would read it as live.
      if (rec.down === true || rec.back?.state === 'merged') continue
    }
    const tasks = tasksOf(item).filter(t => t.crew_dropped === undefined)
    const shas = tasks.map(taskTip)
    // No task, or a task with no commit: not done, so not live, and nothing crew failed to confirm.
    if (tasks.length === 0 || shas.some(s => s === undefined)) continue
    const tips = shas as string[]
    if (main === null) main = await mainlineOf($)
    if (main !== undefined && (await allOnMainline($, tips, main))) {
      live.set(item.id, { how: 'onMain', steady: rec === undefined, shas: tips })
      continue
    }
    // A record crew never took live is not one "with no record of going live".
    if (rec === undefined) unsure.push(item.id)
  }
  return { live, unsure }
}
