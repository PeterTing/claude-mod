/**
 * Whether anyone has seen this session (a terminal, the desktop app, VS Code
 * or a phone), kept in this Claude Code's state. Once seen, a session stays
 * seen: a window closed after leaves crew at work, still this session; and a
 * load of crew after (another plugin's update reloads every plugin, the
 * person switches crew off and on) is still a session someone sees, though
 * no surface may be on its roster then (the desktop window shows another
 * session, the person is on a phone) and none attaches again. A page the
 * last load started counts too: it started only where someone saw the
 * session. A restart of Claude Code starts with none seen.
 */

import { atom, read, update } from 'claude-code'

/** Whether a surface has been on this session's roster in this Claude Code. */
export const seenHere = atom({ plugin: 'crew', key: 'seen' } as const, false)

/** Whether the session counts as seen: seen before in this Claude Code (`kept`), or a surface on its roster now. A roster crew cannot read counts as seen. */
export const seenNow = (kept: unknown, roster: readonly unknown[] | undefined): boolean => kept === true || roster === undefined || roster.length > 0

/** Keeps in this Claude Code's state that the session was seen; a write that fails leaves this load's own word (`watched`) as it is. */
export async function markSeen($: any): Promise<void> {
  try {
    await update($, seenHere, () => true)
  } catch {
    // This load still knows; only a later load would ask again.
  }
}

/** Whether anyone has seen this session (asked until one has), with this load's word kept in `watched`. */
export async function seenBy($: any, watched: { ever: boolean }): Promise<boolean> {
  if (watched.ever) return true
  let roster: readonly unknown[] | undefined
  try {
    roster = (await $.session.surfaces()) as readonly unknown[]
  } catch {
    roster = undefined
  }
  let kept: unknown = false
  try {
    kept = await read($, seenHere)
  } catch {
    kept = false
  }
  watched.ever = seenNow(kept, roster)
  // A roster crew could not read counts in this load alone: a later load asks again.
  if (watched.ever && kept !== true && roster !== undefined) await markSeen($)
  return watched.ever
}
