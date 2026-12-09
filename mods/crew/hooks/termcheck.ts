/**
 * QA in a terminal, for a project the person said has no app: QA (crew:runner)
 * runs commands by the test cases' steps in its own worktree, and crew records
 * each Bash call of its own, with what it printed, for the person's card. The
 * card shows crew's record, never QA's words: a command QA names in its
 * report counts only when crew saw it run in the round.
 *
 * Every function reads register.tsx's values inside itself, never at the top
 * level (the two modules import each other).
 */
import { atom, read, update } from 'claude-code'
import type { CheckReport } from './app'
import { checkoutMoved, type Checkout } from './gitsaid'
import { mayAct } from './helmflag'
import { emptyLive } from './live'
import { redact } from './memory'
import { accountsUnread, accountValuesOf, checkoutState, checkRun, endCheck, heldForQa, holdQa, keepPrivate, letGoQa, note, ON_TIMER, qaBranch, readCrew, relativeOf, tellBrain, toast } from './register'
import { matchCmds, pageRuns, PAGE_ALL, PAGE_BUDGET, recordOf, RUNS_MAX, runsName, type CaseRuns, type TermRun } from './termrun'
import { ensureQaDir } from './workgit'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** Said to QA for a command it put in the background: crew sees no output of one, so it is no evidence. */
export const BACKGROUND_SAID = 'crew 的 QA 在終端機驗證時，指令不要放到背景執行（run_in_background）：crew 要看到指令的輸出才能當證據。拿掉 run_in_background 再執行一次。'

/** Said to QA past RUNS_MAX commands in a round: the record (and the card) stays bounded. */
export const OVER_SAID = `這一輪已經執行了 ${RUNS_MAX} 個指令，crew 不再記新的：用已經執行過的指令回報（check_report 的 cmds）。`

/** Said to QA when crew could not keep the round's record: no report is taken that the card could not back. */
export const runsLost = (path: string): string => `crew 存不了這一輪指令的紀錄（${path} 寫不進去）。這不是改回報能解決的：結束這一輪，最後用一句話說 crew 存不了指令紀錄就好。`

/**
 * The round under way, in this module's memory: what crew recorded (masked),
 * the commands as QA wrote them (kept here only, to match its report's
 * `cmds`), the calls on their way (so calls sent together cannot pass
 * RUNS_MAX), and the person's checkout as the round began.
 */
const term: { key: string; runs: TermRun[]; raw: { n: number; raw: string }[]; busy: number; was?: Checkout } = { key: '', runs: [], raw: [], busy: 0 }

const keyOf = (feature: string, round: number): string => `${feature}:${round}`

/** The Bash call is one of the terminal QA's under way. */
const ours = (e: any): boolean => {
  const run = checkRun.now
  return run?.terminal === true && run.agentId !== undefined && e.agentId === run.agentId && term.key === keyOf(run.feature, run.round)
}

/** Whether the flow asked for this check in a terminal: the project has no app, and the check records it. */
export async function termOn($: any, feature: string, round: number): Promise<boolean> {
  const c = (await read($, live)).flow.checks?.[feature]
  return c?.state === 'running' && c.round === round && c.terminal === true
}

/**
 * A terminal check's start, as a check in the app starts but with no app:
 * QA's worktree taken and moved to the feature's newest commit (detached,
 * its tracked files put back), the person's checkout noted to tell what
 * changes in it meanwhile, and QA started at the engine's next frame.
 */
