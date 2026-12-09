/**
 * What an external full-stack run (Codex, Cursor) leaves running, ended by
 * crew: the shell its engine runs in, the processes that broke away from it,
 * and the record of runs under way that the next load sweeps. Moved out of
 * register.tsx as it was (that file is near the 1 MiB a hooks file may be).
 */
import { elapsedMs } from './app'
import { externalRuns } from './external'
import { realPathOf, type GitRan } from './extgit'
import { LSOF_ENV, lsofName } from './lsof'
import { redact } from './memory'
import { atRoot, files, laneName, note, roleOf, serial, sessionOf, slotNote, squeeze, toast, type Lane } from './register'
import { syslog } from './syslog'

/**
 * The full-stack's `codex exec`, run by a shell in a process group of its own
 * (`set -m`): once it ends, or crew ends the shell, everything still in that
 * group is killed. What Codex leaves in the background otherwise would go on
 * writing the worktree (still in Codex's sandbox) after crew looked at it,
 * before crew's git or the tests run there. The run's input is the shell's.
 */
export const CODEX_GROUP = [
  'set -m',
  '"$@" <&0 &',
  'pid=$!',
  'trap \'kill -KILL -"$pid" 2>/dev/null; exit 143\' HUP INT TERM',
  'wait "$pid"',
  'st=$?',
  'kill -KILL -"$pid" 2>/dev/null',
  'exit "$st"',
].join('\n')

/** How long before a Codex run started a process may have started and still count as the run's (ps gives whole seconds). */
const LEFTOVER_SLACK_MS = 2_000

/** How many times crew looks again for what the processes it ended left behind (each may have started more before it ended). */
const LEFTOVER_PASSES = 10

/**
 * How lsof names a worktree as a process's working folder: asked of lsof
 * itself, run there (a shell that becomes lsof, of its own pid), so a link on
 * the way or a name of any letters reads as lsof prints it; as crew would
 * write it (lsofName) when lsof cannot be run there, which crew logs.
 */
export async function lsofNameOf($: any, dir: string): Promise<string | undefined> {
  try {
    const r = await $.process.run(['/bin/sh', '-c', 'exec /usr/sbin/lsof -a -d cwd -F n -w -p "$$"'], { cwd: dir, env: LSOF_ENV, timeoutMs: 30_000 })
    const name = String(r.stdout)
      .split('\n')
      .find(line => line.startsWith('n'))
    if (r.exitCode === 0 && name !== undefined && name.length > 1) return name.slice(1)
    syslog($, `crew: lsof could not name ${dir} as a working folder (exit ${r.exitCode}): ${redact(squeeze(String(r.stderr)))}`)
  } catch (err) {
    syslog($, `crew: lsof could not name ${dir} as a working folder: ${redact(String(err))}`)
  }
  const real = await realPathOf($, dir)
  if (real === undefined) {
    syslog($, `crew: ${dir} is gone; crew looks for nothing a Codex run left running there`)
    return undefined
  }
  return lsofName(real)
}

/**
 * What a full-stack's Codex run left running that left its process group (a
 * program that started a session of its own, like a daemon): each process
 * whose folder is its worktree or in it, that started during the run, and
 * that nothing holds but launchd (its parent gone with the run), is killed,
 * with its group when it leads one and every process it started (in a
 * session of its own or not). Still in Codex's sandbox, it writes only the
 * worktree, but after crew looked: a nested repo crew's git would open, a test
 * file the person's tests run outside the sandbox. Looked for again till none
 * is left, at most LEFTOVER_PASSES times: past that, crew says so. One that
 * moved out of the worktree first is not found (README: risks). Not finding
 * out (no lsof, a list cut short) is logged. `began`: when the run started;
 * `until`, for a run a reload or restart cut: the latest a process can have
 * started and still be the run's (sweepCut). One started later is the
 * person's, and stays, unless it was born while crew ended the run's (a
 * leftover starting another as it goes). `engine`: the engine the run was on,
 * as the person is told it.
 */
