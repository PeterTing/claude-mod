/**
 * Antigravity (agy) as an engine crew can run a role on: its switch, the
 * check of the agy crew signs in under its own home, the routing table's turn
 * for it, and everything crew looks at before each run (spec 2 and 3.2–3.6).
 * The table sends the full-stack there after Cursor (AGY_ROUTED): work Cursor
 * does not take, or that was tried on Cursor before. Any other role only when
 * the person set it to 先用 Antigravity, or pinned it on one of its models.
 * Whatever agy cannot do, or did not get through, goes to the table's next
 * step, on Claude, without asking (external.ts, cursorFallback), said once.
 *
 * On unless turned off, and used only once the person signed crew's agy in
 * (agyLogin): a machine where no one did runs every role as it would without it.
 */
import { atom, read, update } from 'claude-code'
import type { CrewLive } from '../types'
import { AGENTS_FILES, AGY_HOME_REL, agyBinsToTry, agyEnv, agyLogin, agySettings, agyWhy, badPath, configOk, mcpConfigOk, readAgyModels, realPathList, scrubArgv, toolDirs, type AgyFailure } from './agy'
import { installGuard, pickPython } from './agyguard'
import { agyFromSaid, agyLabel, agyModelFor, agyNames, AGY_ROUTED, agyStart } from './agytable'
import type { RoleEngine } from './codexswitch'
import { cursorPick, markTried, triedBefore } from './cursorswitch'
import { commonGitDir, realPathOf, statOf } from './extgit'
import { ageOf, emptyLive, roleSays, stampOf } from './live'
import { redact } from './memory'
import type { AgyStatus, Engines, RoleId } from './model'
import type { EnginePick, Route } from './router'
import { syslog } from './syslog'
import { HOUR, loadSettings, roleOf, tellBrain, type Lane } from './register'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** The switch in crew's store: one for the machine, every repo on it. */
export const AGY_MODULE = 'agy:module'

/** What crew says when Antigravity would take work while the module is off. */
export const AGY_OFF = 'Antigravity 已停用，沒有工作交給 Antigravity'

/** Whether the Antigravity module is on: on unless the person turned it off; a store that cannot be read is off. */
export async function agyOn($: any): Promise<boolean> {
  try {
    return ((await $.store.get(AGY_MODULE)) as { on?: unknown } | undefined)?.on !== false
  } catch {
    return false
  }
}

export async function setAgyOn($: any, on: boolean): Promise<void> {
  await $.store.set(AGY_MODULE, { on })
}

/** A host variable's value, '' when it has none. */
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Whether a path is a file, every link followed. */
async function isFile($: any, p: string): Promise<boolean> {
  try {
    return ((await $.fs.stat(p, { resolve: true })) as { kind?: string }).kind === 'file'
  } catch {
    return false
  }
}

/**
 * The person's home, crew's home for agy under it, and the agy command crew
 * runs (spec 2.2): CREW_AGY_BIN, `agy` on PATH, then the Gemini app's for
 * every account and the person's own; none when there is none.
 */
export async function agyPaths($: any): Promise<{ base: string; home: string; bin?: string } | undefined> {
  const base = str(await $.env.get('HOME'))
  if (base === '') return undefined
  const envBin = str(await $.env.get('CREW_AGY_BIN'))
  const tries = agyBinsToTry({ ...(envBin === '' ? {} : { envBin }), path: (str(await $.env.get('PATH'))).split(':'), home: base })
  for (const bin of tries) if (await isFile($, bin)) return { base, home: `${base}/${AGY_HOME_REL}`, bin }
  return { base, home: `${base}/${AGY_HOME_REL}` }
}

/** The environment of crew's checks (`models`, `usage`): the run's, with no workspace (spec 3.3). */
async function checkEnv($: any, base: string, home: string): Promise<Record<string, string>> {
  return agyEnv({ home, path: await realPathList(str(await $.env.get('PATH')), base, p => realPathOf($, p)), tmpdir: str(await $.env.get('TMPDIR')) })
}

