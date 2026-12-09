/**
 * What the brain's tune does to a role that takes Cursor's turn first: an
 * engine or a model of the brain's takes the role off Cursor (cursorPick),
 * which its question to the person and its reply say, with the way back.
 * Judged by crew's last check of Cursor: a tune never starts cursor-agent.
 */
import { atom, read } from 'claude-code'
import type { CrewLive } from '../types'
import type { RoleEngine } from './codexswitch'
import { firstOnCursor } from './cursorswitch'
import { emptyLive } from './live'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/**
 * Whether a role on auto takes Cursor's turn at its work now, by crew's last
 * check: its setting (firstOnCursor), crew's Cursor signed in when last seen,
 * and no engine or model of the brain's on it yet.
 */
export async function onCursorNow($: any, role: string, s: RoleEngine): Promise<boolean> {
  const l: CrewLive = await read($, live)
  const t = l.tuned?.[role as keyof NonNullable<CrewLive['tuned']>]
  return s.mode !== 'fixed' && firstOnCursor(role, s.engine) && l.cursor?.state === 'ready' && t?.engine === undefined && t?.model === undefined
}

/**
 * What a tune of a role's engine or model takes away, said after it: the
 * role's work no longer goes to Cursor first. '' when the change moves
 * neither, or the role is not on Cursor now.
 */
export async function cursorAway($: any, role: string, s: RoleEngine, change: { engine?: string; model?: string }): Promise<string> {
  if (change.engine === undefined && change.model === undefined) return ''
  if (!(await onCursorNow($, role, s))) return ''
  return `這個角色的工作不再先用 Cursor，都在 ${change.engine === 'codex' ? 'Codex' : 'Claude'} 上；要回去，到「模型」分頁按「先用」的［Cursor］`
}
