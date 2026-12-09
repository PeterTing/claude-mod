import { unreadLines, unreadSaid } from './memory'
import { writeCrew } from './register'
import { syslog } from './syslog'

/**
 * crew's own files of one JSON object a line that another writer may share: today's log (.crew/log/<day>.jsonl), which a
 * second session of the same repo writes too, and the memories (.crew/memory/memories.jsonl), which git merges and a newer
 * crew writes. crew rewrites such a file whole; what it did not write itself is kept.
 */

/** Today's log as crew last read or wrote it: its day, its lines, and their size in bytes (each line and its newline). */
export type Diary = { day: string; lines: string[]; size: number }

/** The kind of the line that closes a day's log at its limit. */
export const LOG_FULL = 'log-full'

/**
 * Whether today's file is not the one crew last wrote: its size on disk differs, as when another session of the same repo
 * wrote a line meanwhile. crew reads it again before it adds its own, so neither session's lines are lost. A look that
 * fails (the file taken away) changes nothing: crew writes the lines it knows, as it always did.
 */
export async function diaryMoved($: any, d: Diary, path: string): Promise<boolean> {
  try {
    return ((await $.fs.stat(path, { resolve: false })) as { size: number }).size !== d.size
  } catch {
    return false
  }
}

/**
 * The day's log reached its limit: its last line says the rest of the day is not kept, written and logged once, so the
 * log tab and the day's tidy-up do not stop without a word. Every line after it is dropped, as before.
 */
export async function diaryShut($: any, d: Diary, t: number, path: string): Promise<void> {
  if (d.lines.at(-1)?.includes(`"kind":"${LOG_FULL}"`) === true) return
  const line = JSON.stringify({ t, kind: LOG_FULL, text: '今天的紀錄到了上限，之後的沒有記' })
  d.lines.push(line)
  d.size += new TextEncoder().encode(line).length + 1
  await writeCrew($, path, `${d.lines.join('\n')}\n`)
  syslog($, `crew: ${path} 到了一天的上限，今天之後的紀錄沒有記`)
}

/**
 * The memories file's lines crew cannot read, kept to be written back after the entries (see unreadLines); logged when
 * their count changes, not at every read.
 */
export function keepUnread($: any, text: string, memo: { unread: string[] }): void {
  const unread = unreadLines(text)
  if (unread.length > 0 && unread.length !== memo.unread.length) syslog($, unreadSaid(unread))
  memo.unread = unread
}
