/**
 * How often crew's web page is drawn, and what of the decide page is written
 * again. A tab in the background is drawn every HIDDEN_EVERY ticks, not each
 * one: drawing a page reads crew's record, the board and the settings and
 * draws it all, on the hooks worker, only to find most often that nothing
 * changed. What the page carries for the person (a press's end, a word, a
 * decision's end, a place to go) goes at once all the same, and a tab shown
 * again is drawn at once.
 */

import { writeCrew } from './register'
import { webShell } from './review'

/** A tab in the background is drawn once in this many of the drawing's ticks. */
export const HIDDEN_EVERY = 10

/** What of a page's state says whether its next tick draws it. */
export type Paced = {
  /** Not a tab in the background; a page that never said is taken as shown. */
  shown?: boolean
  force: boolean
  acks: readonly unknown[]
  toasts: readonly unknown[]
  decided: readonly unknown[]
  go?: unknown
}

/** The ticks each page in the background has passed since it was last drawn: kept with the page, gone with it. */
const passed = new WeakMap<object, number>()

/**
 * Whether this tick passes the page by: a tab in the background with nothing
 * to carry, which was drawn less than HIDDEN_EVERY ticks ago. Counts the tick.
 */
export function passesBy(c: Paced): boolean {
  if (c.shown !== false || c.force || c.acks.length > 0 || c.toasts.length > 0 || c.decided.length > 0 || c.go !== undefined) {
    passed.set(c, 0)
    return false
  }
  const n = (passed.get(c) ?? 0) + 1
  if (n >= HIDDEN_EVERY) {
    passed.set(c, 0)
    return false
  }
  passed.set(c, n)
  return true
}

/**
 * The page says it is shown or in the background. Shown again after it was
 * in the background, it is drawn anew at once (true): its last frame may be
 * up to HIDDEN_EVERY ticks old.
 */
export function shownAgain(c: Paced, visible: boolean): boolean {
  const back = visible && c.shown === false
  c.shown = visible
  if (back) c.force = true
  return back
}

/** The decide page's refreshes, by when each began and the latest that wrote: an older one does not write over a newer one's page. */
export const refreshes = { began: 0, wrote: 0 }

/** web.html of each decide folder, by the PRD title it was written for in this load. */
const shells = new Map<string, string>()

/**
 * web.html written for the PRD titled `prd`, unless this load wrote it so
 * already and it is still there: its words depend only on the title and on
 * crew's version (a new version is a new load). False when it could not be.
 */
export async function writeShell($: any, dir: string, prd: string): Promise<boolean> {
  const path = `${dir}/web.html`
  if (shells.get(dir) === prd) {
    try {
      if ((await $.fs.exists(path)) === true) return true
    } catch {
      // Not known to be there: written again.
    }
  }
  shells.delete(dir)
  if (!(await writeCrew($, path, webShell(prd)))) return false
  shells.set(dir, prd)
  return true
}
