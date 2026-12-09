/**
 * QA's screenshots copied into the PRD's checks folder, where the person's
 * card shows them. A report is taken only once every one is there: a copy
 * that failed (a full disk, a folder crew may not write) or a folder that
 * leads out of the project would leave broken pictures on the card and a
 * pass counted with a screenshot nobody can open.
 */

import { redact } from './memory'
import { syslog } from './syslog'

/** What crew tells QA when its screenshots could not be kept: crew's own problem, nothing QA can fix by sending again. */
export const SHOTS_LOST_SAID = 'crew 沒辦法把這一輪的截圖存進驗收用的資料夾：這是 crew 這邊存檔的問題，不用改回報，也不用重拍或重送；結束這一輪就好，crew 會處理。'

/**
 * The rounds whose screenshots crew could not keep, by feature and round, in
 * crew's words for the person (the folder as they read it, and the cause as
 * far as crew knows it): crew's own problem, which QA is not run again for.
 * Taken once the run is over (takeUnkept), for crew's question.
 */
const unkept = new Map<string, string>()

const roundKey = (feature: string, round: number): string => `${feature}#${round}`

/** What crew tells the person of a round's screenshots it could not keep, if it could not; asked once, as the run ends. */
export const takeUnkept = (feature: string, round: number): string | undefined => {
  const key = roundKey(feature, round)
  const why = unkept.get(key)
  unkept.delete(key)
  return why
}

/**
 * Copies each screenshot (`from`, in QA's folder) to its place in `dir`;
 * whether every one is kept. `stays`: `dir` may be written (no link, inside
 * the project); when it may not, none is kept. Each one not kept is said in
 * the debug log and to the brain, as crew's own problem, and the round is
 * marked for crew's question to the person (takeUnkept), with the folder as
 * they read it (`name`); a later report of the round whose screenshots are
 * all kept takes the mark off.
 */
export async function keepShots($: any, run: { feature: string; round: number }, dir: string, stays: boolean, copies: readonly { from: string; to: string }[], at: { cwd?: string }, name: string): Promise<boolean> {
  const feature = run.feature
  unkept.delete(roundKey(feature, run.round))
  if (copies.length === 0) return true
  const lost: string[] = []
  let why = ''
  if (!stays) {
    lost.push(...copies.map(c => c.to))
    why = 'the folder is a link or leads out of the project'
  } else {
    try {
      const made = await $.process.run(['/bin/mkdir', '-p', dir], { ...at, timeoutMs: 30_000 })
      if (made?.exitCode !== 0) why = `mkdir: ${String(made?.stderr ?? '').trim() || `exit ${String(made?.exitCode)}`}`
    } catch (err) {
      why = `mkdir: ${String(err)}`
    }
    for (const c of copies) {
      if (why.startsWith('mkdir')) {
        lost.push(c.to)
        continue
      }
      try {
        const r = await $.process.run(['/bin/cp', '--', c.from, c.to], { ...at, timeoutMs: 30_000 })
        if (r?.exitCode === 0) continue
        why ||= `cp: ${String(r?.stderr ?? '').trim() || `exit ${String(r?.exitCode)}`}`
      } catch (err) {
        why ||= `cp: ${String(err)}`
      }
      lost.push(c.to)
    }
  }
  if (lost.length === 0) return true
  syslog($, `crew: could not keep QA's screenshots of ${feature}: ${lost.length} of ${copies.length} not copied into ${dir} (${redact(why).slice(0, 200)}); QA's report was not taken`, { now: true })
  // The copy's own words (a full disk, a folder crew may not write) on one line, so the person sees what to see to.
  const cause = stays ? `寫不進去（${redact(why).replace(/\s+/g, ' ').trim().slice(0, 160)}）` : '它是連結，或指到專案外，crew 不把檔案寫到那裡'
  unkept.set(roundKey(feature, run.round), `crew 沒辦法把這一輪的截圖存進 ${name}：${cause}`)
  return false
}
