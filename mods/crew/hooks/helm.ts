/**
 * One session leads crew on a project, the others follow (decision 4, the
 * design of 11-25). Who leads is a record in crew's store (`helm:<root>`),
 * which every session of this copy of crew shares: it is claimed and renewed
 * only by a compare-and-set on its version, so two sessions starting at once
 * cannot both lead. The leader renews it every half minute on a timer of its
 * own; a follower that sees it unchanged through two minutes of its own looks
 * takes over (one that slept starts counting again), and one that finds it
 * gone takes over at once. A store that cannot compare versions leaves crew as
 * it was (`solo`, with its warning of another session).
 *
 * The gate every writing place asks is `mayAct` (helmflag.ts). A follower
 * shows the leader's progress: while any session follows it, the leader
 * copies its record (`live`) to `.crew/helm/live.json` every few seconds as it
 * changes, with the file's fingerprint in the store (`helmView:<root>`), and
 * its page's state (`helmWeb:<root>`); the follower takes the copy only when
 * the fingerprint matches, and its pane's links open the leader's page. Every
 * session says it is there (`helmSeen:<root>`). What a follower is asked to do
 * that would change crew's record (a press in its pane, a /crew command, its
 * brain's crew tool) it hands to the leader through crew's store
 * (`helmInbox:<root>`): the leader takes the whole queue by a compare-and-set,
 * so each is done once, does each as asked here, and says back
 * (`helmDone:<root>`). ［改在這裡跑］ moves the lead on purpose: the follower
 * writes itself on the record as the one to take over; the leader starts no
 * new work (it waits in the roles' inboxes), lets what is under way end, then
 * writes the record over to it and follows. Either side can cancel.
 */

import { atom, read, update } from 'claude-code'
import { brainRan, ranFor } from './brainfix'
import { deskOpen } from './desk'
import { FENCE_MS, following, helm, joinedAs, mayAct } from './helmflag'
import { afterWords, agoWords, helmHead, resumedWords } from './helmview'
import { redact } from './memory'
import { ROLE_NAMES, type HelmAfter, type HelmView, type RoleId } from './model'
import { cut, fingerprint } from './prd'
import { syslog } from './syslog'
import { workOf } from './views'

export { agoWords, helmHead }

/** The leader renews its record this often; a follower looks this often. */
export const RENEW_MS = 30_000
export const TICK_MS = 3_000
/** A follower takes over once it has seen the record unchanged for this long, by its own looks. */
export const TAKEOVER_MS = 120_000
/** Two looks this far apart (the machine slept) are no unbroken watch: the count starts again. */
export const GAP_MS = 45_000
/** A store that could not be read is tried again after this. */
export const RETRY_MS = 10_000
/** How often a compare-and-set that lost the race reads again before it gives up for this round. */
const CAS_TRIES = 5
/** Each session says it is there this often; one that has not said so for SEEN_STALE_MS is not counted. */
export const SEEN_MS = 30_000
export const SEEN_STALE_MS = 90_000
/** The copy of the leader's record is not written past this size: the follower is told its copy may be old instead. */
export const MIRROR_MAX = 3 * 1024 * 1024
/** What a follower hands over: done within ten minutes or not at all, at most 20 waiting, each at most 8 KB; what comes back is cut at 4,000 characters. */
export const INBOX_TTL_MS = 600_000
export const INBOX_MAX = 20
export const ITEM_MAX = 8_192
export const DONE_TEXT_MAX = 4_000
/** How long the brain's crew tool, or a /crew command, waits for the leader's answer before it says the leader is still at it; and how often it looks meanwhile. */
export const ANSWER_WAIT_MS = 10_000
const DONE_LOOK_MS = 1_000

export type HelmWhy = 'start' | 'left' | 'takeover' | 'handover'
export type HelmSeatRef = { seat: string; name: string; at: number }
/** The session the lead is being handed to, and what the leader still waits for (as the leader last wrote it). */
export type HelmHand = HelmSeatRef & { list?: string[] }
/** Who leads crew on a repo: the seat (one Claude Code conversation), its name for the person, its last renewal. */
export type HelmRecord = { v: 1; seat: string; name: string; at: number; since: number; gen: number; why: HelmWhy; prev?: HelmSeatRef; handover?: HelmHand }
/** The record as read, with the version a compare-and-set hands back. */
export type HelmRead = { value?: HelmRecord; version: number }
/** A follower's watch of the record: what it saw, since when unchanged, and when it last looked. */
export type HelmObs = { version: number; at: number; since: number; last: number }
/** What a follower does at a look. */
export type HelmMove = 'lead' | 'claim' | 'take' | 'follow'

/** What crew's start does, as register.tsx gives it: this module calls no function of register's with `$`. */
export type HelmActs = {
  /** crew's record read back afresh from the store, as at a start. */
  restore(): Promise<void>
  /** The rest of a start: what a leader does that a follower does not (the flow picked up, the page, the heartbeat). */
  start(): Promise<void>
  /** The pane, as a start opens it, with no page. */
  pane(): Promise<void>
  /** The timer that sends the brain its notes. */
  brainTimer(): void
  /** crew's record of the flow (`live`), or, given one, it put in its place (a follower takes the leader's). */
  live(next?: unknown): Promise<unknown>
  /** The copy of the leader's record (.crew/helm/live.json): read, or, given a text, written (false when it could not be). */
  mirror(text?: string): Promise<string | boolean | undefined>
  /** What the pane says of crew's web page (`webStatus`), or, given one, it put in its place (a follower shows the leader's). */
  web(next?: unknown): Promise<unknown>
  /** A link opened in this Mac's browser. */
  open(url: string): Promise<boolean>
  /** A press a follower handed over, done as the pane's own: false when the drawing it was on is old here. */
  press(key: string, value?: string): Promise<boolean>
  /** A /crew command a follower handed over, as the person's. */
  verb(verb: string, rest: string[], typed: boolean): Promise<string>
  /** A crew tool's call a follower's brain handed over, as the brain's: what it answered. */
  tool(name: string, args: Record<string, unknown>): Promise<string>
  /** The page started again (a follower's 重開網頁). */
  restartWeb(): Promise<void>
  /** This session's page server stopped, as it follows from now on: the leader serves the page, on the port crew keeps for the repo. */
  stopWeb(): void
  /** A note for this session's brain, sent by the brain's timer. */
  tell(text: string): void
  /** The flow taken on as ［接續］ does: what it said. */
  resume(): Promise<string>
  /** What this load had waiting to start or to look at on its own, let go and its timers stopped (the brain's timer stays, for its notes). */
  quiet(): void
  /** The agents of this session still at work: its own on Claude, and those of its runs on Codex, Cursor or Antigravity. */
  runs(): Promise<string[]>
  /** What else of the flow is under way here besides the roles at work (the tests, a merge, QA's check, a start that waits for its frame), as the person reads it. */
  busy(): Promise<string[]>
  /** crew's record kept in the store, as for a restart. */
  save(): Promise<void>
  /** The app kept up for the person's acceptance, closed. */
  closeApp(): Promise<void>
  /** The work that waited in idle roles' inboxes while the lead was being handed over, handed out. */
  drain(): Promise<void>
}

/** A session at the repo, as it said last: its name and when, and how many of its own roles were still at work then. */
export type HelmSeen = Record<string, { name: string; at: number; busy?: number }>
/** The copy of the leader's record as the store says it is: its fingerprint, size and time, and whether the leader's record has since outgrown it. */
export type HelmCopy = { fp: string; at: number; size: number; over?: true }

/** This conversation's seat: kept over reloads and /clear, as the conversation is the same. */
const helmSeat = atom({ plugin: 'crew', key: 'helmSeat' } as const, '')
/** The record (its `gen`) whose taking from this seat this conversation was told of: a reload does not tell it again. */
const helmTold = atom({ plugin: 'crew', key: 'helmTold' } as const, 0)
/** When this conversation's seat was first made: kept as the seat is, so its name says the same time over reloads and /clear. */
const helmBorn = atom({ plugin: 'crew', key: 'helmBorn' } as const, 0)

/** The store answered without versions (an older Claude Code, or another plugin answering the store): crew runs as before. */
class Unversioned extends Error {}

/** The timers and the watch of this load. */
const run: {
  key: string
  root: string
  name: string
  acts?: HelmActs
  renew?: { cancel: () => void }
  tick?: { cancel: () => void }
  ticking: boolean
  obs?: HelmObs
  triedAt: number
  /** When this session last said it is there; who else is (a leader's followers, by name). */
  seenAt: number
  followers: string[]
  /** A follower's: when the leader's record was last renewed, and its copy last written. */
  recordAt?: number
  viewAt?: number
  /** A follower's: the copy of the leader's record last looked at (taken, or refused), and the link to the leader's page. */
  looked: string
  link: string
  /** A leader's: the copy last written, whether its record outgrew it, the page's state last said. */
  wrote: string
  over: boolean
  webSaid: string
  /** A leader's: whether it is doing what followers handed it. */
  serving: boolean
  /** A follower's: what it handed over and has no answer for yet, and those a hook is waiting on itself. */
  pending: Map<string, { at: number; of: HelmItem['kind']; what: string }>
  waiting: Set<string>
  /** A follower's: the fingerprint of the leader's copy it took last. */
  applied: string
  /** A follower's: its own roles still at work from when it led (agent ids), as it was taken over. */
  orphans: string[]
  /** A follower that was taken over: since when another leads, as HH:MM. */
  lost?: string
  /** A leader's: how it took the lead, shown till 知道了; the old seat whose roles it waits on before it goes on. */
  became?: NonNullable<HelmView['became']>
  waitOld?: HelmWait
  /** A leader's: the handover under way, with what it waits for; whether its look at it is under way. */
  handTo?: HelmHand
  handLooking: boolean
  /** A follower's: the handover on the record (to this session or another), its card of ［改在這裡跑］ open, and whether it handed the lead over itself. */
  taking?: HelmHand
  confirm?: NonNullable<HelmView['confirm']>
  handed: boolean
} = {
  key: '',
  root: '',
  name: '',
  ticking: false,
  triedAt: 0,
  seenAt: 0,
  followers: [],
  looked: '',
  link: '',
  wrote: '',
  over: false,
  webSaid: '',
  serving: false,
  pending: new Map(),
  waiting: new Set(),
  applied: '',
  orphans: [],
  handLooking: false,
  handed: false,
}

export function helmKey(root: string): string {
  return `helm:${root}`
}

