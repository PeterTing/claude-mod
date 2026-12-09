/**
 * A run on agy whose model is done but whose background commands never end
 * (spec D1, from the 2026-12-07 evaluation). A command waiting on input it
 * never gets (`cat -n` with its file name lost to the outer shell's quoting)
 * kept agy from handing in the answer the model had already written: agy
 * waits on its background commands till its print timeout, and crew's own
 * limit on a quiet run came first, ended agy and lost the answer.
 *
 * stdout says nothing then: the step stays `tool ACTIVE run_command`, the
 * answer held back till agy ends, so a command still at work and a model
 * done look the same there. agy's only word is on stderr, some ten seconds
 * after its model is done: `root agent idle; waiting up to <what is left of
 * its print timeout> for <N> background task(s)`. Ending agy itself loses the
 * answer (`interrupted`); ending only those commands' process groups, agy
 * hands the answer in at once, as a run that went through.
 *
 * So crew reads agy's pid from its group script (agyGroup prints it on
 * stderr), and once agy said that line and AGY_IDLE_GRACE_MS went by with
 * nothing new on stdout, ends each direct child of agy that leads a process
 * group of its own other than agy's: the commands agy started. Never by
 * folder: a role that only reads works in the project's root, where the
 * person's own processes work too. Once a run; a step that fails ends
 * nothing, said in crew's log, and the run goes on as before.
 */
import { AGY_IDLE_GRACE_MS } from './agytable'
import { redact } from './memory'
import { syslog } from './syslog'

/** The word crew's group script for agy prints on stderr before agy's pid. */
export const AGY_PID_SAID = 'crew-agy-pid'

/**
 * crew's group script for agy: the one Codex and Cursor run in (`group`,
 * CODEX_GROUP), with agy's pid printed on stderr, a line of its own, once
 * agy is started and the script's trap is set (so a TERM to the script ends
 * agy's group as soon as before). Every shell on the way to agy execs the
 * next (AGY_SCRUB, then env), so `$!` is agy's pid, and `set -m` made agy
 * the leader of a process group of its own. Undefined for a script with no
 * `pid=$!` line.
 */
export function agyGroup(group: string): string | undefined {
  const lines = group.split('\n')
  const started = lines.indexOf('pid=$!')
  if (started < 0) return undefined
  const at = lines[started + 1]?.startsWith('trap ') === true ? started + 1 : started
  return [...lines.slice(0, at + 1), `printf '${AGY_PID_SAID} %s\\n' "$pid" >&2`, ...lines.slice(at + 1)].join('\n')
}

/** agy's pid from the line crew's group script prints: undefined for any other line, and for a pid no process of agy's can have. */
export const agyPidOf = (line: string): number | undefined => {
  const m = new RegExp(`^${AGY_PID_SAID} ([1-9]\\d{0,9})$`).exec(line.replace(/\r$/, ''))
  const n = m === null ? Number.NaN : Number(m[1])
  return Number.isSafeInteger(n) && n > 1 ? n : undefined
}

/** A Go duration as agy writes one: `2m0s`, `3h59m50s`, `45s`, `1.5s`, `500ms`. */
const GO_DURATION = '(?:\\d+(?:\\.\\d+)?(?:ns|us|µs|μs|ms|h|m|s))+'

/** agy's line once its model is done and it only waits on background commands, the number of them caught. */
const IDLE_LINE = new RegExp(`^root agent idle; waiting up to ${GO_DURATION} for ([1-9]\\d*) background task\\(s\\)$`)

/**
 * The number of background commands agy says it waits on, its model done
 * (`root agent idle; waiting up to 2m0s for 1 background task(s)`): a whole
 * line, as agy writes it. Undefined for any other line.
 */