/** How long a check stands: a sign-in, or its lack, is looked at again after this (Cursor's). */
export const AGY_CHECK_MS = 10 * 60_000

/** The check under way: a second asker waits on it. */
let checking: Promise<NonNullable<CrewLive['agy']>> | undefined

/**
 * Whether crew's agy is on this machine and signed in, by `agy models` in
 * crew's home (spec 2.3): crew never reads its credentials. The models it
 * lists are the ones a role can be pinned on. A quota crew saw used up stays
 * till its time.
 */
export async function agyCheck($: any): Promise<NonNullable<CrewLive['agy']>> {
  checking ??= checkNow($).finally(() => {
    checking = undefined
  })
  return checking
}

async function checkNow($: any): Promise<NonNullable<CrewLive['agy']>> {
  const at: number = await $.clock.now()
  const put = async (seen: NonNullable<CrewLive['agy']>): Promise<NonNullable<CrewLive['agy']>> => {
    await update($, live, l => ({ ...l, agy: seen }))
    return seen
  }
  if (!(await agyOn($))) return put({ state: 'off', at })
  const paths = await agyPaths($)
  if (paths?.bin === undefined) return put({ state: 'missing', at })
  const { bin } = paths
  let models: { id: string; label: string }[] | undefined
  let unsure = false
  try {
    // Its home made first, readable by the person's account only: agy signed out there says so, and its sign-in writes there.
    await $.process.run(['/bin/mkdir', '-p', '-m', '700', paths.home], { timeoutMs: 10_000 })
    const r = await $.process.run(scrubArgv(bin, ['models']), { env: await checkEnv($, paths.base, paths.home), timeoutMs: 30_000 })
    const said = readAgyModels(`${String(r.stdout)}\n${String(r.stderr)}`)
    if (said.signedIn) models = said.models
  } catch (err) {
    unsure = true
    syslog($, `crew: could not ask Antigravity whether it is signed in: ${redact(String(err))}`)
  }
  for (const m of models ?? []) agyNames.set(m.id, m.label)
  const was = (await read($, live)).agy
  const ready = models !== undefined
  const held = (ready || unsure) && was?.limited !== undefined && was.until !== undefined && at < was.until ? { limited: was.limited, until: was.until } : {}
  return put({ state: ready ? 'ready' : 'logged-out', bin, ...(models === undefined ? {} : { models: models.map(m => m.id) }), at, ...held })
}

/** Whether agy can take work now: on, signed in (a check within ten minutes stands, either way), not held. */
export async function agyReady($: any): Promise<boolean> {
  if (!(await agyOn($))) return false
  const now: number = await $.clock.now()
  const was = (await read($, live)).agy
  const seen = was !== undefined && was.state !== 'off' && now - was.at < AGY_CHECK_MS ? was : await agyCheck($)
  return seen.state === 'ready' && (seen.until === undefined || now >= seen.until)
}

/** The login command for the agy crew found, as the person runs it. */
export async function agyLoginOf($: any): Promise<string> {
  const bin = (await read($, live)).agy?.bin ?? (await agyPaths($))?.bin ?? 'agy'
  return agyLogin(bin)
}

/**
 * What a failure leaves of agy for every role till a check, or the time it
 * gave, says otherwise: a sign-in gone; a limit used up (till its reset, an
 * hour when agy gave none); what crew found before a run (the project's own
 * agy settings, its guard, its home, a path) waits an hour, so the next piece
 * of work goes to Claude without saying it again. A run's own trouble (a tool,
 * a denied action, any other) is that run's. crew buys nothing.
 */