export async function endLeftovers($: any, lane: Lane, dir: string, began: number, until = Number.POSITIVE_INFINITY, engine = 'Codex'): Promise<void> {
  let killed = 0
  let still = false
  try {
    const name = await lsofNameOf($, dir)
    if (name === undefined) return
    const inside = (n: string) => n === name || n.startsWith(`${name}/`)
    const ended = new Set<string>()
    // Every process an earlier pass saw: one not among them was born while crew ended the run's.
    const seen = new Set<string>()
    for (let pass = 0; ; pass += 1) {
      const open = await $.process.run(['/usr/sbin/lsof', '-a', '-d', 'cwd', '-F', 'pn', '-w'], { ...atRoot(), env: LSOF_ENV, timeoutMs: 30_000 })
      if ((open as GitRan).isStdoutTruncated === true) syslog($, `crew: lsof's list of working folders was cut short; crew may miss what ${laneName(lane)}'s ${engine} run left running in ${dir}`)
      if (open.exitCode !== 0 && String(open.stdout).trim() === '') {
        syslog($, `crew: lsof could not list working folders (exit ${open.exitCode}); crew could not look for what ${laneName(lane)}'s ${engine} run left running in ${dir}: ${redact(squeeze(String(open.stderr)))}`)
        break
      }
      const there = new Set<string>()
      let pid = ''
      for (const line of String(open.stdout).split('\n')) {
        if (line.startsWith('p')) pid = line.slice(1)
        else if (line.startsWith('n') && /^\d+$/.test(pid) && inside(line.slice(1))) there.add(pid)
      }
      if (there.size === 0) break
      const ps = await $.process.run(['/bin/ps', '-A', '-o', 'pid=,ppid=,pgid=,etime='], { ...atRoot(), timeoutMs: 10_000 })
      const now: number = await $.clock.now()
      const rows = String(ps.stdout)
        .split('\n')
        .map(line => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(line))
        .filter((m): m is RegExpExecArray => m !== null)
        .map(m => ({ pid: m[1] ?? '', ppid: m[2] ?? '', pgid: m[3] ?? '', ran: elapsedMs(m[4] ?? '') }))
      // Left by the run: working in the worktree, started during it (or born as crew ended the run's), its parent gone.
      const fromRun = (r: { pid: string; ran?: number }) => r.ran !== undefined && now - r.ran >= began - LEFTOVER_SLACK_MS && (now - r.ran <= until || (pass > 0 && !seen.has(r.pid)))
      const roots = rows.filter(r => there.has(r.pid) && r.ppid === '1' && fromRun(r) && !ended.has(r.pid))
      for (const r of rows) seen.add(r.pid)
      if (roots.length === 0) break
      if (pass === LEFTOVER_PASSES) {
        still = true
        break
      }
      // Each with what it started, wherever that works: a chain of sessions, each the parent of the next, ends at once.
      const children = new Map<string, string[]>()
      for (const r of rows) children.set(r.ppid, [...(children.get(r.ppid) ?? []), r.pid])
      const leads = new Set(rows.filter(r => r.pid === r.pgid).map(r => r.pid))
      const targets: string[] = []
      const queue = roots.map(r => r.pid)
      while (queue.length > 0) {
        const p = queue.shift() ?? ''
        if (p === '' || p === '1' || ended.has(p) || targets.includes(p)) continue
        targets.push(p)
        queue.push(...(children.get(p) ?? []))
      }
      for (const p of targets) {
        ended.add(p)
        // Its group, when it leads one (a session of its own): what it started in it goes too.
        const r = await $.process.run(['/bin/kill', '-s', 'KILL', '--', leads.has(p) ? `-${p}` : p], { ...atRoot(), timeoutMs: 10_000 })
        if (r.exitCode === 0) killed += 1
      }
    }
  } catch (err) {
    syslog($, `crew: could not look for what ${laneName(lane)}'s ${engine} run left running in ${dir}: ${redact(String(err))}`)
  }
  if (still) {
    syslog($, `crew: ${laneName(lane)}'s ${engine} run left programs in ${dir} that kept starting more after ${LEFTOVER_PASSES} rounds of ending them`)
    toast($, `crew：${laneName(lane)} 在 ${engine} 上留下的背景程式一直生出新的，crew 結束了 ${killed} 個還是沒清完；它們還在 ${dir} 裡跑，可以用「活動監視器」找出來結束`)
  }
  if (killed === 0) return
  await note($, { kind: 'codex_leftover', role: roleOf(lane), ...slotNote(lane), killed, ...(still ? { still: true } : {}) }).catch(() => undefined)
  if (!still) toast($, `crew：${laneName(lane)} 在 ${engine} 上留下 ${killed} 個還在工作目錄裡跑的背景程式，crew 結束了它們`)
}

/** The engine a run was on, by its agent's id, as the person is told it (launchExternal reads the id the same way). */
const engineOf = (agentId: string): string => (agentId.startsWith('cursor:') ? 'Cursor' : agentId.startsWith('agy:') ? 'Antigravity' : 'Codex')

/** Codex full-stack runs under way, by agent and start, kept so the next load can end what a run a reload or restart cut left running (sweepCut). */
export const codexRunsKey = (): string => `codexRuns:${files.root}`

