/**
 * Each role's models as crew says them where it estimates rather than runs:
 * the line the brain reads in crew status, and the model the board gives a
 * task of the full-stack's. Both from the person's settings, the brain's
 * tuning and crew's last look at Codex, Cursor and Antigravity; neither
 * starts a check.
 */
import type { CrewLive } from '../types'
import { CODEX_OFF, quotaHeld } from './codexswitch'
import { CURSOR_MODEL } from './cursor'
import { CURSOR_OFF, cursorOn, firstOnCursor, triedIn, triedKey, type TriedEngine } from './cursorswitch'
import { AGY_OFF, agyOn, firstOnAgy } from './agyswitch'
import { agyFromSaid, agyLabel, agyModelFor } from './agytable'
import type { Route, Tier } from './model'
import { CREW_ROLES } from './roles'
import { autoPick, cursorLabel, fitEffort, floorFor, pickSaid } from './router'
import { autoEngine, crewName, ENGINE_LABELS, files, fixedOf, modelLabel, relativeOf, type CrewSettings } from './register'

/**
 * Each role's engine and models for the brain, and whether Codex and Cursor
 * can take work, so it can move a role on auto with tune: `模型：PM Claude（系統
 * 預設，下限 Sonnet 5.5・high）…；全端 先用 Cursor（…）；Codex 可以用；換模型前
 * 先問使用者`. A role takes Cursor's turn by its setting (firstOnCursor) while
 * the brain moved neither its engine nor its model, as cursorPick has it;
 * Antigravity's by the person's setting (先用, or a model pinned), or the
 * table's after Cursor (the full-stack) while crew's agy was signed in when
 * last seen, as agyPick has it.
 */
export function modelsLine(settings: CrewSettings, l: CrewLive, now: number, off: boolean, cursorIsOn: boolean, agyIsOn = false): string {
  const roles = CREW_ROLES.map(role => {
    const s = settings.engines[role] ?? {}
    if (s.mode === 'fixed') {
      const f = fixedOf(role, s)
      return `${crewName(role)} ${ENGINE_LABELS[f.engine]} ${pickSaid(f.engine, f)}（使用者固定，大腦不能換${f.engine === 'agy' ? '；Antigravity 沒做完或不能用時照分派表改用 Claude' : ''}）`
    }
    const t = l.tuned?.[role]
    const first = firstOnCursor(role, s.engine)
    // The table's Antigravity after Cursor (the full-stack's), said only while crew's agy was signed in when last seen.
    const after = agyIsOn && s.engine !== 'agy' && firstOnAgy(role, s.engine) && l.agy?.state === 'ready'
    if (cursorIsOn && first && t?.engine === undefined && t?.model === undefined) {
      return `${crewName(role)} 先用 Cursor（系統預設${s.engine === 'cursor' ? '，使用者選的' : ''}，沒過改用 Claude${after ? `；Cursor 不能用或那件工作在 Cursor 上做過時先用 Antigravity，${agyFromSaid(role)}，在 Cursor 上做過的從高一階開始` : ''}，Claude 下限 ${pickSaid('claude', floorFor(role, 'claude', s.floors))}）`
    }
    if (agyIsOn && firstOnAgy(role, s.engine) && (s.engine === 'agy' || after) && t?.engine === undefined && t?.model === undefined) {
      return `${crewName(role)} 先用 Antigravity（${s.engine === 'agy' ? '使用者選的' : '系統預設，Cursor 不能用'}，${agyFromSaid(role)}，沒過改用 Claude，Claude 下限 ${pickSaid('claude', floorFor(role, 'claude', s.floors))}）`
    }
    const engine = autoEngine(s, t)
    // The brain's engine on a role that takes Cursor's turn is the brain's pick, Claude too: it took the role off Cursor.
    const brains = t?.engine !== undefined && (first || t.engine !== (s.engine ?? 'claude'))
    const who = brains ? '，大腦選的' : s.engine === 'codex' ? '，使用者選的' : ''
    return `${crewName(role)} ${ENGINE_LABELS[engine]}（系統預設${who}，下限 ${pickSaid(engine, floorFor(role, engine, s.floors))}）`
  })
  const c = l.codex
  const held = quotaHeld(c, now)
  const codex = off ? CODEX_OFF : c === undefined ? 'Codex 還沒檢查過' : c.state === 'missing' ? '這台電腦沒有 Codex' : c.state === 'logged-out' ? 'Codex 還沒登入' : held !== undefined ? `Codex 額度用完（${held}）` : 'Codex 可以用'
  const k = l.cursor
  const cursor = !cursorIsOn
    ? CURSOR_OFF
    : k === undefined
      ? 'Cursor 還沒檢查過'
      : k.state === 'ready'
        ? k.limited !== undefined && (k.until === undefined || now < k.until)
          ? `Cursor ${k.limited}`
          : `Cursor 可以用：先用 Cursor 的角色每件工作先用 ${cursorLabel(CURSOR_MODEL)}，沒過照分派表改用 Claude（tune 不能換到 Cursor；調了引擎或模型的角色不再先用 Cursor）`
        : k.state === 'logged-out'
          ? 'crew 的 Cursor 還沒登入'
          : k.state === 'missing'
            ? '這台電腦沒有 cursor-agent'
            : CURSOR_OFF
  const a = l.agy
  const agy = !agyIsOn
    ? AGY_OFF
    : a === undefined
      ? 'Antigravity 還沒檢查過'
      : a.state === 'ready'
        ? a.limited !== undefined && (a.until === undefined || now < a.until)
          ? `Antigravity ${a.limited}`
          : 'Antigravity 可以用：全端在 Cursor 不能用、或那件工作在 Cursor 上做過時用，其他角色只有使用者設成先用 Antigravity 或固定 Antigravity 模型時用，沒過照分派表改用 Claude（tune 不能換到 Antigravity；調了引擎或模型的角色不再先用 Antigravity）'
        : a.state === 'logged-out'
          ? 'crew 的 Antigravity 還沒登入'
          : a.state === 'missing'
            ? '這台電腦沒有 agy'
            : AGY_OFF
  return `模型：${roles.join('、')}；${codex}；${cursor}；${agy}；換模型前${settings.askBeforeSwitch ? '先問使用者' : '不用問使用者'}`
}

