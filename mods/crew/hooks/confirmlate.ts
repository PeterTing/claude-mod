/**
 * A test case the person sets to confirm themselves, on a feature crew passed
 * by itself as nothing on it was theirs to look at: crew's pass stands no
 * more, unless the feature has started going live (flow.ts confirmedLate).
 * Looked at each time how a test case is verified changes, before the flow
 * looks again and the pages are drawn.
 *
 * Every function reads register.tsx's values inside itself, never at the top
 * level (the two modules import each other).
 */
import { atom, read, update } from 'claude-code'
import { acceptsOf, confirmedLate, lateSaid, normalizeFlow } from './flow'
import { emptyLive } from './live'
import { loadBoard, relativeOf, tellBrain, toast } from './register'
import { loadShipped } from './ship'
import type { Shipped } from './ship'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** A feature started going live at this hand-over of it (`seq`): its pull request opened, merging, refused by GitHub, or merged. */
export const shipStarted = (rec: Shipped | undefined, seq: number): boolean =>
  rec !== undefined && rec.seq === seq && (rec.pr !== undefined || rec.state === 'ready' || rec.state === 'merging' || rec.state === 'refused' || rec.state === 'merged')

/** The features crew passed itself that a test case set to the person's since takes back to them (those not started going live), told as the flow tells its own words. */
export async function confirmLate($: any): Promise<void> {
  const l = await read($, live)
  if (l.prdPath === null) return
  const board = await loadBoard($)
  if (board === null) return
  const shipped = await loadShipped($, relativeOf(l.prdPath))
  const started = new Set(
    Object.entries(acceptsOf(normalizeFlow(l.flow), board))
      .filter(([id, a]) => shipStarted(shipped[id], a.seq ?? 0))
      .map(([id]) => id),
  )
  let back: string[] = []
  await update($, live, s => {
    const r = confirmedLate(s.flow, board, started)
    back = r.back
    return r.state === s.flow ? s : { ...s, flow: r.state }
  })
  if (back.length === 0) return
  const text = lateSaid(back, board)
  toast($, `crew：${text}`)
  if ((await read($, live)).lead === 'brain') tellBrain(text, 'digest')
}