export async function agyFailed($: any, failure: AgyFailure): Promise<void> {
  const at: number = await $.clock.now()
  const hold = async (limited: string, until: number) => update($, live, l => ({ ...l, agy: { ...(l.agy ?? { state: 'ready' as const, at }), limited, until } }))
  if (failure.unrun === 'machine' || failure.kind === 'agents' || failure.kind === 'guard' || failure.kind === 'home' || failure.kind === 'path') {
    await hold(`${agyWhy(failure, '')}，${stampOf(at + HOUR, at)} 再試`, at + HOUR)
    return
  }
  if (failure.unrun !== undefined) return
  if (failure.kind === 'login') {
    await update($, live, l => ({ ...l, agy: { state: 'logged-out' as const, ...(l.agy?.bin === undefined ? {} : { bin: l.agy.bin }), at } }))
    return
  }
  if (failure.kind !== 'quota') return
  const until = failure.until !== undefined && failure.until > at ? failure.until : at + HOUR
  await hold(`${agyWhy(failure, '', t => stampOf(t, at))}${failure.until === undefined ? `，${stampOf(until, at)} 再試` : ''}`, until)
}

/** What crew says when a press would set a role on Antigravity while its module is off. */
export const AGY_NOT_ON = `${AGY_OFF}：要用 Antigravity，先在「模型」分頁按［使用 Antigravity］。`

/** A role pinned on Antigravity is first set to the rung its work starts on; agy takes no effort. */
export function agyPin(role: string): { model: string; effort: string } {
  return { model: agyStart(role), effort: '' }
}

/** Antigravity as the pane says it, from crew's last check (register.tsx's snapshot): off while its module is. */
export async function agyStatusOf($: any, now: number): Promise<AgyStatus> {
  return agySaid((await read($, live)).agy, await agyOn($), now, ageOf)
}

/**
 * Each role's models as the pane shows them, with Antigravity's turn said as
 * Cursor's is (rolesModels in register.tsx): a role on auto the person set
 * to 先用 Antigravity is on it now while crew's agy can take work and the
 * brain moved neither its engine nor its model. A role the table sends there
 * after Cursor (the full-stack) is on it now on the same terms while Cursor
 * is not taking its work; its setting stays Cursor's. With the module off,
 * the role shows as it runs (on its other engine) and its setting is kept.
 */
export const agyRoles = (roles: Engines['roles'], engines: Readonly<Record<string, RoleEngine | undefined>>, tuned: CrewLive['tuned'], a: AgyStatus): Engines['roles'] =>
  Object.fromEntries(
    Object.entries(roles).map(([role, r]) => {
      const routed = r.mode === 'auto' && r.chose !== 'agy' && r.now !== 'cursor' && engines[role]?.engine !== 'agy' && firstOnAgy(role, engines[role]?.engine)
      if (routed) {
        const t = tuned?.[role as keyof NonNullable<CrewLive['tuned']>]
        const on = a.state === 'ready' && a.limited === undefined && t?.engine === undefined && t?.model === undefined
        return [role, on ? { ...r, now: 'agy' as const } : r]
      }
      if (r.mode !== 'auto' || r.chose !== 'agy') return [role, r]
      if (a.state === 'off') {
        const { chose: _set, ...shown } = r
        return [role, shown]
      }
      const t = tuned?.[role as keyof NonNullable<CrewLive['tuned']>]
      const on = a.state === 'ready' && a.limited === undefined && t?.engine === undefined && t?.model === undefined && engines[role]?.engine === 'agy'
      return [role, on ? { ...r, now: 'agy' as const } : r]
    }),
  ) as Engines['roles']

/** What crew says once the person set a role to 先用 Antigravity: from its next piece of work, and whether agy can take it now. */
export async function agyFirstSaid($: any, role: RoleId, went: string): Promise<string> {
  return `${roleSays(role, '每件工作先用 Antigravity')}（${agyFromSaid(role)}），沒過照分派表改用 Claude，從下一件工作開始。${(await agyReady($)) ? '' : 'crew 的 Antigravity 現在不能用，在那之前都在 Claude 上。'}${went}`
}