export async function runTerminal($: any, feature: string, round: number, prompt: string): Promise<void> {
  if (!(await mayAct($))) return
  const l = await read($, live)
  if (l.prdPath === null) return
  const prd = l.prdPath
  // A test accounts file crew cannot read whole would have every report refused: QA is not started for one, as in the app.
  const values = await accountValuesOf($)
  if (values.unknown !== undefined) return endCheck($, feature, { error: accountsUnread(values.unknown, 'QA 這一輪沒有開始'), unread: true }, ON_TIMER)
  const now: number = await $.clock.now()
  checkRun.now = { feature, round, prompt, dir: '', url: '', prd, log: '', terminal: true }
  term.key = keyOf(feature, round)
  term.runs = []
  term.raw = []
  term.busy = 0
  delete term.was
  await update($, live, s => ({ ...s, checking: { feature, round, since: now, phase: 'starting' as const, prd, terminal: true as const } }))
  await holdQa($, 'check')
  if (checkRun.now?.feature !== feature) {
    letGoQa('check')
    return
  }
  const wd = await ensureQaDir($, undefined, await qaBranch($, feature))
  if ('error' in wd) return endCheck($, feature, { error: wd.error }, ON_TIMER)
  checkRun.now = { ...checkRun.now, dir: wd.dir, sha: wd.sha }
  await note($, { kind: 'check_start', feature, round, sha: wd.sha.slice(0, 7), terminal: true })
  term.was = await checkoutState($)
  await update($, live, s => (s.checking === undefined ? s : { ...s, checking: { ...s.checking, dir: wd.dir } }))
  await heldForQa($, feature)
}

/** A Bash call of the terminal QA's, before it runs: one put in the background, or past RUNS_MAX, is refused. Others go to the person's permission settings. */
export function termBefore(e: any): { deny: string } | undefined {
  if (!ours(e)) return undefined
  if (e.run_in_background === true) return { deny: BACKGROUND_SAID }
  if (term.runs.length + term.busy >= RUNS_MAX) return { deny: OVER_SAID }
  term.busy += 1
  return undefined
}

/** The terminal QA's Bash call once it ran: recorded, masked and cut, as Claude Code gave it back. The result goes on unchanged. */
export async function termAfter($: any, e: any, r: any): Promise<any> {
  if (!ours(e)) return r
  term.busy = Math.max(0, term.busy - 1)
  // Refused (by the person's settings or a hook beneath): it never ran, so it is no evidence.
  if (r?.deny !== undefined) return r
  const raw = String(e.command ?? '')
  const n = term.raw.length + 1
  term.raw.push({ n, raw })
  term.runs.push(recordOf(n, raw, r, await $.clock.now(), await accountValuesOf($)))
  return r
}

/** QA's `cmds` for each test case matched to what crew recorded this round: found ones go on the case (`runs`), the rest are said back. */
export function termCases(raw: readonly Record<string, unknown>[], cases: CheckReport['cases']): { unseen: string[] } {
  return matchCmds(raw, cases, term.raw)
}

/**
 * The rounds whose record crew could not keep, by feature and round, in crew's
 * words for the person (the folder as they read it, and the cause as far as
 * crew knows it): crew's own problem, as screenshots it could not keep are
 * (shotkeep.ts). Taken once the run is over (termLost), for the same question.
 */
const lostRuns = new Map<string, string>()

/** What crew tells the person of a round's record it could not keep, if it could not; asked once, as the run ends. */
export function termLost(run: { feature: string; round: number }): string | undefined {
  const key = keyOf(run.feature, run.round)
  const why = lostRuns.get(key)
  lostRuns.delete(key)
  return why
}

/**
 * The round's record kept beside the PRD's designs (`dir`), readable by this
 * user alone, and read back the same: why not when it was not, and the round
 * marked for crew's question to the person (termLost); a later report of the
 * round whose record is kept takes the mark off. Written before the report,
 * so a report never names a record that is not there.
 */
