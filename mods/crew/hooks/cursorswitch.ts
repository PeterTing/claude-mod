/**
 * Cursor as an engine crew can run a role on: its switch, the check of the
 * Cursor crew signs in under its own home, and the routing table's turn for
 * it (the 2026-12-02 evaluation). The full-stack's first try at a piece of
 * work goes to Cursor's Composer 2.5, as does any role's the person set to
 * 先用 Cursor; whatever Cursor cannot do, or did not get through, goes to the
 * table's next step, on Claude, without asking (external.ts, cursorFallback).
 *
 * On unless turned off, and used only once the person signed crew's Cursor in
 * (CURSOR_LOGIN): a machine where no one did runs every role on Claude.
 */
import { atom, read, update } from 'claude-code'
import type { CrewLive } from '../types'
import { newTracker, type Tracker } from './board'
import { forgetClimbs } from './climbkept'
import { CURSOR_BIN, CURSOR_HOME, CURSOR_LOGIN, CURSOR_MODEL, cursorEnv, cursorSignedIn, type CursorFailure } from './cursor'
import { emptyLive, stampOf } from './live'
import { redact } from './memory'
import type { CursorStatus } from './model'
import { cursorLabel, type EnginePick, type Route } from './router'
import { syslog } from './syslog'
import { files, HOUR, loadSettings, relativeOf, roleOf, serial, tellBrain, type Lane } from './register'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** The switch in crew's store: one for the machine, every repo on it. */
export const CURSOR_MODULE = 'cursor:module'

/** What crew says when Cursor would take work while the module is off. */
export const CURSOR_OFF = 'Cursor 已停用，沒有工作交給 Cursor'

/** Whether the Cursor module is on: on unless the person turned it off; a store that cannot be read is off. */
export async function cursorOn($: any): Promise<boolean> {
  try {
    return ((await $.store.get(CURSOR_MODULE)) as { on?: unknown } | undefined)?.on !== false
  } catch {
    return false
  }
}

export async function setCursorOn($: any, on: boolean): Promise<void> {
  await $.store.set(CURSOR_MODULE, { on })
}

/** crew's home for Cursor, and the command: where Cursor's installer puts it, else the one on PATH. */
export async function cursorPaths($: any): Promise<{ home: string; bin: string } | undefined> {
  const base: unknown = await $.env.get('HOME')
  if (typeof base !== 'string' || base === '') return undefined
  const local = `${base}/${CURSOR_BIN}`
  const there = await $.fs.stat(local).then(
    () => true,
    () => false,
  )
  return { home: `${base}/${CURSOR_HOME}`, bin: there ? local : 'cursor-agent' }
}

/** How long a check stands: a sign-in, or its lack, is looked at again after this. */
export const CURSOR_CHECK_MS = 10 * 60_000

/** The check under way: a second asker waits on it. */
let checking: Promise<NonNullable<CrewLive['cursor']>> | undefined

/**
 * Whether crew's Cursor is on this machine and signed in, by its own words:
 * crew never reads its credentials, and never keeps the account `status`
 * names. A quota crew saw used up stays till its time.
 */
export async function cursorCheck($: any): Promise<NonNullable<CrewLive['cursor']>> {
  checking ??= checkNow($).finally(() => {
    checking = undefined
  })
  return checking
}

