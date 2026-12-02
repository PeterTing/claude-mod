/**
 * crew's merges back, apart from the module that runs them: what a merge
 * taken back named broken, and the merges an earlier load of crew asked for
 * and lost with it.
 *
 * The flow asks for each merge once and keeps it (`merging`) till it hears
 * how the merge went. The merge itself runs in the module's memory: crew
 * reloaded, or stopped as a runaway plugin, or Claude Code restarted, and it
 * is gone, while the flow still waits on it and never asks again. So a merge
 * the flow waits on that no merge of this load holds is asked again here.
 */

import { MERGE_TESTS_REFUSED_BY, normalizeFlow } from './flow'
import type { FlowState } from './flow'
import { TWIN_MS } from './live'

/**
 * What a merge taken back named broken, read from the review crew wrote on it
 * (`notes`, what the person saw in its question), for a record from before
 * that was kept: the test cases, and the commands, each one the run that took
 * it back (`run`) ran (`cmds`, in order). Undefined when any of it reads
 * otherwise: then nothing is let stand. Pure.
 */
export const namedWorse = (notes: string, run: string, cmds: readonly string[], prefix: string): { cases: string[]; commands: string[] } | undefined => {
  const open = '原本通過的測試失敗了（'
  const from = notes.startsWith(`（${MERGE_TESTS_REFUSED_BY}）`) ? notes.indexOf(open) : -1
  const to = from < 0 ? -1 : notes.indexOf(`；輸出在 .crew/runs/${run}.log）`, from)
  if (to < 0) return undefined
  const id = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d+$`)
  const cases: string[] = []
  const commands: string[] = []
  for (const [i, said] of notes.slice(from + open.length, to).split('；').entries()) {
    // One command run: it is said without its name.
    if (/^測試指令原本 exit 0，現在 exit -?\d+$/.test(said)) {
      if (cmds.length !== 1 || cmds[0] === undefined) return undefined
      commands.push(cmds[0])
      continue
    }
    const cmd = /^測試指令 (.+) 原本 exit 0，現在 exit -?\d+$/.exec(said)?.[1]
    if (cmd !== undefined) {
      if (!cmds.includes(cmd)) return undefined
      commands.push(cmd)
      continue
    }
    // The test cases come first, ten at most named: those beyond were not, and are not let stand.
    const ids = said.replace(/ 等 \d+ 個$/, '').split('、')
    if (i !== 0 || !ids.every(x => id.test(x))) return undefined
    cases.push(...ids)
  }
  return cases.length === 0 && commands.length === 0 ? undefined : { cases: [...new Set(cases)], commands: [...new Set(commands)] }
}

/** A merge the flow asks for: a task's approved commit. */
export type MergeAsk = { task: string; sha: string }

/** Each merge this load of crew asked for, as `TASK:sha`: one it lost or that did not merge is not asked again on its own. */
export const mergesAsked = new Set<string>()

/** What of crew's record says whether the merges it lost may go again now. */
type Held = { prdPath: string | null; paused?: string; twin?: { at: number }; flow: FlowState }

/**
 * The merges the flow waits on that no merge of this load holds: asked of a
 * load before this one, they went with it. Not one this load runs now or
 * keeps for a builder's run in crew's worktree (`mine.later`), nor one the
 * prep stopped that waits for the person's answer or its run again
 * (`stuck`). Not while the flow is held for the person, or another session
 * ran crew on this repo of late (that one may be merging them), but on the
 * person's own word. One this load asked that did not merge (crew's own
 * trouble, or merged with the board still holding it apart) goes again on
 * the person's or the brain's word alone (`again`), and only with no merge
 * of this load under way.
 */
export function lostMerges(l: Held, now: number, mine: { busy: number; later: readonly MergeAsk[] }, stuck: readonly MergeAsk[], again?: 'person' | 'brain'): MergeAsk[] {
  if (l.prdPath === null) return []
  if (again !== 'person' && (l.paused !== undefined || (l.twin !== undefined && now - l.twin.at <= TWIN_MS))) return []
  const held = new Set([...mine.later, ...stuck].map(m => `${m.task}:${m.sha}`))
  return (normalizeFlow(l.flow).merging ?? []).flatMap(key => {
    const at = key.lastIndexOf(':')
    const m = { task: key.slice(0, at), sha: key.slice(at + 1) }
    if (at <= 0 || m.sha === '' || held.has(key)) return []
    return mergesAsked.has(key) && !(again !== undefined && mine.busy === 0) ? [] : [m]
  })
}

/** What crew says of the merges it asks again. */
export const lostSaid = (lost: readonly MergeAsk[]): string =>
  lost.length === 0 ? '' : `crew 重新合回 ${lost.map(m => m.task).join('、')}：流程還在等它們合回，crew 這邊沒有在合（合到一半 crew 重新載入或停下，或上次沒有合成）。`