/** A record as crew wrote it; anything else is none. */
export function recordOf(v: unknown): HelmRecord | undefined {
  const r = v as Partial<HelmRecord> | null | undefined
  if (typeof r !== 'object' || r === null || r.v !== 1 || typeof r.seat !== 'string' || r.seat === '' || typeof r.at !== 'number') return undefined
  return {
    v: 1,
    seat: r.seat,
    name: typeof r.name === 'string' ? r.name : '',
    at: r.at,
    since: typeof r.since === 'number' ? r.since : r.at,
    gen: typeof r.gen === 'number' ? r.gen : 1,
    why: r.why === 'left' || r.why === 'takeover' || r.why === 'handover' ? r.why : 'start',
    ...(r.prev === undefined ? {} : { prev: r.prev }),
    ...(handOf(r.handover) === undefined ? {} : { handover: handOf(r.handover) as HelmHand }),
  }
}

/** The handover on a record, when it reads right. */
export function handOf(v: unknown): HelmHand | undefined {
  const h = v as Partial<HelmHand> | null | undefined
  if (typeof h !== 'object' || h === null || typeof h.seat !== 'string' || h.seat === '' || typeof h.name !== 'string' || typeof h.at !== 'number') return undefined
  const list = Array.isArray(h.list) && h.list.every(x => typeof x === 'string') ? h.list : undefined
  return { seat: h.seat, name: h.name, at: h.at, ...(list === undefined ? {} : { list }) }
}

/** The store's words when a hook answered with no version: the same as an answer of the wrong shape. */
function unversioned(err: unknown): boolean {
  return /no version/i.test(String(err))
}

export async function readHelm($: any, key: string): Promise<HelmRead> {
  let r: unknown
  try {
    r = await $.store.get(key, { isVersioned: true })
  } catch (err) {
    if (unversioned(err)) throw new Unversioned(String(err))
    throw err
  }
  const held = r as { value?: unknown; version?: unknown } | null | undefined
  if (typeof held !== 'object' || held === null || typeof held.version !== 'number') throw new Unversioned('the store answered with no version')
  const value = recordOf(held.value)
  return value === undefined ? { version: held.version } : { value, version: held.version }
}

/** Writes the record while it stands at `version` (0: only while unset). */
export async function setHelm($: any, key: string, value: HelmRecord, version: number): Promise<{ isSet: boolean; version: number }> {
  let r: unknown
  try {
    r = await $.store.set(key, value, { ifVersion: version })
  } catch (err) {
    if (unversioned(err)) throw new Unversioned(String(err))
    throw err
  }
  const held = r as { isSet?: unknown; version?: unknown } | null | undefined
  if (typeof held !== 'object' || held === null || typeof held.isSet !== 'boolean' || typeof held.version !== 'number') throw new Unversioned('the store wrote with no version')
  return { isSet: held.isSet, version: held.version }
}

/**
 * Takes the lead if nobody holds it, or renews it if this seat holds it:
 * `lead` with the record as written, else `follow` with the one that stands.
 */
export async function claim($: any, key: string, seat: string, name: string, why: HelmWhy = 'start'): Promise<{ mode: 'lead' | 'follow'; read: HelmRead }> {
  for (let n = 0; ; n += 1) {
    const now: number = await $.clock.now()
    const read_ = await readHelm($, key)
    const r = read_.value
    if (r !== undefined && r.seat !== seat) return { mode: 'follow', read: read_ }
    const value: HelmRecord = r === undefined ? { v: 1, seat, name, at: now, since: now, gen: 1, why } : { ...r, name: name || r.name, at: now }
    const w = await setHelm($, key, value, read_.version)
    if (w.isSet) {
      helm.renewedAt = now
      return { mode: 'lead', read: { value, version: w.version } }
    }
    // Another session wrote in between: read again, and give up for this round after a few.
    if (n + 1 >= CAS_TRIES) return { mode: 'follow', read: await readHelm($, key) }
  }
}

/** A follower's look at the record: unchanged since its last look, not long ago, carries the count on; else it starts again. */
export function observe(obs: HelmObs | undefined, read_: HelmRead, now: number): HelmObs {
  const seen = read_.value?.at ?? 0
  if (obs === undefined || obs.version !== read_.version || obs.at !== seen || now < obs.last || now - obs.last > GAP_MS) return { version: read_.version, at: seen, since: now, last: now }
  return { ...obs, last: now }
}

/** What a follower does at a look: the record its own (it was handed the lead), none (the leader left), unchanged for two minutes of looks (taken over), else it follows. */
export function decide(seat: string, read_: HelmRead, obs: HelmObs, now: number): HelmMove {
  const r = read_.value
  if (r === undefined) return 'claim'
  if (r.seat === seat) return 'lead'
  return now - obs.since >= TAKEOVER_MS ? 'take' : 'follow'
}

/**
 * The leader's renewal: `held`, `lost` (another seat holds the record),
 * `gone` (none, past this session's fence: another session may have led and
 * kept crew's record meanwhile), or `failed` (the store did not answer; the
 * fence stops this session if it goes on).
 */
export async function renew($: any, key: string, seat: string): Promise<'held' | 'lost' | 'gone' | 'failed'> {
  try {
    for (let n = 0; n < CAS_TRIES; n += 1) {
      const now: number = await $.clock.now()
      const r = await readHelm($, key)
      // Gone within the fence (the store was reset): this seat claims it again, unless another got there first. Past
      // it (frozen, asleep, the store unanswered), another may have taken over and left since: not claimed from memory.
      if (r.value === undefined) {
        const since = now - helm.renewedAt
        if (!(since >= 0 && since < FENCE_MS)) return 'gone'
        const c = await claim($, key, seat, run.name)
        if (c.mode === 'follow') helm.leader = c.read.value?.name ?? ''
        return c.mode === 'lead' ? 'held' : 'lost'
      }
      if (r.value.seat !== seat) {
        helm.leader = r.value.name
        return 'lost'
      }
      const w = await setHelm($, key, { ...r.value, at: now }, r.version)
      if (w.isSet) {
        helm.renewedAt = now
        return 'held'
      }
    }
    return 'failed'
  } catch (err) {
    syslog($, `crew: could not renew this session's lead: ${redact(String(err))}`, { to: 'debug' })
    return 'failed'
  }
}

/**
 * The session's name for the person: which surface it draws on and its folder
 * (a worktree by its name, home as ~), and the time it was opened (as 13:02),
 * so two sessions in one folder read apart.
 */
export function seatLabel(surfaces: readonly string[], cwd: string, home: string, opened = ''): string {
  const tree = /\/\.claude\/worktrees\/([^/]+)/.exec(cwd)?.[1]
  const dir = tree !== undefined ? `worktree ${tree}` : home !== '' && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd
  const kind = surfaces.includes('desktop') ? '桌面版' : surfaces.includes('terminal') ? '終端機' : 'session'
  return `${kind}（${dir}${opened === '' ? '' : `，${opened} 開的`}）`
}

async function seatOf($: any): Promise<string> {
  const kept = await read($, helmSeat)
  if (kept !== '') return kept
  const made = hex()
  await update($, helmSeat, () => made)
  return made
}

async function nameOf($: any, cwd: string): Promise<string> {
  let surfaces: readonly string[] = []
  try {
    surfaces = await $.session.surfaces()
  } catch {
    // Not said where it draws: it is a session.
  }
  const home = String((await $.env.get('HOME')) ?? '')
  // Kept from the first load of this conversation (a seat made before crew kept it counts from this load).
  let born = await read($, helmBorn)
  if (born === 0) {
    born = await $.clock.now()
    await update($, helmBorn, () => born)
  }
  return seatLabel(surfaces, cwd, home, hhmm(born))
}

function stopTimers(): void {
  run.renew?.cancel()
  run.tick?.cancel()
  run.renew = undefined
  helm.renewer = undefined
  run.tick = undefined
  run.obs = undefined
  forget()
}

/** What this load saw of the other sessions and wrote for them: seen and written afresh once its place changes. */
function forget(): void {
  Object.assign(run, { seenAt: 0, followers: [], recordAt: undefined, viewAt: undefined, looked: '', link: '', wrote: '', over: false, webSaid: '', applied: '' })
}

function startRenew($: any): void {
  run.renew?.cancel()
  run.renew = $.clock.every(RENEW_MS, () => void renewNow($))
  // Asked to act past the fence before the timer comes round (mayAct): renewed then, its look left to the timer.
  helm.renewer = () => renewNow($, false)
}

async function renewNow($: any, look = true): Promise<void> {
  if (helm.mode !== 'lead') return
  const r = await renew($, run.key, helm.seat)
  if (r === 'held' && helm.mode === 'lead') return look ? leadLook($) : undefined
  if (helm.mode !== 'lead') return
  if (r === 'gone') return regain($)
  if (r !== 'lost') return
  await demote($)
}

/**
 * A leader that did not renew past its fence finds its record gone: another
 * session may have led meanwhile, kept crew's record, and ended. What this one
 * holds in memory may be old, so it follows for a moment, saying nothing of
 * another session's lead, and its next look takes the lead as a follower
 * does: crew's record read back from the store, the flow held unless sure.
 */
async function regain($: any): Promise<void> {
  syslog($, 'crew: this session did not renew its lead for a while and its record is gone; it takes the lead again as a follower would')
  // Whoever led meanwhile is not known: no name is said for it.
  helm.leader = ''
  await toFollow($)
  startTick($)
  void helmTick($)
}

/**
 * Another session took the lead while this one did not renew (a reload past
 * two minutes, a frozen process): this one follows from now on. What it had
 * waiting to start or to look at on its own is let go (every gate stops it
 * anyway; this keeps it from going off once this session leads again); its
 * roles still at work are counted, so the new leader waits for them to stop.
 */
async function demote($: any): Promise<void> {
  syslog($, `crew: another session leads crew on this repo now (${helm.leader}); this one follows`)
  await toFollow($)
  let r: HelmRecord | undefined
  try {
    r = (await readHelm($, run.key)).value
  } catch {
    // Unread: said as of now.
  }
  await lostTo($, r, await $.clock.now())
  startTick($)
  void helmTick($)
}

/** This session follows from now on: its renewal stops, its roles still at work are counted, and what it had waiting is let go. */
async function toFollow($: any): Promise<void> {
  run.renew?.cancel()
  run.renew = undefined
  helm.renewer = undefined
  helm.mode = 'follow'
  helm.handing = false
  forget()
  Object.assign(run, { became: undefined, waitOld: undefined, handTo: undefined, taking: undefined, confirm: undefined })
  try {
    // At once, so the port is free when the new leader starts its page there; the pages there come back to it by themselves.
    run.acts?.stopWeb()
  } catch (err) {
    syslog($, `crew: could not stop this session's web page: ${redact(String(err))}`, { to: 'debug' })
  }
  run.orphans = await orphansOf($)
  try {
    run.acts?.quiet()
  } catch (err) {
    syslog($, `crew: could not let go of this session's waiting work: ${redact(String(err))}`, { to: 'debug' })
  }
}

