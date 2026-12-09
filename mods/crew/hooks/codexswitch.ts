/**
 * The Codex module's switch. Codex stays in crew, its code and what the person
 * set on it kept; while the module is off, nothing takes a role to Codex, crew
 * runs no codex command, and what waited on Codex goes on, on Claude. The
 * person turns it on again in the models tab once they have Codex. Off unless
 * turned on: a machine with no record of the switch runs every role on Claude.
 *
 * Here too, the heartbeat's look at roles held for Codex: while the module is
 * on, Codex coming back takes them on (codexBack); while it is off, they go
 * back to Claude (codexGone).
 */
import { atom, read, update } from 'claude-code'
import type { CrewLane, CrewLive, CrewLiveRole, CrewModelAsk, CrewTuning } from '../types'
import { RUNNING, type FlowStage } from './flow'
import { emptyLive } from './live'
import { CODEX_WAIT } from './model'
import type { CrewRole } from './roles'
import type { Floors } from './router'
import { answerModel, codexCheck, codexLanes, crewName, flowBusy, handPending, heart, heldForCodex, laneName, laneRole, lanesOf, loadSettings, ON_TIMER, resumeFlow, roleOf, saveState, tellBrain, toast, withLane } from './register'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** A role's models as the person set them: auto (crew's default), from each engine's floor; or fixed on one engine's model and effort. */
/** `engine`: the one the person set the role on first; Cursor's turn is its own (cursorswitch.ts), so is Antigravity's (agyswitch.ts), the rest of the work on Claude. Fixed on Antigravity: one of its models, with no effort. */
export type RoleEngine = { mode?: 'auto' | 'fixed'; fixed?: { engine: 'claude' | 'codex' | 'agy'; model: string; effort: string }; floors?: Floors; engine?: 'claude' | 'codex' | 'cursor' | 'agy' }

/** The switch in crew's store: one for the machine, every repo on it. */
export const CODEX_MODULE = 'codex:module'

/** What crew says when something would take a role to Codex while the module is off. */
export const CODEX_OFF = 'Codex 模組已停用，沒有角色用 Codex'

/** Whether the person turned the Codex module on; a store that cannot be read is off. */
export async function codexOn($: any): Promise<boolean> {
  try {
    return ((await $.store.get(CODEX_MODULE)) as { on?: unknown } | undefined)?.on === true
  } catch {
    return false
  }
}

export async function setCodexOn($: any, on: boolean): Promise<void> {
  await $.store.set(CODEX_MODULE, { on })
}

/** A role's setting as crew runs it while the module is off: one set on Codex on Claude, one fixed on it on auto, no Codex floor. */
export const offEngine = (e: RoleEngine): RoleEngine => {
  const { mode, fixed, floors, engine } = e
  const fixedCodex = fixed?.engine === 'codex'
  const claude = floors?.claude
  return {
    ...(mode === undefined || (mode === 'fixed' && fixedCodex) ? {} : { mode }),
    ...(fixed === undefined || fixedCodex ? {} : { fixed }),
    ...(claude === undefined ? {} : { floors: { claude } }),
    // A role set on Cursor or Antigravity stays there: each is a module of its own.
    ...(engine === 'claude' || engine === 'cursor' || engine === 'agy' ? { engine } : {}),
  }
}

export const offEngines = (engines: Partial<Record<CrewRole, RoleEngine>>): Partial<Record<CrewRole, RoleEngine>> =>
  Object.fromEntries(Object.entries(engines).map(([role, e]) => [role, offEngine(e ?? {})]))

/**
 * A change the person makes while the module is off, made to the setting as
 * crew runs it, with what they had set on Codex kept: their Codex floor, a
 * role set on Codex, and one fixed on it unless they chose another mode or
 * model since (a press on the mode the role already shows changes nothing).
 * Back as it was when they turn the module on.
 */
export const withOffChange = (raw: RoleEngine, change: (was: RoleEngine) => RoleEngine): RoleEngine => {
  const was = offEngine(raw)
  const next = change(was)
  const fixed = raw.fixed?.engine === 'codex' ? raw.fixed : undefined
  const sameMode = (next.mode ?? 'auto') === (was.mode ?? 'auto')
  return {
    ...next,
    ...(raw.floors?.codex === undefined ? {} : { floors: { ...next.floors, codex: raw.floors.codex } }),
    ...(next.engine === undefined && raw.engine === 'codex' ? { engine: 'codex' as const } : {}),
    ...(fixed === undefined || next.fixed !== undefined ? {} : { fixed, ...(sameMode && raw.mode === 'fixed' ? { mode: 'fixed' as const } : {}) }),
  }
}

/** A Codex model's name: one of OpenAI's GPT models, or one named for Codex. */
export const codexModel = (model: unknown): boolean => typeof model === 'string' && /^gpt-|codex/i.test(model)

/**
 * The brain's tuning with its Codex move dropped: the engine, and the model,
 * effort and reason that went with it. A rotation threshold stays. What is
 * left, or undefined when nothing is; a tuning with no Codex in it, itself.
 */
