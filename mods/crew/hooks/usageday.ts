/**
 * crew's day for 今日: the date on the clock of the computer crew runs on, its
 * time zone and daylight saving included, whichever device opens crew's web
 * page. TZ, when this process has one Intl knows, is that clock (so a test sets
 * the zone); otherwise the computer's own. Also where the day's tokens are
 * saved to `.crew/usage/<day>.json`: once a load, a day's file is taken into
 * the books before it is written, so a file this load's books did not write
 * (an earlier crew's, one keyed by UTC before this version) is never lost.
 */
import { atom, read, update } from 'claude-code'
import type { CrewLive, CrewUsage } from '../types'
import { mayAct } from './helmflag'
import { emptyLive } from './live'
import { dayAt, offsetFor } from './localday'
import { redact } from './memory'
import { files, larger, readCrew, writeCrew } from './register'
import { syslog } from './syslog'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** The day whose usage file this load's books already took in: restore read it, or a save did. */
const held = { day: '' }

type Saved = { usage?: CrewLive['usage']; tiers?: CrewLive['tiers']; codex?: CrewLive['usage']; cursor?: CrewLive['usage']; agy?: CrewLive['usage'] }

const spentOf = (u: CrewUsage): number => u.input + u.output + u.cacheRead + u.cacheWrite

/** TZ as crew's process has it, trimmed; undefined when unset, empty or unreadable. */
export async function zoneOf($: any): Promise<string | undefined> {
  try {
    const z = await $.env.get('TZ')
    const zone = typeof z === 'string' ? z.trim() : ''
    return zone === '' ? undefined : zone
  } catch {
    return undefined
  }
}

/** Minutes ahead of UTC, at any time, on the clock crew's day goes by. */
export async function offsetOf($: any): Promise<(t: number) => number> {
  return offsetFor(await zoneOf($))
}

/** The day of `t` (now when absent) on this computer's clock. */
export async function todayOf($: any, t?: number): Promise<string> {
  const at = t ?? (await $.clock.now())
  return dayAt(at, await offsetOf($))
}

/** Today, for restore, which takes that day's file into the books: marked as held. */
export async function restoredDay($: any): Promise<string> {
  const day = await todayOf($)
  held.day = day
  return day
}

/** Saves the books to their day's file, taking in first, once a load, what that file held. */
export async function saveUsage($: any): Promise<void> {
  // A session that follows keeps no count of its own: the leader's is the day's (decision 4).
  if (!(await mayAct($))) return
  const l = await read($, live)
  const day = l.usageDay === '' ? await todayOf($) : l.usageDay
  const path = `${files.crew}/usage/${day}.json`
  if (held.day !== day) {
    let text: string | undefined
    try {
      text = await readCrew($, path)
    } catch (err) {
      // Unsure what the file holds: it stays as it is, and the next save tries again.
      syslog($, `crew: did not save the day's tokens: could not read ${path} first: ${redact(String(err))}`, { to: 'debug' })
      return
    }
    if (text === undefined) held.day = day
    else {
      let saved: Saved = {}
      try {
        saved = JSON.parse(text) as Saved
      } catch {
        // A file nobody can read starts the day over, as restore does.
      }
      // The larger of each count, as restore takes a reload's: books that wrote the file hold at least what it does.
      await update($, live, s =>
        s.usageDay !== day && s.usageDay !== ''
          ? s
          : {
              ...s,
              usage: larger(saved.usage ?? {}, s.usage, spentOf),
              tiers: larger(saved.tiers ?? {}, s.tiers, (n: number) => n),
              codexUsage: larger(saved.codex ?? {}, s.codexUsage ?? {}, spentOf),
              cursorUsage: larger(saved.cursor ?? {}, s.cursorUsage ?? {}, spentOf),
              agyUsage: larger(saved.agy ?? {}, s.agyUsage ?? {}, spentOf),
              usageDay: day,
            },
      )
      // The day turned meanwhile: the new day's save reads its own file first.
      if ((await read($, live)).usageDay !== day) return
      held.day = day
    }
  }
  const now = await read($, live)
  if (now.usageDay !== day && now.usageDay !== '') return
  await writeCrew($, path, `${JSON.stringify({ usage: now.usage, tiers: now.tiers, ...(now.codexUsage === undefined ? {} : { codex: now.codexUsage }), ...(now.cursorUsage === undefined ? {} : { cursor: now.cursorUsage }), ...(now.agyUsage === undefined ? {} : { agy: now.agyUsage }) }, null, 2)}\n`)
}
