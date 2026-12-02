/**
 * A merge whose tests gave no result. The person chose (2026-11-28, 「B 照樣合回並標示」)
 * that it goes in all the same, marked 沒測到; the brain is asked to fix the commands
 * that could not run, and the next run with results is compared with the last one
 * that had them (a command that could not run carries what it had before: keptFor).
 * Here: what of a merge's tests gave no result, the tasks merged with commands that
 * have given no result since (each with those commands), and what crew says of it.
 */
import type { Ran, UntestedTask } from './git'
import { redact } from './memory'
import { cut } from './prd'
import type { Stopped } from './runs'

/** What of a merge's tests gave no result: all of them (`whole`), or those commands (`cmds`); why, in crew's words. */
export type Untested = { whole: boolean; why: string; cmds?: string[] }

/** The most of why crew keeps of a merge, and shows on its toast (`cut` marks a cut with one more character). */
const WHY = 399
const WHY_TOAST = 60

/** The most tasks a run names as merged with no result since: the newest. */
const SINCE = 20

/**
 * What of a merge's tests gave no result: none ran (`error`: one of the
 * person's commands could not run, so the run stopped), or commands crew
 * found or the brain set could not run (`stopped`), all of them when none ran
 * to its end. Nothing when every command ran, or there was nothing to run. Pure.
 */
export const untestedOf = (t: { error?: string; ran?: { parts?: readonly unknown[]; stopped?: readonly Stopped[] } }): Untested | undefined => {
  if (t.error !== undefined) return { whole: true, why: cut(redact(t.error), WHY) }
  const stopped = t.ran?.stopped ?? []
  if (t.ran === undefined || stopped.length === 0) return undefined
  const whole = (t.ran.parts ?? []).length === 0
  return { whole, why: cut(redact(stopped.map(s => `${s.cmd}（${s.why}）`).join('；')), WHY), ...(whole ? {} : { cmds: stopped.map(s => s.cmd) }) }
}

/**
 * The tasks merged untested that a new run keeps (`ran`: the commands that
 * ran to give results; `stopped`: those that could not): each with the
 * commands that still gave no result, of those it had none from (all, for one
 * none ran at: then those this run could not run, once some did); one whose
 * every command gave results since is done with. Pure.
 */
export const untestedKept = (ran: readonly string[], stopped: readonly { cmd: string }[], kept: { untested?: UntestedTask[] } | undefined): { untested?: UntestedTask[] } => {
  const still = stopped.map(s => s.cmd)
  const left = (kept?.untested ?? []).flatMap(e => {
    const cmds = e.cmds === undefined ? (ran.length === 0 ? undefined : still) : e.cmds.filter(c => still.includes(c))
    return cmds !== undefined && cmds.length === 0 ? [] : [{ task: e.task, ...(cmds === undefined ? {} : { cmds }) }]
  })
  return left.length === 0 ? {} : { untested: left }
}

/** What the person let stand on a task's merge taken back before: its test cases that failed, and its commands that failed telling none apart. */
type Waived = { cases: readonly string[]; commands: readonly string[] }

/**
 * The run a merge leaves as its branch's latest: as it ran when every command
 * gave its results; else with this task added to those merged untested, on
 * this run, or on the run before when none ran (that one stays what the next
 * run is compared with). What the person let stand on this task (`waived`) is
 * no case that passed in a run from before it, and its commands that did not
 * run this time are kept as let stand (`letStand`): the next run does not take
 * it back for those. Nothing
 * when there is neither run. Pure.
 */
export const markRan = (ran: Ran | undefined, prior: Ran | undefined, task: string, u: Untested | undefined, waived?: Waived): Ran | undefined => {
  if (u === undefined) return ran
  const base = ran ?? prior
  if (base === undefined) return undefined
  const off = (r: Ran['results']): Ran['results'] => Object.fromEntries(Object.entries(r).filter(([id]) => !(waived?.cases.includes(id) ?? false)))
  const entry: UntestedTask = { task, ...(u.cmds === undefined ? {} : { cmds: u.cmds }) }
  // One that ran this time ran from its new exit on: only those that did not are let stand.
  const stand = (waived?.commands ?? []).filter(c => ran === undefined || !(ran.parts ?? []).some(p => p.cmd === c))
  return {
    ...base,
    ...(ran === undefined ? { results: off(base.results) } : {}),
    ...(base.carried === undefined ? {} : { carried: { ...base.carried, results: off(base.carried.results) } }),
    untested: [...(base.untested ?? []).filter(e => e.task !== task), entry].slice(-SINCE),
    ...(stand.length === 0 ? {} : { letStand: [...new Set([...(base.letStand ?? []), ...stand])] }),
  }
}

