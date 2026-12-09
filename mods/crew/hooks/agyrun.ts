/**
 * A role's turn on Antigravity (agy), as a Cursor role's is (external.ts,
 * cursorTurn): crew runs each piece of its work itself with `agy -p` in
 * crew's own home, applies the actions it hands back as the role's own tool
 * calls, and commits for the full-stack. Before each run crew checks
 * everything spec 3.6 names (agyswitch.ts, agyPrep) and whether the model's
 * usage is used up (`agy usage`); a tool past crew's guard stops the run at
 * once and the brain is told. Whatever agy does not get through goes to the
 * routing table's next step, on Claude, without asking (cursorFallback).
 */
import { atom, read, update } from 'claude-code'
import type { CrewLive } from '../types'
import { appliedLine, retryText, unwrittenSaid, type ActionResult } from './actions'
import { agyArgv, agyCard, agyCasesSaid, agyFailureOf, agyWatch, agyWhy, keptOutChange, readAgyEvents, readAgyUsage, scrubArgv, usageBlock, quotaFailure, type AgyEnd, type AgyFailure } from './agy'
import { agyFailed, agyLoginOf, agyOn, agyPrep, AGY_OFF, type AgyPrep } from './agyswitch'
import { agyGroup, agyIdleWatch } from './agyidle'
import { AGY_LADDER, agyStart } from './agytable'
import { CURSOR_AGAIN, cursorUnread } from './cursor'
import { markTried } from './cursorswitch'
import { codexViews, cursorFallback, refusedSaid, type ExternalTurn, type Origin } from './external'
import { CODEX_GROUP, codexRunsKey, endLeftovers, keepRunStart, renewRunStart, RUN_RENEW_MS, type RunStart } from './extrun'
import { codexBuild, commitForCodex, commitLine, prepForCodex, type CodexBuild, type CodexCommit } from './extgit'
import { gitBack, gitKeep } from './gitkept'
import { emptyLive, stampOf } from './live'
import { todayOf } from './usageday'
import { redact } from './memory'
import { cut } from './prd'
import type { CrewRole } from './roles'
import { maskedTail, readRun, RUN_QUIET_SAID } from './runread'
import { syslog } from './syslog'
import { currentWork } from './workgit'
import { ACTION_RETRIES, applyActions, changesIn, codexEnded, files, gitIn, keepRun, laneName, laneRole, loadBoard, markCodex, note, roleOf, sessionOf, slotNote, squeeze, withLane, type Lane } from './register'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** One run's end: what agy said, what it wrote to stderr, and what crew found before it that kept it from starting. */
export type AgyRunEnd = AgyEnd & { stderr: string; before?: AgyFailure; model?: string; checkEnv?: Record<string, string>; gitChanged?: string }

/** Why crew could not mark a worktree (markCodex) names Codex, the engine the mark was made for: said of a run on Antigravity, it names Antigravity. */
const markedOnAgy = (why: string): string => why.replace('是 Codex 寫過的工作目錄', '是 Antigravity 寫過的工作目錄').replace('不讓全端在 Codex 上跑', '不讓全端在 Antigravity 上跑')

/**
 * One piece of a role's work on agy: runs, the actions handed back applied,
 * refused ones sent back twice at most, an answer crew cannot read asked
 * again once on the same conversation; the full-stack's changes committed by
 * crew at the end. Anything else is the table's next step, on Claude.
 */