export const noCodexTuning = (t: CrewTuning): CrewTuning | undefined => {
  if (t.engine !== 'codex' && !codexModel(t.model)) return t
  const { engine: _engine, model: _model, effort: _effort, why: _why, ...rest } = t
  return rest.limit === undefined ? undefined : rest
}

/** The brain's tunings by role, each without Codex; a role left with nothing has none. */
export const tunedWithoutCodex = (tuned: Record<string, CrewTuning>): Record<string, CrewTuning> =>
  Object.fromEntries(
    Object.entries(tuned).flatMap(([role, t]) => {
      const kept = noCodexTuning(t)
      return kept === undefined ? [] : [[role, kept]]
    }),
  )

/** Whether the brain's tunings hold Codex anywhere. */
export const tunedHasCodex = (tuned: Record<string, CrewTuning> | undefined): boolean => Object.values(tuned ?? {}).some(t => noCodexTuning(t) !== t)

/**
 * A question on a role's model only Codex could answer: the brain's move to it
 * or on it, crew's climb on it, or Codex out of reach (`fallback`, Claude taking
 * the work instead).
 */
export const isCodexAsk = (a: CrewModelAsk): boolean =>
  (a.change !== undefined && noCodexTuning(a.change) !== a.change) || a.pick?.engine === 'codex' || a.keep?.engine === 'codex' || a.fallback !== undefined

/** A lane stopped for Codex: told to wait for it, or fixed on it while it was out of reach. */
export const waitsOnCodex = (r: CrewLiveRole): boolean => r.state === 'blocked' && (r.doing.startsWith(CODEX_WAIT) || r.doing.includes('固定用 Codex'))

/** What a used-up quota says while it holds: until the time it comes back, which then is tried. */
export const quotaHeld = (c: CrewLive['codex'], now: number): string | undefined => (c?.limited !== undefined && (c.until === undefined || now < c.until) ? c.limited : undefined)

/**
 * Whether the heartbeat has let the roles held for Codex go on since Codex
 * last answered: once only, so a login Codex says is fine but is not cannot
 * make it run again every look; and when, so a quota that gives a new time
 * each try is tried an hour apart at the least.
 */
export const codexAuto: { used: boolean; at?: number } = { used: false }

/** The role a running stage waits on: a role held for Codex holds the flow only as that role. */
export const STAGE_WAITS: Partial<Record<FlowStage, CrewRole>> = { splitting: 'pm', confirming: 'pm', writing_tests: 'qa', adding_tests: 'qa', designing: 'uiux', planning: 'techlead', reviewing: 'techlead', building: 'fullstack' }

const HOUR = 3_600_000

/**
 * On the heartbeat, while the module is on and a role fixed on Codex is held
 * for it. While Codex cannot take the work, the heartbeat holds the flow as it
 * is rather than wake it (`hold`): a quota until the time it gave, a login
 * until Codex says it is back. Then the held roles go on where the flow
 * stopped, a stop the heartbeat gave up on included, once; failing again, they
 * wait for the person to check. A hold the person made, or a restart's offer, stands.
 */
export async function codexBack($: any, now: number): Promise<{ hold: boolean; found?: string }> {
  const none = { hold: false }
  const l = await read($, live)
  if (l.codex === undefined || !RUNNING.includes(l.flow.stage) || l.paused === 'person' || l.paused === 'offer') return none
  // A turn ending, a wake, the usage guard letting go, a test run, a merge, QA's check or a start waiting for a frame takes the flow on by itself.
  if (flowBusy()) return none
  const { engines } = await loadSettings($)
  const held = heldForCodex(l, engines)
  // Work the person or the brain gave a held role meanwhile waits in its inbox: no stop is seen while it does, so Codex coming back gives it.
  const owed = codexLanes(l, held, engines).filter(r => (l.pending[r] ?? []).length > 0)
  const quota = l.codex.limited !== undefined
  const waitsOn = STAGE_WAITS[l.flow.stage]
  if (held.length === 0 || ((waitsOn === undefined || !held.includes(waitsOn)) && owed.length === 0)) return none
  // Codex ready all along, or seen ready by another role's check: the work waiting goes in; a stop is the heartbeat's wake to take, as before.
  if (l.codex.state === 'ready' && !quota) {
    if (owed.length === 0) return none
    await handPending($, owed, ON_TIMER)
    return { hold: true, found: `Codex 可以用了，${owed.map(laneName).join('、')} 接著做等著的工作` }
  }
  const names = held.map(crewName).join('、')
  const left = quotaHeld(l.codex, now)
  if (left !== undefined) return { hold: true, found: `Codex 額度用完（${left}）：${names} 等著，時間到了 crew 自己接續` }
  // The heartbeat tries no sooner than an hour after its last try, whatever time Codex gave. The person's own 接續 is not held so.
  if (quota && codexAuto.at !== undefined && now < codexAuto.at + HOUR) return { hold: true, found: `Codex 額度剛重試過還是用完：${names} 等著，crew 一小時內不再自己重試；要現在試就按［接續］` }
  if (codexAuto.used) {
    if (l.paused !== 'stalled') {
      await update($, live, s => ({ ...s, paused: 'stalled' as const }))
      const text = `${names} 等 Codex，crew 接續過一次還是失敗：${quota ? '額度可能還沒恢復' : '在你自己的終端機重新執行 codex login'}，然後在面板按［接續］，或在「模型」分頁按［重新檢查］。`
      toast($, `crew：${text}`)
      if (l.lead === 'brain') tellBrain(text)
    }
    return { hold: true, found: `Codex 接續過一次還是失敗 → 等你按［接續］或［重新檢查］` }
  }
  if (quota) await update($, live, s => (s.codex === undefined ? s : { ...s, codex: { state: s.codex.state, ...(s.codex.login === undefined ? {} : { login: s.codex.login }), ...(s.codex.version === undefined ? {} : { version: s.codex.version }), at: s.codex.at } }))
  const seen = await codexCheck($)
  // Turned off while Codex was asked: what waited on it goes on, on Claude, as on any heartbeat while off.
  if (seen.state === 'off') return codexGone($)
  if (seen.state === 'missing') return { hold: true, found: `這台電腦找不到 codex 指令：${names} 等著` }
  if (seen.state !== 'ready') return { hold: true, found: `Codex 還沒登入：${names} 等你在終端機登入，登入後 crew 自己接續` }
  heart.woke = undefined
  const said = await resumeFlow($, false, ON_TIMER)
  await handPending($, owed, ON_TIMER)
  // Only a flow that went on spends the one go: one that did not (a role still at work, no board) has tried nothing.
  if (said.startsWith('接續')) Object.assign(codexAuto, { used: true, at: now })
  return { hold: true, found: `Codex ${quota ? '額度的重置時間到了' : '可以用了'}，${names} 接著做 → ${said}` }
}

