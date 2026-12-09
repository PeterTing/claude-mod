import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { command, ROOT, start, world } from './world'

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

/** The frames crew posted to the page `client`, oldest first. */
const framesTo = (w: W, client: string): Record<string, unknown>[] =>
  w.web.posts
    .filter(p => p.url.endsWith('/_crew/frame'))
    .map(p => JSON.parse(p.body) as { client: string; frame: Record<string, unknown> })
    .filter(p => p.client === client)
    .map(p => p.frame)

/** Lets crew go on a moment, short of the page's next drawing tick. */
const moment = async (w: W) => {
  for (let i = 0; i < 5; i += 1) await w.clock.advance(1)
}

/** One tick of the page's drawing. */
const TICK = 1_500

describe('crew’s web page in a tab in the background', () => {
  test('a tab in the background is drawn once in ten ticks, not at each; shown again, it is drawn at once', { timeoutMs: 60_000 }, async ($, on) => {
    roster(on, ['desktop'])
    const w = world($, on, { web: true })
    await start($)
    await until(w, () => w.web.started > 0)
    const client = 'c-local-0001'
    w.web.say({ t: 'hello', client, tab: 'overview', via: 'local' })
    await until(w, () => framesTo(w, client).length > 0)
    expect(framesTo(w, client).length).toBeGreaterThan(0)
    w.web.say({ t: 'vis', client, visible: false })
    await moment(w)
    const before = framesTo(w, client).length
    // What the page shows changes while it is in the background: the PRD started, the PM at work.
    await $.command.run(command('start docs/PRD.md'))
    for (let i = 0; i < 5; i += 1) await w.clock.advance(TICK)
    expect(framesTo(w, client)).toHaveLength(before)
    for (let i = 0; i < 6 && framesTo(w, client).length === before; i += 1) await w.clock.advance(TICK)
    expect(framesTo(w, client).length).toBe(before + 1)
    // Shown again: drawn at once, before the next tick.
    const hidden = framesTo(w, client).length
    w.web.say({ t: 'vis', client, visible: true })
    await moment(w)
    expect(framesTo(w, client).length).toBeGreaterThan(hidden)
  })

  test('a page is drawn though crew cannot read its settings: the overview of crew’s record, as before', { timeoutMs: 60_000 }, async ($, on) => {
    roster(on, ['desktop'])
    const w = world($, on, { web: true })
    await start($)
    await until(w, () => w.web.started > 0)
    const client = 'c-local-0001'
    w.web.say({ t: 'hello', client, tab: 'overview', via: 'local' })
    await until(w, () => framesTo(w, client).length > 0)
    w.broken.storeReads = 'settings:'
    const drawn = framesTo(w, client).length
    // Drawn anew: back from the background.
    w.web.say({ t: 'vis', client, visible: false })
    await moment(w)
    w.web.say({ t: 'vis', client, visible: true })
    await moment(w)
    expect(framesTo(w, client).length).toBeGreaterThan(drawn)
    const last = framesTo(w, client).at(-1) as { head?: { title?: string }; body?: unknown }
    expect(typeof last.head?.title).toBe('string')
    expect(last.body).toBeDefined()
  })
})

/** A role asks the person something: crew's own question tool, as the role calls it. */
const askPerson = ($: Engine, question: string, agentId = 'a-pm-1') =>
  $.tool.call({ tool: 'mcp__crew__ask_person', tool_use_id: `q-${Math.random()}`, agentId, question } as never) as Promise<{ result: unknown }>

/** The decide page's folder, where crew last wrote its data. */
const pageDir = (w: W): string => ([...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? '').replace(/\/data\.json$/, '')

/** The questions on the decide page, as last written. */
const pageQuestions = (w: W): string[] => (JSON.parse(w.disk.get(`${pageDir(w)}/data.json`) ?? '{}') as { questions?: { question: string }[] }).questions?.map(q => q.question) ?? []

describe('the decide page written for crew’s web page', () => {
  test('writes web.html once for a PRD title and no claude.ai shell; again when the title changes or the file is gone', { timeoutMs: 60_000 }, async ($, on) => {
    roster(on, ['desktop'])
    const w = world($, on, { web: true })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await askPerson($, '月繳要不要有試用期？')
    const dir = pageDir(w)
    expect(dir).not.toBe('')
    expect(w.disk.get(`${dir}/web.html`)).toContain('會員訂閱')
    expect(w.disk.has(`${dir}/index.html`)).toBe(false)
    // Written again only when it would differ: a refresh with the same title leaves the file as it lies.
    w.disk.set(`${dir}/web.html`, 'as it lies')
    w.disk.set(`${dir}/data.json`, '{}')
    await askPerson($, '取消要不要問原因？')
    expect(pageQuestions(w)).toHaveLength(2)
    expect(w.disk.get(`${dir}/web.html`)).toBe('as it lies')
    expect(w.disk.has(`${dir}/index.html`)).toBe(false)
    // Gone: written again.
    w.disk.delete(`${dir}/web.html`)
    await askPerson($, '到期日用哪個時區？')
    expect(w.disk.get(`${dir}/web.html`)).toContain('會員訂閱')
    // The PRD's title changed: written again with it.
    w.disk.set(`${dir}/web.html`, 'as it lies')
    w.disk.set(`${ROOT}/docs/PRD.md`, '# 會員方案\n\n使用者可以選月繳方案，可以隨時取消，取消後用到期末。')
    await askPerson($, '年繳要不要打折？')
    expect(w.disk.get(`${dir}/web.html`)).toContain('會員方案')
  })

  test('a refresh that began earlier and was held does not write its older page over a later one’s', { timeoutMs: 60_000 }, async ($, on) => {
    roster(on, ['desktop'])
    const w = world($, on, { web: true })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await askPerson($, '月繳要不要有試用期？')
    expect(pageQuestions(w)).toHaveLength(1)
    // The next refresh is held reading the page's designs (the first read of its own), after it read crew's record with two questions.
    w.slow.key.prefix = 'designs:'
    w.slow.key.ms = 5_000
    const first = askPerson($, '取消要不要問原因？')
    for (let i = 0; i < 50 && w.slow.key.held === 0; i += 1) await w.clock.advance(1)
    expect(w.slow.key.held).toBe(1)
    // One that began later writes the page with all three first.
    await askPerson($, '到期日用哪個時區？')
    expect(pageQuestions(w)).toHaveLength(3)
    await w.clock.advance(5_000)
    await first
    expect(pageQuestions(w)).toHaveLength(3)
  })
})
