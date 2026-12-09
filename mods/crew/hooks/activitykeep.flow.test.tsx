import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { ACCEPTING_FLOW, handedRepo } from './handedworld'
import { HEARTBEAT_MS } from './live'
import { command, done, NOW, paneText, ROOT, SPLIT, start, world, write } from './world'

/**
 * What was finished each day is kept with crew's record: after a restart the
 * progress tab's 今天完成, 每天完成 and 最近完成 read as they did before it,
 * a kept list of another shape reads as none, and another copy's record
 * brings its list over.
 */

const STATE = `state:${ROOT}`
const BOARD = `${ROOT}/.crew/prd-tracker.json`

type W = ReturnType<typeof world>
type Entry = { t: number; day: string; role: string; id: string; title: string }

/** The overview's line of what was finished today and yesterday, and the latest. */
const todayLine = async ($: Engine) =>
  (await paneText($))
    .split('\n')
    .find(line => line.startsWith('今天完成')) ?? ''

/** The progress tab from 每天完成 on: each day's count, then what was finished lately. */
const lately = async ($: Engine) => {
  const text = await paneText($, 'progress')
  return text.slice(text.indexOf('每天完成'))
}

/** An entry as crew writes it, finished at the test's start (today on any clock). */
const entry = (id: string, title: string, role = 'pm', t = NOW): Entry => ({ t, day: new Date(t).toISOString().slice(0, 10), role, id, title })

/** What the session before the restart left: crew's record and board, and what its progress tab said. */
let kept: { state: unknown; board: string; today: string; lately: string } | undefined

describe('what was finished each day, over a restart', () => {
  test('is kept with crew’s record as the items are finished', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [
      { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['s'], expected: 'e' },
      { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
    ])
    await done($, 'a-qa-2')
    const today = await todayLine($)
    const saved = (w.store.get(STATE) as { activity?: Entry[] }).activity ?? []
    expect(saved.length).toBeGreaterThan(0)
    expect(today).toContain(`今天完成 ${saved.length} 項`)
    expect(today).toMatch(/最近完成：/)
    kept = { state: w.store.get(STATE), board: w.disk.get(BOARD) ?? '', today, lately: await lately($) }
  })

  test('reads back after the restart: 今天完成, 每天完成 and 最近完成 as before it', async ($, on) => {
    const w = world($, on)
    expect(kept).toBeDefined()
    w.store.set(STATE, kept?.state)
    w.disk.set(BOARD, kept?.board ?? '')
    await start($)
    expect(await todayLine($)).toBe(kept?.today ?? '')
    expect(await lately($)).toBe(kept?.lately ?? '')
  })
})

describe('a kept list of what was finished', () => {
  /** Claude Code started again on a repo whose record waits for the person's acceptance, with `activity` as kept. */
  const restarted = async ($: Engine, w: W, activity: unknown) => {
    for (const [key, value] of Object.entries(handedRepo(w))) w.store.set(key, value)
    w.store.set(STATE, { prdPath: 'docs/PRD.md', flow: ACCEPTING_FLOW, questions: [], lead: 'person', activity })
    await start($)
  }
  /** The flow read back as kept: both features wait for the person on the pane. */
  const waiting = async ($: Engine) => expect(await paneText($)).toMatch(/待你驗收（2）/)

  for (const [what, activity] of [
    ['not a list', '23 項'],
    ['a list of none of crew’s entries', [null, 3, 'PRD-001', { t: 'now', day: '2026-10-15', role: 'pm', id: 'PRD-001', title: '方案選擇' }]],
  ] as const) {
    test(`${what}: reads as none, and the rest of the record is read back`, async ($, on) => {
      const w = world($, on)
      await restarted($, w, activity)
      await waiting($)
      expect(await todayLine($)).toBe('今天完成 0 項（昨天 0 項）')
    })
  }

  test('with entries of another shape among crew’s: only crew’s are read back', async ($, on) => {
    const w = world($, on)
    await restarted($, w, [
      entry('PRD-001', '方案選擇'),
      { ...entry('PRD-002', '取消訂閱'), role: 'nobody' },
      { ...entry('AC-001', '選月繳'), title: 7 },
      { t: NOW, day: '2026-10-15', role: 'qa', id: 'TC-001' },
      entry('TC-002', '取消', 'qa'),
    ])
    await waiting($)
    // Finished at the same moment, the first written shows as the latest, as before the restart.
    expect(await todayLine($)).toBe('今天完成 2 項（昨天 0 項） · 最近完成：PRD-001 方案選擇（PM，剛剛）')
  })

  test('none kept, as by a crew before this one: none, as before', async ($, on) => {
    const w = world($, on)
    await restarted($, w, undefined)
    await waiting($)
    expect(await todayLine($)).toBe('今天完成 0 項（昨天 0 項）')
  })
})