/**
 * While the module is off, on the heartbeat or as the person turns it off:
 * what still waited on Codex goes on, on Claude. The brain's questions to move
 * a role there are dropped, and the brain told; crew's, answered for Claude;
 * a role stopped to wait for Codex takes its work again. A hold the person made,
 * or a restart's offer, stands: only the flow's own questions go then, its work
 * given again when the flow goes on. `timed`: outside any frame of the engine's.
 */
export async function codexGone($: any, timed = ON_TIMER): Promise<{ hold: boolean; found?: string }> {
  const none = { hold: false }
  const l = await read($, live)
  const stopped = l.paused === 'person' || l.paused === 'offer'
  const asks = (l.modelAsks ?? []).filter(a => isCodexAsk(a) && (!stopped || a.from === 'brain' || a.work?.run === 'flow'))
  const held = stopped ? [] : lanesOf(l).filter(x => waitsOnCodex(laneRole(l, x)))
  if ((asks.length === 0 && held.length === 0) || flowBusy()) return none
  const brains = asks.filter(a => a.from === 'brain').map(a => a.id)
  if (brains.length > 0) {
    await update($, live, s => ({ ...s, modelAsks: (s.modelAsks ?? []).filter(a => !brains.includes(a.id)) }))
    tellBrain(`你的建議 ${brains.join('、')} 沒有執行：${CODEX_OFF}。`, 'digest')
  }
  const crews = asks.filter(a => a.from === 'crew')
  if (stopped) await dropCodexFlowAsks($)
  else for (const a of crews) await answerModel($, a.id, true, timed)
  await update($, live, s => held.reduce((n, x) => (waitsOnCodex(laneRole(n, x)) ? withLane(n, x, { ...laneRole(n, x), state: 'idle' as const, doing: '—' }) : n), s))
  await saveState($)
  heart.woke = undefined
  const now = await read($, live)
  const waitsOn = STAGE_WAITS[now.flow.stage]
  const went = RUNNING.includes(now.flow.stage) && held.some(x => roleOf(x) === waitsOn) ? ` → ${await resumeFlow($, false, timed)}` : ''
  await handPending($, held, timed)
  const who = [...new Set([...held.map(laneName), ...crews.map(a => laneName(a.work?.lane ?? (a.role as CrewRole)))])]
  return { hold: true, found: `${CODEX_OFF}${who.length === 0 ? '' : `：${who.join('、')} 回到 Claude`}${went}` }
}

/** The flow's questions on Codex, while the module is off: dropped, a lane each held freed; the flow gives that work again. */
export async function dropCodexFlowAsks($: any): Promise<void> {
  await update($, live, s => {
    const gone = (s.modelAsks ?? []).filter((a: CrewModelAsk) => a.from === 'crew' && a.work?.run === 'flow' && isCodexAsk(a)).map(a => ({ id: a.id, lane: (a.work?.lane ?? a.role) as CrewLane }))
    if (gone.length === 0) return s
    const freed = gone.reduce((n, g) => (laneRole(n, g.lane).state === 'blocked' && laneRole(n, g.lane).doing.includes(`（${g.id}）`) ? withLane(n, g.lane, { ...laneRole(n, g.lane), state: 'idle' as const, doing: '—' }) : n), s)
    return { ...freed, modelAsks: (s.modelAsks ?? []).filter(a => !gone.some(g => g.id === a.id)) }
  })
}