export async function agyTurn($: any, turn: ExternalTurn, first: string, origin: Origin): Promise<void> {
  const { lane, agentId } = turn
  const role = roleOf(lane)
  const commit = role === 'fullstack'
  await markTried($, origin.kind === 'start' ? origin.where.item : origin.item, role, 'agy')
  const results: ActionResult[] = []
  const reports: string[] = []
  let build: CodexBuild | undefined
  let message = first
  let said: string | undefined
  const ours = async (): Promise<boolean> => laneRole(await read($, live), lane).agentId === agentId
  let askedAgain = false
  for (let round = 0; round <= ACTION_RETRIES; round += 1) {
    if (!(await ours())) return
    if (round === 0 && commit) {
      build = await codexBuild($, lane)
      if (build?.flow === true) {
        message = `${markedOnAgy(await prepForCodex($, build))}${first}`
        if (!(await ours())) return
      }
    }
    if (!(await agyOn($))) return cursorFallback($, turn, origin, AGY_OFF, results)
    let end = await agyRun($, lane, agentId, message)
    // An answer crew cannot read is asked for once more, on the same conversation: the files it changed stay.
    if (end.output === undefined && end.outside === undefined && end.before === undefined && end.gitChanged === undefined && end.unread !== undefined && !askedAgain) {
      askedAgain = true
      if (!(await ours())) return
      end = await agyRun($, lane, agentId, cursorUnread(commit))
    }
    // It changed its worktree's .git, which crew put back (gitBack): the run does not count, as one that used a tool it may not.
    if (end.gitChanged !== undefined) return cursorFallback($, turn, origin, end.gitChanged, results)
    if (end.output === undefined || end.outside !== undefined) {
      const failure = end.before ?? (askedAgain && end.unread !== undefined && end.outside === undefined ? { kind: 'failed' as const, text: 'crew 讀不懂它的最後回覆，再問一次還是一樣' } : await failureOf($, end))
      await agyFailed($, failure)
      const now: number = await $.clock.now()
      return cursorFallback($, turn, origin, agyWhy(failure, await agyLoginOf($), t => stampOf(t, now)), results)
    }
    if (end.output.report.trim() !== '') reports.push(end.output.report.trim())
    if ((end.output.commit ?? '').trim() !== '') said = end.output.commit
    const done = await applyActions($, agentId, end.output.actions)
    results.push(...done)
    const refused = done.filter(r => !r.ok)
    if (refused.length === 0) break
    if (round === ACTION_RETRIES) {
      const first = refusedSaid(refused[0], 80)
      return cursorFallback($, turn, origin, `它交回的 ${refused.length} 個動作改了兩次還是沒有生效（${first.tool}：${first.why}）`, results)
    }
    message = retryText(refused)
  }
  let line = ''
  let made: CodexCommit | undefined
  if (build !== undefined) {
    const kept = await keptOutChanged($, build.dir)
    if (kept !== undefined) {
      // crew's guard and agy's own rules should have refused it: never committed, and the brain told, as crew's own trouble.
      syslog($, `crew: ${laneName(lane)} 在 Antigravity 上改到了 ${kept}（.git 或 .agents 底下），守門程式沒有擋住；crew 沒有替它 commit。`, { to: 'brain', now: true })
      made = { state: 'failed', why: `它改到了 ${kept}：.git 和 .agents 底下的檔案（不分大小寫，也包括 macOS 當成同一個名字的其他寫法）不能由 Antigravity 改，agy 會在沙箱外直接執行 .agents 裡的設定。先把這些修改拿掉（還原或刪掉新增的檔案）`, builder: true }
    } else {
      made = await commitForCodex($, lane, build, said)
      if (made.state === 'failed') made = { ...made, why: markedOnAgy(made.why) }
    }
    line = commitLine(made, said, 'Antigravity')
  }
  await codexEnded($, turn, { reason: 'answer', answer: [reports.join('\n\n'), appliedLine(results), line].filter(x => x !== '').join('\n\n'), ...(made === undefined ? {} : { commit: made }) })
}

/**
 * What a run on agy changed in its worktree that it may not have: a path in a
 * `.git` folder or in `.agents`, in any case of letters (keptOutChange). Read
 * from git as crew's commit for it reads it, past what the person's prep left;
 * none when git cannot say, and crew's commit then says why.
 */
async function keptOutChanged($: any, dir: string): Promise<string | undefined> {
  try {
    const where = await markCodex($, dir)
    if ('error' in where) return undefined
    const status = await gitIn($, dir, ['status', '--porcelain'], where.gitDir)
    if (status.exitCode !== 0) return undefined
    return keptOutChange(await changesIn($, dir, status.stdout))
  } catch {
    return undefined
  }
}

/** The test cases a piece of the full-stack's work names, from the board (agyCasesSaid): '' when there is no board crew can read. */
async function casesFor($: any, text: string): Promise<string> {
  try {
    return agyCasesSaid(await loadBoard($), text)
  } catch (err) {
    syslog($, `crew: could not read the board for the test cases of a run on Antigravity: ${redact(String(err))}`, { to: 'debug' })
    return ''
  }
}

