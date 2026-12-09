/**
 * The tests after a merge, run once more when the first run says the merge
 * broke one. Tests that share a database fail now and then for no change of
 * anyone's (a deadlock): one run alone sent the task back to its builder for
 * it, with a round of fixes and a review each time (one project, 2026-11-26/27:
 * thirteen merges of eleven tasks in a day). So what failed is run again on
 * the same merge, and only what fails both times is what the merge broke:
 *
 * - the second run passes all the first failed: the merge goes in, and the
 *   log and the brain are told the first failure came and went;
 * - both fail some of the same: taken back as before, for those alone;
 * - both fail and nothing is the same: neither the task's doing nor a pass.
 *   The merge is put back and stops as crew's own trouble (no review is
 *   written), tried again on the person's or the brain's word;
 * - the second run says nothing of what the first failed (it could not run):
 *   the first run stands.
 *
 * Never run on the base instead: a test that fails now and then may pass
 * there this once and still not be the task's.
 */

import { atom, read } from 'claude-code'

import type { Ran } from './git'
import { emptyLive } from './live'
import { cut } from './prd'
import { note, tellBrain, testsAfterMerge, toast } from './register'
import type { MergeTests } from './register'
import { loadWork } from './workgit'
import type { Waived, Work } from './workgit'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** What two runs on one merge say together. */
export type Twice =
  | { is: 'flaky' }
  | { is: 'broke'; cases: string[]; commands: string[]; once: Waived }
  | { is: 'apart' }
  | { is: 'unknown' }

/**
 * The first run's failures (`first`) beside the second run: what both failed,
 * and what only one did (`once`); `flaky` when the second ran and passed each
 * thing the first failed, `unknown` when it gave no word on one of them. Pure.
 */
export const twice = (first: Waived, second: { worse?: Waived; ran?: Pick<Ran, 'results' | 'parts'> }): Twice => {
  if (second.worse !== undefined) {
    const now = second.worse
    const cases = first.cases.filter(id => now.cases.includes(id))
    const commands = first.commands.filter(c => now.commands.includes(c))
    if (cases.length === 0 && commands.length === 0) return { is: 'apart' }
    const once = {
      cases: [...first.cases.filter(id => !cases.includes(id)), ...now.cases.filter(id => !cases.includes(id))],
      commands: [...first.commands.filter(c => !commands.includes(c)), ...now.commands.filter(c => !commands.includes(c))],
    }
    return { is: 'broke', cases, commands, once }
  }
  const ran = second.ran
  if (ran === undefined) return { is: 'unknown' }
  const passed = first.cases.every(id => ran.results[id]?.result === 'passed') && first.commands.every(c => (ran.parts ?? []).some(p => p.cmd === c && p.exit === 0))
  return passed ? { is: 'flaky' } : { is: 'unknown' }
}

/** Test cases and commands as crew names them to the person: ten cases at most. Pure. */
export const namedItems = (w: Waived): string =>
  [...(w.cases.length === 0 ? [] : [`${w.cases.slice(0, 10).join('、')}${w.cases.length > 10 ? ` 等 ${w.cases.length} 個` : ''}`]), ...w.commands.map(c => `測試指令 ${c}`)].join('；')

/**
 * What a merge broke, said as the run itself says it (namedWorse reads it back
 * from a review), for what both runs failed alone: the cases, each command
 * with its exit in the second run, and that run's log. Pure.
 */
export const brokeSaid = (both: Waived, ran: Pick<Ran, 'run' | 'parts'>): string => {
  const parts = ran.parts ?? []
  const exitOf = (cmd: string): number => parts.find(p => p.cmd === cmd)?.exit ?? 1
  const cases = both.cases.length === 0 ? [] : [`${both.cases.slice(0, 10).join('、')}${both.cases.length > 10 ? ` 等 ${both.cases.length} 個` : ''}`]
  const whole = both.commands.map(c => (parts.length === 1 ? `測試指令原本 exit 0，現在 exit ${exitOf(c)}` : `測試指令 ${c} 原本 exit 0，現在 exit ${exitOf(c)}`))
  return `${[...cases, ...whole].join('；')}；輸出在 .crew/runs/${ran.run}.log`
}