/** Antigravity as the pane says it, from crew's last check. */
export const agySaid = (a: CrewLive['agy'], on: boolean, now: number, ageOf: (t: number, now: number) => string): AgyStatus => {
  if (!on) return { state: 'off', checked: '' }
  if (a === undefined) return { state: 'missing', checked: '還沒檢查' }
  const checked = ageOf(a.at, now)
  if (a.state === 'ready') return { state: 'ready', checked, ...(a.limited !== undefined && (a.until === undefined || now < a.until) ? { limited: a.limited } : {}), models: (a.models ?? []).map(id => ({ id, label: agyLabel(id) })) }
  if (a.state === 'logged-out') return { state: 'logged-out', checked, login: agyLogin(a.bin ?? 'agy') }
  return { state: a.state, checked }
}

/** Work no item names that agy did not get through in this load, by lane: that lane's next such piece goes to Claude. */
export const agyMissed = new Set<string>()

/**
 * A run on Cursor a load of crew cut: crew tells the person and the brain its
 * work starts again on Claude (reload.ts's cutSaid, register.tsx's redoWhat),
 * as a run that fails on Cursor midway goes there (D4: Antigravity takes work
 * only where Cursor took no turn). So agyPick passes it by as well: the
 * lane's next work no item names, as cursorPick does, and the item on the
 * record of work tried on Antigravity, which outlives a further reload.
 */
export async function cutOnCursor($: any, lane: Lane, item: string | undefined): Promise<void> {
  agyMissed.add(lane)
  await markTried($, item, roleOf(lane), 'agy')
}

/**
 * Whether a role on auto takes agy's turn by its setting: one the person set
 * to 先用 Antigravity, or one the table sends there (the full-stack, after
 * Cursor) while it is on the table's order: no engine set, or 先用 Cursor,
 * which is that order's first step.
 */
export const firstOnAgy = (role: string, engine: string | undefined): boolean => engine === 'agy' || ((engine === undefined || engine === 'cursor') && (AGY_ROUTED as readonly string[]).includes(role))

/**
 * agy's turn at a role's work: on auto, by its setting (firstOnAgy) on the
 * rung the role and the work's size start on (the climb within the ladder is
 * the table's, taken without asking), a rung higher for work tried on Cursor
 * before (its second try); pinned, on the model the person pinned, while agy
 * lists it. Never a review, nor work that failed before (beyond), nor work
 * already tried on agy: that is the table's next step, on Claude. Nor one the
 * brain moved. agy on, signed in, not held. None otherwise. Asked only where
 * Cursor took no turn (extPick): a run that fails on Cursor goes to Claude as
 * it always did.
 */
export async function agyPick($: any, lane: Lane, asked: Route, item: string | undefined): Promise<EnginePick | undefined> {
  const role = roleOf(lane)
  const s = (await loadSettings($)).engines[role] ?? {}
  const pinned = s.mode === 'fixed'
  if (pinned ? s.fixed?.engine !== 'agy' : !firstOnAgy(role, s.engine)) return undefined
  if (asked.beyond === true || asked.review === true) return undefined
  const l = await read($, live)
  const t = l.tuned?.[role]
  if (!pinned && (t?.engine !== undefined || t?.model !== undefined)) return undefined
  if (item === undefined ? agyMissed.has(lane) : await triedBefore($, item, role, 'agy')) return undefined
  if (!(await agyReady($))) return undefined
  const model = pinned ? (s.fixed?.model ?? '') : agyModelFor(role, asked.tier, item !== undefined && (await triedBefore($, item, role, 'cursor')))
  const listed = (await read($, live)).agy?.models
  if (model === '' || (listed !== undefined && !listed.includes(model))) return undefined
  return { engine: 'agy', model, label: agyLabel(model), effort: '' }
}

/** An outside engine's turn at a role's work: Cursor's first, as it always was, then agy's (the full-stack's table order: Cursor → Antigravity → Claude). */
export async function extPick($: any, lane: Lane, asked: Route, item: string | undefined): Promise<EnginePick | undefined> {
  return (await cursorPick($, lane, asked, item)) ?? (await agyPick($, lane, asked, item))
}

