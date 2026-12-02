/**
 * What a feature of the PRD needs of the PRD's other features: the PM's word
 * (it ships after them, set_feature ships_after) and the tech lead's (a task
 * of it comes after a task of theirs, add_task / set_task after). crew takes
 * their work into the feature's branch before a task of it starts, merges back
 * or is tested there (workgit.ts bringBase), and ships the feature only after
 * them (ship.ts). Only this PRD's features in scope count. A need that leads
 * back to the feature itself is not taken: two features would take each other
 * in, round and round. The PM's word is kept over the tech lead's. Pure.
 */

import type { Tracker } from './board'
import { placeOf, shipPlanOf, tasksOf } from './board'
import { BASE } from './feature'
import { designFeatures } from './prd'

/** Each feature in scope with the features it needs: by the PM's word (`said`), and by it with the tech lead's (`all`). */
const edgesOf = (board: Tracker): { said: Map<string, string[]>; all: Map<string, string[]> } => {
  const items = designFeatures(board)
  const ids = new Set(items.map(i => i.id))
  // The feature each task's work goes on, of the tasks still on the board: BASE for a shared one (station base).
  const owner = new Map<string, string>()
  for (const item of board.prd_items) for (const t of tasksOf(item)) if (t.crew_dropped === undefined) owner.set(t.id, t.crew_station === 'base' ? BASE : item.id)
  const said = new Map<string, string[]>()
  const all = new Map<string, string[]>()
  for (const item of items) {
    const pm = shipPlanOf(item).after.filter(id => id !== item.id && ids.has(id))
    // A shared task of the feature is on the shared tasks' branch, which every feature's takes in: what it waits for is no feature's need.
    const lead = tasksOf(item)
      .filter(t => t.crew_dropped === undefined && t.crew_station !== 'base')
      .flatMap(t => placeOf(t).after.flatMap(a => {
        const of = owner.get(a)
        return of === undefined || of === BASE || of === item.id || !ids.has(of) ? [] : [of]
      }))
    said.set(item.id, [...new Set(pm)])
    all.set(item.id, [...new Set([...pm, ...lead])])
  }
  return { said, all }
}

/** Whether `from` comes to `to` along `edges`. */
const reaches = (edges: ReadonlyMap<string, readonly string[]>, from: string, to: string): boolean => {
  const seen = new Set<string>()
  const stack = [from]
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    stack.push(...(edges.get(id) ?? []))
  }
  return false
}

/** The needs kept of a feature's (`feature` in `edges`), none of them leading back to it. */
const keptOf = (edges: { said: Map<string, string[]>; all: Map<string, string[]> }, feature: string): string[] => {
  const stated = edges.said.get(feature) ?? []
  // The PM's word goes back to it only on a board edited by hand (set_feature refuses a loop): that one is not taken either.
  return (edges.all.get(feature) ?? []).filter(x => !reaches(stated.includes(x) ? edges.said : edges.all, x, feature))
}

/** The features a feature needs directly, in the order the board gives them: none for a feature not in this PRD's scope. */
export const needsOf = (board: Tracker, feature: string): string[] => keptOf(edgesOf(board), feature)

/**
 * The features a feature needs, directly or through the ones it needs, each
 * once, the ones it needs directly first: crew takes them all in, so what one
 * of them took in late is there too.
 */
export const allNeedsOf = (board: Tracker, feature: string): string[] => {
  const edges = edgesOf(board)
  const out: string[] = []
  const queue = keptOf(edges, feature)
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    if (id === feature || out.includes(id)) continue
    out.push(id)
    queue.push(...keptOf(edges, id))
  }
  return out
}
