/**
 * A run's test commands as the person and the brain are told of them, with
 * the brain's commands (brainfix.ts) counted apart from the person's: what
 * the finish says G6 with, and what the crew tool's status shows. Pure: kept
 * out of register.tsx, which must stay under the size a hooks file loads at.
 */

import { brainKeyOf, brainPlan, brainRuns, crewSaid, type BrainRecord } from './brainfix'
import { foundCmd, testedOf, testedSaid, type FoundPlan, type Tested } from './found'
import { redact } from './memory'

/**
 * A run's test commands told from its plan, the commands that could not run
 * (by key) and the brain's that run: one of the brain's that ran to its end
 * but could not be read (brainfix.ts) is said so, not as one that could not
 * start. Pure.
 */
export const testedRun = (plan: FoundPlan, broken: Readonly<Record<string, string>>, brain: BrainRecord): Tested => {
  const t = testedOf(
    plan,
    broken,
    brainRuns(brain, plan.mine).map(b => ({ key: brainKeyOf(b.argv), cmd: redact(foundCmd(b)) })),
  )
  return { ...t, out: t.out.map(o => (o.how === '跑不起來' && crewSaid(o.why) ? { ...o, how: '讀不出結果' } : o)) }
}

/**
 * The test commands as the last look at the project found them, planned with
 * the person's and the brain's, in one line for the crew tool's status: how
 * many crew found and ran, each that did not and why, and how many are the
 * person's and the brain's. What the last run ran (`last`, kept by the flow)
 * when there is one: G6 stands on it; with what is set now, when that differs
 * (a command added, turned off or back on since), which the next run runs. Pure.
 */
export const testsLine = (rec: Parameters<typeof brainPlan>[1], user: readonly (readonly string[])[], brain: BrainRecord, last?: Tested): string => {
  const person = user.map(a => [...a])
  const runs = brainRuns(brain, person.length).length
  // What the last run ran, as the flow kept it: what G6 stands on, though a command changed since.
  const kept = last !== undefined && typeof last === 'object' && typeof last.found === 'number' && Array.isArray(last.out)
  const now = rec.last === undefined ? undefined : testedSaid(testedRun(brainPlan(rec.last.rows, rec, person, brain), rec.broken, brain))
  const then = kept ? testedSaid(last) : undefined
  const said =
    then !== undefined
      ? `上次跑測試時，${then}${now === undefined || now === then ? '' : `；照現在的設定，下次跑測試時：${now}`}`
      : (now ?? `crew 還沒找過（下次跑測試時找）；你自己設定的 ${person.length} 條${runs === 0 ? '' : `，大腦換上的 ${runs} 條`}`)
  // On the status's one line: a folder's name or a reason never starts another.
  return said.replace(/\s+/g, ' ').trim()
}

/**
 * Nothing crew found can run: no folder of a runner crew knows, or only python
 * with no pytest settings, python crew does not run for pytest missing, and
 * folders crew puts in no command. Pure.
 */
export const nothingFound = (plan: FoundPlan): boolean => plan.rows.every(r => r.status === 'norule' || r.status === 'nodep' || r.status === 'bad')

/** Nothing crew found can run, and none of it for pytest missing: what crew tells the person of once, at a merge too. Pure. */
export const noneFound = (plan: FoundPlan): boolean => nothingFound(plan) && !plan.rows.some(r => r.status === 'nodep')

/**
 * What a run with nothing to run says: its test commands, whether crew found
 * tests it does not run for pytest missing (said as they are, not as none
 * found), the run's first words, and what crew tells the person once when it
 * found nothing to run (`noTests` otherwise). Pure.
 */
export const idleSaid = (plan: FoundPlan, nothing: boolean, noTests: string): { tested: Tested; nodep: boolean; head: string; told: string } => {
  const tested = testedOf(plan)
  const nodep = plan.rows.some(r => r.status === 'nodep')
  const head = nodep ? `沒有跑測試：${testedSaid(tested)}。` : nothing ? '沒有跑測試：crew 在專案找不到測試指令，你也沒有設定。' : '沒有跑測試：crew 找到的指令你都關掉了，你也沒有設定自己的。'
  return { tested, nodep, head, told: nodep ? `${head}要跑測試，在「設定」分頁加一條。` : noTests }
}