/** What the brain of a session that no longer leads is told. */
const leftWords = (name: string): string => `crew 改由另一個 session（${name}）主控。之後角色的回覆不會再通知這裡；使用者要 crew 做事時照樣用 crew 工具，crew 會交給那邊做。`

/** A follower that was taken over says so, once per record: the band, a notice and its brain's note. */
async function lostTo($: any, r: HelmRecord | undefined, now: number): Promise<void> {
  run.lost = hhmm(r?.since ?? now)
  const gen = r?.gen ?? 0
  if (gen !== 0 && (await read($, helmTold)) === gen) return
  if (gen !== 0) await update($, helmTold, () => gen)
  $.ui.toast(`crew：這個 session 有一段時間沒有回應，crew 已改由 ${helm.leader} 主控，這裡改成旁觀。`)
  run.acts?.tell(leftWords(helm.leader))
  $.ui.invalidate('ui.render')
}

/** A time of day, as the pane says it: 13:02. */
const hhmm = (t: number): string => {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

type LaneLike = { state?: unknown; agentId?: unknown; item?: unknown }

/** The roles at work in a record of crew's (`live`): each as the person reads it (its name, and its task when it has one), and its agent. */
export function rolesAtWork(l: unknown): { list: string[]; ids: string[] } {
  const w = workingIn(l)
  return { list: w.map(x => x.name), ids: w.flatMap(x => (x.agentId === undefined ? [] : [x.agentId])) }
}

/**
 * What of a session's work a lead taken over waits on, in a record of crew's:
 * the roles at work, and QA checking a feature (in the app, or by commands in
 * a terminal), which runs as an agent of its own beside the roles (its agent
 * once started). Without the check, a leader gone in the middle of one was
 * taken over as idle, and the check started again at once.
 */
export function workAt(l: unknown): { list: string[]; ids: string[] } {
  const r = rolesAtWork(l)
  const c = (l as { checking?: { feature?: unknown; agentId?: unknown } } | null | undefined)?.checking
  if (typeof c !== 'object' || c === null) return r
  return { list: [...r.list, `QA 檢查${typeof c.feature === 'string' && c.feature !== '' ? ` ${c.feature}` : ''}`], ids: typeof c.agentId === 'string' ? [...r.ids, c.agentId] : r.ids }
}

/** The roles at work in a record of crew's, each by name (with its task) and agent. */
function workingIn(l: unknown): { name: string; agentId?: string }[] {
  const x = l as { roles?: Record<string, LaneLike>; slots?: Record<string, LaneLike> } | null | undefined
  const out: { name: string; agentId?: string }[] = []
  for (const [lane, r] of [...Object.entries(x?.roles ?? {}), ...Object.entries(x?.slots ?? {})]) {
    if (typeof r !== 'object' || r === null || r.state !== 'working') continue
    const slot = /^fullstack-(\d+)$/.exec(lane)?.[1]
    const name = slot !== undefined ? `全端 ${slot}` : (ROLE_NAMES[lane as RoleId] ?? lane)
    out.push({ name: typeof r.item === 'string' && r.item !== '' ? `${name} ${r.item}` : name, ...(typeof r.agentId === 'string' ? { agentId: r.agentId } : {}) })
  }
  return out
}

/** This session's own roles still at work, by its record of the flow: what a leader taken over leaves running. */
async function orphansOf($: any): Promise<string[]> {
  const acts = run.acts
  if (acts === undefined) return []
  try {
    const { ids } = workAt(await acts.live())
    if (ids.length === 0) return []
    const running = new Set(await acts.runs())
    return ids.filter(id => running.has(id))
  } catch (err) {
    syslog($, `crew: could not count this session's roles at work: ${redact(String(err))}`, { to: 'debug' })
    return []
  }
}

/** How many of this session's own roles are at work now: a leader's, by its record; a follower's, those left from when it led. */
async function busyNow($: any): Promise<number> {
  const acts = run.acts
  if (acts === undefined) return 0
  try {
    const ids = helm.mode === 'lead' ? workAt(await acts.live()).ids : run.orphans
    if (ids.length === 0) return 0
    const running = new Set(await acts.runs())
    return ids.filter(id => running.has(id)).length
  } catch {
    return 0
  }
}

/**
 * The leader's look at who else is there, with each renewal: while a session
 * follows it, it ticks every few seconds to copy its progress over; alone, it
 * does not (the copy waits for the first follower's look, half a minute at
 * most, its record in the store as of the last save meanwhile).
 */
async function leadLook($: any): Promise<void> {
  try {
    await seenLook($, await $.clock.now())
    // The old leader's roles waited on: looked at with each renewal, whether or not any session follows.
    if (run.waitOld !== undefined && (await mayAct($))) await releaseOld($)
    // A handover under way whose taker went quiet: its look stops with the ticks once no session follows, so the renewal looks too.
    if (helm.handing && (await mayAct($))) await handLook($)
    // What it handed over as it followed and has no word on yet (a hook still waited on it as it took the lead).
    if (run.pending.size > 0) await ownLook($)
    // What a follower handed over while none follows now: the ticks that serve the queue run only while one does.
    else if (run.followers.length === 0 && !run.serving && run.acts !== undefined && (await mayAct($))) void serveInbox($, run.root, run.acts)
  } catch (err) {
    syslog($, `crew: could not look at the other sessions on this repo: ${redact(String(err))}`, { to: 'debug' })
    return
  }
  if (run.followers.length === 0 || run.tick !== undefined) return
  startTick($)
  void helmTick($)
}

function startTick($: any): void {
  run.tick?.cancel()
  run.tick = $.clock.every(TICK_MS, () => void helmTick($))
}

/**
 * Joins the session to the repo's record, as the start has decided the repo
 * and before it registers anything: true when it follows. Its own seat (a
 * reload, a /clear) renews at once and leads on; another's, however old, is
 * followed first (it may be reloading or just awake). A store that cannot be
 * read is followed too, tried again in ten seconds.
 */
export async function helmJoin($: any, acts: HelmActs, root: string, cwd: string): Promise<boolean> {
  stopTimers()
  run.acts = acts
  run.key = helmKey(root)
  run.root = root
  helm.trouble = ''
  helm.handing = false
  Object.assign(run, { orphans: [], lost: undefined, became: undefined, waitOld: undefined, handTo: undefined, taking: undefined, confirm: undefined, handed: false })
  try {
    helm.seat = await seatOf($)
    run.name = await nameOf($, cwd)
    const c = await claim($, run.key, helm.seat, run.name)
    if (c.mode === 'lead') {
      joinedAs('lead')
      startRenew($)
      await leadLook($)
      return false
    }
    helm.leader = c.read.value?.name ?? ''
    run.recordAt = c.read.value?.at
    run.obs = observe(undefined, c.read, await $.clock.now())
    // Before the start reads the record back over it: the roles this conversation started as it led, still at work.
    run.orphans = await orphansOf($)
    joinedAs('follow')
    const r = c.read.value
    // Back from a reload past two minutes (or a freeze), taken over meanwhile: said, once.
    if (r?.prev?.seat === helm.seat && r.why === 'takeover') await lostTo($, r, await $.clock.now())
    // It handed the lead over itself, before a reload: its button offers it back.
    run.handed = r?.prev?.seat === helm.seat && r.why === 'handover'
    return true
  } catch (err) {
    if (err instanceof Unversioned) {
      syslog($, `crew: the store keeps no versions here, so sessions are not told apart: ${redact(String(err))}`, { to: 'debug' })
      joinedAs('solo')
      return false
    }
    helm.trouble = cut(redact(String(err)), 120)
    run.triedAt = await $.clock.now()
    joinedAs('follow')
    return true
  }
}

/** A follower after its start: the brain's notes still go out, the pane opens as at a start, and it looks at the record every few seconds. */
export async function helmFollow($: any, acts: HelmActs): Promise<void> {
  acts.brainTimer()
  try {
    await acts.pane()
  } catch (err) {
    syslog($, `crew: could not open the pane in a following session: ${redact(String(err))}`, { to: 'debug' })
  }
  startTick($)
  // The leader's progress and page at once, not a tick later.
  void helmTick($)
}

/** A look every few seconds, one at a time: a leader's while any session follows it, a follower's always. */
async function helmTick($: any): Promise<void> {
  if (run.ticking) return
  run.ticking = true
  try {
    if (helm.mode === 'lead') await leadTick($)
    else if (helm.mode === 'follow') await followTick($)
  } catch (err) {
    syslog($, `crew: the look at the other sessions on this repo failed: ${redact(String(err))}`, { to: 'debug' })
  } finally {
    run.ticking = false
  }
}

/** A follower's look: the leader gone or silent for two minutes of its looks is taken over; the take is a compare-and-set, so one follower alone wins it. Else the leader's progress and page are taken. */
async function followTick($: any): Promise<void> {
  const now: number = await $.clock.now()
  if (helm.trouble !== '' && now >= run.triedAt && now - run.triedAt < RETRY_MS) return
  let read_: HelmRead
  try {
    read_ = await readHelm($, run.key)
    helm.trouble = ''
  } catch (err) {
    helm.trouble = cut(redact(String(err)), 120)
    run.triedAt = now
    return
  }
  run.obs = observe(run.obs, read_, now)
  const move = decide(helm.seat, read_, run.obs, now)
  if (move === 'follow') {
    helm.leader = read_.value?.name ?? helm.leader
    run.recordAt = read_.value?.at
    await seenLook($, now)
    await mirrorIn($)
    await takingLook($, read_.value)
    await webIn($)
    await doneIn($, now)
    return
  }
  if (move !== 'lead') {
    const r = read_.value
    const why: HelmWhy = move === 'claim' ? 'left' : 'takeover'
    const value: HelmRecord = { v: 1, seat: helm.seat, name: run.name, at: now, since: now, gen: (r?.gen ?? 0) + 1, why, ...(r === undefined ? {} : { prev: { seat: r.seat, name: r.name, at: r.at } }) }
    let w: { isSet: boolean }
    try {
      w = await setHelm($, run.key, value, read_.version)
    } catch (err) {
      helm.trouble = cut(redact(String(err)), 120)
      run.triedAt = now
      return
    }
    // Another follower took it first: the next look follows that one.
    if (!w.isSet) return
    helm.renewedAt = now
  } else {
    if ((await renew($, run.key, helm.seat)) !== 'held') return
    // Handed the lead: the leader wrote its last copy before it wrote the record over; taken first, so it counts as the latest.
    await mirrorIn($)
  }
  void becomeLead($, move === 'claim' ? 'left' : move === 'take' ? 'takeover' : 'handover', read_.value)
}

/** What a follower knew of the leader as it took the lead: whether the flow was held, the roles at work there, how many the old seat last said were at work, whether that seat had said so at all, and whether the copy it had was the latest. */
export type HelmWas = { paused?: string; list: string[]; busy: number; seen: boolean; fresh: boolean }
/** The old seat whose roles a new leader waits on, since when, whether that seat was among the sessions then, and whether its copy was the latest. */
export type HelmWait = { seat: string; at: number; seen: boolean; fresh: boolean }

/**
 * What becomes of the flow as this session takes the lead, in this order: a
 * flow held stays held (when the copy says so for sure); a takeover while the
 * old leader's roles may still be at work waits for them (however old the
 * copy: they may run a long command and change nothing); with no latest copy
 * it waits for the person; else it goes on as at 接續. The latest is the copy
 * whose fingerprint the follower took and that the leader had not outgrown,
 * never its time.
 */
export function afterLead(was: HelmWas, why: HelmWhy): HelmAfter | { kind: 'resume' } {
  if (was.fresh && was.paused !== undefined) return { kind: 'paused' }
  if (why === 'takeover' && (was.list.length > 0 || was.busy > 0)) return { kind: 'wait', n: was.list.length > 0 ? was.list.length : was.busy, list: was.list, ...(was.fresh ? {} : { stale: true as const }) }
  if (!was.fresh) return { kind: 'stale' }
  return { kind: 'resume' }
}

/**
 * The new leader's look at the old seat it waits on: `wait` on; `gone` (the
 * person went on, or held the flow, meanwhile: nothing to do); once its roles
 * stopped (it said so after the take, or it left as it ended), `resume` with
 * the latest copy and the flow still held only for 接續, else `stale`.
 */
export function released(w: HelmWait, seen: { at: number; busy?: number } | undefined, paused: unknown): 'wait' | 'gone' | 'resume' | 'stale' {
  if (paused === undefined) return 'gone'
  const back = seen !== undefined && seen.at > w.at && (seen.busy ?? 0) === 0
  const left = w.seen && seen === undefined
  if (!back && !left) return 'wait'
  if (!w.fresh) return 'stale'
  return paused === 'offer' ? 'resume' : 'gone'
}

/** What the follower knows as it takes the lead, read before it reads crew's record back. */
async function wasOf($: any, old: string | undefined): Promise<HelmWas> {
  try {
    const l = (await run.acts?.live()) as { paused?: unknown } | undefined
    const v = copyOf(await $.store.get(viewKey(run.root)))
    const fresh = v !== undefined && v.over !== true && run.applied !== '' && v.fp === run.applied
    const seen = old === undefined ? undefined : seenOf(await $.store.get(seenKey(run.root)))[old]
    return { ...(typeof l?.paused === 'string' ? { paused: l.paused } : {}), list: workAt(l).list, busy: seen?.busy ?? 0, seen: seen !== undefined, fresh }
  } catch (err) {
    syslog($, `crew: could not read what the leading session left: ${redact(String(err))}`, { to: 'debug' })
    return { list: [], busy: 0, seen: false, fresh: false }
  }
}

/**
 * The follower takes the lead: it renews on its own timer from now on (first,
 * so nothing below holds a renewal up), reads crew's record back and starts
 * as a load does, going on by itself with nothing (a reload's rule): what it
 * does with the flow is afterLead's, said in a notice, on the overview and to
 * its brain.
 */
async function becomeLead($: any, why: HelmWhy, r?: HelmRecord): Promise<void> {
  const old = why === 'handover' ? r?.prev : r
  const was = await wasOf($, old?.seat)
  run.tick?.cancel()
  run.tick = undefined
  run.obs = undefined
  helm.mode = 'lead'
  helm.trouble = ''
  helm.handing = false
  forget()
  Object.assign(run, { orphans: [], lost: undefined, became: undefined, waitOld: undefined, handTo: undefined, taking: undefined, confirm: undefined, handed: false })
  startRenew($)
  syslog($, `crew: this session leads crew on this repo now (${why})`)
  const acts = run.acts
  const from = old?.name ?? helm.leader
  let after: HelmAfter = { kind: 'stale' }
  try {
    // The page it showed was the old leader's: this session's own starts with the start, and a page someone else saw does not count this session as seen.
    await acts?.web({ state: 'off' })
    await acts?.restore()
    await acts?.start()
    const next = afterLead(was, why)
    if (next.kind === 'paused') {
      // Not kept with crew's record: the copy's word stands.
      const l = (await acts?.live()) as Record<string, unknown> | undefined
      if (l !== undefined) await acts?.live({ ...l, paused: was.paused })
      after = next
    } else if (next.kind === 'resume') after = { kind: 'resumed', reply: (await acts?.resume()) ?? '' }
    else {
      after = next
      if (next.kind === 'wait' && old !== undefined) run.waitOld = { seat: old.seat, at: await $.clock.now(), seen: was.seen, fresh: was.fresh }
    }
  } catch (err) {
    syslog($, `crew: could not start as the leading session: ${redact(String(err))}`)
  }
  run.became = { why: why === 'handover' || why === 'left' ? why : 'takeover', from, after }
  const words = afterWords(after)
  // A leader whose session ended let the lead go, and was followed within seconds: said so, not as two minutes of silence.
  const gone = why === 'left' ? '已經結束' : '2 分鐘沒有回應'
  if (why === 'handover') acts?.tell(`crew 改由這個 session 主控（使用者按了［改在這裡跑］）。${words}之後角色的回覆和要使用者決定的事都會通知這裡。`)
  else {
    $.ui.toast(`crew：原本主控的 session ${gone}，改由這個 session 跑 crew。${words}`)
    acts?.tell(`crew 改由這個 session 主控：原本主控的 session${from === '' ? ' ' : `（${from}）`}${gone}。${words}之後角色的回覆和要使用者決定的事都會通知這裡。`)
  }
  $.ui.invalidate('ui.render')
  // What it handed the old leader as it followed: done here now, or said not to be known done.
  await ownLook($)
  await leadLook($)
}

/** What a new leader says first once the old seat's roles it waited on stopped. */
const STOPPED = '原本主控那邊的角色都停下了'

/**
 * While the new leader waits on the old seat's roles: once they stopped, the
 * flow goes on by itself when the copy was the latest and it is still held
 * only for 接續; with no latest copy, the person is told to look first.
 */
async function releaseOld($: any): Promise<void> {
  const w = run.waitOld
  const acts = run.acts
  if (w === undefined || acts === undefined) return
  const l = (await acts.live()) as { paused?: unknown } | undefined
  const move = released(w, seenOf(await $.store.get(seenKey(run.root)))[w.seat], l?.paused)
  // Another look (a renewal's, a tick's) got there first meanwhile: it alone goes on.
  if (move === 'wait' || run.waitOld !== w) return
  run.waitOld = undefined
  if (move === 'gone') return
  let after: HelmAfter = { kind: 'stale' }
  if (move === 'resume') {
    const reply = await acts.resume()
    after = { kind: 'resumed', reply }
    // With no work half done, it says so: not that it went on.
    $.ui.toast(`crew：${resumedWords(reply, STOPPED)}`)
    acts.tell(resumedWords(reply, STOPPED, 'crew '))
  } else {
    $.ui.toast('crew：原本主控那邊的角色都停下了。這裡沒有它最新的進度，先不接續：請看過總覽再在面板按［接續］。')
    acts.tell('原本主控那邊的角色都停下了。這裡沒有它最新的進度，crew 先不接續，等使用者看過總覽在面板按［接續］。')
  }
  if (run.became !== undefined) run.became = { ...run.became, after }
  $.ui.invalidate('ui.render')
}

/**
 * What the leader does at a look at a handover (［改在這裡跑］): `none` (no
 * handover, none under way), `cancelled` (the one under way was taken off the
 * record), `gone` (the session taking over has not said it is there for a
 * minute and a half), `hold` (work is still under way here) or `pass`.
 */
export function handMove(r: HelmRecord | undefined, seat: string, handing: boolean, busy: readonly string[], seen: HelmSeen, now: number): 'none' | 'cancelled' | 'gone' | 'hold' | 'pass' {
  if (r === undefined || r.seat !== seat) return 'none'
  const to = r.handover
  if (to === undefined) return handing ? 'cancelled' : 'none'
  const last = Math.max(to.at, seen[to.seat]?.at ?? 0)
  if (now - last >= SEEN_STALE_MS) return 'gone'
  return busy.length > 0 ? 'hold' : 'pass'
}

/** The roles at work in a record of crew's whose agents still run here (or are starting), as the person reads them. */
export function rolesBusy(l: unknown, running: ReadonlySet<string>): string[] {
  return workingIn(l)
    .filter(x => x.agentId === undefined || running.has(x.agentId))
    .map(x => x.name)
}

/**
 * A follower asks to take the lead (［改在這裡跑］): it writes itself on the
 * leader's record as the one to take over, by a compare-and-set. `asked`, or
 * `other` (another session is taking over), `none` (no session leads: this one
 * takes over at its next look), `mine` (it leads already), or why it could not.
 */
export async function askHandover($: any, key: string, seat: string, name: string): Promise<'asked' | 'other' | 'none' | 'mine' | string> {
  try {
    for (let n = 0; n < CAS_TRIES; n += 1) {
      const now: number = await $.clock.now()
      const r = await readHelm($, key)
      if (r.value === undefined) return 'none'
      if (r.value.seat === seat) return 'mine'
      if (r.value.handover !== undefined && r.value.handover.seat !== seat) return 'other'
      if ((await setHelm($, key, { ...r.value, handover: { seat, name, at: now } }, r.version)).isSet) return 'asked'
    }
    return '別的 session 同時在寫，沒有寫進去'
  } catch (err) {
    return cut(redact(String(err)), 120)
  }
}

/** Either side cancels a handover: it is taken off the record, by a compare-and-set; true once it is not there. */
export async function dropHandover($: any, key: string): Promise<boolean> {
  try {
    for (let n = 0; n < CAS_TRIES; n += 1) {
      const r = await readHelm($, key)
      if (r.value?.handover === undefined) return true
      const { handover: _, ...rest } = r.value
      if ((await setHelm($, key, rest, r.version)).isSet) return true
    }
  } catch (err) {
    syslog($, `crew: could not cancel the handover: ${redact(String(err))}`, { to: 'debug' })
  }
  return false
}

/** The leader writes the record over to the session taking over, while it stands as read: true once written. */
export async function passLead($: any, key: string, read_: HelmRead, now: number): Promise<boolean> {
  const r = read_.value
  const to = r?.handover
  if (r === undefined || to === undefined) return false
  const value: HelmRecord = { v: 1, seat: to.seat, name: to.name, at: now, since: now, gen: r.gen + 1, why: 'handover', prev: { seat: r.seat, name: r.name, at: r.at } }
  return (await setHelm($, key, value, read_.version)).isSet
}

/**
 * The leader's look at a handover, every few seconds while sessions follow it
 * (and with each renewal while one is under way): it starts no new work from
 * the first look (`helm.handing`; the roles' work waits in their inboxes),
 * says what it still waits for on the record, and once nothing is under way
 * closes the app kept for acceptance, keeps its record, copies it once more
 * and writes the record over to the taker, then follows. A handover taken off
 * the record, or whose taker went quiet, is cancelled: the work that waited
 * goes out.
 */
async function handLook($: any): Promise<void> {
  const acts = run.acts
  if (acts === undefined || run.handLooking || helm.mode !== 'lead') return
  run.handLooking = true
  try {
    const now: number = await $.clock.now()
    const read_ = await readHelm($, run.key)
    const r = read_.value
    const l = (await acts.live()) as { acceptApp?: unknown } | undefined
    const list = [...new Set([...rolesBusy(l, new Set(await acts.runs())), ...(await acts.busy())])]
    const move = handMove(r, helm.seat, helm.handing, list, seenOf(await $.store.get(seenKey(run.root))), now)
    if (move === 'none' || r === undefined || r.seat !== helm.seat) return
    if (move === 'cancelled') return await handCancelled($, acts, `crew：交接取消了，${run.name} 繼續主控。`)
    const to = r.handover as HelmHand
    if (!helm.handing) syslog($, `crew: handing the lead over to ${to.name}: no new work starts meanwhile`)
    helm.handing = true
    run.handTo = { ...to, list }
    $.ui.invalidate('ui.render')
    if (move === 'gone') {
      if (await dropHandover($, run.key)) await handCancelled($, acts, `crew：要接手的 session（${to.name}）已經關掉，交接取消了，這個 session 繼續主控。`)
      return
    }
    if (move === 'hold') {
      // What it waits for, on the record: the taker's band says it.
      if (JSON.stringify(to.list ?? []) !== JSON.stringify(list)) await setHelm($, run.key, { ...r, handover: { ...to, list } }, read_.version)
      return
    }
    if (l?.acceptApp !== undefined) await acts.closeApp()
    await acts.save()
    await copyOut($, acts, await $.clock.now())
    // Written over meanwhile (a cancel, a renewal): the next look reads it again.
    if (!(await passLead($, run.key, await readHelm($, run.key), await $.clock.now()))) return
    await handedTo($, to)
  } catch (err) {
    syslog($, `crew: the look at the handover failed: ${redact(String(err))}`, { to: 'debug' })
  } finally {
    run.handLooking = false
  }
}

/** A handover that did not happen: this session goes on leading, and the work that waited goes out. */
async function handCancelled($: any, acts: HelmActs, said: string): Promise<void> {
  helm.handing = false
  run.handTo = undefined
  syslog($, 'crew: the handover was cancelled; this session goes on leading')
  $.ui.toast(said)
  $.ui.invalidate('ui.render')
  await acts.drain()
}

/** The lead handed over: this session follows, and offers it back. */
async function handedTo($: any, to: HelmSeatRef): Promise<void> {
  syslog($, `crew: handed the lead over to ${to.name}; this session follows`)
  helm.leader = to.name
  await toFollow($)
  run.handed = true
  $.ui.toast(`crew：已改由 ${to.name} 主控 crew，這裡改成旁觀。`)
  run.acts?.tell(leftWords(to.name))
  $.ui.invalidate('ui.render')
  startTick($)
}

/** A follower's look at the handover on the record: its own taken off (cancelled, by either side) is said. */
async function takingLook($: any, r: HelmRecord | undefined): Promise<void> {
  const was = run.taking
  const h = r?.handover
  if (h === undefined) run.taking = undefined
  else {
    const list = h.list ?? rolesAtWork(await run.acts?.live()).list
    run.taking = { ...h, list }
  }
  if (JSON.stringify(was) === JSON.stringify(run.taking)) return
  if (was?.seat === helm.seat && run.taking?.seat !== helm.seat) $.ui.toast(`crew：交接取消了，${helm.leader} 繼續主控。`)
  $.ui.invalidate('ui.render')
}

export function seenKey(root: string): string {
  return `helmSeen:${root}`
}

export function viewKey(root: string): string {
  return `helmView:${root}`
}

export function webKey(root: string): string {
  return `helmWeb:${root}`
}

/** The sessions at the repo as the store says, each that reads right. */
export function seenOf(v: unknown): HelmSeen {
  const out: HelmSeen = {}
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out
  for (const [seat, x] of Object.entries(v as Record<string, unknown>)) {
    const e = x as { name?: unknown; at?: unknown; busy?: unknown } | null
    if (typeof e === 'object' && e !== null && typeof e.name === 'string' && typeof e.at === 'number') out[seat] = { name: e.name, at: e.at, ...(typeof e.busy === 'number' ? { busy: e.busy } : {}) }
  }
  return out
}

/** The copy's word in the store, when it reads right. */
export function copyOf(v: unknown): HelmCopy | undefined {
  const c = v as Partial<HelmCopy> | null | undefined
  if (typeof c !== 'object' || c === null || typeof c.fp !== 'string' || typeof c.at !== 'number' || typeof c.size !== 'number') return undefined
  return { fp: c.fp, at: c.at, size: c.size, ...(c.over === true ? { over: true as const } : {}) }
}

/**
 * The leader's page, as the follower shows it: only what crew's own page
 * says (this Mac's address with its key, or why it is stopped), so a follower
 * never opens anything else from the store.
 */
export function pageOf(v: unknown): { state: 'off' } | { state: 'starting' } | { state: 'up'; local: string; open: string } | { state: 'down'; why: string } {
  const p = v as { state?: unknown; local?: unknown; open?: unknown; why?: unknown } | null | undefined
  if (typeof p !== 'object' || p === null) return { state: 'off' }
  if (p.state === 'starting') return { state: 'starting' }
  if (p.state === 'down') return { state: 'down', why: typeof p.why === 'string' ? p.why : '' }
  const open = typeof p.open === 'string' ? p.open : ''
  const local = typeof p.local === 'string' ? p.local : ''
  if (p.state === 'up' && /^http:\/\/127\.0\.0\.1:\d{2,5}\/#k=[\w-]+$/.test(open) && open.startsWith(local) && /^http:\/\/127\.0\.0\.1:\d{2,5}\/$/.test(local)) return { state: 'up', local, open }
  return { state: 'off' }
}

/** Changes a key of the store by a compare-and-set on its version, read again when another session wrote it first; false after a few tries. */
export async function casUpdate($: any, key: string, change: (v: unknown) => unknown): Promise<boolean> {
  for (let n = 0; n < CAS_TRIES; n += 1) {
    const r = (await $.store.get(key, { isVersioned: true })) as { value?: unknown; version?: unknown } | null
    const version = typeof r?.version === 'number' ? r.version : 0
    const w = (await $.store.set(key, change(r?.value), { ifVersion: version })) as { isSet?: unknown } | null
    if (w?.isSet === true) return true
  }
  return false
}

/** The sessions still there: each that said so within the last minute and a half (a clock a little ahead allowed). */
const fresh = (all: HelmSeen, now: number): HelmSeen => Object.fromEntries(Object.entries(all).filter(([, x]) => now - x.at < SEEN_STALE_MS && x.at - now < 5_000))
/** A session's last word is kept till it leaves, so a session taking the lead reads the old leader's however old it is; one gone without leaving (a crash) for a day is let go. */
export const SEEN_KEEP_MS = 86_400_000
const kept = (all: HelmSeen, now: number): HelmSeen => Object.fromEntries(Object.entries(all).filter(([, x]) => now - x.at < SEEN_KEEP_MS))

/**
 * This session says it is there (each half minute), and finds who else is: a
 * leader's followers, said by name. A leader alone says nothing, so a session
 * alone writes and clears nothing more than before; what is said drops the
 * sessions gone quiet.
 */
async function seenLook($: any, now: number): Promise<void> {
  const key = seenKey(run.root)
  const all = seenOf(await $.store.get(key))
  const followers = helm.mode !== 'lead' ? [] : Object.entries(fresh(all, now)).filter(([seat]) => seat !== helm.seat).map(([, x]) => x.name)
  const says = helm.mode !== 'lead' || followers.length > 0
  if (says && (all[helm.seat] === undefined || now - run.seenAt >= SEEN_MS || now < run.seenAt)) {
    const busy = await busyNow($)
    if (await casUpdate($, key, v => ({ ...kept(seenOf(v), now), [helm.seat]: { name: run.name, at: now, busy } }))) run.seenAt = now
  }
  if (followers.join('\n') === run.followers.join('\n')) return
  run.followers = followers
  // Only the pane's words changed, in no atom of crew's: drawn again.
  $.ui.invalidate('ui.render')
}

/** A leader's look while sessions follow it: its record copied for them as it changes, and its page's state; alone, the ticks stop. */
async function leadTick($: any): Promise<void> {
  if (!(await mayAct($))) return
  const now: number = await $.clock.now()
  await seenLook($, now)
  await releaseOld($)
  if (run.followers.length === 0) {
    run.tick?.cancel()
    run.tick = undefined
    return
  }
  const acts = run.acts
  if (acts === undefined) return
  // What followers handed over: on its own, so a long one holds no look up.
  if (!run.serving) void serveInbox($, run.root, acts)
  const page = JSON.stringify(pageOf(await acts.web()))
  if (page !== run.webSaid) {
    await $.store.set(webKey(run.root), { status: JSON.parse(page) })
    run.webSaid = page
  }
  await copyOut($, acts, now)
  await handLook($)
}

/** The leader's record copied for the sessions that follow it, when it changed: the file first, then its fingerprint, so a follower never takes a file newer than the word it read, nor an older one for it. */
async function copyOut($: any, acts: HelmActs, now: number): Promise<void> {
  const text = JSON.stringify((await acts.live()) ?? null)
  if (text === run.wrote) return
  if (new TextEncoder().encode(text).length <= MIRROR_MAX && (await acts.mirror(text)) === true) {
    await $.store.set(viewKey(run.root), { fp: fingerprint(text), at: now, size: text.length })
    run.wrote = text
    run.over = false
    return
  }
  if (run.over) return
  // Too large, or not written: the copy stays as it was, marked as behind.
  run.over = true
  syslog($, `crew: could not copy this session's progress for the sessions that follow it (${text.length} characters)`, { to: 'debug' })
  const was = copyOf(await $.store.get(viewKey(run.root)))
  if (was !== undefined) await $.store.set(viewKey(run.root), { ...was, over: true })
}

/** A follower takes the leader's copy of its record, once, when the file matches the fingerprint the leader wrote for it. */
async function mirrorIn($: any): Promise<void> {
  const v = copyOf(await $.store.get(viewKey(run.root)))
  run.viewAt = v?.at
  const acts = run.acts
  if (v === undefined || acts === undefined) return
  const mark = `${v.fp}:${v.at}:${v.size}`
  if (mark === run.looked) return
  run.looked = mark
  const text = await acts.mirror()
  // The repo's files anyone can change: what does not match the leader's word is not taken.
  if (typeof text !== 'string' || text.length !== v.size || fingerprint(text) !== v.fp) return
  let l: unknown
  try {
    l = JSON.parse(text)
  } catch {
    return
  }
  if (typeof l !== 'object' || l === null || Array.isArray(l)) return
  await acts.live(l)
  run.applied = v.fp
}

/** A follower shows the leader's page as the leader says it, and keeps its link. */
async function webIn($: any): Promise<void> {
  const acts = run.acts
  if (acts === undefined) return
  const said = (await $.store.get(webKey(run.root))) as { status?: unknown } | null | undefined
  const page = pageOf(said?.status)
  run.link = page.state === 'up' ? page.open : ''
  if (JSON.stringify(page) !== JSON.stringify(pageOf(await acts.web()))) await acts.web(page)
}

/** The leader's page at `word`, as a follower's pane links it: none while the leader's page is not up. */
export function helmLink(word: string): string | undefined {
  return run.link === '' ? undefined : `${run.link}&go=${word}`
}

/** A press on a follower's pane that takes the page somewhere: the leader's page opens there; this session starts none. */
export async function followGo($: any, word: string, surface?: string): Promise<void> {
  const url = helmLink(word)
  if (url === undefined) return $.ui.toast('crew：主控 session 的網頁還沒開好，請稍後再按。')
  try {
    if (surface === 'desktop' && (await deskOpen($, url))) return
    await run.acts?.open(url)
  } catch (err) {
    syslog($, `crew: could not open the leading session's page: ${redact(String(err))}`, { to: 'debug' })
  }
}

/** What the pane says of the sessions on this repo: nothing while this one leads alone, or runs crew as before. */
export function helmSnap(now: number): { helm?: HelmView } {
  if (helm.mode === 'follow') {
    const since = run.viewAt ?? run.recordAt
    const t = run.taking
    return {
      helm: {
        mode: 'follow',
        leader: helm.leader,
        ago: since === undefined ? 0 : Math.max(0, now - since),
        ...(helm.trouble === '' ? {} : { trouble: helm.trouble }),
        ...(run.lost === undefined ? {} : { lost: run.lost }),
        ...(run.handed ? { handed: true as const } : {}),
        ...(run.confirm === undefined ? {} : { confirm: run.confirm }),
        ...(t === undefined ? {} : { handover: { to: t.name, list: t.list ?? [], ...(t.seat === helm.seat ? { taker: true as const } : {}) } }),
      },
    }
  }
  const h = run.handTo
  if (helm.mode === 'lead' && (run.followers.length > 0 || run.became !== undefined || h !== undefined))
    return { helm: { mode: 'lead', leader: run.name, followers: [...run.followers], ...(run.became === undefined ? {} : { became: run.became }), ...(h === undefined ? {} : { handover: { to: h.name, list: h.list ?? [] } }) } }
  return {}
}

/**
 * The session ends: a leader lets the record go, so a follower takes over at
 * its next look. Not on /clear or /resume (the conversation goes on in this
 * process), nor when only crew is turned off (its roles on Claude may still be
 * at work: the record is taken over as one that went silent).
 */
export async function helmLeave($: any, reason: unknown): Promise<void> {
  if (reason === 'clear' || reason === 'resume' || reason === 'unload') return
  const leading = helm.mode === 'lead'
  const joined = helm.mode === 'lead' || helm.mode === 'follow'
  const said = run.seenAt > 0
  stopTimers()
  helm.mode = 'pending'
  // Only a session that said it was there clears its word: one alone says nothing, and leaves as before.
  if (joined && said && run.root !== '') {
    try {
      await casUpdate($, seenKey(run.root), v => {
        const { [helm.seat]: _, ...rest } = seenOf(v)
        return rest
      })
    } catch (err) {
      syslog($, `crew: could not say this session left the repo: ${redact(String(err))}`, { to: 'debug' })
    }
  }
  if (!leading || run.key === '') return
  try {
    const r = await readHelm($, run.key)
    if (r.value?.seat === helm.seat) await $.store.delete(run.key, { ifVersion: r.version })
  } catch (err) {
    syslog($, `crew: could not let the lead go as the session ended: ${redact(String(err))}`, { to: 'debug' })
  }
}

/** The crew tools that only read: a follower answers them itself. */
const READ_TOOLS = new Set(['mcp__crew__board_read', 'mcp__crew__thread_read', 'mcp__crew__memory_search'])
/** The crew tool's actions, and the /crew words, that only read: a follower answers them itself, from the leader's copy. */
const READ_VERBS = new Set(['', 'status', 'recall', 'demo', 'thread', 'design'])
/**
 * The /crew words, and the crew tool's actions, that change crew's record: a
 * follower hands them to the leader. A word not here (none crew knows) opens
 * the pane here, as it does anywhere.
 */
const WRITE_VERBS = new Set(['answer', 'app-url', 'approve', 'ask', 'carry', 'consolidate', 'decide', 'draft', 'lead', 'no-app', 'page', 'pin', 'published', 'ready', 'reject', 'remember', 'repair', 'reset', 'resume', 'rotate', 'setup-command', 'setup-run', 'staging', 'start', 'start-command', 'stop-command', 'test', 'test-accounts', 'test-command', 'test-found', 'unpin', 'verify'])
/** The crew tool's actions that are no /crew word. */
const TOOL_ONLY = new Set(['tune', 'testcmd', 'fix'])
/** The crew tools a follower's brain may hand to the leader; the rest (QA's own) are used in the leader's session only. */
const HANDED_TOOLS = new Set(['mcp__crew__crew', 'mcp__crew__memory_save', 'mcp__crew__ask_person', 'mcp__crew__thread_post', 'mcp__crew__board_write', 'mcp__crew__review_submit'])

/** Whether a /crew word runs in a follower itself: one that only reads, or one crew does not know (the pane opens). */
export function verbLocal(verb: string): boolean {
  return !WRITE_VERBS.has(verb)
}

/** What a role that still runs in a session that no longer leads is told: its work is the leader's to give again. */
export const ROLE_STOP = 'crew 已改由另一個 session 主控，這一輪的工作那邊會重新安排。請停下，不要再改任何檔案，直接結束這一輪。'

/**
 * What this session says to work that would change crew's record, while it
 * follows: undefined while it may do it. Asked before the join has said, it
 * waits for it first.
 */
export async function refusal($: any, role = false): Promise<string | undefined> {
  if (helm.mode === 'pending' && !helm.settled) await mayAct($)
  if (!following()) return undefined
  if (role) return ROLE_STOP
  if (helm.trouble !== '') return `crew 讀不到「誰主控這個專案」的紀錄（${helm.trouble}），這個 session 先不跑流程，10 秒後再試。`
  return `${leaderSaid()}，請到那個 session 操作。`
}

const leaderSaid = (): string => `crew 由另一個 session${helm.leader === '' ? '' : `（${helm.leader}）`}主控`

/**
 * A pane control that only moves this pane (a tab, a design opened, a reset's
 * first press, a role's ask box opened, a row's detail, a memory search, the
 * page's links): a follower does it itself. The rest change crew's record.
 */
export function helmLocal(key: string, value?: string): boolean {
  if (key === 'web-restart') return false
  if (key === 'recall' || key.startsWith('helm-') || key.startsWith('go-')) return true
  if (workOf(key, value) === undefined) return true
  if (value !== undefined) return false
  return key === 'reset' || key === 'close-design' || key === 'web-open' || key === 'pair-device' || /^(view|detail)-/.test(key) || /^ask-\w+$/.test(key)
}

type ItemHead = { id: string; at: number; from: string; name: string }
/** What a follower handed over: a press in its pane, a /crew command, or its brain's crew tool, with who handed it and when. */
export type HelmItem =
  | (ItemHead & { kind: 'press'; key: string; value?: string })
  | (ItemHead & { kind: 'verb'; verb: string; rest: string[]; typed: boolean })
  | (ItemHead & { kind: 'tool'; tool: string; args: Record<string, unknown>; ran?: string[] })
/** The leader's word back: done (with what it answered), the press's drawing old here, or not done (too old when it was taken). */
export type HelmAnswer = { at: number; to: string; kind: 'done' | 'stale' | 'dropped'; of: HelmItem['kind']; what: string; text: string }

export function inboxKey(root: string): string {
  return `helmInbox:${root}`
}

export function doneKey(root: string): string {
  return `helmDone:${root}`
}

const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every(x => typeof x === 'string') ? (v as string[]) : undefined)

/** The queue as the store says it, each item that reads right. */
export function itemsOf(v: unknown): HelmItem[] {
  const items = (v as { items?: unknown } | null | undefined)?.items
  const out: HelmItem[] = []
  for (const x of Array.isArray(items) ? items : []) {
    const i = x as Record<string, unknown> | null
    if (typeof i !== 'object' || i === null || typeof i.id !== 'string' || typeof i.at !== 'number' || typeof i.from !== 'string') continue
    const head: ItemHead = { id: i.id, at: i.at, from: i.from, name: typeof i.name === 'string' ? i.name : '' }
    const rest = strings(i.rest)
    const ran = strings(i.ran)
    if (i.kind === 'press' && typeof i.key === 'string') out.push({ ...head, kind: 'press', key: i.key, ...(typeof i.value === 'string' ? { value: i.value } : {}) })
    else if (i.kind === 'verb' && typeof i.verb === 'string' && rest !== undefined) out.push({ ...head, kind: 'verb', verb: i.verb, rest, typed: i.typed === true })
    else if (i.kind === 'tool' && typeof i.tool === 'string' && typeof i.args === 'object' && i.args !== null && !Array.isArray(i.args)) out.push({ ...head, kind: 'tool', tool: i.tool, args: i.args as Record<string, unknown>, ...(ran === undefined ? {} : { ran }) })
  }
  return out
}

/** The leader's words back as the store says them, each that reads right. */
export function answersOf(v: unknown): Record<string, HelmAnswer> {
  const out: Record<string, HelmAnswer> = {}
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out
  for (const [id, x] of Object.entries(v as Record<string, unknown>)) {
    const a = x as Partial<HelmAnswer> | null
    if (typeof a !== 'object' || a === null || typeof a.at !== 'number' || typeof a.to !== 'string' || typeof a.text !== 'string') continue
    if ((a.kind !== 'done' && a.kind !== 'stale' && a.kind !== 'dropped') || (a.of !== 'press' && a.of !== 'verb' && a.of !== 'tool')) continue
    out[id] = { at: a.at, to: a.to, kind: a.kind, of: a.of, what: typeof a.what === 'string' ? a.what : '', text: a.text }
  }
  return out
}

/** The words back still to keep: those of the last ten minutes (a clock a little ahead allowed). */
const keptAnswers = (all: Record<string, HelmAnswer>, now: number): Record<string, HelmAnswer> => Object.fromEntries(Object.entries(all).filter(([, a]) => now - a.at < INBOX_TTL_MS && a.at - now < 5_000))

/** What a handed item is called in the words back: the press's key, the command, the tool with its action. */
export function whatOf(item: HelmItem): string {
  if (item.kind === 'press') return item.key
  if (item.kind === 'verb') return `/crew ${item.verb}`
  const action = item.tool === 'mcp__crew__crew' ? String(item.args.action ?? '').trim() : ''
  return action === '' ? item.tool : `${item.tool} ${action}`
}

/** Puts an item in the leader's queue: undefined once it is there, else why it could not be. */
export async function enqueue($: any, root: string, item: HelmItem): Promise<string | undefined> {
  if (new TextEncoder().encode(JSON.stringify(item)).length > ITEM_MAX) return '這個動作的內容超過 8 KB'
  let full = false
  try {
    const ok = await casUpdate($, inboxKey(root), v => {
      const items = itemsOf(v)
      full = items.length >= INBOX_MAX
      return { items: full ? items : [...items, item] }
    })
    if (full) return `已經有 ${INBOX_MAX} 件在等主控 session 收下`
    return ok ? undefined : '別的 session 同時在寫，沒有寫進去'
  } catch (err) {
    return cut(redact(String(err)), 120)
  }
}

/** The leader takes the whole queue at once, by a compare-and-set: what it took no one else takes, so each item is done once at most. */
export async function takeInbox($: any, root: string): Promise<HelmItem[]> {
  for (let n = 0; n < CAS_TRIES; n += 1) {
    const r = (await $.store.get(inboxKey(root), { isVersioned: true })) as { value?: unknown; version?: unknown } | null
    const items = itemsOf(r?.value)
    if (items.length === 0) return []
    const w = (await $.store.set(inboxKey(root), { items: [] }, { ifVersion: typeof r?.version === 'number' ? r.version : 0 })) as { isSet?: unknown } | null
    if (w?.isSet === true) return items
  }
  return []
}

/** The leader's word back on an item, for the follower that handed it; words past ten minutes are let go as it writes. */
export function answer($: any, root: string, item: HelmItem, kind: HelmAnswer['kind'], text: string, now: number): Promise<boolean> {
  return casUpdate($, doneKey(root), v => ({ ...keptAnswers(answersOf(v), now), [item.id]: { at: now, to: item.from, kind, of: item.kind, what: whatOf(item), text: cut(text, DONE_TEXT_MAX) } }))
}

/**
 * The leader does what followers handed it, one at a time, each as it would
 * have been done here: a press as the pane's own (its drawing checked here,
 * old means not done), a /crew command as the person's, a crew tool as the
 * brain's. One older than ten minutes is not done. Once this session may no
 * longer act (the lead moved meanwhile), the rest go back to the queue.
 */
export async function serveInbox($: any, root: string, acts: HelmActs): Promise<void> {
  if (run.serving) return
  run.serving = true
  try {
    const items = await takeInbox($, root)
    for (let n = 0; n < items.length; n += 1) {
      if (!(await mayAct($))) {
        const back = items.slice(n)
        await casUpdate($, inboxKey(root), v => ({ items: [...back, ...itemsOf(v)] }))
        return
      }
      await serveOne($, root, items[n] as HelmItem, acts)
    }
  } catch (err) {
    syslog($, `crew: could not do what a following session handed over: ${redact(String(err))}`, { to: 'debug' })
  } finally {
    run.serving = false
  }
}

async function serveOne($: any, root: string, item: HelmItem, acts: HelmActs): Promise<void> {
  const now: number = await $.clock.now()
  let kind: HelmAnswer['kind'] = 'done'
  let text = ''
  if (now - item.at >= INBOX_TTL_MS || item.at - now > 5_000) kind = 'dropped'
  else
    try {
      if (item.kind === 'press') {
        // 重開網頁 is no work of the pane's (its button's own handler starts the page again): done as that handler does.
        if (item.key === 'web-restart') await acts.restartWeb()
        else if (!(await acts.press(item.key, item.value))) kind = 'stale'
      } else if (item.kind === 'verb') text = await acts.verb(item.verb, item.rest, item.typed)
      else {
        // The follower's brain ran these with Bash: a test command it sets meets the same check here.
        for (const c of item.ran ?? []) brainRan(c)
        text = await acts.tool(item.tool, item.args)
      }
    } catch (err) {
      text = `沒有做完：${cut(redact(String(err)).replace(/\s+/g, ' '), 200)}`
    }
  // Its own, handed over as it followed and done as it leads now: said here, as no follower reads a word written for this seat.
  if (item.from === helm.seat) {
    run.pending.delete(item.id)
    return tellBack($, { kind, of: item.kind, what: whatOf(item), text }, true)
  }
  if (!(await answer($, root, item, kind, text, await $.clock.now()))) syslog($, `crew: could not say back what was done of ${whatOf(item)}`, { to: 'debug' })
}

const hex = (): string => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('')

async function headOf($: any): Promise<ItemHead> {
  return { id: hex(), at: await $.clock.now(), from: helm.seat, name: run.name }
}

/** A follower hands an item over: undefined once it is in the queue (kept to tell what came back), else why not. */
async function handOff($: any, item: HelmItem): Promise<string | undefined> {
  const no = await enqueue($, run.root, item)
  if (no === undefined) run.pending.set(item.id, { at: item.at, of: item.kind, what: whatOf(item) })
  return no
}

function pause($: any, ms: number): Promise<void> {
  return new Promise(resolve => {
    try {
      $.clock.after(ms, () => resolve())
    } catch {
      resolve()
    }
  })
}

/** The leader's word on an item, waited for a while by the hook that handed it; none by then, the follower's looks tell it later. */
async function awaitAnswer($: any, id: string): Promise<HelmAnswer | undefined> {
  run.waiting.add(id)
  try {
    for (let waited = 0; waited < ANSWER_WAIT_MS; waited += DONE_LOOK_MS) {
      await pause($, DONE_LOOK_MS)
      const a = answersOf(await $.store.get(doneKey(run.root)))[id]
      if (a === undefined) continue
      if (!(await casUpdate($, doneKey(run.root), v => Object.fromEntries(Object.entries(answersOf(v)).filter(([k]) => k !== id))))) continue
      run.pending.delete(id)
      return a
    }
  } catch (err) {
    syslog($, `crew: could not read what the leading session said back: ${redact(String(err))}`, { to: 'debug' })
  } finally {
    run.waiting.delete(id)
  }
  return undefined
}

/**
 * Where a role's reply goes, said after the leader's reply that a follower
 * passes on: the leader's words (「PM 回覆後會再通知你」) are the leader's
 * own, and a follower is never told of a role's reply or a question for the
 * person. Its brain is told how to read the reply; the person, where.
 */
const REPLIES_THERE = {
  tool: '（角色之後的回覆和要使用者決定的事只會通知主控的 session，不會通知這裡。要看角色回了什麼，之後用 thread_read 讀那個討論串。不要跟使用者說這裡會收到通知。）',
  verb: '（角色之後的回覆和要你決定的事只會通知主控的 session，不會通知這裡。要看角色回了什麼，可以在這裡打 /crew thread 加上編號，或到主控的 session 看。）',
}

/** A command or a crew tool handed over, as its answer says: the leader's reply, or that it is still at it, or that it could not be handed. */
async function handedSaid($: any, item: HelmItem): Promise<string> {
  const no = await handOff($, item)
  if (no !== undefined) return `${leaderSaid()}，沒能把這個動作交給它（${no}），沒有做任何事。`
  const a = await awaitAnswer($, item.id)
  return a === undefined ? `${leaderSaid()}，已交給它做，還在做。做完的結果會用 crew 的通知告訴你。` : `${leaderSaid()}，已交給它做。它的回覆：${a.text}\n${item.kind === 'tool' ? REPLIES_THERE.tool : REPLIES_THERE.verb}`
}

/**
 * What the follower says once the leader's word comes after its hook answered:
 * a toast for the person's press or command, a note for its brain's tool.
 * `here`: done by this session itself, which took the lead before the old
 * leader picked it up. `lost`: the old leader picked it up and left with no
 * word, so whether it was done is not known.
 */
function tellBack($: any, a: { kind: HelmAnswer['kind'] | 'lost'; of: HelmItem['kind']; what: string; text: string }, here = false): void {
  if (a.of === 'tool') {
    run.acts?.tell(
      a.kind === 'dropped'
        ? `（crew：你剛才交給主控 session 的 ${a.what}，主控 session 10 分鐘都沒有收下，已經不做了。要的話請再叫一次。）`
        : a.kind === 'lost'
          ? `（crew：你剛才交給主控 session 的 ${a.what}，原本主控的 session 收下後就沒有回應了，不知道有沒有做完。現在由這個 session 主控：先用 crew 工具的 status 看過進度，需要的話再叫一次。）`
          : here
            ? `（crew：你剛才交給主控 session 的 ${a.what}，原本主控的 session 沒有收下，這個 session 接手後自己做了。回覆：${a.text}）`
            : `（crew：你剛才交給主控 session 的 ${a.what}，它做完了。它的回覆：${a.text}）\n${REPLIES_THERE.tool}`,
    )
    return
  }
  if (a.kind === 'dropped') $.ui.toast(a.of === 'press' ? 'crew：你在這個 session 按的動作，主控 session 10 分鐘都沒有收下，已經不做了。要的話請再按一次。' : `crew：你在這個 session 打的 ${a.what}，主控 session 10 分鐘都沒有收下，已經不做了。要的話請再打一次。`)
  else if (a.kind === 'lost') $.ui.toast(a.of === 'press' ? 'crew：你在這個 session 按的動作，原本主控的 session 收下後就沒有回應了，不知道有沒有做完。請先看過總覽，需要的話再按一次。' : `crew：你在這個 session 打的 ${a.what}，原本主控的 session 收下後就沒有回應了，不知道有沒有做完。請先看過總覽，需要的話再打一次。`)
  else if (a.kind === 'stale') $.ui.toast(here ? 'crew：你在這個 session 按的動作，原本主控的 session 沒有收下。這個 session 接手後發現那個按鈕所在的畫面已經過時，沒有做任何事。請在更新後的畫面再按一次。' : 'crew：主控 session 說這個按鈕所在的畫面已經過時，沒有做任何事。請在更新後的畫面再按一次。')
  else if (here) $.ui.toast(a.of === 'press' ? `crew：你在這個 session 按的動作，原本主控的 session 沒有收下，這個 session 接手後自己做了。${a.text === '' ? '' : `（${a.text}）`}` : `crew：你在這個 session 打的 ${a.what}，原本主控的 session 沒有收下，這個 session 接手後自己做了。結果：${a.text}`)
  else $.ui.toast(a.of === 'press' ? `crew：主控 session 做完了。${a.text === '' ? '' : `（${a.text}）`}` : `crew：你剛才交給主控 session 的 ${a.what}，它做完了。它的回覆：${a.text}`)
}

/**
 * A follower's look at the leader's words back: each for it that no hook
 * waits on is taken (so said once) and told; what it handed over ten minutes
 * ago with no word back is taken out of the queue and told as not done.
 */
async function doneIn($: any, now: number): Promise<void> {
  const all = answersOf(await $.store.get(doneKey(run.root)))
  if (!(await wordsIn($, all, now))) return
  const lost = [...run.pending].filter(([id, p]) => all[id] === undefined && !run.waiting.has(id) && now - p.at >= INBOX_TTL_MS)
  if (lost.length === 0) return
  const ids = new Set(lost.map(([id]) => id))
  await casUpdate($, inboxKey(run.root), v => ({ items: itemsOf(v).filter(i => !ids.has(i.id)) }))
  for (const [id, p] of lost) {
    run.pending.delete(id)
    tellBack($, { kind: 'dropped', of: p.of, what: p.what, text: '' })
  }
}

/** The leader's words for this seat that no hook waits on, taken (so said once) and told: false when another wrote meanwhile. */
async function wordsIn($: any, all: Record<string, HelmAnswer>, now: number): Promise<boolean> {
  const mine = Object.entries(all).filter(([id, a]) => a.to === helm.seat && !run.waiting.has(id))
  if (mine.length === 0) return true
  const ids = new Set(mine.map(([id]) => id))
  if (!(await casUpdate($, doneKey(run.root), v => Object.fromEntries(Object.entries(keptAnswers(answersOf(v), now)).filter(([id]) => !ids.has(id)))))) return false
  for (const [id, a] of mine) {
    run.pending.delete(id)
    tellBack($, a)
  }
  return true
}

/**
 * What this session handed over as it followed, once it leads (the design's
 * 「留在排隊，2 分鐘後接手的 session 自己處理」): the old leader's words back
 * it had not read are told; what still waits in the queue is done here (its
 * own said here, another follower's said back to it as a leader does, one past
 * ten minutes not done); what the old leader took and never said back on is
 * told as not known to be done. Without this, a follower that took the lead
 * alone never served the queue, and what it handed over was never told.
 */
async function ownLook($: any): Promise<void> {
  const acts = run.acts
  if (acts === undefined || helm.mode !== 'lead' || run.serving) return
  try {
    const now: number = await $.clock.now()
    if (run.pending.size > 0) await wordsIn($, answersOf(await $.store.get(doneKey(run.root))), now)
    await serveInbox($, run.root, acts)
    // Another look serves the queue meanwhile: what it took is its to tell.
    if (run.pending.size === 0 || run.serving) return
    const queued = new Set(itemsOf(await $.store.get(inboxKey(run.root))).map(i => i.id))
    const said = answersOf(await $.store.get(doneKey(run.root)))
    for (const [id, p] of [...run.pending]) {
      // A hook still waits on it: told once that wait is over, at a later look.
      if (run.waiting.has(id) || queued.has(id) || said[id] !== undefined) continue
      run.pending.delete(id)
      tellBack($, { kind: 'lost', of: p.of, what: p.what, text: '' })
    }
  } catch (err) {
    syslog($, `crew: could not take back what this session handed over as it followed: ${redact(String(err))}`, { to: 'debug' })
  }
}

/** Waits, if need be, for this load to know whether it follows. */
async function joined($: any): Promise<boolean> {
  if (helm.mode === 'pending' && !helm.settled) await mayAct($)
  return following()
}

/**
 * A crew tool's call, before crew's own hook for it. A leader, or crew as
 * before, runs it. A follower answers what only reads (status says whose
 * progress it is), tells a role still at work here to stop, and hands its
 * brain's calls that change crew's record to the leader, waiting a while for
 * the reply; QA's own tools are used in the leader's session only.
 */
export async function helmTool($: any, e: any, next: any): Promise<any> {
  if (!(await joined($))) return next(e)
  const tool = String(e.tool)
  const action = tool === 'mcp__crew__crew' ? String(e.action ?? '').trim() : ''
  if (READ_TOOLS.has(tool)) return next(e)
  if (e.agentId !== undefined) return { result: ROLE_STOP }
  if (tool === 'mcp__crew__crew' && !WRITE_VERBS.has(action) && !TOOL_ONLY.has(action)) {
    const r = await next(e)
    return action === 'status' && typeof r?.result === 'string' ? { ...r, result: followNote('status') + r.result } : r
  }
  if (helm.trouble !== '') return { result: await refusal($) }
  if (!HANDED_TOOLS.has(tool)) return { result: `這個 crew 工具不能從旁觀的 session 交給主控：${tool}。請到主控的 session${helm.leader === '' ? '' : `（${helm.leader}）`}用。` }
  const { tool: _t, tool_use_id: _u, agentId: _a, mcp: _m, ...args } = e as Record<string, unknown>
  // A test command the brain sets must be one it ran with Bash: the runs that match go along, as the leader checks them.
  const ran = action === 'testcmd' ? ranFor(String(e.text ?? '').split('\n')) : []
  return { result: await handedSaid($, { ...(await headOf($)), kind: 'tool', tool, args, ...(ran.length === 0 ? {} : { ran }) }) }
}

/** A /crew command in a follower: one that changes crew's record is handed to the leader (its answer, or that it is still at it); undefined runs it here. */
export async function helmVerb($: any, verb: string, rest: string[], typed: boolean): Promise<string | undefined> {
  if (!(await joined($)) || verbLocal(verb)) return undefined
  if (helm.trouble !== '') return refusal($)
  return handedSaid($, { ...(await headOf($)), kind: 'verb', verb, rest, typed })
}

/**
 * A press on the band: ［知道了］ puts the band back to who leads; in a
 * follower, ［改在這裡跑］ opens the card (what the leader's roles are at, from
 * its copy), ［取消］ closes it, and its ［改在這裡跑］ or ［等它們做完再交接］
 * asks the leader for the lead; ［取消交接］, on either side, takes the
 * handover off the record (each side's look then says so).
 */
async function helmBand($: any, key: string): Promise<void> {
  if (key === 'helm-ok') run.became = undefined
  if (key === 'helm-cancel' && run.key !== '' && helm.mode !== 'solo' && !(await dropHandover($, run.key))) $.ui.toast('crew：沒能取消交接（別的 session 同時在寫），請再按一次。')
  if (helm.mode !== 'follow') return
  if (key === 'helm-stop') run.confirm = undefined
  if (key === 'helm-here') {
    const l = (await run.acts?.live()) as { acceptApp?: unknown } | undefined
    run.confirm = { busy: rolesAtWork(l).list, ...(l?.acceptApp === undefined ? {} : { app: true as const }) }
  }
  if (key !== 'helm-go') return
  const busy = run.confirm?.busy ?? []
  run.confirm = undefined
  const r = await askHandover($, run.key, helm.seat, run.name)
  if (r === 'asked') run.taking = { seat: helm.seat, name: run.name, at: await $.clock.now(), list: [...busy] }
  else if (r === 'other') $.ui.toast('crew：另一個 session 正在接手 crew，等交接結束再按。')
  else if (r !== 'none' && r !== 'mine') $.ui.toast(`crew：沒能把交接告訴主控 session（${r}），沒有做任何事。請再按一次。`)
}

/** Before a follower's status, whose progress it is. */
export function followNote(verb: string): string {
  return verb === 'status' && helm.mode === 'follow' ? `（crew 由另一個 session 主控：${helm.leader}。下面是它的進度。）\n` : ''
}

/** A pane press in a follower: one that changes crew's record is handed to the leader, said in a toast; false runs it here. */
export async function helmPress($: any, key: string, value?: string): Promise<boolean> {
  // The band's own controls (helmview.tsx): ［知道了］, ［改在這裡跑］ and its card, ［取消交接］.
  if (key.startsWith('helm-')) {
    await helmBand($, key)
    $.ui.invalidate('ui.render')
    return true
  }
  if (!(await joined($)) || helmLocal(key, value)) return false
  if (helm.trouble !== '') $.ui.toast(`crew：${(await refusal($)) ?? ''}`)
  else {
    const no = await handOff($, { ...(await headOf($)), kind: 'press', key, ...(value === undefined ? {} : { value }) })
    $.ui.toast(no === undefined ? 'crew：交給主控 session 做了，做完會告訴你。' : `crew：沒能把這個動作交給主控 session（${no}），沒有做任何事。請再按一次。`)
  }
  return true
}