describe('another copy’s record taken over', () => {
  test('brings what it finished each day over with it', async ($, on) => {
    const w = world($, on)
    const home = '/Users/tester'
    w.env.set('HOME', home)
    const repo = handedRepo(w)
    const other = { [STATE]: { prdPath: 'docs/PRD.md', flow: ACCEPTING_FLOW, questions: [], lead: 'person', activity: [entry('PRD-001', '方案選擇'), entry('TC-001', '選月繳', 'qa')] }, ...repo }
    w.disk.set(`${home}/.claude/plugins/store/crew_claude-mod-de1e98275fb5.json`, JSON.stringify(other))
    await start($)
    expect((await $.command.run(command('carry'))).text).toMatch(/把.*進度接過來了/)
    expect(await todayLine($)).toBe('今天完成 2 項（昨天 0 項） · 最近完成：PRD-001 方案選擇（PM，剛剛）')
  })
})

describe('a session that follows another on the repo (decision 4)', () => {
  test('reads what was finished back from crew’s record, and never writes the record over the leader’s', async ($, on) => {
    const w = world($, on)
    for (const [key, value] of Object.entries(handedRepo(w))) w.store.set(key, value)
    const leaders = { prdPath: 'docs/PRD.md', flow: ACCEPTING_FLOW, questions: [], lead: 'person', activity: [entry('PRD-001', '方案選擇'), entry('TC-001', '選月繳', 'qa')] }
    w.store.set(STATE, leaders)
    // Another session leads crew on this repo, renewing its record every half minute.
    const key = `helm:${ROOT}`
    const other = { v: 1, seat: 'other-seat', name: '桌面版（~/repo）', since: NOW, gen: 1, why: 'start' }
    w.store.set(key, { ...other, at: NOW })
    await start($)
    expect(await todayLine($)).toBe('今天完成 2 項（昨天 0 項） · 最近完成：PRD-001 方案選擇（PM，剛剛）')
    // The leader finishes one more and writes its record: this session's heartbeats leave it as the leader wrote it.
    const more = { ...leaders, activity: [...leaders.activity, entry('TC-002', '取消', 'qa', NOW + 60_000)] }
    for (let t = 0; t < 2 * HEARTBEAT_MS; t += 30_000) {
      if (t === 60_000) w.store.set(STATE, more)
      w.store.set(key, { ...other, at: w.clock.now() })
      await w.clock.advance(30_000)
    }
    expect((w.store.get(key) as { seat?: string }).seat).toBe('other-seat')
    expect(w.store.get(STATE)).toEqual(more)
  })
})

/** What the session before the restart left, after the brain called board_write itself. */
let brainKept: { state: unknown; board: string; today: string; lately: string } | undefined

describe('the brain’s own board_write, over a restart', () => {
  /** The brain's board_write: the main conversation's call carries no agent id. */
  const brainWrite = ($: Engine, ops: unknown[]) =>
    $.tool.call({ tool: 'mcp__crew__board_write', tool_use_id: `t-${Math.random()}`, ops } as never) as Promise<{ result: unknown }>
  const CASE = { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['s'], expected: 'e' }

  test('whatever it finished is counted, and kept with crew’s record', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    // Before the PM's turn ends, which keeps crew's record: what the brain finished is in it.
    await brainWrite($, [CASE])
    await done($, 'a-pm-1')
    const saved = (w.store.get(STATE) as { activity?: Entry[] }).activity ?? []
    const today = await todayLine($)
    expect(today).toContain(`今天完成 ${saved.length} 項`)
    brainKept = { state: w.store.get(STATE), board: w.disk.get(BOARD) ?? '', today, lately: await lately($) }
  })

  test('reads back after the restart: 今天完成, 每天完成 and 最近完成 as before it', async ($, on) => {
    const w = world($, on)
    expect(brainKept).toBeDefined()
    w.store.set(STATE, brainKept?.state)
    w.disk.set(BOARD, brainKept?.board ?? '')
    await start($)
    expect(await todayLine($)).toBe(brainKept?.today ?? '')
    expect(await lately($)).toBe(brainKept?.lately ?? '')
  })

  test('is refused for every op today: the brain finishes nothing on the board, so nothing of the brain’s is kept', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    const before = ((w.store.get(STATE) as { activity?: Entry[] }).activity ?? []).length
    for (const op of [CASE, { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: 'd', size: 'S' }, SPLIT[2]])
      expect(String((await brainWrite($, [op])).result)).toMatch(/^board_write 沒有生效，看板沒有任何變更：\n- brain 不能做 /)
    const after = (w.store.get(STATE) as { activity?: Entry[] }).activity ?? []
    expect(after.length).toBe(before)
    expect(after.some(a => a.role === 'brain')).toBe(false)
  })
})