/** Why a run did not get through: a limit met during it is read once from `agy usage`, for which limit and its reset. */
async function failureOf($: any, end: AgyRunEnd): Promise<AgyFailure> {
  const plain = agyFailureOf(end, end.stderr) ?? { kind: 'failed' as const, text: 'Antigravity 沒有交回結果' }
  // `agy usage` runs only in crew's own environment for agy: a run that never got one has no usage read.
  if (plain.kind !== 'quota' || end.checkEnv === undefined) return plain
  const limit = await agyQuotaWhy($, end.model ?? AGY_LADDER[0] ?? '', end.checkEnv)
  return agyFailureOf(end, end.stderr, limit) ?? plain
}

/**
 * Which limit of the model's family `agy usage` shows used up, and when it
 * resets: none when it shows none, or crew cannot read it. `env` is crew's own
 * for agy (agyPrep's checkEnv), never left out: without it agy would read the
 * person's own home and account (spec 3.3).
 */
export async function agyQuotaWhy($: any, model: string, env: Record<string, string>): Promise<{ kind: string; reset?: string } | undefined> {
  const bin = (await read($, live)).agy?.bin
  if (bin === undefined) return undefined
  try {
    const r = await $.process.run(scrubArgv(bin, ['usage']), { env, timeoutMs: 30_000 })
    if (r.exitCode !== 0) return undefined
    return usageBlock(readAgyUsage(String(r.stdout)), model)
  } catch (err) {
    syslog($, `crew: could not read Antigravity's usage: ${redact(String(err))}`, { to: 'debug' })
    return undefined
  }
}

const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, wakes: 0, rotations: 0 }

/** Live with a role's agy tokens added: its own plan's, counted apart from the others'. */
export const spendAgy = (l: CrewLive, role: CrewRole, u: { input: number; output: number; cacheRead: number; cacheWrite: number }, day: string): CrewLive => {
  const fresh = l.usageDay !== day
  const book = fresh ? {} : (l.agyUsage ?? {})
  const was = book[role] ?? ZERO
  return {
    ...l,
    usageDay: day,
    ...(fresh ? { usage: {}, tiers: {}, codexUsage: {}, cursorUsage: {} } : {}),
    agyUsage: { ...book, [role]: { ...was, input: was.input + u.input, output: was.output + u.output, cacheRead: was.cacheRead + u.cacheRead, cacheWrite: was.cacheWrite + u.cacheWrite } },
  }
}

/**
 * One `agy -p` run in crew's own home for agy (spec 3.1): every check before
 * it first (agyPrep), then the model's usage; the conversation goes on when
 * the role has one; the first run's prompt carries the role's card. The run
 * is in a process group of its own (CODEX_GROUP) with nothing on its stdin,
 * the host's variables that would sign agy in otherwise taken out
 * (scrubArgv). The full-stack writes its worktree, marked first; every other
 * role only reads. A tool no role may use that ran stops the run, and the
 * brain is told: crew's guard did not hold.
 */
