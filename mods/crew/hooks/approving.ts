/**
 * Whether a flow waiting for the person on designs is stuck: moved out of
 * register.tsx, which may not pass 1 MiB.
 */

import type { CrewLive } from '../types'
import type { Tracker } from './board'
import { designsOf } from './board'
import { undecided, unmocked } from './flow'

/**
 * Whether a flow waiting for the person on designs waits on nothing they can
 * decide: none left (the last one moved out), or one never asked about (drawn
 * again while the flow waited, or back on the board). Designs still to be
 * drawn are the designer's to finish, not a stuck flow; nor is a board missing
 * a design the person was asked about, which is another checkout's.
 */
export function approvingStuck(l: CrewLive, board: Tracker): boolean {
  if (l.flow.stage !== 'approving' || unmocked(board).length > 0) return false
  const asked = new Set(l.questions.filter(q => q.status === 'open' && q.from === 'crew' && q.item !== undefined).map(q => q.item))
  const onBoard = new Set(board.prd_items.flatMap(i => designsOf(i).map(d => d.id)))
  if ([...asked].some(id => id !== undefined && /^SCR-\d+$/.test(id) && !onBoard.has(id))) return false
  const left = undecided(board)
  return left.length === 0 || left.some(id => !asked.has(id))
}