/**
 * What the full-stack builds a task of this tier on, as the board says it:
 * from its models as the person set them and the brain's tuning. A task not
 * started (`item` given) is on Cursor's Composer when cursorPick would give
 * it there by crew's last check: the full-stack on auto, taking Cursor's turn,
 * no engine or model of the brain's, Cursor signed in with its usage left,
 * and the task never tried there. No check is started for it. Likewise on
 * Antigravity's model for the task's size (or the one pinned) when agyPick
 * would give it there: the full-stack on 先用 Antigravity, or on the table's
 * order where Cursor does not take the task (Cursor out, or the task tried
 * there: then a rung higher), with nothing of the brain's, or pinned on an
 * Antigravity model; agy signed in, not held, listing that model, the task
 * never tried there. A full-stack pinned on agy that agy cannot take now is
 * on the table's model on Claude, as it runs.
 */
export async function plannedFor($: any, settings: CrewSettings, l: CrewLive): Promise<(tier: Tier, item?: string) => Route> {
  const s = settings.engines.fullstack ?? {}
  const t = l.tuned?.fullstack
  const now: number = await $.clock.now()
  const k = l.cursor
  const cursor =
    s.mode !== 'fixed' && firstOnCursor('fullstack', s.engine) && t?.engine === undefined && t?.model === undefined && k?.state === 'ready' && (k.until === undefined || now >= k.until) && (await cursorOn($))
  const tried = cursor ? await triedOn($) : undefined
  const a = l.agy
  const pinned = s.mode === 'fixed' && s.fixed?.engine === 'agy'
  const agyTurn = pinned || (s.mode !== 'fixed' && firstOnAgy('fullstack', s.engine) && t?.engine === undefined && t?.model === undefined)
  const agyUp = agyTurn && a?.state === 'ready' && (a.until === undefined || now >= a.until) && (await agyOn($))
  const agyTried = agyUp ? await triedOn($, 'agy') : undefined
  // What Cursor tried, read whether or not Cursor takes work now: a task tried there starts a rung higher on agy (agyPick).
  const cursorTried = agyUp && !pinned ? (tried ?? (await triedOn($))) : undefined
  // The PRD and the role cursorPick asks by (triedIn): another role's or another PRD's try at the same number is not this one's.
  const prd = l.prdPath === null ? '' : relativeOf(l.prdPath)
  const agyModel = (tier: Tier, item?: string): string => (pinned ? (s.fixed?.model ?? '') : agyModelFor('fullstack', tier, item !== undefined && (cursorTried === undefined || triedIn(cursorTried, prd, 'fullstack', item))))
  return (tier, item) => {
    if (item !== undefined && tried !== undefined && !triedIn(tried, prd, 'fullstack', item)) return { tier, model: cursorLabel(CURSOR_MODEL), effort: '' }
    if (item !== undefined && agyTried !== undefined && !triedIn(agyTried, prd, 'fullstack', item) && (a?.models === undefined || a.models.includes(agyModel(tier, item)))) return { tier, model: agyLabel(agyModel(tier, item)), effort: '' }
    // Pinned on agy, or set to 先用 it, the rest is the table's on Claude, as engineFor runs it.
    const pick = s.mode === 'fixed' && !pinned ? fixedOf('fullstack', s) : autoPick('fullstack', tier, s.floors ?? {}, t, s.engine === undefined || pinned ? {} : { engine: s.engine })
    return { tier, model: modelLabel(pick.engine, pick.model), effort: pick.engine === 'claude' ? (fitEffort(pick.model, pick.effort) ?? pick.effort) : pick.effort }
  }
}

/** The work tried on an engine (Cursor's unless said) in this repo, as cursorswitch.ts keeps it (`docs/PRD.md#fullstack:TASK-001`, or the item alone from before); undefined when the store cannot be read, as every piece tried (cursorPick and agyPick send it to Claude). */
async function triedOn($: any, engine: TriedEngine = 'cursor'): Promise<string[] | undefined> {
  try {
    // The store key cursorswitch.ts keeps them under, read only.
    const v: unknown = await $.store.get(triedKey(engine, files.root))
    return Array.isArray(v) ? v.filter((x: unknown): x is string => typeof x === 'string') : []
  } catch {
    return undefined
  }
}