/** How often a Codex full-stack run under way says so again in its record: another conversation of this copy of crew leaves it be meanwhile. */
export const RUN_RENEW_MS = 20_000

/** How long a run's word holds: one not said again for this long is under way no more (the Claude Code that ran it closed, reloaded or stopped). */
const RUN_ALIVE_MS = 60_000

/**
 * A Codex full-stack run under way: its lane, agent, worktree and when it
 * began; the conversation it runs in (`owner`, '' where the engine cannot
 * say), and when it last said it is still under way (`alive`). Every
 * conversation of one copy of crew shares the record.
 */
export type RunStart = { lane: Lane; agentId: string; dir: string; since: number; owner: string; alive: number }

/** Puts a run's start under its key (`agentId@began`) in the record at `at`, or lets it go (none); whether the record held it before. */
async function putRunStart($: any, at: string, key: string, start: RunStart | undefined): Promise<boolean> {
  const v = ((await $.store.get(at)) as Record<string, RunStart> | undefined) ?? {}
  const was = typeof v === 'object' && v !== null ? v : {}
  const rest = Object.fromEntries(Object.entries(was).filter(([k]) => k !== key))
  const next = start === undefined ? rest : { ...rest, [key]: start }
  if (Object.keys(next).length === 0) await $.store.delete(at)
  else await $.store.set(at, next)
  return Object.hasOwn(was, key)
}

/** Keeps a run's start under its key, or lets it go (none): one record of the runs under way, written in turn. */
export async function keepRunStart($: any, key: string, start: RunStart | undefined, at = codexRunsKey()): Promise<void> {
  await serial('codexRuns', () => putRunStart($, at, key, start))
}

/**
 * A run still under way says so again: its record with the time now, put
 * back if a sweep let it go meanwhile (a Claude Code too busy to say so for a
 * minute), which the person hears of once (`told`): the sweep may have ended
 * what the run started in the background. Said in turn with the run's end,
 * so a word late on its way never keeps a run that ended (`underWay`, false
 * once it ends).
 */
export async function renewRunStart($: any, key: string, start: RunStart, at: string, underWay: { on: boolean; told?: boolean }): Promise<void> {
  const alive: number = await $.clock.now()
  await serial('codexRuns', async () => {
    if (!underWay.on) return
    const had = await putRunStart($, at, key, { ...start, alive })
    if (had || underWay.told === true) return
    underWay.told = true
    // crew's own: the brain hears it (a test failing next may come of it), not the person.
    syslog($, `crew: ${laneName(start.lane)}'s ${engineOf(start.agentId)} run had not said it was under way for a while (this Claude Code was stopped, as by sleep or Ctrl-Z), and another conversation of this copy of crew took it for cut and may have stopped what the run started in the background, such as a test server; the run goes on and its record is back. A test failing next may come of this.`, { to: 'brain' })
  })
}

/** The shell crew runs Codex in (CODEX_GROUP), as `ps` prints it: its script's first line, then crew's name for it. */
const isCodexShell = (command: string): boolean => command.startsWith('/bin/sh -c set -m') && (command.includes(' crew-codex ') || command.includes(' crew-cursor ') || command.includes(' crew-agy '))

/**
 * Whether a Codex full-stack run is still under way in a worktree, by its
 * processes rather than its word: the shell crew runs Codex in works there,
 * and the Claude Code that started it is still its parent (not launchd). A
 * Claude Code stalled, stopped (Ctrl-Z), asleep, or with its timer refused
 * says nothing for a while, and still runs it. Not knowing (no lsof) is no:
 * the sweep could not look there either.
 */
async function codexShellIn($: any, dir: string): Promise<boolean> {
  try {
    const name = await lsofNameOf($, dir)
    if (name === undefined) return false
    const open = await $.process.run(['/usr/sbin/lsof', '-a', '-d', 'cwd', '-F', 'pn', '-w'], { ...atRoot(), env: LSOF_ENV, timeoutMs: 30_000 })
    const there = new Set<string>()
    let pid = ''
    for (const line of String(open.stdout).split('\n')) {
      if (line.startsWith('p')) pid = line.slice(1)
      else if (line.startsWith('n') && /^\d+$/.test(pid) && (line.slice(1) === name || line.slice(1).startsWith(`${name}/`))) there.add(pid)
    }
    if (there.size === 0) return false
    // Only those working there: every process's whole command line would run to half a megabyte.
    const ps = await $.process.run(['/bin/ps', '-ww', '-o', 'pid=,ppid=,command=', '-p', [...there].join(',')], { ...atRoot(), timeoutMs: 10_000 })
    return String(ps.stdout)
      .split('\n')
      .some(line => {
        const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
        return m !== null && there.has(m[1] ?? '') && m[2] !== '1' && isCodexShell(m[3] ?? '')
      })
  } catch (err) {
    syslog($, `crew: could not look whether a Codex run is still under way in ${dir}: ${redact(String(err))}`)
    return false
  }
}

