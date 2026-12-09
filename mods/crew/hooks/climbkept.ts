/**
 * A climb past the routing table that crew asks the person about first (a
 * task sent back twice, a review that ended with no verdict): what it climbs
 * from, and the person's answer kept for the piece of work.
 *
 * The climb is measured from the work's own cell of the table, not from what
 * its lane ran last: a full-stack slot takes other tasks between two tries of
 * one (each task's first try on Cursor, a harder task's fix on a stronger
 * model), so the lane's last model says nothing of this task.
 *
 * The answer stands for the piece of work: every message that follows on it
 * carries the same climb (a reminder to commit, an answer sent back, the next
 * send-back), and asking again each time would stop the lane for a question
 * the person already answered. Kept in this Claude Code's state, the newest
 * CLIMBS_KEPT: a restart of Claude Code, or the record emptied, asks once
 * more. Work no item names is asked about each time.
 */
import { atom, read, update } from 'claude-code'
import type { CrewHeldWork } from '../types'
import { emptyLive } from './live'
import { redact } from './memory'
import { autoPick, type EnginePick, type Floors, type Job, type Tuning } from './router'
import type { Tier } from './model'
import { files, relativeOf } from './register'
import { syslog } from './syslog'

/** The person's answer on a climb: 升級, or 照舊. */
export type ClimbAnswer = 'up' | 'keep'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made): the PRD the work is of. */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** The answers, by piece of work (climbKey), oldest first. */
const climbs = atom({ plugin: 'crew', key: 'climbs' } as const, {} as Record<string, ClimbAnswer>)

/** How many answers crew keeps: the newest. */
export const CLIMBS_KEPT = 200

/** A piece of work a climb is asked about: the PRD's task and the role's job on it, building it or reviewing it. */
export const climbKey = (prd: string, role: string, item: string, review: boolean): string => `${prd}#${role}:${item}:${review ? 'review' : 'build'}`

/** The answers with one more, the newest last: an answer given again moves to the end, and the oldest past CLIMBS_KEPT go. */
export const withClimb = (was: Readonly<Record<string, ClimbAnswer>>, key: string, answer: ClimbAnswer): Record<string, ClimbAnswer> =>
  Object.fromEntries([...Object.entries(was).filter(([k]) => k !== key), [key, answer] as const].slice(-CLIMBS_KEPT))

/**
 * The routing table's own cell for a piece of work, on the engine its climb
 * runs on: where the climb is measured from, and what 照舊 keeps the work on.
 * A role whose own engine is not that one (set on Codex with the module off:
 * the climb is on Claude) is placed there as engineFor placed its climb.
 */
export const tableCell = (job: Job, tier: Tier, floors: Floors, tuning: Tuning | undefined, engine: 'claude' | 'codex' | 'cursor' | 'agy' | undefined, on: 'claude' | 'codex'): EnginePick => {
  const own = autoPick(job, tier, floors, tuning, engine === undefined ? {} : { engine })
  return own.engine === on ? own : autoPick(job, tier, floors, { engine: on })
}

/** The key of a piece of work in the PRD under way, the PRD by its full path (this Claude Code's state outlives a move to another repo); none for work no item names, or with no PRD. */
async function keyOf($: any, role: string, item: string | undefined, review: boolean): Promise<string | undefined> {
  if (item === undefined) return undefined
  const prd = (await read($, live)).prdPath
  return prd === null ? undefined : climbKey(`${files.root}/${relativeOf(prd)}`, role, item, review)
}

/** The person's answer on this piece of work's climb, when they gave one; none (and crew asks) when the record cannot be read. */
export async function climbAnswered($: any, role: string, item: string | undefined, review: boolean): Promise<ClimbAnswer | undefined> {
  try {
    const key = await keyOf($, role, item, review)
    return key === undefined ? undefined : (await read($, climbs))[key]
  } catch (err) {
    syslog($, `crew: could not read the answer on the climb of ${item ?? ''}: ${redact(String(err))}`, { to: 'debug' })
    return undefined
  }
}

/**
 * Keeps the person's answer on the climb of the work a question held; one
 * that cannot be kept is asked for again. Only a climb past the table is
 * kept: a question an older crew left (it asked before the table's own
 * steps too) says nothing of the climb past it.
 */
export async function keepClimb($: any, role: string, work: CrewHeldWork | undefined, yes: boolean): Promise<void> {
  const route = work?.route as { beyond?: boolean; review?: boolean } | undefined
  if (route?.beyond !== true) return
  try {
    const key = await keyOf($, role, work?.item, route.review === true)
    if (key !== undefined) await update($, climbs, was => withClimb(was, key, yes ? 'up' : 'keep'))
  } catch (err) {
    syslog($, `crew: could not keep the answer on the climb of ${work?.item ?? ''}: ${redact(String(err))}`, { to: 'debug' })
  }
}

/**
 * Forgets the answers on the climbs of this repo's work: a board begun anew
 * numbers its tasks from TASK-001 again (freshBoard), and an answer on the old
 * board's TASK-003 says nothing of the new one's. Another repo's stay.
 */
export async function forgetClimbs($: any): Promise<void> {
  if (files.root === '') return
  try {
    const mine = `${files.root}/`
    await update($, climbs, was => (Object.keys(was).some(k => k.startsWith(mine)) ? Object.fromEntries(Object.entries(was).filter(([k]) => !k.startsWith(mine))) : was))
  } catch (err) {
    syslog($, `crew: could not clear the answers on climbs: ${redact(String(err))}`, { to: 'debug' })
  }
}
