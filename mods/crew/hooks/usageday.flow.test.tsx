import { describe, expect, test } from 'claude-code/testing'

import { command, ROOT, start, world } from './world'

/** 今日 on the clock of the computer crew runs on, end to end: the test sets the zone through TZ. */

const HOUR = 3_600_000

type UsageFile = { usage?: Record<string, { input: number; wakes: number }> }

const usageOf = (disk: Map<string, string>, day: string): UsageFile | undefined => {
  const text = disk.get(`${ROOT}/.crew/usage/${day}.json`)
  return text === undefined ? undefined : (JSON.parse(text) as UsageFile)
}

const PM_FILE = JSON.stringify({ usage: { pm: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, wakes: 5, rotations: 1 } }, tiers: {} })

describe('crew’s day on this computer’s clock', () => {
  test('tokens go to this computer’s day', async ($, on) => {
    const w = world($, on)
    w.env.set('TZ', 'Asia/Taipei')
    // 17:00 UTC on 10/15 is 01:00 on 10/16 in Taiwan.
    await w.clock.advance(11 * HOUR)
    await start($)
    w.disk.set(`${ROOT}/.crew/log/2026-10-15.jsonl`, '{"kind":"x"}\n')
    await $.command.run(command('consolidate 2026-10-15'))
    expect(usageOf(w.disk, '2026-10-16')?.usage?.memory?.input).toBe(1200)
    expect(usageOf(w.disk, '2026-10-15')?.usage?.memory).toBeUndefined()
  })

  test('a restart reads today’s file by this computer’s day', async ($, on) => {
    const w = world($, on)
    w.env.set('TZ', 'Asia/Taipei')
    await w.clock.advance(11 * HOUR)
    w.disk.set(`${ROOT}/.crew/usage/2026-10-16.json`, PM_FILE)
    await start($)
    // Before anything saves: a save would read the file again and hide a restore that read the wrong day's.
    expect((await $.command.run(command('status'))).text).toMatch(/今日 10 tok/)
    w.disk.set(`${ROOT}/.crew/log/2026-10-15.jsonl`, '{"kind":"x"}\n')
    await $.command.run(command('consolidate 2026-10-15'))
    expect(usageOf(w.disk, '2026-10-16')?.usage?.pm?.wakes).toBe(5)
    expect(usageOf(w.disk, '2026-10-16')?.usage?.memory?.input).toBe(1200)
  })

  test('turning to a day whose file an earlier crew wrote keeps that file’s numbers', { timeoutMs: 90_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    w.disk.set(`${ROOT}/.crew/log/2026-10-15.jsonl`, '{"kind":"x"}\n')
    await $.command.run(command('consolidate'))
    expect(usageOf(w.disk, '2026-10-15')?.usage?.memory?.input).toBe(1200)
    w.disk.set(`${ROOT}/.crew/usage/2026-10-16.json`, JSON.stringify({ usage: { pm: { input: 500, output: 0, cacheRead: 0, cacheWrite: 0, wakes: 1, rotations: 0 } }, tiers: {} }))
    // A day in three parts: the kit resolves at most 10000 timer waits per advance.
    for (let i = 0; i < 3; i += 1) await w.clock.advance(8 * HOUR)
    w.disk.set(`${ROOT}/.crew/log/2026-10-16.jsonl`, '{"kind":"x"}\n')
    await $.command.run(command('consolidate'))
    expect(usageOf(w.disk, '2026-10-16')?.usage?.pm?.input).toBe(500)
    expect(usageOf(w.disk, '2026-10-16')?.usage?.memory?.input).toBe(1200)
    // The day before keeps its own.
    expect(usageOf(w.disk, '2026-10-15')?.usage?.memory?.input).toBe(1200)
  })

  test('the log keeps UTC days', async ($, on) => {
    const w = world($, on)
    w.env.set('TZ', 'Asia/Taipei')
    await w.clock.advance(11 * HOUR)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    expect(w.disk.has(`${ROOT}/.crew/log/2026-10-15.jsonl`)).toBe(true)
    expect(w.disk.has(`${ROOT}/.crew/log/2026-10-16.jsonl`)).toBe(false)
  })
})