/** The next look at runs another conversation said were under way: once their word would lapse. */
const sweepAgain: { timer?: { cancel: () => void } } = {}

/** When this load last saw a silent run's shell still run Codex (codexShellIn), by its key: a word for it, as good as its own. */
const shellSeen = new Map<string, number>()

/**
 * What each Codex full-stack run a reload or restart cut left running in its
 * worktree ends (endLeftovers), as a run's own end does: at load, and again
 * once the word of a run another conversation said was under way would
 * lapse. Its process group went with the module; what broke away from it did
 * not. Never a run under way: in this load (codexRuns), nor in another
 * conversation of this copy of crew that said so within RUN_ALIVE_MS or whose
 * shell still runs Codex there (codexShellIn), looked at again 20 seconds on.
 * Only what started from the run's start to the last moment it can have run
 * (its last word or the last time its shell was seen, the next one it did not
 * say, ps's whole seconds), and before a run of this load in the same
 * worktree began: one started after the cut is the person's, however long
 * Claude Code was closed, and one a run under way here started is that run's.
 */
export async function sweepCut($: any): Promise<void> {
  await serial('codexSweep', async () => {
    if (files.root === '') return
    const at = codexRunsKey()
    const me = await sessionOf($)
    const now: number = await $.clock.now()
    const v = (await $.store.get(at)) as Record<string, Partial<RunStart>> | undefined
    const runs = Object.entries(typeof v === 'object' && v !== null ? v : {})
    // When the first run of this load in each worktree began: what started since is that run's.
    const here = new Map<string, number>()
    for (const [, r] of runs) if (typeof r?.agentId === 'string' && externalRuns.has(r.agentId) && typeof r.dir === 'string' && typeof r.since === 'number') here.set(r.dir, Math.min(here.get(r.dir) ?? Number.POSITIVE_INFINITY, r.since))
    let wait: number | undefined
    for (const [key, run] of runs) {
      if (typeof run?.agentId !== 'string' || externalRuns.has(run.agentId)) continue
      const since = typeof run.since === 'number' && Number.isFinite(run.since) ? run.since : undefined
      // A record from before runs said so again: its start is its last word.
      const alive = typeof run.alive === 'number' && Number.isFinite(run.alive) ? run.alive : since
      // Another conversation's, said within the minute: under way there. A word far in the future (a clock set back) holds nothing.
      const mine = me !== '' && run.owner === me
      if (!mine && alive !== undefined && now - alive < RUN_ALIVE_MS && alive - now < RUN_ALIVE_MS) {
        wait = Math.min(wait ?? Number.POSITIVE_INFINITY, alive + RUN_ALIVE_MS - now)
        continue
      }
      // Silent past the minute, yet its shell still runs Codex there: under way all the same (a Claude Code stalled or asleep), looked at again as often as it would say so.
      if (!mine && typeof run.dir === 'string' && (await codexShellIn($, run.dir))) {
        shellSeen.set(key, now)
        wait = Math.min(wait ?? Number.POSITIVE_INFINITY, RUN_RENEW_MS)
        continue
      }
      const last = Math.max(alive ?? Number.NEGATIVE_INFINITY, shellSeen.get(key) ?? Number.NEGATIVE_INFINITY)
      shellSeen.delete(key)
      if (typeof run.dir === 'string' && typeof run.lane === 'string' && since !== undefined && alive !== undefined) {
        await endLeftovers($, run.lane as Lane, run.dir, since, Math.min(last + RUN_RENEW_MS + LEFTOVER_SLACK_MS, now, here.get(run.dir) ?? Number.POSITIVE_INFINITY), engineOf(run.agentId))
      }
      await keepRunStart($, key, undefined, at)
    }
    sweepAgain.timer?.cancel()
    sweepAgain.timer = undefined
    if (wait !== undefined) {
      sweepAgain.timer = $.clock.after(Math.max(0, wait) + 1_000, () => {
        sweepAgain.timer = undefined
        void sweepCut($).catch((err: unknown) => syslog($, `crew: could not end what a cut Codex run left running: ${redact(String(err))}`))
      })
    }
  })
}