/** The commands let stand (markRan) that a new run keeps: those that could not run again; one that ran is compared from its new exit on. Pure. */
export const standingKept = (stopped: readonly { cmd: string }[], kept: { letStand?: string[] } | undefined): { letStand?: string[] } => {
  const left = (kept?.letStand ?? []).filter(c => stopped.some(s => s.cmd === c))
  return left.length === 0 ? {} : { letStand: left }
}

/** What a merge broke (regressed), less what the person let stand: on this task's merge taken back before (`waived`), and on a merge that went in untested since (`standing`). Pure. */
export const lessStanding = <W extends { cases: string[]; commands: { cmd: string; exit: number }[] }>(worse: W, waived: Waived | undefined, standing: readonly string[] | undefined): W => ({
  ...worse,
  cases: worse.cases.filter(id => !(waived?.cases.includes(id) ?? false)),
  commands: worse.commands.filter(c => !(waived?.commands.includes(c.cmd) ?? false) && !(standing?.includes(c.cmd) ?? false)),
})

/** The tasks merged untested that what a run broke (regressed, less what was let stand) may be from. Pure. */
export const brokeSuspects = (untested: readonly UntestedTask[] | undefined, worse: { cases: string[]; commands: { cmd: string }[]; by?: Readonly<Record<string, readonly string[]>> } | undefined): string[] =>
  worse === undefined || (worse.cases.length === 0 && worse.commands.length === 0) ? [] : suspectsOf(untested, caughtBy(worse.by ?? {}, worse.cases, worse.commands.map(c => c.cmd)))

/** The command a case's pass came from in a run, read as regressed reads it: the run's own result, else what it carried. Pure. */
export const passedThen = (was: Ran, id: string): string | undefined => {
  const own = was.results[id]
  const then = own ?? was.carried?.results[id]
  return then?.by === undefined ? undefined : (own === undefined ? was.carried?.parts : was.parts)?.[then.by]?.cmd
}

/** Test cases a command swapped in fails, which passed by the one it took the place of; and the tasks merged untested that may have broken them. */
export type Swapped = { cases: string[]; tasks: string[] }

/**
 * What a run with a command swapped in since says (the brain set another in
 * place of one that could not run): the test cases that passed in the run
 * before (`was`) by a command gone since (it neither ran nor could not run
 * now, `now`) and fail now (`results`), each as it stood then; and the tasks
 * merged untested that may have broken them: those none of whose commands
 * ran, and those with the gone one among their untested commands. The command
 * in its place is new to this run and is not compared (regressed): what it
 * fails is named, never taken back. A case is read as regressed reads it (the
 * run's own result, else what it carried), and those told of already (`told`:
 * what the merge broke, what the person let stand) are left out. Nothing when
 * none. Pure.
 */
export const swappedWorse = (was: Ran | undefined, now: readonly string[], results: Ran['results'], told: readonly string[] = []): Swapped | undefined => {
  if (was === undefined) return undefined
  const had = [...(was.parts ?? []), ...(was.carried?.parts ?? []), ...(was.stopped ?? [])].map(p => p.cmd)
  const gone = [...new Set(had)].filter(c => !now.includes(c))
  if (gone.length === 0) return undefined
  const passedBy = (id: string, r: { result: string; mark: string }): string[] => {
    const cmd = passedThen(was, id)
    const then = was.results[id] ?? was.carried?.results[id]
    return then?.result === 'passed' && then.mark === r.mark && cmd !== undefined && gone.includes(cmd) ? [cmd] : []
  }
  const caught = Object.entries(results)
    .flatMap(([id, r]) => (r.result === 'failed' && !told.includes(id) ? [[id, passedBy(id, r)] as const] : []))
    .filter(([, cmds]) => cmds.length > 0)
  const tasks = suspectsOf(was.untested, [...new Set(caught.flatMap(([, cmds]) => cmds))])
  return caught.length === 0 || tasks.length === 0 ? undefined : { cases: caught.map(([id]) => id), tasks }
}

/** What crew adds when a command swapped in fails test cases the one before it passed: that it was not taken back for them, and who may have broken them. Pure. */
export const swappedSaid = (s: Swapped): string =>
  `換上的測試指令讓 ${s.cases.slice(0, 10).join('、')}${s.cases.length > 10 ? ` 等 ${s.cases.length} 個` : ''} 失敗了（換掉的那條之前跑是通過的）；新換上的指令沒有拿來和之前比對，所以沒有因此退回。${suspectsSaid(s.tasks, '失敗')}`

