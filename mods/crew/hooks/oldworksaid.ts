/**
 * What crew says of the worktrees an earlier PRD left once a look removed
 * some (oldwork.ts): a short toast that says the most and where the rest is,
 * and the whole account, which the log tab (logbook.ts) draws from the log's
 * line of that look. Pure: the log tab is drawn without crew's own modules.
 */

/** A folder that went: its path in the repo, its PRD, whether it was a task's, and its size in KiB when measured. */
export type Swept = { prd: string; dir: string; task: boolean; kb?: number }

/** A size in KiB, as the words give it: GB with one decimal, MB from one, and under one MB said so. Pure. */
export const gbSaid = (kb: number): string => (kb >= 1_048_576 ? `${(kb / 1_048_576).toFixed(1)} GB` : kb >= 1024 ? `${Math.round(kb / 1024)} MB` : '不到 1 MB')

/** A size with 約 before it, but under one MB, which is said as it is. Pure. */
const aboutSaid = (kb: number): string => (kb >= 1024 ? `約 ${gbSaid(kb)}` : gbSaid(kb))

/** A list in the words: five at most, then how many in all. Pure. */
export const listed = (xs: readonly string[]): string => (xs.length <= 5 ? xs.join('、') : `${xs.slice(0, 5).join('、')} 等 ${xs.length} 個`)

/** The KiB the measured folders took, and how many crew could not measure. Pure. */
const spaceOf = (gone: readonly Swept[]): { known: number; kb: number; unknown: number } => {
  const known = gone.filter(g => g.kb !== undefined)
  return { known: known.length, kb: known.reduce((n, g) => n + (g.kb ?? 0), 0), unknown: gone.length - known.length }
}

/** All of what a look removed, for the log tab: each PRD with its folders, the space that came free, and that the branches stay. Pure. */
export const sweptSaid = (gone: readonly Swept[]): string => {
  const byPrd = new Map<string, Swept[]>()
  for (const g of gone) byPrd.set(g.prd, [...(byPrd.get(g.prd) ?? []), g])
  const parts = [...byPrd].map(([prd, gs]) => {
    const tasks = gs.filter(g => g.task).map(g => g.dir)
    const named = [...gs.filter(g => !g.task).map(g => g.dir), ...(tasks.length >= 3 ? [`${tasks.length} 個任務目錄`] : tasks)]
    return `${prd}（${named.join('、')}）`
  })
  const { known, kb, unknown } = spaceOf(gone)
  const space =
    known === 0 ? '' : unknown === 0 ? `，空出${aboutSaid(kb)}` : kb >= 1024 ? `，空出至少約 ${gbSaid(kb)}（有 ${unknown} 個目錄 crew 沒量到大小）` : `，量到的目錄空出不到 1 MB（有 ${unknown} 個目錄 crew 沒量到大小）`
  return `刪掉了之前的 PRD 留下的工作目錄${space}：${parts.join('；')}。這些 PRD 的功能都上線了，工作目錄裡也沒有還沒進主幹的 commit 或還沒 commit 的修改。分支都留著，程式還在分支上。${known === 0 ? '（空出多少空間 crew 沒量到。）' : ''}`
}

/**
 * The toast once a look removed something: Claude Code shows a toast in a few
 * short lines, so what went and the space first, that the branches stay, and
 * where the whole account is. Pure.
 */
export const sweptToast = (gone: readonly Swept[]): string => {
  const { known, kb, unknown } = spaceOf(gone)
  const space = known === 0 ? '' : unknown === 0 ? `，空出${aboutSaid(kb)}` : kb >= 1024 ? `，空出至少約 ${gbSaid(kb)}` : ''
  return `crew：刪掉之前的 PRD 留下的 ${gone.length} 個工作目錄${space}，分支都留著。細節在「記錄」分頁。`
}

/** The folders a log line of a look names, each as `Swept`; anything malformed left out. Pure. */
export const sweptOf = (v: unknown): Swept[] =>
  (Array.isArray(v) ? v : []).flatMap(x => {
    const g = (typeof x === 'object' && x !== null ? x : {}) as { prd?: unknown; dir?: unknown; task?: unknown; kb?: unknown }
    if (typeof g.prd !== 'string' || typeof g.dir !== 'string' || g.prd === '' || g.dir === '') return []
    return [{ prd: g.prd, dir: g.dir, task: g.task === true, ...(typeof g.kb === 'number' && Number.isFinite(g.kb) && g.kb >= 0 ? { kb: g.kb } : {}) }]
  })