export async function termKept($: any, run: { feature: string; round: number; sha?: string; dir: string }, dir: string): Promise<string | undefined> {
  const key = keyOf(run.feature, run.round)
  lostRuns.delete(key)
  const path = `${dir}/${runsName(run.feature, run.round)}`
  const text = JSON.stringify({ feature: run.feature, round: run.round, ...(run.sha === undefined ? {} : { sha: run.sha }), dir: relativeOf(run.dir), runs: term.runs }, null, 2)
  // A write crew cannot confirm is no record: unsure, the report is not taken. One that throws (a full disk, a folder crew may
  // not write) is the same: QA hears why, never the error crew's tool would end on.
  let cause = ''
  try {
    if (!(await keepPrivate($, path, text))) cause = '它是連結，或指到專案外，crew 不把檔案寫到那裡'
    else if ((await readCrew($, path)) !== text) cause = '寫進去之後讀回來的內容不一樣'
  } catch (err) {
    cause = `寫不進去（${redact(err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim().slice(0, 160)}）`
  }
  if (cause === '') return undefined
  lostRuns.set(key, `crew 沒辦法把這一輪的指令紀錄存進 ${relativeOf(dir)}：${cause}`)
  return runsLost(relativeOf(path))
}

/**
 * A terminal round is over: what changed in the person's checkout during it
 * is said, once, as for the full-stack's runs. crew cannot tell who changed
 * it: the person may have, or a full-stack running meanwhile.
 */
export async function termEnded($: any): Promise<void> {
  const was = term.was
  delete term.was
  const run = checkRun.now
  if (was === undefined || run === undefined) return
  const now = await checkoutState($)
  const moved = now === undefined ? [] : checkoutMoved(was, now)
  if (moved.length === 0) return
  const text = `QA 在終端機驗證 ${run.feature} 這一輪期間，${moved.join('；')}。如果不是你自己改的，請檢查：QA 應該只在 crew 的 QA 工作目錄裡執行指令。`
  toast($, `crew：${text}`)
  await note($, { kind: 'checkout_touched', what: moved, by: 'qa' })
  if ((await read($, live)).lead === 'brain') tellBrain(text)
}

/** A card waiting for the person: its commands go on the page first. */
const WAITING: readonly string[] = ['waiting', 'again', 'proving', 'auto']

/** One command of a record file, as crew wrote it: anything else in the file is left out. */
const isRun = (x: unknown): x is TermRun => {
  const r = x as Partial<TermRun> | null
  return typeof r === 'object' && r !== null && typeof r.n === 'number' && typeof r.cmd === 'string' && typeof r.out === 'string' && (r.code === null || typeof r.code === 'number')
}

/**
 * The commands on each card checked in a terminal, as the page shows them:
 * read from each round's record (in `dir`), the cards waiting for the person
 * first, the whole page within PAGE_ALL bytes and each card within
 * PAGE_BUDGET characters of output (pageRuns). Keyed by feature, with the
 * record's path. A card shows its handed-over round's report (`accepts`).
 */
export async function cardRunsAll($: any, dir: string, accepts: Record<string, { state: string; round: number }>, reports: Record<string, CheckReport[]>): Promise<Map<string, { cases: Record<string, CaseRuns>; file: string }>> {
  const out = new Map<string, { cases: Record<string, CaseRuns>; file: string }>()
  const left = { card: 0, page: PAGE_ALL }
  const rank = (state: string): number => (WAITING.includes(state) ? 0 : 1)
  for (const [feature, a] of Object.entries(accepts).sort(([, x], [, y]) => rank(x.state) - rank(y.state))) {
    const rounds = reports[feature]
    const r = Array.isArray(rounds) ? rounds.find(x => x?.round === a.round) : undefined
    if (r?.terminal !== true) continue
    const path = `${dir}/${runsName(feature, r.round)}`
    let runs: TermRun[] = []
    try {
      const kept = JSON.parse((await readCrew($, path)) ?? '{}') as { runs?: unknown }
      if (Array.isArray(kept.runs)) runs = kept.runs.filter(isRun)
    } catch {
      // A record crew cannot read: the card says where it should be, with no commands.
    }
    left.card = PAGE_BUDGET
    const cases: Record<string, CaseRuns> = {}
    for (const x of Array.isArray(r.cases) ? r.cases : []) if (Array.isArray(x.runs) && x.runs.length > 0) cases[x.id] = pageRuns(x.runs, runs, left)
    out.set(feature, { cases, file: relativeOf(path) })
  }
  return out
}