async function checkNow($: any): Promise<NonNullable<CrewLive['cursor']>> {
  const at: number = await $.clock.now()
  const put = async (seen: NonNullable<CrewLive['cursor']>): Promise<NonNullable<CrewLive['cursor']>> => {
    await update($, live, l => ({ ...l, cursor: seen }))
    return seen
  }
  if (!(await cursorOn($))) return put({ state: 'off', at })
  const paths = await cursorPaths($)
  if (paths === undefined) return put({ state: 'missing', at })
  const env = cursorEnv(paths.home)
  let version: string | undefined
  try {
    const v = await $.process.run([paths.bin, '--version'], { env, timeoutMs: 20_000 })
    if (v.exitCode !== 0) return put({ state: 'missing', at })
    version = /\d{4}\.\d{1,2}\.\d{1,2}(?:-[0-9a-f]+)?/.exec(String(v.stdout))?.[0]
  } catch {
    return put({ state: 'missing', at })
  }
  let signedIn = false
  let unsure = false
  try {
    // Its home made first: Cursor signed out there says so, and its sign-in writes there.
    await $.process.run(['/bin/mkdir', '-p', '-m', '700', paths.home], { timeoutMs: 10_000 })
    const s = await $.process.run([paths.bin, 'status'], { env, timeoutMs: 30_000 })
    signedIn = cursorSignedIn(s.exitCode, `${String(s.stdout)}\n${String(s.stderr)}`)
  } catch (err) {
    unsure = true
    syslog($, `crew: could not ask Cursor whether it is signed in: ${redact(String(err))}`)
  }
  const was = (await read($, live)).cursor
  // A quota crew saw used up stays till its time, through a check that could not tell whether Cursor is signed in too.
  const held = (signedIn || unsure) && was?.limited !== undefined && was.until !== undefined && at < was.until ? { limited: was.limited, until: was.until } : {}
  return put({ state: signedIn ? 'ready' : 'logged-out', ...(version === undefined ? {} : { version }), at, ...held })
}

/** Whether Cursor can take work now: on, signed in (a check within ten minutes stands, either way), its plan's usage not used up. */
export async function cursorReady($: any): Promise<boolean> {
  if (!(await cursorOn($))) return false
  const now: number = await $.clock.now()
  const was = (await read($, live)).cursor
  const seen = was !== undefined && was.state !== 'off' && now - was.at < CURSOR_CHECK_MS ? was : await cursorCheck($)
  return seen.state === 'ready' && (seen.until === undefined || now >= seen.until)
}

/**
 * A sign-in gone, the plan's usage used up, or a model the plan does not
 * include: Cursor's state for every role till a check, or the time it gave,
 * says otherwise. A quota with no time, and a model the plan lacks, are
 * tried again in an hour. crew buys nothing. A run crew could not start says
 * nothing of Cursor's sign-in or plan, whatever its words.
 */
export async function cursorFailed($: any, failure: CursorFailure): Promise<void> {
  // A run crew could not start over the machine's own (crew's home for Cursor, its settings): the next would meet the same, so Cursor waits an hour, or for the person's check (checkCursorSaid).
  if (failure.unrun === 'machine') {
    const at: number = await $.clock.now()
    await update($, live, l => ({ ...l, cursor: { ...(l.cursor ?? { state: 'ready' as const, at }), limited: `crew 沒辦法跑 Cursor，${stampOf(at + HOUR, at)} 再試`, until: at + HOUR } }))
    return
  }
  if (failure.unrun !== undefined || (failure.kind !== 'login' && failure.kind !== 'quota' && failure.kind !== 'plan')) return
  const at: number = await $.clock.now()
  if (failure.kind === 'login') {
    await update($, live, l => ({ ...l, cursor: { state: 'logged-out' as const, ...(l.cursor?.version === undefined ? {} : { version: l.cursor.version }), at } }))
    return
  }
  const until = failure.until !== undefined && failure.until > at ? failure.until : at + HOUR
  const limited = failure.kind === 'plan' ? `方案不含 ${cursorLabel(CURSOR_MODEL)}，${stampOf(until, at)} 再試` : failure.until === undefined ? `額度用完，重置時間不明，${stampOf(until, at)} 再試` : `額度用完，${stampOf(until, at)} 重置`
  await update($, live, l => ({ ...l, cursor: { ...(l.cursor ?? { state: 'ready' as const, at }), limited, until } }))
}

/** Cursor as the pane says it, from crew's last check. */
export const cursorSaid = (c: CrewLive['cursor'], on: boolean, now: number, ageOf: (t: number, now: number) => string): CursorStatus => {
  if (!on) return { state: 'off', checked: '' }
  if (c === undefined) return { state: 'missing', checked: '還沒檢查' }
  const checked = ageOf(c.at, now)
  if (c.state === 'ready') return { state: 'ready', ...(c.version === undefined ? {} : { version: c.version }), checked, ...(c.limited !== undefined && (c.until === undefined || now < c.until) ? { limited: c.limited } : {}) }
  if (c.state === 'logged-out') return { state: 'logged-out', ...(c.version === undefined ? {} : { version: c.version }), checked }
  return { state: c.state, checked }
}