async function agyRun($: any, lane: Lane, agentId: string, text: string): Promise<AgyRunEnd> {
  const role = roleOf(lane)
  const writes = role === 'fullstack'
  const r = laneRole(await read($, live), lane)
  const none = (before: AgyFailure): AgyRunEnd => ({ spawned: 0, commands: [], refused: [], stderr: '', before })
  const dir = writes ? (r.dir ?? (await currentWork($))?.dir) : files.root
  if (dir === undefined || dir === '') return none({ kind: 'failed', text: '全端沒有 crew 的工作目錄，這一輪沒有跑', unrun: 'dir' })
  if (writes) {
    const marked = await markCodex($, dir).catch((err: unknown) => ({ error: cut(squeeze(redact(String(err))), 200) }))
    if ('error' in marked) return none({ kind: 'failed', text: `crew 沒有讓全端在 Antigravity 上跑：${markedOnAgy(marked.error)}`, unrun: 'dir' })
  }
  const prep: AgyPrep = await agyPrep($, dir, writes)
  if (!prep.ok) return none(prep.failure)
  const model = r.model ?? agyStart(role)
  // The model's family used up before the run: no run (spec 2.5), the same words as one that met it.
  const used = await agyQuotaWhy($, model, prep.checkEnv)
  if (used !== undefined) return none(quotaFailure(used))
  // The worktree's .git as it stands before the run: read again once it ends, before any git of crew's there (gitBack).
  const keep = writes ? await gitKeep($, dir) : undefined
  if (keep !== undefined && 'error' in keep) return none({ kind: 'failed', text: `crew 讀不到工作資料夾的 .git（${keep.error}），這一輪沒有跑`, unrun: 'dir' })
  const fresh = r.thread === undefined
  const views = await codexViews($)
  // The full-stack reads no board in its worktree: the steps of the test cases its work names go with it.
  const cases = writes ? await casesFor($, text) : ''
  const work = [text, cases].filter(x => x !== '').join('\n\n')
  const prompt = fresh ? `${agyCard(role, views)}\n\n---\n\n${work}` : [work, unwrittenSaid(views), CURSOR_AGAIN].filter(x => x !== '').join('\n\n')
  const run = agyArgv({ bin: prep.bin, prompt, model, settings: prep.settings, ...(fresh ? {} : { conversation: r.thread }) })
  // Codex's and Cursor's group script, with agy's pid said on stderr: crew ends the background commands agy waits on by it (agyidle.ts).
  const argv = ['/bin/sh', '-c', agyGroup(CODEX_GROUP) ?? CODEX_GROUP, 'crew-agy', ...scrubArgv(prep.bin, run.slice(1))]
  const began: number = await $.clock.now()
  const runKey = `${agentId}@${began}`
  const runsAt = codexRunsKey()
  const start: RunStart = { lane, agentId, dir, since: began, owner: await sessionOf($), alive: began }
  const underWay: { on: boolean; told?: boolean } = { on: writes }
  let renew: { cancel: () => void } | undefined
  if (writes) {
    await keepRunStart($, runKey, start, runsAt).catch((err: unknown) => {
      underWay.told = true
      syslog($, `crew: could not note ${laneName(lane)}'s Antigravity run start: ${redact(String(err))}`)
    })
    try {
      renew = $.clock.every(RUN_RENEW_MS, () => void renewRunStart($, runKey, start, runsAt, underWay).catch((err: unknown) => syslog($, `crew: could not say ${laneName(lane)}'s Antigravity run is still under way: ${redact(String(err))}`, { to: 'debug' })))
    } catch (err) {
      syslog($, `crew: could not keep saying ${laneName(lane)}'s Antigravity run is under way: ${redact(String(err))}`)
    }
  }
  let out = ''
  let err = ''
  let exit: { code?: number | null; signal?: string | null } | undefined
  let outside: string | undefined
  let quiet = false
  let changed: string | undefined
  const watch = agyWatch(writes)
  // Its model done and only background commands left that never end: crew ends those commands, not agy, which then hands its answer in.
  const idle = agyIdleWatch($, `${laneName(lane)}'s Antigravity run`)
  let idleEnd: { said: string; idle?: number } | undefined
  try {
    // No input: its stdin is closed from the start, as /dev/null is.
    const child = $.process.spawn({ argv, cwd: prep.ws, env: prep.env })
    const how = await readRun($, `${laneName(lane)}'s Antigravity run`, child, piece => {
      if (piece.stream === 'stdout') {
        idle.out()
        out += piece.text
        outside = watch.feed(piece.text)
        // Leaving the read ends the run, its process group with it.
        return outside !== undefined
      }
      // crew's own line with agy's pid is no word of agy's.
      err = `${err}${idle.err(piece.text)}`.slice(-4000)
      return false
    })
    idleEnd = await idle.end()
    quiet = how === 'quiet'
    if (quiet) void child.result.catch(() => undefined)
    else exit = how === 'ended' ? ((await child.result) as typeof exit) : ((await child.result.catch(() => undefined)) as typeof exit)
    if (writes) await endLeftovers($, lane, dir, began, undefined, 'Antigravity')
  } finally {
    // No wait on background commands outlives the run.
    idleEnd ??= await idle.end()
    underWay.on = false
    renew?.cancel()
    // Before any git of crew's in its worktree: what follows reads git there (keptOutChanged, the commit).
    if (keep !== undefined) changed = await gitBack($, dir, keep, `${laneName(lane)} 在 Antigravity 上`)
  }
  if (writes) await keepRunStart($, runKey, undefined, runsAt).catch((e: unknown) => syslog($, `crew: could not let go of ${laneName(lane)}'s Antigravity run start: ${redact(String(e))}`))
  err = `${err}${idleEnd.said}`.slice(-4000)
  // crew's guard should have refused it before it ran: the brain is told at once, as crew's own trouble.
  if (outside !== undefined) syslog($, `crew: ${laneName(lane)} 在 Antigravity 上用了角色不能用的工具（${outside}），守門程式沒有擋住；crew 已經停掉那一輪，工作改回 Claude。`, { to: 'brain', now: true })
  const events = readAgyEvents(out, writes)
  const { output: _output, ...cutShort } = events
  const loose = out
    .split('\n')
    .filter(l => l.trim() !== '' && !l.trimStart().startsWith('{'))
    .join('\n')
  const said = events.output !== undefined || events.failed !== undefined || events.unread !== undefined
  const rest = { stderr: maskedTail(err.trim()), model, checkEnv: prep.checkEnv }
  const end: AgyRunEnd =
    changed !== undefined
      ? { ...cutShort, gitChanged: changed, failed: changed, ...rest }
      : outside !== undefined
        ? { ...cutShort, outside, ...rest }
        : said
          ? { ...events, ...rest }
          : quiet
            ? { ...events, failed: RUN_QUIET_SAID, ...rest }
            : { ...events, failed: `${typeof exit?.code === 'number' && exit.code !== 0 ? `結束碼 ${exit.code}：` : ''}${maskedTail(`${err}\n${loose}`.trim()) || 'Antigravity 沒有交回結果'}`, ...rest }
  const day = await todayOf($)
  await update($, live, s => {
    const thread = end.thread ?? r.thread
    const spent = end.usage === undefined ? s : spendAgy(s, role, { input: Math.max(0, end.usage.input - end.usage.cached), output: end.usage.output, cacheRead: end.usage.cached, cacheWrite: 0 }, day)
    if (laneRole(s, lane).agentId !== agentId) return spent
    return withLane(spent, lane, { ...laneRole(spent, lane), ...(thread === undefined ? {} : { thread }) })
  })
  // A run that answered says agy's usage is back.
  if (end.output !== undefined && (await read($, live)).agy?.limited !== undefined) await update($, live, l => (l.agy === undefined ? l : { ...l, agy: { state: l.agy.state, ...(l.agy.bin === undefined ? {} : { bin: l.agy.bin }), ...(l.agy.models === undefined ? {} : { models: l.agy.models }), at: l.agy.at } }))
  await note($, {
    kind: 'agy',
    role,
    ...slotNote(lane),
    thread: end.thread ?? r.thread ?? '',
    // The model's id under its own name: `model` on a row is the name the role's start said, and the log tab reads a different one as a move to another model.
    modelId: model,
    exit: exit?.code ?? null,
    commands: end.commands.length,
    printed: end.commands.reduce((n, c) => n + c.chars, 0),
    ...(end.outside === undefined ? {} : { outside: end.outside }),
    ...(end.refused.length === 0 ? {} : { refused: end.refused.length }),
    ...(end.failed === undefined ? {} : { failed: cut(redact(end.failed), 200) }),
    // The background commands crew ended for agy to hand its answer in (agyidle.ts): in the record alone, the person sees the run as any other.
    ...(idleEnd.idle === undefined ? {} : { idle: idleEnd.idle }),
  })
  await keepRun($, lane, { engine: 'agy', prompt: text, steps: end.steps ?? [], ...(end.output === undefined ? {} : { report: end.output.report }), ...(end.failed === undefined ? {} : { failed: end.failed }), ...(end.outside === undefined ? {} : { failed: `crew 停掉了這一輪：它用了 ${end.outside}` }) })
  return end
}