/** A toast or line, with what a command swapped in fails added when there is any. Pure. */
export const withSwapped = (text: string, s: Swapped | undefined): string => (s === undefined ? text : `${text}${text.endsWith('。') ? '' : '。'}${swappedSaid(s)}`)

/** The tasks whose merges a log of commits (`%H%x09%s`, as bringBase reads what comes in) holds, by crew's merge message. Pure. */
export const mergedTasksIn = (log: string): string[] => [
  ...new Set(log.split('\n').flatMap(line => /^crew: 合回 ([A-Za-z0-9_-]{1,40})$/.exec(line.split('\t').slice(1).join('\t').trim())?.[1] ?? [])),
]

/**
 * The tasks merged untested a feature's branch takes with the shared tasks'
 * work (bringBase): those of the shared tasks' branch's latest run whose
 * merges come in now (`brought`), beside its own, each once. One that came in
 * before was tested here since, or still is marked here. Pure.
 */
export const withBaseUntested = (ran: Ran, base: Ran | undefined, brought: readonly string[]): Ran => {
  const theirs = (base?.untested ?? []).filter(e => brought.includes(e.task) && !(ran.untested ?? []).some(x => x.task === e.task))
  return theirs.length === 0 ? ran : { ...ran, untested: [...(ran.untested ?? []), ...theirs].slice(-SINCE) }
}

/** The commands that caught what a merge broke: those failing each case it broke, and each that failed telling none apart. Pure. */
export const caughtBy = (by: Readonly<Record<string, readonly string[]>>, cases: readonly string[], commands: readonly string[]): string[] => [
  ...new Set([...cases.flatMap(id => by[id] ?? []), ...commands]),
]

/** The tasks merged untested that what failed now may be from: those none of whose commands ran, and those whose untested ones caught it. Pure. */
export const suspectsOf = (untested: readonly UntestedTask[] | undefined, caught: readonly string[]): string[] =>
  (untested ?? []).filter(e => e.cmds === undefined || e.cmds.some(c => caught.includes(c))).map(e => e.task)

/** What crew adds, for a merge taken back or a run that failed, when tasks before it went in with those tests giving no result. Pure. */
export const suspectsSaid = (tasks: readonly string[], what = '退步'): string =>
  tasks.length === 0 ? '' : `在這之前 ${tasks.join('、')} 合回時，這些測試沒跑出結果（沒測到），${what}也可能是它們造成的。`

/** A run's summary for the flow, with the tasks merged untested its failing commands may have failed for. Pure. */
export const withSuspects = (summary: string, tasks: readonly string[]): string => (tasks.length === 0 ? summary : `${summary}；${suspectsSaid(tasks, '失敗')}`)

/** The tasks a suspects line names, read back from crew's words (for the person's question on a merge crew kept taking back). Pure. */
export const suspectsIn = (said: string): string | undefined => {
  const tasks = [...new Set([...said.matchAll(/在這之前 (\S+) 合回時，這些測試沒跑出結果/g)].flatMap(m => (m[1] ?? '').split('、')))]
  return tasks.length === 0 ? undefined : tasks.join('、')
}

/** The tasks merged untested a feature's own branch keeps: its own and the shared tasks' (`mine`); another feature's work is not on it. Pure. */
export const ownUntested = (ran: Ran, mine: (task: string) => boolean): Ran => {
  const own = (ran.untested ?? []).filter(e => mine(e.task))
  const { untested: _all, ...rest } = ran
  return own.length === 0 ? rest : { ...rest, untested: own }
}

/** What crew says when a merge went in untested: that it did, who fixes the commands, when it is compared, and last why (the log's line shows the start). Pure. */
export const untestedSaid = (u: Untested, brain: boolean): string =>
  `${u.whole ? '合回後的測試沒跑出結果' : '合回後有測試指令沒跑出結果'}，這次${u.whole ? '' : '有一部分'}沒測到。${
    brain ? '已請大腦修測試指令' : '測試指令可以在 crew 網頁「設定」分頁修改'
  }，下一次有結果時，crew 會和上一次有結果的那次比對。原因：${u.why}`

/** The toast of a merge that went in untested, with the start of why. Pure. */
export const untestedToast = (task: string, into: string, commit: string, u: Untested, brain: boolean): string =>
  `crew：${task} 合回 ${into} 了（${commit.slice(0, 7)}），但${u.whole ? '測試沒跑出結果' : '有測試指令沒跑出結果'}，這次${u.whole ? '' : '有一部分'}沒測到（${cut(u.why, WHY_TOAST)}）。${
    brain ? '已請大腦修測試指令；' : ''
  }下一次有結果時再比對。`
