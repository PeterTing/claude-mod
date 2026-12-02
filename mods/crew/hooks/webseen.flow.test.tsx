import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { start, world } from './world'

/**
 * crew's web page starts in a session someone sees. A load of crew after
 * someone saw it (another plugin's update reloads every plugin) is still such
 * a session, though no surface may be on its roster then: the desktop window
 * shows another session, the person is on a phone. Its page starts as before.
 */

type W = ReturnType<typeof world>

/** Lets crew go on, a second of the clock at a time, until `cond` (or the most it waits). */
const until = async (w: W, cond: () => boolean, most = 10) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

/** The surfaces on the session's roster, as the test sets them. */
const roster = (on: On, list: string[]) => {
  const now = { list }
  on('session.surfaces', () => ({ value: now.list }) as never)
  return now
}

/** This Claude Code's state, as a test reads and seeds it: what crew wrote of whether the session was seen; the page the last load left. */
const seenState = (on: On, seeded?: boolean, page?: Record<string, unknown>) => {
  const kept = { writes: [] as unknown[] }
  const given = { page }
  on('state.get', async (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string }
    const r = (await next(e)) as unknown as Record<string, unknown>
    const value = x.plugin !== 'crew' ? undefined : x.key === 'seen' ? seeded : x.key === 'webStatus' ? given.page : undefined
    if (value === undefined) return r as never
    // The page the last load left is read once: this load's own goes by what it writes.
    if (x.key === 'webStatus') given.page = undefined
    if (typeof r.version === 'number') return { value, version: 1 } as never
    return { ...r, value: { value, version: 1 } } as never
  })
  on('state.set', async (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string; value: unknown }
    if (x.plugin === 'crew' && x.key === 'seen') kept.writes.push(x.value)
    return next(e)
  })
  return kept
}

describe('crew’s web page and who sees the session', () => {
  test('a session nobody has seen waits for someone before its page starts', async ($, on) => {
    roster(on, [])
    const kept = seenState(on)
    const w = world($, on, { web: true })
    await start($)
    await until(w, () => w.web.started > 0)
    expect(w.web.started).toBe(0)
    expect(kept.writes).toEqual([])
  })

  test('a session someone sees is kept as seen in this Claude Code, for a load of crew after', async ($, on) => {
    roster(on, ['desktop'])
    const kept = seenState(on)
    const w = world($, on, { web: true })
    await start($)
    await until(w, () => w.web.started > 0)
    expect(w.web.started).toBe(1)
    expect(kept.writes).toContain(true)
  })

  test('a load of crew in a session seen before in this Claude Code starts its page though no surface is on the roster now', async ($, on) => {
    roster(on, [])
    seenState(on, true)
    const w = world($, on, { web: true })
    await start($)
    await until(w, () => w.web.started > 0)
    expect(w.web.started).toBe(1)
  })
  test('the load that brings in this crew starts the page where the last load had one up, though no surface is on the roster', async ($, on) => {
    roster(on, [])
    const kept = seenState(on, undefined, { state: 'up', local: 'http://127.0.0.1:1/', open: 'http://127.0.0.1:1/#k=x' })
    const w = world($, on, { web: true })
    await start($)
    await until(w, () => w.web.started > 0)
    expect(w.web.started).toBe(1)
    expect(kept.writes).toContain(true)
  })

  test('a roster crew cannot read counts as seen in this load alone', async ($, on) => {
    on('session.surfaces', () => {
      throw new Error('no roster')
    })
    const kept = seenState(on)
    const w = world($, on, { web: true })
    await start($)
    await until(w, () => w.web.started > 0)
    expect(w.web.started).toBe(1)
    expect(kept.writes).toEqual([])
  })
})
