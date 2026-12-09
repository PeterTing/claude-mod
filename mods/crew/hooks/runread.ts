/**
 * Reading what a run of an engine other than Claude (Cursor, Codex) writes,
 * with a limit on how long it may write nothing. A cursor-agent or codex that
 * neither writes nor ends (the network gone, an update or a sign-in it waits
 * on) held its role at work for good: no piece came, so the read never
 * returned, and only a reload let the role go. Now crew ends a run that has
 * been quiet for RUN_QUIET_MS, and its work goes on as a failed run's does.
 */
import { following } from './helmflag'
import { redact } from './memory'
import { syslog } from './syslog'

/**
 * How long a run may write nothing before crew ends it. Long on purpose: a
 * run in the middle of a build or a test suite writes nothing meanwhile, and
 * ending one of those costs more than waiting on one that is stuck.
 */
export const RUN_QUIET_MS = 30 * 60_000

/** How often crew looks whether a run wrote anything since its last look: one timer a look, rather than one a piece of output. */
export const RUN_QUIET_LOOK_MS = 5 * 60_000

/** How long crew waits for the stream of a run it ended to close before it goes on: the host ends the child then, and what crew does next (its git, the next engine) is in the same folder. */
export const RUN_END_WAIT_MS = 10_000

/** Why a run crew ended for writing nothing did not get through, as the person and the next engine are told it. */
export const RUN_QUIET_SAID = `超過 ${RUN_QUIET_MS / 60_000} 分鐘沒有任何輸出，crew 結束了這一輪`

/** How much of a failed run's last words crew says, and how much of them the mask reads. */
const RUN_TAIL = 400
const RUN_TAIL_READ = 4000

/**
 * The last of what a failed run printed, masked, as crew says it to the
 * person and keeps it in its log. Masked first, cut after: cut first, a key
 * that straddles the cut keeps its second half with none of the start a
 * mask goes by, and that half is said as it is.
 */
export const maskedTail = (said: string): string => redact(said.slice(-RUN_TAIL_READ)).slice(-RUN_TAIL)

export type RunPiece = { stream: 'stdout' | 'stderr'; text: string }

/** What `$.process.spawn` hands back: the pieces, then how the child ended. */
export type RunStream = AsyncGenerator<RunPiece, unknown> & { readonly result: Promise<unknown> }

/**
 * Reads a run to its end, each piece given to `take`, which says true to
 * leave the read there (leaving ends the run, as leaving a loop over it
 * does). `ended`: the child ended, and `child.result` says how; `left`: take
 * left it; `quiet`: nothing came for RUN_QUIET_MS (never less; up to one look
 * more), and crew closed the stream, which ends the child and its process
 * group with it. The pull still out then is nobody's to wait for, and
 * `child.result` rejects: the caller reads neither. A run of a session that
 * no longer leads crew on the repo (decision 4) ends the same way at the next
 * look, however much it writes: its work is the new leader's to give again.
 * `who`: whose run, for the log. With no timer (a hook refused it) the run is
 * read with no limit, as before.
 */
export async function readRun($: any, who: string, child: RunStream, take: (piece: RunPiece) => boolean): Promise<'ended' | 'left' | 'quiet'> {
  // Looks since the last piece: one more than fill the limit, so the quiet is never shorter than it.
  let looks = 0
  let lapsed = false
  let lapse: (() => void) | undefined
  let look: { cancel: () => void } | undefined
  // Ended as this session follows another: said so in the log, not as quiet.
  let left = false
  try {
    look = $.clock.every(RUN_QUIET_LOOK_MS, () => {
      if (following()) {
        left = true
        lapsed = true
        lapse?.()
        return
      }
      looks += 1
      if (looks <= RUN_QUIET_MS / RUN_QUIET_LOOK_MS) return
      lapsed = true
      lapse?.()
    })
  } catch (err) {
    syslog($, `crew: could not watch ${who} for going quiet; it is read with no limit: ${redact(String(err))}`)
  }
  try {
    for (;;) {
      const pull = child.next()
      const got = await new Promise<IteratorResult<RunPiece, unknown> | undefined>((resolve, reject) => {
        lapse = () => resolve(undefined)
        if (lapsed) resolve(undefined)
        pull.then(resolve, reject)
      })
      if (got === undefined) {
        syslog($, left ? `crew: ${who} ended: this session no longer leads crew on the repo` : `crew: ${who} wrote nothing for ${RUN_QUIET_MS / 60_000} minutes and did not end; crew ended it`)
        // It settles, or rejects, once the host ends the child.
        void pull.catch(() => undefined)
        // Closing the stream ends the child. Waited for a moment only: a stream may hold its close back till the pull that is out comes in.
        const closed = Promise.resolve()
          .then(() => child.return(undefined))
          .then(
            () => undefined,
            () => undefined,
          )
        await Promise.race([closed, Promise.resolve($.clock.sleep(RUN_END_WAIT_MS)).catch(() => undefined)])
        return 'quiet'
      }
      if (got.done === true) return 'ended'
      looks = 0
      if (take(got.value)) {
        await child.return(undefined)
        return 'left'
      }
    }
  } finally {
    look?.cancel()
  }
}
