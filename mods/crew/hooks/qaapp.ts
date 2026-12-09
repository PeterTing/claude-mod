/**
 * QA in the app, at two ends: the board read as QA's check ends (read again a
 * few times before the check's result is let go), and the stop command left
 * as QA's suggestion is taken (one QA did not suggest is not kept unseen).
 */

import { APP_POLL_MS } from './app'
import type { Tracker } from './board'
import { redact } from './memory'
import { boardProblem, commandText, files, loadBoard, toast } from './register'
import { syslog } from './syslog'

/** How many times the board is read again as a check ends, APP_POLL_MS apart, before its result is let go. */
export const CHECK_BOARD_TRIES = 3

/**
 * The board as QA's check ends, read again while it cannot be read (a merge
 * under way, another writer midway): null when it still cannot, said in the
 * debug log and to the brain, and in a toast when the board has a problem the
 * person can fix. The check's result is then let go; the flow's check stays
 * running, and taking the flow up again runs it again.
 */
export async function boardAfterCheck($: any, feature: string): Promise<Tracker | null> {
  for (let n = 0; ; n++) {
    const board = await loadBoard($)
    if (board !== null) return board
    if (n >= CHECK_BOARD_TRIES) break
    await new Promise<void>(resolve => $.clock.after(APP_POLL_MS, () => resolve()))
  }
  const problem = boardProblem()
  syslog($, `crew: could not read the board as QA's check of ${feature} ended: its result is let go, and the check runs again once the flow is taken up again${problem === undefined ? '' : ` (${problem})`}`)
  if (problem !== undefined) toast($, `crew：QA 看完 ${feature}，但 crew 讀不到看板，這一輪的結果沒有記下。${problem}看板修好後按［接續］，QA 會再看一次。`)
  return null
}

/**
 * The stop command as QA's suggestion is taken: QA's, when it suggested one;
 * otherwise one set before is cleared, as the card the person pressed did not
 * show it and crew would run it unseen after each check. What to tell them.
 */
export async function stopAsSuggested($: any, stop: readonly string[] | undefined): Promise<string> {
  const key = `stop:${files.root}`
  if (stop !== undefined) {
    await $.store.set(key, { argv: [...stop] })
    return ''
  }
  const v = (await $.store.get(key)) as { argv?: unknown } | undefined
  const old = v?.argv
  if (!Array.isArray(old) || old.length === 0 || !old.every(a => typeof a === 'string')) return ''
  await $.store.delete(key)
  return `原本的關掉指令（${redact(commandText(old as string[]))}）已清除，要用的話到「設定」分頁再設。`
}