/** What crew says of agy once it is checked: what the person can do next, when there is anything. */
const seenSaid = (seen: NonNullable<CrewLive['agy']>): string =>
  seen.state === 'ready'
    ? 'crew 的 Antigravity 已登入：全端的工作在 Cursor 不能用、或在 Cursor 上做過時改用 Antigravity；設成先用 Antigravity 或固定 Antigravity 模型的角色，工作先在 Antigravity 上做。沒過照分派表改用 Claude。'
    : seen.state === 'logged-out'
      ? `crew 的 Antigravity 還沒登入：在你自己的終端機執行 ${agyLogin(seen.bin ?? 'agy')}，登入完成後輸入 /exit，再按［重新檢查］。在那之前角色都在 Claude 上。`
      : seen.state === 'off'
        ? `${AGY_OFF}。`
        : '這台電腦找不到 agy 指令：裝好 Antigravity（Gemini app）後按［重新檢查］。在那之前角色都在 Claude 上。'

/** The person checks crew's agy again (after signing in, or once its usage is back): what crew saw before is set aside. */
export async function checkAgySaid($: any): Promise<string> {
  if (!(await agyOn($))) return `${AGY_OFF}：要用 Antigravity，先在「模型」分頁按［使用 Antigravity］。`
  await update($, live, l => (l.agy === undefined ? l : { ...l, agy: { state: l.agy.state, at: 0 } }))
  agyMissed.clear()
  return seenSaid(await agyCheck($))
}

/** The person turns the Antigravity module on or off. */
export async function agyModuleSaid($: any, on: boolean): Promise<string> {
  await setAgyOn($, on)
  agyMissed.clear()
  const seen = await agyCheck($)
  tellBrain(on ? '使用者打開了 Antigravity：全端的工作在 Cursor 不能用、或在 Cursor 上做過時改用 Antigravity；設成先用 Antigravity 或固定 Antigravity 模型的角色，工作先在 Antigravity 上做。沒過照分派表改用 Claude。' : `使用者停用了 Antigravity：${AGY_OFF}，全端照舊先用 Cursor、沒過改用 Claude；設成先用 Antigravity 或固定 Antigravity 模型的角色改照分派表在 Claude 上做（不會回到 Cursor），設定保留。`, 'digest')
  return on ? `已使用 Antigravity。${seenSaid(seen)}` : `已停用 Antigravity：${AGY_OFF}，之後打開照舊。`
}

/** Whether a role on auto takes agy's turn at its work now, by crew's last check: its setting, agy signed in when last seen, and nothing of the brain's on it. */
export async function onAgyNow($: any, role: string, s: RoleEngine): Promise<boolean> {
  const l: CrewLive = await read($, live)
  const t = l.tuned?.[role as keyof NonNullable<CrewLive['tuned']>]
  return s.mode !== 'fixed' && firstOnAgy(role, s.engine) && l.agy?.state === 'ready' && t?.engine === undefined && t?.model === undefined
}

/**
 * What a tune of a role's engine or model takes away, said after it: the
 * role's work no longer goes to agy first. A role on the table's order there
 * (the full-stack, after Cursor) goes back to that order with 先用 ［Cursor］:
 * ［Antigravity］ would set it on Antigravity first, past Cursor, for good.
 * '' when nothing moves.
 */
export async function agyAway($: any, role: string, s: RoleEngine, change: { engine?: string; model?: string }): Promise<string> {
  if (change.engine === undefined && change.model === undefined) return ''
  if (!(await onAgyNow($, role, s))) return ''
  const on = change.engine === 'codex' ? 'Codex' : 'Claude'
  if (s.engine !== 'agy') return `這個角色的工作不再照分派表先用 Cursor、再用 Antigravity，都在 ${on} 上；要回到分派表的順序，到「模型」分頁按「先用」的［Cursor］`
  return `這個角色的工作不再先用 Antigravity，都在 ${on} 上；要回去，到「模型」分頁按「先用」的［Antigravity］`
}

