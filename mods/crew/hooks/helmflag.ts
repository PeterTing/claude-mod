/**
 * Which Claude Code session of a project runs crew (decision 4): the first to
 * open it leads, the others follow. Only the leader runs the flow, starts
 * roles, writes the state, the board and the log, and serves the page; every
 * such place asks `mayAct` first. This module imports nothing, so any module
 * of crew's can ask it without a cycle. The record itself is in helm.ts.
 */

/** How long a leader may act after its last renewal that held: past it, it stops, well before a follower may take over (two minutes). */
export const FENCE_MS = 75_000
/** How long a question asked before this session knows whether it leads waits for the answer: after that, it is no. */
export const JOIN_WAIT_MS = 30_000
/** How long a question asked of a leader past its fence waits for the renewal it starts: after that, it is no. */
export const RENEW_WAIT_MS = 5_000
/** What crew's 接續 says when no PRD has work under way to go on with: a new leader tells it apart from a 接續 that went on by this, never by its words. */
export const NOTHING_TO_RESUME = '沒有進行中的 PRD 可以接續。'

/**
 * This load's place: `pending` from a start's first line until the join says
 * (so nothing slips through before it), `solo` where the store cannot compare
 * versions (crew as before, with its warning), `lead` or `follow`. A load no
 * start has begun in yet runs as crew did before (`solo`): with nothing that
 * would ever join, a wait for it would only hold the work up.
 */
export const helm = {
  mode: 'solo' as 'pending' | 'solo' | 'lead' | 'follow',
  /** Settles once the join has said; replaced by a new one at the next start only once settled, so no waiter is left behind. */
  joined: Promise.resolve(),
  settled: true,
  seat: '',
  /** When the leader's record last held its renewal, by crew's clock. */
  renewedAt: 0,
  handing: false,
  /** The leading session's name, as its record says: what a follower says to send the person there. */
  leader: '',
  /** Why the record could not be read, while it cannot: this session does not act meanwhile. */
  trouble: '',
  /** A leader's renewal at once, as helm.ts sets it while it renews on its timer: asked past the fence, before the timer comes round. */
  renewer: undefined as (() => Promise<void>) | undefined,
}

let settle: () => void = () => {}
/** The renewal a question past the fence started, while it is under way: the questions meanwhile wait for the same one. */
let late: Promise<void> | undefined

/** Following, or not yet sure: what crew does on its own here waits for the leader. */
export function following(): boolean {
  return helm.mode === 'pending' || helm.mode === 'follow'
}

export function handing(): boolean {
  return helm.handing
}

/** A start begins: this load does not know yet. Done before the start's first wait, so nothing gets ahead of the join. */
export function rejoin(): void {
  helm.mode = 'pending'
  if (!helm.settled) return
  helm.settled = false
  helm.joined = new Promise<void>(resolve => {
    settle = resolve
  })
}

/** The join said: what waited on it goes on. */
export function joinedAs(mode: 'solo' | 'lead' | 'follow'): void {
  helm.mode = mode
  helm.settled = true
  settle()
}

/**
 * Whether this session may do crew's work now: solo always; a leader only while
 * its last renewal is fresh (a clock set back counts as none); a follower
 * never. Asked before the join has said, it waits for it, a while at most.
 */
export async function mayAct($: any): Promise<boolean> {
  if (helm.mode === 'pending' && !helm.settled) {
    let timer: { cancel: () => void } | undefined
    const late = new Promise<void>(resolve => {
      try {
        timer = $.clock.after(JOIN_WAIT_MS, () => resolve())
      } catch {
        resolve()
      }
    })
    try {
      await Promise.race([helm.joined, late])
    } finally {
      timer?.cancel()
    }
  }
  if (helm.mode === 'solo') return true
  if (helm.mode !== 'lead') return false
  if (fresh(await $.clock.now())) return true
  // Past the fence with the timer not yet round (the Mac slept, say): renewed now, once, rather than what is asked refused
  // and lost. Taken over meanwhile, or a store that does not answer, still stops it: the renewal does not hold then.
  if (helm.renewer === undefined) return false
  await renewedLate($)
  return helm.mode === 'lead' && fresh(await $.clock.now())
}

/** Whether a leader's last renewal that held is within the fence (a clock set back counts as none). */
function fresh(now: number): boolean {
  const since = now - helm.renewedAt
  return since >= 0 && since < FENCE_MS
}

/** The leader's renewal at once, one at a time, waited for a few seconds at most: a store that hangs holds no hook up. */
async function renewedLate($: any): Promise<void> {
  const renewer = helm.renewer
  if (renewer === undefined) return
  if (late === undefined) {
    const p = renewer().then(
      () => undefined,
      () => undefined,
    )
    late = p
    void p.then(() => {
      if (late === p) late = undefined
    })
  }
  let timer: { cancel: () => void } | undefined
  const cap = new Promise<void>(resolve => {
    try {
      timer = $.clock.after(RENEW_WAIT_MS, () => resolve())
    } catch {
      resolve()
    }
  })
  try {
    await Promise.race([late, cap])
  } finally {
    timer?.cancel()
  }
}
