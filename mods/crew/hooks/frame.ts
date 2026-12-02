/**
 * A hook's frame of the engine's, and work that outlasts it.
 *
 * Each hook has ten seconds of its own time, and a wait for crew's own work
 * (a lock another hook or a timer holds, a sleep) is the hook's own time: only
 * a `next` or a `$` call stops its clock. A hook still at work five seconds
 * past its budget ignored its signal, and twice in a row Claude Code stops
 * crew as a runaway plugin (its tools gone from every role). So a hook's work
 * that runs long goes on apart from the hook, late, and the hook answers in
 * time. An agent started outside any frame runs with crew's hooks skipped:
 * what late work starts waits for the next frame, as a timer's start does.
 */

/** One hook's frame: `late` once its work went on apart from it. */
export type Frame = { late: boolean }

/** How many hooks' work goes on late: while any does, a start given no frame of its own waits for one. */
export const lateWork = { count: 0 }

/** Whether a start now is outside any frame: its own frame's gone late, or, given none, while any work goes on late. */
export const outOfFrame = (frame?: Frame): boolean => (frame === undefined ? lateWork.count > 0 : frame.late)

/** What a hook keeps of its budget: with this little left, its work goes on apart and the hook answers. */
export const FRAME_MARGIN_MS = 3_000

/** The least time between two looks at what is left of a hook's budget. */
export const FRAME_LOOK_MS = 250

const LATE = Symbol('late')

/**
 * `next` called once at most: a hook's answer and its work gone on late share
 * the one call. Once the hook's signal aborted the dispatch went on without the
 * hook (past its budget the engine ran `next` for it), so `next` is not called
 * again; what the hook answers then is read by no one.
 */
export function nextOnce<E, R>(next: ((e: E) => R | Promise<R>) & { signal?: { aborted?: boolean } }): (e: E) => Promise<R> {
  let called: Promise<R> | undefined
  return e => (called ??= next.signal?.aborted === true ? Promise.resolve(undefined as unknown as R) : Promise.resolve(next(e)))
}

/**
 * Runs a hook's work in its frame. Once only FRAME_MARGIN_MS of the hook's
 * budget is left, or its signal aborted (the person interrupted, its budget
 * ran out), the hook answers `settle()` and the work goes on: `late` is told,
 * and so is a failure of the work after the hook answered. A hook nothing
 * meters (on a tool crew registered) runs its work as it is.
 */
export async function inFrame<T>(
  $: any,
  next: any,
  work: (frame: Frame) => Promise<T>,
  settle: () => T | Promise<T>,
  late: (leftMs: number) => void,
  failed: (err: unknown) => void,
): Promise<T> {
  const frame: Frame = { late: false }
  // Read afresh at each look: the budget is live.
  const left = (): number => {
    const ms = next?.budget?.remainingMs
    return typeof ms === 'number' ? ms : Number.POSITIVE_INFINITY
  }
  if (left() === Number.POSITIVE_INFINITY) return work(frame)
  const looking: { timer?: { cancel: () => void }; over: boolean } = { over: false }
  const due = new Promise<typeof LATE>(resolve => {
    // A look when the margin could come soonest (a hook's own time runs no faster than the clock), and again from there:
    // a hook that ends in time is never looked at. An interval, as crew's other looks are, set anew at each look.
    const look = () => {
      looking.timer?.cancel()
      looking.timer = undefined
      if (looking.over) return
      if (left() <= FRAME_MARGIN_MS || next?.signal?.aborted === true) return resolve(LATE)
      try {
        looking.timer = $.clock.every(Math.max(FRAME_LOOK_MS, left() - FRAME_MARGIN_MS), look)
      } catch {
        // No clock to look on: the work runs as it would have.
      }
    }
    look()
    // The person interrupting aborts the signal: the hook answers then.
    try {
      next?.signal?.addEventListener?.('abort', () => resolve(LATE), { once: true })
    } catch {
      // A signal with no listeners: the next look sees it.
    }
  })
  const running = work(frame)
  let won: { value: T } | typeof LATE
  try {
    won = await Promise.race([running.then(value => ({ value })), due])
  } finally {
    looking.over = true
    looking.timer?.cancel()
  }
  if (won !== LATE) return won.value
  frame.late = true
  lateWork.count += 1
  void running.then(() => undefined, failed).finally(() => {
    lateWork.count -= 1
  })
  late(Math.round(left()))
  return settle()
}

/**
 * Starts a late drain did not reach go back to wait, first, behind none a
 * newer start for the same lane put there. Those the newer replace are
 * returned: a question one carried is told it will not be answered.
 */
export function putBack<W extends { start: { lane: string } }>(queue: W[], rest: readonly W[]): W[] {
  const newer = new Set(queue.map(w => w.start.lane))
  queue.unshift(...rest.filter(w => !newer.has(w.start.lane)))
  return rest.filter(w => newer.has(w.start.lane))
}
