/** What the tech lead writes with its verdict: kept whole, or sent back when it runs past what a review may carry. */

import type { CrewLive } from '../types'
import { redact } from './memory'
import type { CrewRole } from './roles'

/** The most characters a review's notes may run to: what to change, said in full; more detail goes on the task's thread. */
export const REVIEW_NOTES_MAX = 4000

/**
 * The notes as crew keeps them (trimmed, secrets masked), or why they are not taken: notes past the limit are never cut
 * (the points at the end would reach no one), the tech lead is told to shorten them and puts the detail on the thread.
 */
export const reviewNotes = (raw: unknown, task: string): { notes: string } | { refused: string } => {
  if (typeof raw !== 'string') return { notes: '' }
  const said = raw.trim()
  const length = [...said].length
  if (length > REVIEW_NOTES_MAX) {
    return {
      refused: `review 結論沒有記下：notes 有 ${length} 字，上限 ${REVIEW_NOTES_MAX} 字。請把要改的地方縮短寫在 notes，細節用 thread_post 貼在 ${task} 的討論串（item 填 ${task}，to 填 fullstack），notes 裡寫一句「細節在 ${task} 的討論串」，再用 review_submit 送一次。`,
    }
  }
  return { notes: redact(said) }
}

/**
 * The work for a role, pointing to its item's own thread when that holds messages to the role, written since it last
 * read there, that the work does not carry (the details a tech lead put there beside short notes): the item's thread is
 * marked read with the work, so this is the one time the role hears of them. A work that points there already (a line
 * naming the item and thread_read) says it once. A message of a few words is not taken as carried because the work
 * happens to hold the same words.
 */
export const ownThreadNote = (l: CrewLive, role: CrewRole, work: string, item?: string): string => {
  if (item === undefined) return work
  if (work.split('\n').some(line => line.includes(item) && line.includes('thread_read'))) return work
  const upTo = role === 'fullstack' ? Math.max(l.seen.fullstack ?? 0, l.read?.[item] ?? 0) : (l.seen[role] ?? 0)
  const carried = (text: string): boolean => [...text].length >= 20 && work.includes(text)
  const left = (l.threads[item] ?? []).some(m => m.to === role && m.from !== 'crew' && (m.n ?? 0) > upTo && !carried(m.text))
  return left ? `${work}\n\n${item} 的討論串有寫給你、還沒讀的留言，先用 thread_read 看（item 填 ${item}）。` : work
}