/** What a run needs, once every check before it passed: the command, the workspace (its real path), the settings and the environment. */
export type AgyPrep = { ok: true; bin: string; base: string; home: string; ws: string; settings: string; env: Record<string, string>; checkEnv: Record<string, string> } | { ok: false; failure: AgyFailure }

/** A file's text in crew's home, '' for none; undefined when it cannot be read. */
async function homeText($: any, path: string): Promise<string | undefined> {
  try {
    return (await $.fs.exists(path)) ? String(await $.fs.read(path)) : undefined
  } catch {
    return '\u0000'
  }
}

/**
 * Everything crew looks at before each run (spec 3.2–3.6), at once: the agy
 * command; the workspace's real path and whether a rule can hold it; the
 * project's own agy settings; crew's home holding no MCP server or plugin;
 * crew's guard and hooks.json in place; then the settings and environment the
 * run gets. Only crew's own home and the workspace are read: never the
 * person's own agy settings. Any check that does not pass is no run, with why.
 */
export async function agyPrep($: any, dir: string, writes: boolean): Promise<AgyPrep> {
  const no = (kind: AgyFailure['kind'], text: string, unrun?: 'machine' | 'dir'): AgyPrep => ({ ok: false, failure: { kind, text, ...(unrun === undefined ? {} : { unrun }) } })
  const paths = await agyPaths($)
  if (paths?.bin === undefined) return no('failed', '這台電腦找不到 agy 指令，這一輪沒有跑 Antigravity', 'machine')
  const { base, home, bin } = paths
  const ws = await realPathOf($, dir)
  if (ws === undefined) return no('failed', `找不到工作資料夾（${dir}），這一輪沒有跑 Antigravity`, 'dir')
  if (badPath(ws)) return no('path', ws)
  for (const f of AGENTS_FILES) if (await $.fs.exists(`${ws}/${f}`).catch(() => true)) return no('agents', f)
  const config = `${home}/.gemini/config`
  if (!mcpConfigOk(await homeText($, `${config}/mcp_config.json`))) return no('home', `${config}/mcp_config.json`)
  if (!configOk(await homeText($, `${config}/config.json`))) return no('home', `${config}/config.json`)
  const pathVar = str(await $.env.get('PATH'))
  const python = await pickPython(pathVar.split(':'), p => isFile($, p))
  const guard = await installGuard($, base, python)
  if (!guard.ok) return no('guard', guard.step)
  const git = await statOf($, `${ws}/.git`)
  const worktree = git?.kind === 'file' && !git.isLink
  const common = worktree ? await commonGitDir($) : undefined
  // The main repo's git folder unread is not a path no rule can hold: why, as git said it, and this run's alone (agy is not held for it).
  if (common !== undefined && typeof common !== 'string') return no('failed', `${common.error}，這一輪沒有跑 Antigravity`, 'dir')
  const realPath = await realPathList(pathVar, base, p => realPathOf($, p))
  const look = async (p: string) => {
    try {
      const s = (await $.fs.stat(p, { resolve: true })) as { kind?: string; realPath?: string }
      return { real: s.realPath ?? p, dir: s.kind === 'dir' }
    } catch {
      return undefined
    }
  }
  const tooldirs = await toolDirs({ path: realPath.split(':'), home: base, ws, look })
  const settings = agySettings({ ws, writes, worktree, ...(typeof common === 'string' ? { gitcommon: common } : {}), tooldirs })
  if ('bad' in settings) return no('path', settings.bad)
  const tmpdir = str(await $.env.get('TMPDIR'))
  return { ok: true, bin, base, home, ws, settings: settings.text, env: agyEnv({ home, path: realPath, tmpdir, ws, writes }), checkEnv: agyEnv({ home, path: realPath, tmpdir }) }
}
