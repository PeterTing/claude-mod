/**
 * What thread_read gives a role: an item's thread, newest kept, within a budget of tokens. A long thread (crew's own
 * hand-outs run to tens of thousands of characters) would cost a role its context each time it is woken to read it;
 * the whole thread stays in .crew/threads/<item>.jsonl, which the reply names. What crew sent is what gets cut: what a
 * role wrote there for another to read is given whole while the reply has room. Pure.
 */

import type { CrewMessage } from '../types'
import { estimateTokens } from './memory'

/** At most what one thread_read returns: board_read's limit (OUTPUT_TOKENS in register.tsx). */
export const THREAD_TOKENS = 10_000

/** At most what one message of crew's own takes of it: a longer one is cut, its whole text left in the file. */
export const MESSAGE_TOKENS = 2_000

/** A message as thread_read has always written it. */
const lineOf = (m: Pick<CrewMessage, 'from' | 'to' | 'text'>): string => `${m.from}${m.to === undefined ? '' : ` → ${m.to}`}：${m.text}`

/** Where crew keeps a thread whole, from the repo's root (the name as post writes it): for a caller that has no whole path to give. */
export const threadFile = (item: string): string => `.crew/threads/${item.replace(/[^\w.-]+/g, '_')}.jsonl`

/** The start of a text within a number of tokens, whole characters. */
const headOf = (text: string, tokens: number): string => {
  const chars = [...text]
  let low = 0
  let high = chars.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (estimateTokens(chars.slice(0, mid).join('')) <= tokens) low = mid
    else high = mid - 1
  }
  return chars.slice(0, low).join('')
}

/** A line of the reply: the message (cut when too long), how many of the thread it stands for, and whether crew sent it. */
type Shown = { line: string; again: string; count: number; cut: boolean; own: boolean }

/**
 * The thread as a role reads it. One that fits (and that the session holds whole) reads as it always did. A longer one:
 * crew's same message one after another counts once, a message of crew's own past MESSAGE_TOKENS is cut, and the newest
 * are given, back to the oldest that fits, under a line that says how many there are in all and where the rest is to be
 * read. What a role, the person or the brain wrote is for its reader (the rest of a review's notes is posted here), so
 * it is given whole while it fits: only the one the reply has no room left for is cut, to the room that is left.
 * `total`, how many the thread has, when the session keeps only its latest. `file`, the thread's file by its whole
 * path: a role reads from its own work folder, where a path from the repo's root leads nowhere.
 */
export const threadView = (item: string, messages: readonly CrewMessage[], total = messages.length, budget = THREAD_TOKENS, file = threadFile(item)): string => {
  const whole = messages.map(lineOf).join('\n')
  const all = Math.max(total, messages.length)
  const head = (shown: number, dropped: number, cut: boolean): string =>
    `（這個討論串共 ${all} 則，這裡是最新的 ${shown} 則${dropped > 0 ? `，crew 連續送出的相同訊息只列一次（少列 ${dropped} 則）` : ''}${cut ? `，太長的訊息只列開頭` : ''}。全文在 ${file}：一行一則 JSON，最新的在最後，要看較舊的或被截斷的全文就讀那個檔。）`
  if (all === messages.length && estimateTokens(whole) <= budget) return whole
  // crew's same hand-out again and again (a task given back after each failed run) is one line, the latest kept.
  const runs: { m: CrewMessage; count: number }[] = []
  for (const m of messages) {
    const last = runs.at(-1)
    if (last !== undefined && m.from === 'crew' && last.m.from === 'crew' && last.m.to === m.to && last.m.text === m.text) runs[runs.length - 1] = { m, count: last.count + 1 }
    else runs.push({ m, count: 1 })
  }
  const cutNote = `…（這則太長，只列開頭，全文在 ${file}）`
  /** A line's start within a number of tokens, the note that it is cut counted in. */
  const cutTo = (line: string, again: string, tokens: number): string => `${headOf(line, Math.max(0, tokens - estimateTokens(`${cutNote}${again}`)))}${cutNote}${again}`
  const lines: Shown[] = runs.map(({ m, count }) => {
    const line = lineOf(m)
    const again = count > 1 ? `（同一則連續 ${count} 次）` : ''
    const own = m.from === 'crew'
    if (!own || estimateTokens(line) <= MESSAGE_TOKENS) return { line, again, count, cut: false, own }
    return { line: headOf(line, MESSAGE_TOKENS), again, count, cut: true, own }
  })
  const textOf = (s: Shown): string => (s.cut ? `${s.line}${cutNote}${s.again}` : `${s.line}${s.again}`)
  // The line on top at its longest, so what is under it never takes the reply past the budget.
  const room = budget - estimateTokens(head(all, all, true)) - 1
  const kept: { text: string; count: number; cut: boolean }[] = []
  let used = 0
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const shown = lines[i] as Shown
    const text = textOf(shown)
    const cost = estimateTokens(text) + 1
    if (used + cost <= room) {
      kept.unshift({ text, count: shown.count, cut: shown.cut })
      used += cost
      continue
    }
    // The newest is always given. crew's own, cut to MESSAGE_TOKENS, goes in as it is.
    if (shown.own && kept.length === 0) kept.unshift({ text, count: shown.count, cut: shown.cut })
    // What someone wrote takes the room that is left: the newest whatever that is, an older one only when it is a message's share at least.
    const left = room - used - 1
    if (!shown.own && (kept.length === 0 || left >= MESSAGE_TOKENS)) kept.unshift({ text: cutTo(shown.line, shown.again, left), count: shown.count, cut: true })
    break
  }
  const covered = kept.reduce((n, s) => n + s.count, 0)
  const dropped = covered - kept.length
  return `${head(covered, dropped, kept.some(s => s.cut))}\n${kept.map(s => s.text).join('\n')}`
}
