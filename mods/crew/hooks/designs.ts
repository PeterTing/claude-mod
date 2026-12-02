/**
 * The person's decisions on the UI/UX designer's designs: kept by crew on this
 * machine, each tied to the design as it stood (designMark), so a design
 * rewritten after it was approved is not taken for approved, and a board
 * brings no decision of its own. Pure.
 */

import { designsOf, EARLIER_WAITS, mockupOfDesign } from './board'
import type { Design, DesignDecision, Tracker } from './board'
import { designFeatures, fingerprint } from './prd'

/** crew's record of the person's decisions: design id → the decision, with the design it was made on. */
export type Decided = Record<string, DesignDecision & { mark: string }>

/** Which design an id named: its title, its kind, what it says and the mockup the person saw, when it has one. */
export const designMark = (d: Design): string => {
  const mockup = mockupOfDesign(d)
  return fingerprint(`${d.title}\n${d.kind}\n${d.body}${mockup === undefined ? '' : `\n${mockup.version}:${mockup.mark}`}`)
}

/** Design id → the person's decision on that very design. */
export const decisionsOf = (board: Tracker, decided: Decided): Map<string, DesignDecision> => {
  const out = new Map<string, DesignDecision>()
  for (const d of board.prd_items.flatMap(item => designsOf(item))) {
    const r = decided[d.id]
    if (r === undefined || r.mark !== designMark(d)) continue
    out.set(d.id, { verdict: r.verdict, ...(r.reason === undefined ? {} : { reason: r.reason }) })
  }
  return out
}

/** The board with each design marked with the person's decision on it; null when none changes. */
export const withDecisions = (board: Tracker, decisions: ReadonlyMap<string, DesignDecision>): Tracker | null => {
  let changed = false
  const items = board.prd_items.map(item => {
    if (!Array.isArray(item.crew_designs) || item.crew_designs.length === 0) return item
    const known = new Set(designsOf(item).map(d => d.id))
    const designs = item.crew_designs.map(entry => {
      const v = entry as Record<string, unknown> | null
      if (typeof v?.id !== 'string' || !known.has(v.id)) return entry
      const now = decisions.get(v.id)
      if (JSON.stringify(v.crew_decision ?? null) === JSON.stringify(now ?? null)) return entry
      changed = true
      const { crew_decision: _, ...rest } = v
      return now === undefined ? rest : { ...rest, crew_decision: now }
    })
    return { ...item, crew_designs: designs }
  })
  return changed ? { ...board, prd_items: items } : null
}

/**
 * The person's decisions from the records kept per PRD, the PRD under way's
 * first: a design drawn under an earlier PRD keeps the decision taken on it
 * there. A record of the very design wins over one of another version.
 */
export const mergeDecided = (board: Tracker, records: readonly Decided[]): Decided => {
  const marks = new Map(board.prd_items.flatMap(i => designsOf(i)).map(d => [d.id, designMark(d)] as const))
  const out: Decided = {}
  for (const r of records) {
    for (const [id, d] of Object.entries(r)) {
      const have = out[id]
      if (have === undefined || (have.mark !== marks.get(id) && d.mark === marks.get(id))) out[id] = d
    }
  }
  return out
}

/** The designs in play of features an earlier PRD holds: decided under it, not asked about under this one. */
export const earlierDesigns = (board: Tracker): Set<string> => {
  const scope = new Set(designFeatures(board).map(i => i.id))
  return new Set(board.prd_items.filter(i => i.crew_dropped === undefined && !scope.has(i.id)).flatMap(i => designsOf(i).filter(d => d.crew_dropped === undefined).map(d => d.id)))
}

/** What crew answers for a question on one of those designs. */
export const EARLIER_SAID = `這是${EARLIER_WAITS}。`

/** Whether a mockup file's text is the one the board names: its version and its mark (`loose`: its version). */
export const mockupFits = (text: string | undefined, mockup: { version: number; mark: string }, loose = false): boolean => {
  if (text === undefined) return false
  try {
    const v = JSON.parse(text) as { version?: unknown; html?: unknown }
    return typeof v.html === 'string' && v.version === mockup.version && (loose || fingerprint(v.html) === mockup.mark)
  } catch {
    return false
  }
}