/** The other tasks whose merges crew took back for some of the same tests, and have not merged since. Pure. */
export const alsoBack = (work: Pick<Work, 'mergeBack'> | undefined, task: string, both: Waived): string[] =>
  Object.entries(work?.mergeBack ?? {})
    .filter(([id, m]) => id !== task && ((m.worse?.cases ?? []).some(c => both.cases.includes(c)) || (m.worse?.commands ?? []).some(c => both.commands.includes(c))))
    .map(([id]) => id)

/**
 * What the builder is told beside what broke: that crew ran them twice, what
 * failed only once and is not held against the task, and, only as a hint,
 * that other tasks were sent back for the same tests (two tasks cut from the
 * same base can each break one test for real: it lets nothing through). Pure.
 */
export const againSaid = (t: { once: Waived }, others: readonly string[]): string => {
  const once = namedItems(t.once)
  const twiceSaid = once === '' ? 'crew 在同一個合併結果上重跑了一次，兩次都是這些測試失敗。' : `crew 在同一個合併結果上重跑了一次：上面這些兩次都失敗；只失敗一次的（${once}）當成偶發，沒有算進來。`
  const hint = others.length === 0 ? '' : `${others.join('、')} 合回時也被同樣的測試退回過：也可能是測試共用的環境（例如同一個資料庫）造成的，先看輸出確認原因再改。`
  return `${twiceSaid}${hint}`
}

/** Why a merge whose two runs failed nothing in common stops, as crew's own trouble. Pure. */
export const apartSaid = (task: string, into: string, first: Waived, second: Waived): string =>
  `合回 ${into} 後的測試跑了兩次，兩次失敗的項目完全不一樣（第一次：${cut(namedItems(first), 160)}；重跑：${cut(namedItems(second), 160)}），看起來是偶發失敗，不能算是 ${task} 弄壞的，所以沒有退回給全端，這次也先不合回`

/** A merge's tests, as `testsAfterMerge` gives them, with what crew adds for the builder when it ran them twice (`again`); or the merge stops (`stop`), already put back. */
export type Retested = (MergeTests & { again?: string }) | { stop: true; error: string }

/**
 * The tests after `task`'s merge (`sha`, in crew's worktree `dir`, into
 * `into`), run again on the same merge when the first run says it broke
 * something. `back` puts crew's worktree back on its branch as it was.
 */
export async function retest($: any, path: string, dir: string, sha: string, task: string, into: string, back: () => Promise<void>): Promise<Retested> {
  const first = await testsAfterMerge($, path, dir, sha, task, '合回後', false, into)
  if (!('broke' in first)) return first
  toast($, `crew：${task} 合回 ${into} 後有原本通過的測試失敗，在同一個合併結果上再跑一次，確認是不是偶發失敗…`)
  const second = await testsAfterMerge($, path, dir, sha, task, '合回後（重跑）', false, into)
  const t = twice(first.worse, 'broke' in second ? { worse: second.worse } : { ...(second.ran === undefined ? {} : { ran: second.ran }) })
  if (t.is === 'flaky') {
    const said = `${task} 合回 ${into} 後的測試第一次失敗、重跑通過（偶發）：第一次失敗的是 ${first.broke}。crew 照常合回。`
    await note($, { kind: 'retest', task, sha, into, how: 'flaky', first: cut(first.broke, 400) })
    toast($, `crew：${cut(said, 300)}`)
    if ((await read($, live)).lead === 'brain') tellBrain(`${said}同樣的測試一再偶發失敗時，多半是測試共用的環境（例如同一個資料庫）造成的，值得告訴使用者。`, 'digest')
    return second
  }
  if (t.is === 'broke' && 'broke' in second) {
    const both = { cases: t.cases, commands: t.commands }
    const same = t.once.cases.length === 0 && t.once.commands.length === 0
    await note($, { kind: 'retest', task, sha, into, how: 'same', ...(same ? {} : { once: cut(namedItems(t.once), 400) }) })
    return { ...second, broke: same ? second.broke : brokeSaid(both, second.ran), worse: both, again: againSaid(t, alsoBack(await loadWork($, path), task, both)) }
  }
  if (t.is === 'apart' && 'broke' in second) {
    await back()
    await note($, { kind: 'retest', task, sha, into, how: 'apart', first: cut(namedItems(first.worse), 400), second: cut(namedItems(second.worse), 400) })
    return { stop: true, error: apartSaid(task, into, first.worse, second.worse) }
  }
  // The second run could not say: the first stands, as when crew ran them once.
  await note($, { kind: 'retest', task, sha, into, how: 'none' })
  return first
}