export const agyIdleTasks = (line: string): number | undefined => {
  const m = IDLE_LINE.exec(line.replace(/\r$/, ''))
  const n = m === null ? Number.NaN : Number(m[1])
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

/** How much of a line crew holds while it waits for the rest of it: past this, what came is agy's words as it is. */
const LINE_MAX = 8_000

/** What a piece of agy's stderr said: agy's own words in it (`said`), agy's pid, the background commands agy said it waits on. */
export type AgyErrPiece = { said: string; pid?: number; idle?: number }

/**
 * agy's stderr as it comes, in pieces that may cut a line anywhere: each
 * line read once it is whole. Only the first line can be crew's pid line:
 * the group script prints it before agy starts, and a later one is agy's
 * own words (a pid read from them could name someone else's process).
 * crew's line is no word of agy's: it is not in `said`. `end`, once the run
 * ended: what came after the last line break.
 */
export const agyErrReader = (): { feed: (text: string) => AgyErrPiece; end: () => string } => {
  let rest = ''
  let first = true
  return {
    feed: text => {
      rest += text
      const lines = rest.split('\n')
      rest = lines.pop() ?? ''
      const piece: AgyErrPiece = { said: '' }
      for (const line of lines) {
        const pid = first ? agyPidOf(line) : undefined
        first = false
        if (pid !== undefined) {
          piece.pid = pid
          continue
        }
        const idle = agyIdleTasks(line)
        if (idle !== undefined) piece.idle = idle
        piece.said += `${line}\n`
      }
      if (rest.length > LINE_MAX) {
        first = false
        piece.said += rest
        rest = ''
      }
      return piece
    },
    end: () => {
      const left = first && agyPidOf(rest) !== undefined ? '' : rest
      rest = ''
      first = false
      return left
    },
  }
}

/** What crew watches of one agy run for background commands that keep it from ending. */
export type AgyIdleWatch = {
  /** A piece of the run's stderr: agy's own words in it, for what crew says of a run that failed. */
  err: (text: string) => string
  /** The run wrote on stdout: its model or agy went on, and a wait for the commands, if any, is off. */
  out: () => void
  /** The run ended: no wait goes on. What came last on stderr, and how many commands crew ended, once it is done ending them (none when it did not look). */
  end: () => Promise<{ said: string; idle?: number }>
}

/**
 * Watches one agy run (`who`, for crew's log) for its model done and only its
 * background commands left: AGY_IDLE_GRACE_MS after agy says so, with no event
 * on stdout meanwhile, crew ends those commands (endIdleTasks), once a run.
 * An event on stdout calls the wait off; agy saying it again starts it anew.
 */
export function agyIdleWatch($: any, who: string): AgyIdleWatch {
  const reader = agyErrReader()
  let pid: number | undefined
  let timer: { cancel: () => void } | undefined
  let acted: Promise<number> | undefined
  let over = false
  const stop = (): void => {
    timer?.cancel()
    timer = undefined
  }
  return {
    err: text => {
      const piece = reader.feed(text)
      if (piece.pid !== undefined) pid = piece.pid
      if (piece.idle !== undefined && acted === undefined && timer === undefined && !over) {
        try {
          timer = $.clock.after(AGY_IDLE_GRACE_MS, () => {
            timer = undefined
            if (over || acted !== undefined) return
            acted = endIdleTasks($, who, pid)
          })
        } catch (err) {
          syslog($, `crew: could not time the wait on ${who}'s background commands; crew ends none of them: ${redact(String(err))}`)
        }
      }
      return piece.said
    },
    out: stop,
    end: async () => {
      over = true
      stop()
      const idle = acted === undefined ? undefined : await acted
      return { said: reader.end(), ...(idle === undefined ? {} : { idle }) }
    },
  }
}

/** How long crew gives each of pgrep, ps and kill. */
const ASK_MS = 10_000

/** A number as crew puts it in a command: digits only, never 0 or 1 (`kill -- -1` would end every process the person has). */
const pidOk = (text: string): boolean => /^\d{1,10}$/.test(text) && Number(text) > 1

/**
 * Ends the background commands agy (`agy`, its pid) waits on: each direct
 * child of agy that leads a process group of its own, other than agy's,
 * its whole group sent TERM. Nothing else: a child in agy's group or in
 * another's is left alone, and no process is ever found by its folder.
 * Every number checked before it goes into a command. A step that fails
 * (no pid read, pgrep, ps or kill not ending well) ends nothing more, and is
 * said in crew's log; nothing here throws. How many crew ended.
 */
async function endIdleTasks($: any, who: string, agy: number | undefined): Promise<number> {
  const none = (why: string): number => {
    syslog($, `crew: ${who} waits only on its background commands ${AGY_IDLE_GRACE_MS / 1000} seconds after its model was done, and crew ended none of them: ${why}; the run goes on as before, to crew's limit on a quiet run`)
    return 0
  }
  if (agy === undefined || !pidOk(String(agy))) return none("crew could not read agy's pid, the first line crew's group script prints on its stderr")
  let ended = 0
  try {
    const kids = await $.process.run(['/usr/bin/pgrep', '-P', String(agy)], { timeoutMs: ASK_MS })
    const listed = String(kids.stdout ?? '')
      .split('\n')
      .map(l => l.trim())
      .filter(l => l !== '')
    // pgrep ends 1 when it found none, 2 or 3 when it could not look.
    if (kids.exitCode === 1 && listed.length === 0) return none(`agy (${agy}) has no process of its own running (pgrep exit 1)`)
    if (kids.exitCode !== 0 || !listed.every(pidOk)) return none(`crew could not read agy's (${agy}) processes from pgrep (exit ${String(kids.exitCode)}${String(kids.stderr ?? '').trim() === '' ? '' : `: ${redact(String(kids.stderr).trim()).slice(0, 200)}`})`)
    const groups: string[] = []
    for (const kid of listed) {
      const ps = await $.process.run(['/bin/ps', '-o', 'pgid=', '-p', kid], { timeoutMs: ASK_MS })
      const group = String(ps.stdout ?? '').trim()
      if (ps.exitCode !== 0 || !/^\d{1,10}$/.test(group)) return none(`crew could not read the process group of agy's process ${kid} from ps (exit ${String(ps.exitCode)})`)
      // A command agy started leads a group of its own; agy's own group, and any other, is not crew's to end.
      if (group === kid && group !== String(agy) && pidOk(group)) groups.push(group)
    }
    if (groups.length === 0) return none(`none of agy's ${listed.length} processes leads a process group of its own`)
    for (const group of groups) {
      const kill = await $.process.run(['/bin/kill', '-TERM', '--', `-${group}`], { timeoutMs: ASK_MS })
      if (kill.exitCode !== 0) {
        syslog($, `crew: could not end the background command of ${who} in process group ${group} (kill exit ${String(kill.exitCode)}); crew ends no more of them`)
        break
      }
      ended += 1
    }
    syslog($, `crew: ${who} waited only on ${groups.length} background command(s) ${AGY_IDLE_GRACE_MS / 1000} seconds after its model was done; crew ended ${ended} (process group ${groups.slice(0, ended).join(', ') || 'none'}), agy left running to hand its answer in`, { to: 'debug' })
    return ended
  } catch (err) {
    if (ended > 0) syslog($, `crew: could not end the rest of ${who}'s background commands after ${ended}: ${redact(String(err))}`)
    else none(`crew could not look for them: ${redact(String(err))}`)
    return ended
  }
}
