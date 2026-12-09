/**
 * Antigravity (agy) in crew's routing: every value the evaluation decides, in
 * one place. 值來自 2026-12 的評測 (the values come from the 2026-12
 * evaluation): the coordinator changes them here after it, and the tests read
 * them from here rather than spelling a model's name.
 *
 * Nothing here touches the host.
 */
import type { Tier } from './model'
import type { CrewRole } from './roles'

/**
 * The roles the routing table sends to Antigravity by default: the
 * full-stack, after Cursor (Cursor → Antigravity → Claude). Its work goes
 * there when Cursor does not take it (not on this machine, not signed in,
 * held, off) or when that piece was tried on Cursor before. In the 2026-12-07
 * evaluation (13 models, 12 tasks) every model that finished wrote the six
 * coding tasks right, so speed and quota decide: Gemini's family uses about
 * 0.14% of a week a task against Claude's 0.33%. Every other role stays on
 * Claude by default: the top three of the blind ranking of the document and
 * judgement tasks were all Claude. The person can set any role to 先用
 * Antigravity.
 */
export const AGY_ROUTED: readonly CrewRole[] = ['fullstack']

/**
 * 先用 Antigravity: the models a role's work climbs, the cheapest first. A
 * climb within it takes the next at once, without asking (decided
 * 2026-12-03). From the 2026-12-07 evaluation: Gemini 4 Hydrogen (High)
 * cheap and fast enough for code (683 s for the six coding tasks); Gemini 4
 * Neon (High) the best Gemini at documents and judgement (0.31, where 0 is
 * first in both blind rankings and 1 last); Claude Opus 5.5 (Medium) on
 * Antigravity's own Claude quota at the top. Gemini 4 Carbon (High) is out:
 * five times Hydrogen's time, no more right, 11th of 12 at the advanced code
 * review. Sonnet 5.5 (Medium) is out: the fastest coder, but next to last at
 * documents, on the smaller Claude quota.
 */
export const AGY_LADDER: readonly string[] = ['gemini-4-hydrogen-high', 'gemini-4-neon-high', 'claude-opus-5-5-medium']

/** The rung the full-stack's work starts on, by how hard it is: S and M on the first, L the second, XL the third. */
export const AGY_FULLSTACK_RUNG: Readonly<Record<Tier, number>> = { S: 0, M: 0, L: 1, XL: 2 }

/** The rung every other role's work starts on, whatever its size: theirs is documents and judgement, where Hydrogen ranked with Haiku. */
export const AGY_OTHERS_RUNG = 1

/** The model the full-stack's work of each size starts on. */
export const AGY_TIER: Readonly<Record<Tier, string>> = { S: AGY_LADDER[AGY_FULLSTACK_RUNG.S] ?? '', M: AGY_LADDER[AGY_FULLSTACK_RUNG.M] ?? '', L: AGY_LADDER[AGY_FULLSTACK_RUNG.L] ?? '', XL: AGY_LADDER[AGY_FULLSTACK_RUNG.XL] ?? '' }

/** The agy version the flags, events and isolation were tried on: shown, never checked. */
export const AGY_TESTED = '1.5.23'

/**
 * How long crew waits, once agy says on stderr that its model is done and it
 * only waits on background commands, before it ends those commands
 * (agyidle.ts). From the 2026-12-07 evaluation (60 tasks): one model left a
 * command waiting on input it never got, and agy held the answer it had
 * already written till its print timeout. agy says that line some ten
 * seconds after the model is done; a model woken again, or a command that
 * ends by itself, writes on stdout well within this.
 */
export const AGY_IDLE_GRACE_MS = 60_000

/**
 * The rung a role's work starts on: the full-stack's by its size (none said,
 * the first), any other role's the same whatever its size. `again`: the
 * piece was tried on Cursor before, so this is its second try and starts a
 * rung higher, never past the top.
 */
export function agyRung(role: string, tier: Tier | undefined, again = false): number {
  const at = role === 'fullstack' ? (tier === undefined ? 0 : AGY_FULLSTACK_RUNG[tier]) : AGY_OTHERS_RUNG
  return Math.min(at + (again ? 1 : 0), AGY_LADDER.length - 1)
}

/** The model a role's work of this size starts on (`again`: a rung higher, its second try after Cursor's). */
export function agyModelFor(role: string, tier: Tier | undefined, again = false): string {
  return AGY_LADDER[agyRung(role, tier, again)] ?? ''
}

/** The model a role on 先用 Antigravity starts on when the work says no size, and the one a role pinned on Antigravity is first set to. */
export function agyStart(role: string): string {
  return agyModelFor(role, undefined)
}

/** The next rung up from a model: none at the top, or for a model off the ladder (one the person pinned). */
export function agyNext(model: string): string | undefined {
  const at = AGY_LADDER.indexOf(model)
  return at < 0 ? undefined : AGY_LADDER[at + 1]
}

/** Each model's name as `agy models` last listed it (id → label): filled by crew's check, read by the pane. */
export const agyNames: Map<string, string> = new Map()

/** A model as the person reads it: its label from the last `agy models`, else its id. */
export function agyLabel(id: string): string {
  return agyNames.get(id) ?? id
}

/** Where a role on 先用 Antigravity starts, as crew says it: the full-stack by the work's size, any other role on one model whatever the size. */
export function agyFromSaid(role: string): string {
  return `${role === 'fullstack' ? '依難易度' : '不分難易度'}從 ${agyLabel(agyStart(role))} 起`
}