/** How many tasks crew remembers it tried on Cursor: the newest. */
const TRIED_KEPT = 500

/** The engines whose tries crew keeps: each in a list of its own, Cursor's under the key it always had. */
export type TriedEngine = 'cursor' | 'agy'

/** Where an engine's tried list is kept for a repo. */
export const triedKey = (engine: TriedEngine = 'cursor', root: string = files.root): string => `${engine}:tried:${root}`

/** Work no item names that Cursor did not get through in this load, by lane: that lane's next such piece goes to Claude. */
export const missed = new Set<string>()

/** The items tried on an engine (Cursor unless named) in this repo; none when the store cannot be read. */
async function triedItems($: any, engine: TriedEngine = 'cursor'): Promise<string[] | undefined> {
  try {
    const v: unknown = await $.store.get(triedKey(engine))
    return Array.isArray(v) ? v.filter((x: unknown): x is string => typeof x === 'string') : []
  } catch {
    return undefined
  }
}

/**
 * How a piece of work tried on Cursor is kept: by the PRD (another PRD's
 * board numbers its tasks from TASK-001 again) and the role (a Tech lead's
 * look at a task is not the full-stack's try at it).
 */
export const triedAs = (prd: string, role: string, item: string): string => `${prd}#${role}:${item}`

/** Whether the kept list holds a piece of work: a record from before PRDs and roles were kept, the item alone, is the full-stack's on any PRD. */
export const triedIn = (kept: readonly string[], prd: string, role: string, item: string): boolean =>
  kept.includes(triedAs(prd, role, item)) || (role === 'fullstack' && !/[#:]/.test(item) && kept.includes(item))

/** The PRD crew follows, as the tried list names it: none yet, none. */
async function triedPrd($: any): Promise<string> {
  const path = (await read($, live)).prdPath
  return path === null ? '' : relativeOf(path)
}

/** A piece of work a role takes on an engine (Cursor unless named): any later work of that role on it there goes to Claude, the routing table's next step. */
export async function markTried($: any, item: string | undefined, role: string, engine: TriedEngine = 'cursor'): Promise<void> {
  if (item === undefined || files.root === '') return
  const key = triedAs(await triedPrd($), role, item)
  await serial(`${engine}Tried`, async () => {
    const was = (await triedItems($, engine)) ?? []
    if (!was.includes(key)) await $.store.set(triedKey(engine), [...was, key].slice(-TRIED_KEPT))
  }).catch((err: unknown) => syslog($, `crew: could not note ${item} as tried on ${engine === 'cursor' ? 'Cursor' : 'Antigravity'}: ${redact(String(err))}`))
}

/** Whether a role tried a piece of work on an engine (Cursor unless named): a store that cannot be read says yes, and the work goes to Claude. */
export async function triedBefore($: any, item: string, role: string, engine: TriedEngine = 'cursor'): Promise<boolean> {
  const kept = await triedItems($, engine)
  return kept === undefined || triedIn(kept, await triedPrd($), role, item)
}

/** Forgets every piece of work tried on an engine (Cursor unless named) in this repo. */
export async function forgetTried($: any, engine: TriedEngine = 'cursor'): Promise<void> {
  if (files.root === '') return
  await serial(`${engine}Tried`, async () => {
    if (((await triedItems($, engine)) ?? []).length > 0) await $.store.set(triedKey(engine), [])
  }).catch((err: unknown) => syslog($, `crew: could not clear the work tried on ${engine === 'cursor' ? 'Cursor' : 'Antigravity'}: ${redact(String(err))}`))
}

/**
 * A board begun where none was (moved away or deleted): numbered from
 * TASK-001 again, so what Cursor and Antigravity tried on the old one is forgotten first, or
 * the new board's tasks would all skip Cursor, and so are the person's answers
 * on climbs past the table, or a new task would take an old one's answer. A board swapped for another
 * of the same PRD that is there already (another branch's, one started over
 * by hand) still shares the record: a known limit.
 */
export async function freshBoard($: any): Promise<Tracker> {
  await forgetTried($)
  await forgetTried($, 'agy')
  await forgetClimbs($)
  return newTracker(files.root.split('/').pop() ?? 'project')
}

/** Whether a role takes Cursor's turn by its setting: one the person set to 先用 Cursor, and the full-stack unless they set it elsewhere. */
export const firstOnCursor = (role: string, engine: string | undefined): boolean => (engine ?? (role === 'fullstack' ? 'cursor' : 'claude')) === 'cursor'

/**
 * Cursor's turn at a role's work: on auto, by its setting (firstOnCursor),
 * with no engine or model of the brain's. Never a review (in the evaluation
 * only Opus and Fable found every flaw), nor work that failed before
 * (beyond), nor work already tried on Cursor: that is the table's next step,
 * on Claude. Cursor on, signed in, its usage not used up. None otherwise.
 */
export async function cursorPick($: any, lane: Lane, asked: Route, item: string | undefined): Promise<EnginePick | undefined> {
  const role = roleOf(lane)
  const s = (await loadSettings($)).engines[role] ?? {}
  if (s.mode === 'fixed' || !firstOnCursor(role, s.engine)) return undefined
  if (asked.beyond === true || asked.review === true) return undefined
  const t = (await read($, live)).tuned?.[role]
  if (t?.engine !== undefined || t?.model !== undefined) return undefined
  if (item === undefined ? missed.has(lane) : await triedBefore($, item, role)) return undefined
  if (!(await cursorReady($))) return undefined
  return { engine: 'cursor', model: CURSOR_MODEL, label: cursorLabel(CURSOR_MODEL), effort: '' }
}

/** What crew says of Cursor once it is checked: what the person can do next, when there is anything. */
const seenSaid = (seen: NonNullable<CrewLive['cursor']>): string =>
  seen.state === 'ready'
    ? `crew 的 Cursor 已登入（cursor-agent ${seen.version ?? ''}）：先用 Cursor 的角色（預設是全端，各角色的「先用」可以改）每件工作先用 ${cursorLabel(CURSOR_MODEL)} 做，沒過就照分派表改用 Claude。`
    : seen.state === 'logged-out'
      ? `crew 的 Cursor 還沒登入：在你自己的終端機執行 ${CURSOR_LOGIN}，登入後按［重新檢查］。在那之前角色都在 Claude 上。`
      : seen.state === 'off'
        ? `${CURSOR_OFF}。`
        : '這台電腦找不到 cursor-agent 指令：裝好 Cursor CLI、照「模型」分頁的指令登入後按［重新檢查］。在那之前角色都在 Claude 上。'

/** The person checks crew's Cursor again (after signing in, or once its usage is back): what crew saw before is set aside. */
export async function checkCursorSaid($: any): Promise<string> {
  if (!(await cursorOn($))) return `${CURSOR_OFF}：要用 Cursor，先在「模型」分頁按［使用 Cursor］。`
  await update($, live, l => (l.cursor === undefined ? l : { ...l, cursor: { state: l.cursor.state, at: 0 } }))
  missed.clear()
  return seenSaid(await cursorCheck($))
}

/** The person turns the Cursor module on or off. */
export async function cursorModuleSaid($: any, on: boolean): Promise<string> {
  await setCursorOn($, on)
  missed.clear()
  const seen = await cursorCheck($)
  tellBrain(on ? '使用者打開了 Cursor：先用 Cursor 的角色（預設是全端，各角色的「先用」可以改）的工作先用 Cursor 做，沒過照分派表改用 Claude。' : `使用者停用了 Cursor：${CURSOR_OFF}。`, 'digest')
  return on ? `已使用 Cursor。${seenSaid(seen)}` : `已停用 Cursor：${CURSOR_OFF}，之後打開照舊。`
}
