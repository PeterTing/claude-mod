// crew's day (今日 and the tasks done each day) turns over at midnight on the clock of the
// computer crew runs on. These are pure: the offset comes in as a function of the moment, so a
// test can set any zone and never depends on the zone of the machine running it.

const MINUTE = 60_000

/** Minutes this computer's clock is ahead of UTC at `t`, daylight saving included. */
export function machineOffset(t: number): number {
  return -new Date(t).getTimezoneOffset()
}

/** One formatter per zone name, built once; null when Intl does not know the name or has no zone data. */
const formats = new Map<string, Intl.DateTimeFormat | null>()

function formatOf(zone: string): Intl.DateTimeFormat | null {
  const known = formats.get(zone)
  if (known !== undefined) return known
  let made: Intl.DateTimeFormat | null
  try {
    made = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
  } catch {
    made = null
  }
  formats.set(zone, made)
  return made
}

function zoneOffset(f: Intl.DateTimeFormat, t: number): number {
  const at = Math.floor(t / 1000) * 1000
  const part = new Map<string, string>(f.formatToParts(at).map(p => [p.type, p.value]))
  const n = (k: string): number => Number(part.get(k))
  const wall = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
  const shift = Math.round((wall - at) / MINUTE)
  return Number.isFinite(shift) ? shift : machineOffset(t)
}

/** Minutes ahead of UTC at `t` in `zone` (a name as TZ holds it); this computer's with none, or one Intl does not know. */
export function offsetFor(zone: string | undefined): (t: number) => number {
  if (zone === undefined) return machineOffset
  const f = formatOf(zone)
  if (f === null) return machineOffset
  return (t: number): number => zoneOffset(f, t)
}

/** The day of `t`, YYYY-MM-DD, on a clock `offsetAt(t)` minutes ahead of UTC at that moment. */
export function dayAt(t: number, offsetAt: (t: number) => number): string {
  const shift = offsetAt(t)
  return new Date(t + (Number.isFinite(shift) ? shift : 0) * MINUTE).toISOString().slice(0, 10)
}

/** The `n` days ending with `day`, oldest first, by the calendar: a day of 23 or 25 hours is still one day. */
export function lastDays(day: string, n: number): string[] {
  const [y, m, d] = day.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) - (n - 1 - i))).toISOString().slice(0, 10))
}
