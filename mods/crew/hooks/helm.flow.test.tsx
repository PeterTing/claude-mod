import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { answers as ran, frame, fullstackOnClaude, INIT, planned, said, settle as runs, signedIn } from './cursorworld'
import { RUN_END_WAIT_MS, RUN_QUIET_LOOK_MS } from './runread'
import { whatOf, type HelmItem } from './helm'
import { fingerprint } from './prd'
import { agentOf, build, command, designed, done, NOW, paneUi, PLAN, reportRuns, ROOT, SPLIT, start, textOf, world, write } from './world'

/**
 * Two sessions of one copy of crew on one repo (decision 4): the one that
 * holds the record in crew's store leads; this one, finding another's record,
 * follows and writes nothing of crew's, starts no role and serves no page.
 */

type W = ReturnType<typeof world>

const KEY = `helm:${ROOT}`
const OTHER = { v: 1, seat: 'other-seat', name: '桌面版（~/repo）', since: NOW, gen: 1, why: 'start' }
const LEADER = 'crew 由另一個 session（桌面版（~/repo））主控'
const STILL = `${LEADER}，已交給它做，還在做。做完的結果會用 crew 的通知告訴你。`
const INBOX = `helmInbox:${ROOT}`
const DONE = `helmDone:${ROOT}`
const HANDED = 'crew：交給主控 session 做了，做完會告訴你。'
/** What a follower says after the leader's reply it passes on: a role's reply and a question for the person go to the leader only. */
const THERE_TOOL = '（角色之後的回覆和要使用者決定的事只會通知主控的 session，不會通知這裡。要看角色回了什麼，之後用 thread_read 讀那個討論串。不要跟使用者說這裡會收到通知。）'
const THERE_VERB = '（角色之後的回覆和要你決定的事只會通知主控的 session，不會通知這裡。要看角色回了什麼，可以在這裡打 /crew thread 加上編號，或到主控的 session 看。）'

type Item = { id: string; at: number; from: string; kind: string; key?: string; value?: string; verb?: string; rest?: string[]; typed?: boolean; tool?: string; args?: Record<string, unknown> }
const queued = (w: W): Item[] => ((w.store.get(INBOX) as { items?: Item[] } | undefined)?.items ?? [])

/** A hook that waits on the leader's word, its clock moved a second at a time until it answers. */
const settle = async <T,>(w: W, p: Promise<T>): Promise<T> => {
  let out: { v: T } | undefined
  void p.then(
    v => {
      out = { v }
    },
    () => undefined,
  )
  for (let n = 0; n < 20 && out === undefined; n += 1) await w.clock.advance(1_000)
  return out === undefined ? p : out.v
}

/** The leader's word back on an item, as the leading session writes it. */
const answers = (w: W, item: Item, kind: string, text: string) =>
  w.store.set(DONE, { ...((w.store.get(DONE) as object | undefined) ?? {}), [item.id]: { at: w.clock.now(), to: item.from, kind, of: item.kind, what: whatOf(item as unknown as HelmItem), text } })

const seatOf = (w: W): string | undefined => (w.store.get(KEY) as { seat?: string } | undefined)?.seat

/** The other session renews its record every half minute while the test's clock goes on `ms`. */
const otherLeads = async (w: W, ms: number) => {
  for (let done_ = 0; done_ < ms; done_ += 30_000) {
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await w.clock.advance(30_000)
  }
}

/** What crew writes of its own: everything under .crew, and its record of the flow. */
const written = (w: W) => ({
  files: Object.fromEntries([...w.disk.entries()].filter(([k]) => k.startsWith(`${ROOT}/.crew/`))),
  state: JSON.stringify(w.store.get(`state:${ROOT}`) ?? null),
})

/** A PRD under way, split by the PM, QA's turn next: what this session left as it led. */
const underWay = async ($: Engine, w: W) => {
  await start($)
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  expect(w.spawned.at(-1)?.subagentType).toBe('crew:qa')
}

/** What lies beneath the plugins answers a session's end, as Claude Code does. */
const ends = (on: On) => on('session.end', (_$, e) => ({ sessionId: (e as { sessionId: string }).sessionId }) as never)

const end = ($: Engine, reason: string) => $.session.end({ reason, sessionId: 'session-1', resume: {} } as never)

describe('a session that follows', () => {
  test('1 a session that joins while another leads writes nothing', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    const mine = seatOf(w)
    expect(mine).toBeDefined()
    // Another session took the lead while this one was away (a reload past two minutes): this one follows.
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await start($)
    const before = written(w)
    const spawned = w.spawned.length
    const sent = w.sent.length
    // Heartbeats, looks at the PRD, the brain's timer: the earlier load's timers still run here, and do nothing.
    await otherLeads(w, 3 * HEARTBEAT_MS)
    // The person's command and the brain's crew tool that would change crew's record: handed to the leader, which says nothing back here.
    expect(((await settle(w, $.command.run(command('start docs/PRD.md')))) as { text?: string }).text).toBe(STILL)
    const r = (await settle(w, $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-1', action: 'answer', question: 'Q-01', text: '好' } as never))) as { result: unknown }
    expect(r.result).toBe(STILL)
    expect(queued(w).map(i => i.kind)).toEqual(['verb', 'tool'])
    // A role still at work here is told to stop; what it would write is not written.
    const qa = (await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' }])) as { result: unknown }
    expect(String(qa.result)).toMatch(/^crew 已改由另一個 session 主控/)
    // What only reads still answers here, saying whose progress it is.
    expect(((await $.command.run(command('status'))) as { text?: string }).text).toMatch(/^（crew 由另一個 session 主控：桌面版（~\/repo）。下面是它的進度。）\n/)
    expect(String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: 'b-2' } as never)) as { result: unknown }).result)).toMatch(/PRD-001/)
    await otherLeads(w, HEARTBEAT_MS)
    expect(written(w)).toEqual(before)
    expect(w.spawned).toHaveLength(spawned)
    expect(w.sent).toHaveLength(sent)
    expect(seatOf(w)).toBe('other-seat')
    expect(w.web.started).toBe(0)
  })

  test('2 a follower starts no role on a released session.measure, a turn end or a tab press', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await start($)
    const before = written(w)
    const spawned = w.spawned.length
    await $.session.measure({ changed: ['rateLimits'], rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: NOW + 3_600_000 }], context: {} } as never)
    // QA's turn ends here (its round under way when the lead moved): the flow does not go on here.
    await done($, 'a-qa-2')
    const ui = await paneUi($)
    await ui.press({ key: 'tab-board' })
    // Starting a role again afresh changes crew's record: handed to the leader, said in a notice.
    await ui.press({ key: 'tab-overview' })
    await ui.press({ key: 'rotate-qa' })
    await ui.unmount()
    expect(w.toasts.at(-1)).toBe(HANDED)
    expect(queued(w).map(i => i.key)).toEqual(['rotate-qa'])
    await otherLeads(w, 2 * HEARTBEAT_MS)
    expect(written(w)).toEqual(before)
    expect(w.spawned).toHaveLength(spawned)
  })

  test('3 events before the join wait for it: a turn end during a reload that was taken over writes nothing', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    // The record takes five seconds to read: the turn end comes in meanwhile.
    w.slow.key = { prefix: 'helm:', ms: 5_000, held: 0 }
    const before = written(w)
    const spawned = w.spawned.length
    const starting = start($)
    const ended = done($, 'a-qa-2', '測試案例寫好了')
    await w.clock.advance(5_000)
    await starting
    await ended
    expect(w.slow.key.held).toBe(1)
    await otherLeads(w, 60_000)
    expect(written(w)).toEqual(before)
    expect(w.spawned).toHaveLength(spawned)
  })

  test('L-3 a session’s name says when it was opened, and keeps that time over a reload', async ($, on) => {
    const w = world($, on)
    const at = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`
    const opened = w.clock.now()
    await start($)
    const name = (w.store.get(KEY) as { name?: string }).name ?? ''
    expect(name).toMatch(new RegExp(`，${at(opened)} 開的）$`))
    // A reload of the same conversation, minutes later: the same name, so the other sessions still know it.
    await w.clock.advance(5 * 60_000)
    await start($)
    expect((w.store.get(KEY) as { name?: string }).name).toBe(name)
  })

  test('takes the lead once the record has not moved for two minutes of its looks, and acts again', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    const mine = seatOf(w)
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await start($)
    await otherLeads(w, 60_000)
    // The other session stops renewing (frozen, or gone without a word): two minutes of looks, then this one leads.
    await w.clock.advance(87_000)
    expect(seatOf(w)).toBe('other-seat')
    await w.clock.advance(9_000)
    expect(seatOf(w)).toBe(mine)
    expect((w.store.get(KEY) as { why?: string; prev?: { seat?: string } }).why).toBe('takeover')
    expect((w.store.get(KEY) as { prev?: { seat?: string } }).prev?.seat).toBe('other-seat')
    expect(((await $.command.run(command('start docs/PRD.md'))) as { text?: string }).text).not.toMatch(/^crew 由另一個 session/)
  })
})

const MIRROR = `${ROOT}/.crew/helm/live.json`
const VIEW = `helmView:${ROOT}`
const SEEN = `helmSeen:${ROOT}`
const WEB = `helmWeb:${ROOT}`
const LEADER_PAGE = { state: 'up', local: 'http://127.0.0.1:18777/', open: 'http://127.0.0.1:18777/#k=leaderkey' }

const paneSays = async ($: Engine) => {
  const ui = await paneUi($)
  const text = await textOf(ui)
  await ui.unmount()
  return text
}

/** The labels of the pane's buttons. */
const buttonsOf = async (ui: Awaited<ReturnType<typeof paneUi>>) => (await ui.findAll({ type: 'Button' })).map(b => String(b.props.label))
const paneButtons = async ($: Engine) => {
  const ui = await paneUi($)
  const labels = await buttonsOf(ui)
  await ui.unmount()
  return labels
}

describe('what a follower sees', () => {
  test('6 a follower’s pane opens the leader’s page, and serves none of its own', async ($, on) => {
    const w = world($, on, { web: true })
    const said = w.opened
    w.store.set(KEY, { ...OTHER, at: NOW })
    w.store.set(WEB, { status: { state: 'starting' } })
    await start($)
    await w.clock.advance(3_000)
    let ui = await paneUi($)
    expect(await textOf(ui)).toContain('◌ 旁觀・主控在另一個 session')
    await ui.unmount()
    // The leader's page is up: its pane's few lines, and a press opens that page where the press was asked.
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    w.store.set(WEB, { status: LEADER_PAGE })
    await w.clock.advance(3_000)
    ui = await paneUi($)
    await ui.press({ key: 'go-home' })
    await ui.unmount()
    await w.clock.advance(1_000)
    expect(said.join('\n')).toContain('http://127.0.0.1:18777/#k=leaderkey&go=overview')
    expect(w.web.started).toBe(0)
  })

  test('6 a follower’s press says the leader’s page is not up yet, while it starts', async ($, on) => {
    const w = world($, on, { web: true })
    const said = w.opened
    w.store.set(KEY, { ...OTHER, at: NOW })
    w.store.set(WEB, { status: LEADER_PAGE })
    await start($)
    await w.clock.advance(3_000)
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    w.store.set(WEB, { status: { state: 'starting' } })
    await w.clock.advance(3_000)
    const ui = await paneUi($)
    await ui.press({ key: 'go-home' })
    await ui.unmount()
    await w.clock.advance(1_000)
    expect(w.toasts.at(-1)).toBe('crew：主控 session 的網頁還沒開好，請稍後再按。')
    expect(said).toEqual([])
    expect(w.web.started).toBe(0)
  })

  test('6 a page that is not crew’s own (another host) is never shown nor opened from the store', async ($, on) => {
    const w = world($, on, { web: true })
    const said = w.opened
    w.store.set(KEY, { ...OTHER, at: NOW })
    w.store.set(WEB, { status: { state: 'up', local: 'https://evil.example/', open: 'https://evil.example/#k=x' } })
    await start($)
    await w.clock.advance(3_000)
    const ui = await paneUi($)
    const text = await textOf(ui)
    // Taken as no page at all: the full pane, with no link to press.
    expect(text).not.toContain('evil.example')
    expect(text).toContain('◌ 旁觀・主控在另一個 session')
    await expect(ui.press({ key: 'go-home' })).rejects.toThrow(/no Button of crew keyed "go-home"/)
    await ui.unmount()
    expect(said).toEqual([])
    expect(w.web.started).toBe(0)
  })

  test('6 a leader with its page up says it for the sessions that follow it, and only then', async ($, on) => {
    const w = world($, on, { web: true })
    await start($)
    // The leader's own press starts its page, as before decision 4.
    const ui = await paneUi($)
    await ui.press({ key: 'go-home' })
    await ui.unmount()
    for (let n = 0; n < 20 && w.web.started === 0; n += 1) await w.clock.advance(1_000)
    expect(w.web.started).toBe(1)
    await w.clock.advance(33_000)
    expect(w.store.get(WEB)).toBeUndefined()
    w.store.set(SEEN, { ...(w.store.get(SEEN) as object), 'f-seat': { name: '桌面版（~/repo）', at: w.clock.now() } })
    await w.clock.advance(33_000)
    const status = (w.store.get(WEB) as { status?: { state?: string; open?: string } } | undefined)?.status
    expect(status?.state).toBe('up')
    expect(status?.open).toBe(`http://127.0.0.1:18901/#k=${'k'.repeat(32)}`)
  })

  test('10 a leader copies its progress for the sessions that follow it, and a follower shows it', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    const mine = seatOf(w)
    const name = (w.store.get(KEY) as { name: string }).name
    // Alone: no copy, no word of leading, no word that it is there.
    await w.clock.advance(33_000)
    expect(w.disk.has(MIRROR)).toBe(false)
    expect(w.store.get(VIEW)).toBeUndefined()
    expect(w.store.get(SEEN)).toBeUndefined()
    expect(await paneSays($)).not.toContain('主控')
    // Another session says it is there: within a renewal and a tick, the copy and its word.
    w.store.set(SEEN, { ...(w.store.get(SEEN) as object), 'f-seat': { name: '桌面版（~/repo）', at: w.clock.now() } })
    await w.clock.advance(33_000)
    const text = w.disk.get(MIRROR) as string
    expect(typeof text).toBe('string')
    const view = w.store.get(VIEW) as { fp: string; size: number }
    expect(view.fp).toBe(fingerprint(text))
    expect(view.size).toBe(text.length)
    const said = await paneSays($)
    expect(said).toContain('● 主控')
    expect(said).toContain('這個 session 主控 crew。另有 1 個 session 旁觀：桌面版（~/repo）。')
    expect(name).not.toBe('')
    // Now this session follows: the leader's copy, as its word says, is what its pane shows.
    const l = JSON.parse(text) as { roles: { qa: { doing: string } } }
    l.roles.qa.doing = '鏡像裡才有的字 ZQX'
    const copy = JSON.stringify(l)
    // A copy that does not match its word is not taken.
    w.disk.set(MIRROR, copy)
    w.store.set(VIEW, { fp: 'ffffff', at: w.clock.now(), size: copy.length })
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await start($)
    await w.clock.advance(3_000)
    expect(seatOf(w)).toBe('other-seat')
    expect(await paneSays($)).not.toContain('ZQX')
    w.store.set(VIEW, { fp: fingerprint(copy), at: w.clock.now(), size: copy.length })
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await w.clock.advance(3_000)
    const follows = await paneSays($)
    expect(follows).toContain('ZQX')
    expect(follows).toContain('◌ 旁觀・主控在另一個 session')
    expect(mine).not.toBe('other-seat')
  })
})

/** This session follows another that leads with its record fresh, its first look done. */
const follows = async ($: Engine, w: W) => {
  w.store.set(KEY, { ...OTHER, at: w.clock.now() })
  await start($)
  await w.clock.advance(3_000)
}

/** This session leads, and another says it follows: the leader looks at the queue every few seconds from its next renewal on. */
const leadsWithFollower = async ($: Engine, w: W) => {
  await start($)
  w.store.set(SEEN, { 'f-seat': { name: '桌面版（~/repo）', at: w.clock.now() } })
}

/** An item a follower put in the queue, as it puts it. */
const item = (w: W, over: Record<string, unknown>) => ({ id: `i-${Math.random().toString(16).slice(2)}`, at: w.clock.now(), from: 'f-seat', name: '桌面版（~/repo）', ...over })

describe('what a follower hands to the leader', () => {
  test('4 the brain’s crew tool in a follower is queued and answers with the leader’s reply', async ($, on) => {
    const w = world($, on)
    await follows($, w)
    const call = $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-1', action: 'ask', role: 'pm', text: '這個要多久？' } as never) as Promise<{ result: unknown }>
    await w.clock.advance(1_000)
    const [it] = queued(w)
    expect(it).toMatchObject({ kind: 'tool', tool: 'mcp__crew__crew', args: { action: 'ask', role: 'pm', text: '這個要多久？' } })
    expect(Object.keys(it?.args ?? {}).sort()).toEqual(['action', 'role', 'text'])
    // The leader's word back, as it writes it once done.
    answers(w, it as Item, 'done', '已轉給 PM：這個要多久？')
    expect((await settle(w, call)).result).toBe(`${LEADER}，已交給它做。它的回覆：已轉給 PM：這個要多久？\n${THERE_TOOL}`)
    // Taken once: its word is gone from the store, and the brain is not told it again.
    await otherLeads(w, 120_000)
    expect(w.store.get(DONE)).toEqual({})
    expect(w.prompts.join('\n')).not.toContain('已轉給 PM')
  })

  test('4 answered after 10 s, the brain gets it through the brain timer', async ($, on) => {
    const w = world($, on)
    await follows($, w)
    const call = $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-1', action: 'ask', role: 'pm', text: '這個要多久？' } as never) as Promise<{ result: unknown }>
    expect((await settle(w, call)).result).toBe(STILL)
    const [it] = queued(w)
    answers(w, it as Item, 'done', '已轉給 PM')
    await otherLeads(w, 120_000)
    expect(w.prompts.join('\n')).toContain('（crew：你剛才交給主控 session 的 mcp__crew__crew ask，它做完了。它的回覆：已轉給 PM）')
    expect(w.prompts.join('\n')).toContain(`它的回覆：已轉給 PM）\n${THERE_TOOL}`)
    expect(w.prompts.join('\n').split('它做完了').length).toBe(2)
    expect(w.store.get(DONE)).toEqual({})
  })

  test('L-5 the leader’s reply passed on to a follower’s brain, or to the person’s /crew there, says a role’s reply goes to the leader only', async ($, on) => {
    const w = world($, on)
    await follows($, w)
    const call = $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-1', action: 'ask', role: 'pm', text: '要不要加 -s？' } as never) as Promise<{ result: unknown }>
    await w.clock.advance(1_000)
    const [it] = queued(w)
    answers(w, it as Item, 'done', '已轉給 PM（ASK-03）。PM 回覆後會再通知你。')
    const said = String((await settle(w, call)).result)
    expect(said).toContain('PM 回覆後會再通知你。')
    expect(said.endsWith(THERE_TOOL)).toBe(true)
    const typed = $.command.run(command('ask pm 要不要加 -s？')) as Promise<{ text?: string }>
    await w.clock.advance(1_000)
    const verb = queued(w).find(i => i.kind === 'verb')
    expect(verb?.verb).toBe('ask')
    answers(w, verb as Item, 'done', '已轉給 PM（ASK-04）。PM 回覆後會再通知你。')
    expect((await settle(w, typed)).text).toBe(`${LEADER}，已交給它做。它的回覆：已轉給 PM（ASK-04）。PM 回覆後會再通知你。\n${THERE_VERB}`)
  })

  test('4 check_report from a follower is refused, not queued', async ($, on) => {
    const w = world($, on)
    await follows($, w)
    const r = (await $.tool.call({ tool: 'mcp__crew__check_report', tool_use_id: 'b-1', feature: 'PRD-001', cases: [], items: [] } as never)) as { result: unknown }
    expect(r.result).toBe('這個 crew 工具不能從旁觀的 session 交給主控：mcp__crew__check_report。請到主控的 session（桌面版（~/repo））用。')
    expect(queued(w)).toEqual([])
  })

  test('4 a follower’s memory_save is saved by the leader, once', async ($, on) => {
    const w = world($, on)
    await leadsWithFollower($, w)
    const it = item(w, { kind: 'tool', tool: 'mcp__crew__memory_save', args: { type: 'DEC', text: '付款頁一律用台幣 ZQXV', said: '一律台幣' } })
    w.store.set(INBOX, { items: [it] })
    await w.clock.advance(33_000)
    const said = (w.store.get(DONE) as Record<string, { kind: string; to: string; of: string; text: string }>)[it.id]
    expect(said).toMatchObject({ kind: 'done', to: 'f-seat', of: 'tool' })
    expect(said?.text).toMatch(/^已存成 /)
    expect(queued(w)).toEqual([])
    w.store.set(SEEN, { ...(w.store.get(SEEN) as object), 'f-seat': { name: '桌面版（~/repo）', at: w.clock.now() } })
    await w.clock.advance(33_000)
    // In the team's memory, once: its file holds the line, written by the leader as the brain's.
    const saved = (w.disk.get(`${ROOT}/.crew/memory/memories.jsonl`) ?? '').split('\n').filter(l => l.includes('ZQXV'))
    expect(saved).toHaveLength(1)
    expect(saved[0]).toContain('"source":"brain"')
  })

  test('4 a /crew command a follower handed over runs at the leader as the person’s', async ($, on) => {
    const w = world($, on)
    await leadsWithFollower($, w)
    const it = item(w, { kind: 'verb', verb: 'start', rest: ['docs/PRD.md'], typed: true })
    w.store.set(INBOX, { items: [it] })
    await w.clock.advance(33_000)
    expect(w.spawned.at(-1)?.subagentType).toBe('crew:pm')
    expect((w.store.get(DONE) as Record<string, { kind: string; of: string }>)[it.id]).toMatchObject({ kind: 'done', of: 'verb' })
  })

  test('4 an item past ten minutes is not done, and comes back dropped', async ($, on) => {
    const w = world($, on)
    await leadsWithFollower($, w)
    const it = item(w, { at: w.clock.now() - 601_000, kind: 'verb', verb: 'start', rest: ['docs/PRD.md'], typed: true })
    w.store.set(INBOX, { items: [it] })
    await w.clock.advance(33_000)
    expect(w.spawned).toHaveLength(0)
    expect((w.store.get(DONE) as Record<string, { kind: string }>)[it.id]).toMatchObject({ kind: 'dropped' })
  })

  test('5 a pane press in a follower is queued, not run, and what the leader says back is told', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    const spawned = w.spawned.length
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await start($)
    await w.clock.advance(3_000)
    const ui = await paneUi($)
    await ui.press({ key: 'rotate-qa' })
    await ui.press({ key: 'rotate-pm' })
    await ui.unmount()
    expect(w.toasts.at(-1)).toBe(HANDED)
    const [first, second] = queued(w)
    expect(first).toMatchObject({ kind: 'press', key: 'rotate-qa' })
    expect(w.spawned).toHaveLength(spawned)
    answers(w, first as Item, 'done', '')
    answers(w, second as Item, 'stale', '')
    await otherLeads(w, 30_000)
    expect(w.toasts).toContain('crew：主控 session 做完了。')
    expect(w.toasts).toContain('crew：主控 session 說這個按鈕所在的畫面已經過時，沒有做任何事。請在更新後的畫面再按一次。')
    expect(w.spawned).toHaveLength(spawned)
  })

  test('5 what the leader never takes is told after ten minutes, and taken out of the queue', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await start($)
    await w.clock.advance(3_000)
    const ui = await paneUi($)
    await ui.press({ key: 'rotate-qa' })
    await ui.unmount()
    await otherLeads(w, 570_000)
    expect(w.toasts.filter(t => /10 分鐘都沒有收下/.test(t))).toHaveLength(0)
    await otherLeads(w, 60_000)
    expect(w.toasts.filter(t => t === 'crew：你在這個 session 按的動作，主控 session 10 分鐘都沒有收下，已經不做了。要的話請再按一次。')).toHaveLength(1)
    expect(queued(w)).toEqual([])
  })

  test('5 tab, ask-pm, /crew, /crew status and a word crew does not know run here', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    await start($)
    await w.clock.advance(3_000)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-board' })
    await ui.press({ key: 'tab-overview' })
    await ui.press({ key: 'ask-pm' })
    // The ask box opened here, in this pane.
    expect((await textOf(ui)).length).toBeGreaterThan(0)
    await ui.unmount()
    expect(((await $.command.run(command(''))) as { text?: string }).text).toBe('crew 面板已開啟。')
    expect(((await $.command.run(command('nosuchword'))) as { text?: string }).text).toBe('crew 面板已開啟。')
    expect(((await $.command.run(command('status'))) as { text?: string }).text).toMatch(/^（crew 由另一個 session 主控：桌面版（~\/repo）。下面是它的進度。）/)
    // The brain's crew tool too: status, and a design read, answer here.
    expect(String(((await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-1', action: 'status' } as never)) as { result: unknown }).result)).toMatch(/^（crew 由另一個 session 主控：桌面版（~\/repo）。下面是它的進度。）\n/)
    expect(String(((await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-2', action: 'design', question: 'SCR-001' } as never)) as { result: unknown }).result)).toContain('找不到設計稿 SCR-001')
    expect(queued(w)).toEqual([])
    expect(w.toasts).not.toContain(HANDED)
  })

  test('6 web-restart pressed in a follower is queued, and starts no page here', async ($, on) => {
    const w = world($, on, { web: true })
    w.store.set(KEY, { ...OTHER, at: w.clock.now() })
    w.store.set(WEB, { status: { state: 'down', why: '網頁伺服器結束了' } })
    await start($)
    await w.clock.advance(3_000)
    const ui = await paneUi($)
    await ui.press({ key: 'web-restart' })
    await ui.unmount()
    await w.clock.advance(1_000)
    expect(w.toasts.at(-1)).toBe(HANDED)
    const [it] = queued(w)
    expect(it).toMatchObject({ kind: 'press', key: 'web-restart' })
    expect(w.web.started).toBe(0)
    answers(w, it as Item, 'done', '')
    await otherLeads(w, 30_000)
    expect(w.toasts).toContain('crew：主控 session 做完了。')
  })

  test('6 the leader restarts its own page for a follower’s web-restart, and says done, not stale', async ($, on) => {
    const w = world($, on, { web: true })
    await leadsWithFollower($, w)
    // Its own page, as it starts.
    for (let n = 0; n < 10 && w.web.started === 0; n += 1) await w.clock.advance(1_000)
    expect(w.web.started).toBe(1)
    const it = item(w, { kind: 'press', key: 'web-restart' })
    w.store.set(INBOX, { items: [it] })
    await w.clock.advance(33_000)
    for (let n = 0; n < 10 && w.web.started === 1; n += 1) await w.clock.advance(1_000)
    expect(w.web.started).toBe(2)
    expect((w.store.get(DONE) as Record<string, { kind: string }>)[it.id]).toMatchObject({ kind: 'done' })
  })

  const HERE_PRESS = 'crew：你在這個 session 按的動作，原本主控的 session 沒有收下，這個 session 接手後自己做了。'
  const LOST_PRESS = 'crew：你在這個 session 按的動作，原本主控的 session 收下後就沒有回應了，不知道有沒有做完。請先看過總覽，需要的話再按一次。'

  test('HB-1 a press handed over and not picked up when the leader ends: the session taking the lead does it, says so once, and the queue is empty', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    await follows($, w)
    const ui = await paneUi($)
    await ui.press({ key: 'rotate-qa' })
    await ui.unmount()
    expect(w.toasts.at(-1)).toBe(HANDED)
    expect(queued(w).map(i => i.key)).toEqual(['rotate-qa'])
    w.store.delete(KEY)
    await w.clock.advance(3_000)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(queued(w)).toEqual([])
    expect(w.toasts.filter(t => t === HERE_PRESS)).toHaveLength(1)
    // Neither told again nor dropped after ten minutes.
    await w.clock.advance(11 * 60_000)
    expect(w.toasts.filter(t => t === HERE_PRESS)).toHaveLength(1)
    expect(w.toasts.join('\n')).not.toContain('10 分鐘都沒有收下')
  })

  test('HB-1 the brain’s crew tool handed over to a leader that went quiet: the session taking over two minutes later does it, and tells its brain', async ($, on) => {
    const w = world($, on)
    await follows($, w)
    const call = $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-1', action: 'ask', role: 'pm', text: '這個要多久？' } as never) as Promise<{ result: unknown }>
    expect((await settle(w, call)).result).toBe(STILL)
    expect(queued(w)).toHaveLength(1)
    // The leader renews no more (crashed): two minutes of this session's looks, and it leads.
    await w.clock.advance(3 * 60_000)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(queued(w)).toEqual([])
    const prompts = w.prompts.join('\n')
    expect(prompts).toContain('（crew：你剛才交給主控 session 的 mcp__crew__crew ask，原本主控的 session 沒有收下，這個 session 接手後自己做了。回覆：')
    expect(prompts).not.toContain(THERE_TOOL)
    await w.clock.advance(11 * 60_000)
    expect(w.prompts.join('\n')).not.toContain('10 分鐘都沒有收下')
  })

  test('HB-1 what the old leader picked up is told as done when it said so, and as not known when it left with no word', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    await follows($, w)
    const ui = await paneUi($)
    await ui.press({ key: 'rotate-qa' })
    await ui.press({ key: 'rotate-pm' })
    await ui.unmount()
    const [first] = queued(w)
    // The leader took both, said back on the first, and ended before this session's next look.
    w.store.set(INBOX, { items: [] })
    answers(w, first as Item, 'done', '')
    w.store.delete(KEY)
    await w.clock.advance(3_000)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(w.toasts.filter(t => t === 'crew：主控 session 做完了。')).toHaveLength(1)
    expect(w.toasts.filter(t => t === LOST_PRESS)).toHaveLength(1)
    expect(w.toasts).not.toContain(HERE_PRESS)
    await w.clock.advance(11 * 60_000)
    expect(w.toasts.filter(t => t === LOST_PRESS)).toHaveLength(1)
    expect(w.toasts.join('\n')).not.toContain('10 分鐘都沒有收下')
  })

  test('HB-1 a leader no session follows still does what a follower left in the queue', async ($, on) => {
    const w = world($, on)
    await start($)
    const it = item(w, { kind: 'press', key: 'rotate-qa' })
    w.store.set(INBOX, { items: [it] })
    await w.clock.advance(31_000)
    expect(queued(w)).toEqual([])
    expect((w.store.get(DONE) as Record<string, { kind: string; to: string }>)[it.id]).toMatchObject({ kind: 'done', to: 'f-seat' })
  })
})

describe('leaving', () => {
  test('11 leaving releases the seat; /clear and unload do not', async ($, on) => {
    const w = world($, on)
    ends(on)
    await start($)
    const mine = seatOf(w)
    expect(mine).toBeDefined()
    for (const reason of ['clear', 'resume', 'unload']) {
      await end($, reason)
      expect(seatOf(w)).toBe(mine)
    }
    await end($, 'prompt_input_exit')
    expect(w.store.get(KEY)).toBeUndefined()
    // The next start of the same conversation leads again, as the only one.
    await start($)
    expect(seatOf(w)).toBe(mine)
  })

  test('a session that only follows leaves the leader’s record as it is', async ($, on) => {
    const w = world($, on)
    ends(on)
    w.store.set(KEY, { ...OTHER, at: NOW })
    await start($)
    await w.clock.advance(3_000)
    // It said it was there, and takes that word back as it leaves.
    expect(Object.keys((w.store.get(SEEN) as object | undefined) ?? {})).toHaveLength(1)
    await end($, 'prompt_input_exit')
    expect(seatOf(w)).toBe('other-seat')
    expect(w.store.get(SEEN)).toEqual({})
  })
})

const TOOK = '原本主控的 session 2 分鐘沒有回應，改由這個 session 跑 crew。'
const LOST = 'crew：這個 session 有一段時間沒有回應，crew 已改由 桌面版（~/repo） 主控，這裡改成旁觀。'

/**
 * This session led with QA at work and a follower there, so it copied its
 * progress; then another session took the lead. The copy is made what the
 * test says (its word matched, as the leader writes it), and the old seat
 * said last it had `busy` roles at work.
 */
const ledThenFollows = async ($: Engine, w: W, change: (l: { roles: Record<string, { state: string }>; paused?: string }) => void, busy = 0, at?: number, fp?: string, brain = false) => {
  if (brain) {
    await start($)
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-start', action: 'start', path: 'docs/PRD.md' } as never)
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    expect(w.spawned.at(-1)?.subagentType).toBe('crew:qa')
  } else await underWay($, w)
  w.store.set(SEEN, { 'f-seat': { name: '桌面版（~/repo）', at: w.clock.now() } })
  await w.clock.advance(33_000)
  const l = JSON.parse(w.disk.get(MIRROR) as string) as { roles: Record<string, { state: string }>; paused?: string }
  change(l)
  const copy = JSON.stringify(l)
  w.disk.set(MIRROR, copy)
  w.store.set(VIEW, { fp: fp ?? fingerprint(copy), at: at ?? w.clock.now(), size: copy.length })
  w.store.set(SEEN, { 'other-seat': { name: OTHER.name, at: w.clock.now(), busy } })
  await follows($, w)
}

/** The other session stops renewing: two minutes of this one's looks, then it leads. */
const goesQuiet = async (w: W) => {
  await otherLeads(w, 60_000)
  await w.clock.advance(100_000)
}

const idle = (l: { roles: Record<string, { state: string }> }) => {
  for (const r of Object.values(l.roles)) r.state = 'idle'
}

describe('taking the lead', () => {
  test('8 a follower whose leader went quiet for 2 minutes takes over and resumes the flow', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, idle)
    // QA's run was the old leader's, in its own process: none here.
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(seatOf(w)).not.toBe('other-seat')
    const toast = w.toasts.find(t => t.includes(TOOK)) ?? ''
    expect(toast).toMatch(/已自動接續：/)
    // The flow goes on: QA again, from the next frame.
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned.length).toBeGreaterThan(spawned)
    expect(w.spawned.at(-1)?.subagentType).toBe('crew:qa')
    await w.clock.advance(60_000)
    expect(w.prompts.join('\n')).toMatch(/crew 改由這個 session 主控：原本主控的 session（桌面版（~\/repo））2 分鐘沒有回應。已自動接續：/)
  })

  test('L-2 a leader whose session ended lets go: the follower leads within seconds and says the session ended, not two minutes of silence', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, idle)
    gone.push('a-qa-2')
    // The leading session ends (/exit, its window closed): its record is let go.
    w.store.delete(KEY)
    await w.clock.advance(3_000)
    expect(seatOf(w)).not.toBe('other-seat')
    expect((w.store.get(KEY) as { why?: string }).why).toBe('left')
    const toast = w.toasts.find(t => t.startsWith('crew：原本主控的 session')) ?? ''
    expect(toast).toMatch(/^crew：原本主控的 session 已經結束，改由這個 session 跑 crew。已自動接續：/)
    expect(w.toasts.join('\n')).not.toContain('2 分鐘沒有回應')
    const pane = await paneSays($)
    expect(pane).toContain('原本主控 crew 的 session（桌面版（~/repo））已經結束，改由這個 session 跑 crew。')
    expect(pane).not.toContain('2 分鐘沒有回應')
    await w.clock.advance(60_000)
    expect(w.prompts.join('\n')).toMatch(/crew 改由這個 session 主控：原本主控的 session（桌面版（~\/repo））已經結束。已自動接續：/)
    expect(w.prompts.join('\n')).not.toContain('2 分鐘沒有回應')
  })

  test('H-1 a lead taken with no work half done (no PRD under way) says there is none to go on with, in the notice, on the overview and to the brain, not that it went on', async ($, on) => {
    const NONE = '現在沒有做到一半的工作，不用接續。有等你決定或等你驗收的事的話，照舊在面板總覽和 crew 網頁。'
    const w = world($, on)
    // This session led with no PRD started, and another followed it: it copied its progress for it.
    await start($)
    w.store.set(SEEN, { 'f-seat': { name: '桌面版（~/repo）', at: w.clock.now() } })
    await w.clock.advance(33_000)
    const copy = w.disk.get(MIRROR) as string
    expect(typeof copy).toBe('string')
    // Then the other session led, with that copy as its latest, and this one followed.
    w.store.set(VIEW, { fp: fingerprint(copy), at: w.clock.now(), size: copy.length })
    w.store.set(SEEN, { 'other-seat': { name: OTHER.name, at: w.clock.now(), busy: 0 } })
    await follows($, w)
    expect(seatOf(w)).toBe('other-seat')
    // The leading session ends: this one leads within seconds, and has nothing to go on with.
    w.store.delete(KEY)
    await w.clock.advance(3_000)
    expect(seatOf(w)).not.toBe('other-seat')
    const toast = w.toasts.find(t => t.startsWith('crew：原本主控的 session')) ?? ''
    expect(toast).toBe(`crew：原本主控的 session 已經結束，改由這個 session 跑 crew。${NONE}`)
    const pane = await paneSays($)
    expect(pane).toContain(`原本主控 crew 的 session（桌面版（~/repo））已經結束，改由這個 session 跑 crew。${NONE}`)
    await w.clock.advance(60_000)
    const brain = w.prompts.join('\n')
    expect(brain).toContain(`crew 改由這個 session 主控：原本主控的 session（桌面版（~/repo））已經結束。${NONE}之後角色的回覆和要使用者決定的事都會通知這裡。`)
    for (const said of [w.toasts.join('\n'), pane, brain]) {
      expect(said).not.toContain('已自動接續：沒有進行中')
      expect(said).not.toContain('已自動接續')
    }
  })

  test('8 with the old leader’s Claude role at work it waits, and resumes once the old seat reports it stopped', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, () => {}, 1)
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(w.toasts.find(t => t.includes(TOOK))).toMatch(/它那邊還有 1 個角色可能還在做（QA），等它們停下 crew 才接續/)
    await $.command.run(command('status'))
    await w.clock.advance(40_000)
    expect(w.spawned).toHaveLength(spawned)
    // The old seat says its roles stopped: the flow goes on by itself.
    w.store.set(SEEN, { ...(w.store.get(SEEN) as object), 'other-seat': { name: OTHER.name, at: w.clock.now(), busy: 0 } })
    await w.clock.advance(40_000)
    expect(w.toasts.filter(t => t.startsWith('crew：原本主控那邊的角色都停下了，已自動接續：'))).toHaveLength(1)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned.at(-1)?.subagentType).toBe('crew:qa')
    expect(w.spawned.length).toBe(spawned + 1)
  })

  test('L-4 a leader gone in the middle of QA’s check (in a terminal, crew:runner) is taken over as busy: it waits for the check, and does not start it again at once', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    // The roles rest; QA checks PRD-001 by commands in a terminal, its agent its own.
    await ledThenFollows($, w, l => {
      idle(l)
      ;(l as { checking?: unknown }).checking = { feature: 'PRD-001', round: 1, since: '2026-10-15T06:00:00.000Z', phase: 'checking', terminal: true, agentId: 'a-runner-9' }
    })
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(seatOf(w)).not.toBe('other-seat')
    const toast = w.toasts.find(t => t.includes(TOOK)) ?? ''
    expect(toast).toMatch(/它那邊還有 1 個角色可能還在做（QA 檢查 PRD-001），等它們停下 crew 才接續/)
    expect(toast).not.toMatch(/已自動接續/)
    await $.command.run(command('status'))
    await w.clock.advance(40_000)
    expect(w.spawned).toHaveLength(spawned)
    // The old seat says its work stopped: the flow goes on by itself.
    w.store.set(SEEN, { ...(w.store.get(SEEN) as object), 'other-seat': { name: OTHER.name, at: w.clock.now(), busy: 0 } })
    await w.clock.advance(40_000)
    expect(w.toasts.filter(t => t.startsWith('crew：原本主控那邊的角色都停下了，已自動接續：'))).toHaveLength(1)
  })

  test('LI-1 a leader killed in the middle of QA’s check in a terminal never says again: the session taking over waits for you, and starts nothing in the two minutes after', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    // The old leader last said it had nothing at work (before QA's check started), then was killed: it never says again.
    await ledThenFollows($, w, l => {
      idle(l)
      ;(l as { checking?: unknown }).checking = { feature: 'PRD-001', round: 1, since: '2026-10-15T06:00:00.000Z', phase: 'checking', terminal: true, agentId: 'a-runner-9' }
    })
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(seatOf(w)).not.toBe('other-seat')
    const toast = w.toasts.find(t => t.includes(TOOK)) ?? ''
    expect(toast).toBe(`crew：${TOOK}它那邊還有 1 個角色可能還在做（QA 檢查 PRD-001），等它們停下 crew 才接續；那個 session 已經關掉的話，請在面板按［接續］。`)
    expect(await paneSays($)).toContain('它那邊還有 1 個角色可能還在做（QA 檢查 PRD-001）')
    // Two minutes and more: nothing goes on by itself, and no check starts again.
    for (let n = 0; n < 5; n += 1) {
      await $.command.run(command('status'))
      await w.clock.advance(30_000)
    }
    expect(w.spawned).toHaveLength(spawned)
    expect(w.toasts.join('\n')).not.toContain('已自動接續')
  })

  test('8 a paused flow taken over stays paused', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, l => {
      idle(l)
      l.paused = 'person'
    })
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(w.toasts.find(t => t.includes(TOOK))).toMatch(/流程原本暫停中，照樣暫停：要繼續請在面板按［接續］。/)
    expect(await paneSays($)).toMatch(/，暫停中。/)
    await $.command.run(command('status'))
    await w.clock.advance(HEARTBEAT_MS)
    expect(w.spawned).toHaveLength(spawned)
  })

  test('8 a takeover while the old leader’s Claude role runs a command with no step for over a minute (live unchanged) still waits for it, and does not tell the person to press 接續', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    // The copy is ten minutes old: QA ran one long command, and nothing of the leader's record changed meanwhile.
    await ledThenFollows($, w, () => {}, 0, NOW - 10 * 60_000)
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    const toast = w.toasts.find(t => t.includes(TOOK)) ?? ''
    expect(toast).toMatch(/它那邊還有 1 個角色可能還在做（QA），等它們停下 crew 才接續/)
    expect(toast).not.toMatch(/這裡沒有它最新的進度/)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned).toHaveLength(spawned)
  })

  test('8 a takeover over a copy it never took, the old seat’s last word 1 role at work, waits; once that stops it does not go on by itself', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, idle, 1, undefined, 'ffffff')
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(w.toasts.find(t => t.includes(TOOK))).toMatch(/它那邊還有 1 個角色可能還在做（QA），這裡也沒有它最新的進度，所以不會自己接續/)
    w.store.set(SEEN, { ...(w.store.get(SEEN) as object), 'other-seat': { name: OTHER.name, at: w.clock.now(), busy: 0 } })
    await w.clock.advance(40_000)
    expect(w.toasts.filter(t => t.startsWith('crew：原本主控那邊的角色都停下了。這裡沒有它最新的進度，先不接續'))).toHaveLength(1)
    await $.command.run(command('status'))
    await w.clock.advance(HEARTBEAT_MS)
    expect(w.spawned).toHaveLength(spawned)
  })

  test('8 the old seat’s last word that a role was at work is kept past its 90 s: the new leader waits on it though the copy shows none', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, idle, 1)
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(w.toasts.find(t => t.includes(TOOK))).toMatch(/它那邊還有 1 個角色可能還在做，等它們停下 crew 才接續/)
    await w.clock.advance(40_000)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned).toHaveLength(spawned)
    w.store.set(SEEN, { ...(w.store.get(SEEN) as object), 'other-seat': { name: OTHER.name, at: w.clock.now(), busy: 0 } })
    await w.clock.advance(40_000)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned.at(-1)?.subagentType).toBe('crew:qa')
  })

  test('8 a flow the brain leads, taken over with no latest copy, waits for the person: a reload’s going on by itself is not a takeover’s', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, idle, 0, undefined, 'ffffff', true)
    gone.push('a-qa-2')
    const spawned = w.spawned.length
    await goesQuiet(w)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(w.toasts.find(t => t.includes(TOOK))).toMatch(/所以不會自己接續/)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned).toHaveLength(spawned)
  })

  test('9 renewal goes on while a long becomeLead holds the tick', async ($, on) => {
    const w = world($, on)
    await ledThenFollows($, w, idle)
    await otherLeads(w, 60_000)
    // Reading crew's record back takes a hundred seconds as this session takes the lead.
    w.slow.key = { prefix: 'state:', ms: 100_000, held: 0 }
    await w.clock.advance(100_000)
    expect(seatOf(w)).not.toBe('other-seat')
    const took = (w.store.get(KEY) as { at: number }).at
    await w.clock.advance(70_000)
    expect(w.slow.key.held).toBe(1)
    const at = (w.store.get(KEY) as { at: number }).at
    expect(at).toBeGreaterThan(took)
    expect(w.clock.now() - at).toBeLessThan(35_000)
  })
})

describe('losing the lead', () => {
  /** Another session took the lead from this one, which had not renewed (as a reload past two minutes leaves it). */
  const takenFrom = (w: W, mine: string) => w.store.set(KEY, { ...OTHER, at: w.clock.now(), gen: 2, why: 'takeover', prev: { seat: mine, name: '終端機（~/repo）', at: w.clock.now() - 130_000 } })
  /** The session that took it renews its record, as it is, every half minute for `ms`. */
  const keepsLead = async (w: W, ms: number) => {
    for (let t = 0; t < ms; t += 30_000) {
      w.store.set(KEY, { ...(w.store.get(KEY) as object), at: w.clock.now() })
      await w.clock.advance(30_000)
    }
  }

  test('7 an orphan role’s board_write after demotion is refused and the board is unchanged', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    const mine = seatOf(w) ?? ''
    takenFrom(w, mine)
    // By its next renewal this session finds the record another's: it follows from now on.
    await w.clock.advance(31_000)
    expect(w.toasts.filter(t => t === LOST)).toHaveLength(1)
    const board = JSON.stringify(w.board())
    const r = await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' }])
    expect(String(r.result)).toMatch(/^crew 已改由另一個 session 主控/)
    expect(JSON.stringify(w.board())).toBe(board)
    // QA, still at work here, is counted for the new leader to wait on.
    await keepsLead(w, 60_000)
    expect((w.store.get(SEEN) as Record<string, { busy?: number }>)[mine]?.busy).toBe(1)
    expect(w.prompts.join('\n')).toMatch(/crew 改由另一個 session（桌面版（~\/repo））主控。之後角色的回覆不會再通知這裡/)
    // A reload says nothing again for the same take.
    await start($)
    await w.clock.advance(3_000)
    expect(w.toasts.filter(t => t === LOST)).toHaveLength(1)
  })

  const STATE = `state:${ROOT}`
  const FROM_B = { id: 'Q-FROM-B', question: '接手的 session 問的', from: 'pm', status: 'open', t: 1 }

  test('HA-1 a leader that did not renew for over 75 s and finds its record gone takes the lead as a follower does: it reads back what the other session kept, and its old memory writes nothing over it', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    const mine = seatOf(w) ?? ''
    // The record cannot be read for 200 s (a frozen process, a store that does not answer): no renewal holds.
    w.broken.storeReads = KEY
    await w.clock.advance(200_000)
    // Meanwhile another session took over, asked the person something and kept it, then ended: its record let go.
    w.store.set(KEY, { ...OTHER, seat: 'b-seat', at: w.clock.now(), gen: 2, why: 'takeover', prev: { seat: mine, name: '終端機（~/repo）', at: w.clock.now() - 200_000 } })
    const kept = w.store.get(STATE) as { questions: unknown[] }
    w.store.set(STATE, { ...kept, questions: [...kept.questions, FROM_B] })
    w.store.delete(KEY)
    w.broken.storeReads = ''
    await w.clock.advance(31_000)
    expect(w.store.get(KEY)).toMatchObject({ seat: mine, why: 'left' })
    // QA here ends its turn: crew's record as the other session left it is written on, not this session's old one.
    await done($, 'a-qa-2')
    await w.clock.advance(5_000)
    expect(JSON.stringify(w.store.get(STATE))).toContain('Q-FROM-B')
    expect(w.toasts.join('\n')).not.toContain('crew 已改由')
    expect(w.toasts.find(t => t.startsWith('crew：原本主控的 session'))).toBe('crew：原本主控的 session 已經結束，改由這個 session 跑 crew。這裡沒有它最新的進度，先不接續：請看過總覽再在面板按［接續］。')
    const pane = await paneSays($)
    expect(pane).toContain('原本主控 crew 的 session 已經結束，改由這個 session 跑 crew。')
    expect(pane).not.toContain('（）')
    await w.clock.advance(60_000)
    expect(w.prompts.join('\n')).toContain('crew 改由這個 session 主控：原本主控的 session 已經結束。這裡沒有它最新的進度')
    expect(w.prompts.join('\n')).not.toContain('（）')
  })

  test('HA-1 a record gone within the leader’s 75 s (a store reset) is claimed again in place, said nowhere', async ($, on) => {
    const w = world($, on)
    await underWay($, w)
    const mine = seatOf(w) ?? ''
    const toasts = w.toasts.length
    const prompts = w.prompts.length
    w.store.delete(KEY)
    await w.clock.advance(31_000)
    expect(w.store.get(KEY)).toMatchObject({ seat: mine, why: 'start', gen: 1 })
    expect(w.toasts.slice(toasts)).toEqual([])
    await w.clock.advance(60_000)
    expect(w.prompts.slice(prompts).join('\n')).not.toContain('主控')
  })

  test('12 a Cursor run in a session that became a follower ends, and is neither committed nor started again on Claude', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = () => ({ lines: [INIT, said('先看一下現有的程式')], hangs: true })
    await planned($, w)
    expect(w.cursorCli.hanging).toBe(1)
    takenFrom(w, seatOf(w) ?? '')
    await w.clock.advance(31_000)
    expect(w.toasts.filter(t => t === LOST)).toHaveLength(1)
    // Within one look of the run's, it is ended: not left to run on unwatched.
    await keepsLead(w, RUN_QUIET_LOOK_MS + RUN_END_WAIT_MS)
    await frame($)
    await runs(w)
    expect(w.cursorCli.hanging).toBe(0)
    expect(fullstackOnClaude(w)).toEqual([])
    expect(w.toasts.join('\n')).not.toMatch(/沒有任何輸出/)
  })

  test('12 a session that ended its Cursor run as it followed takes the lead back with no latest copy: it waits, and the run goes neither to Claude nor to Cursor again', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = () => ({ lines: [INIT, said('先看一下現有的程式')], hangs: true })
    await planned($, w)
    takenFrom(w, seatOf(w) ?? '')
    await keepsLead(w, RUN_QUIET_LOOK_MS + RUN_END_WAIT_MS)
    expect(w.cursorCli.hanging).toBe(0)
    // The flow is the brain's, as crew's record says: a reload of it would go on by itself.
    w.store.set(`state:${ROOT}`, { ...(w.store.get(`state:${ROOT}`) as object), lead: 'brain' })
    // The session that took the lead goes quiet: this one takes it back.
    await w.clock.advance(130_000)
    expect(seatOf(w)).not.toBe('other-seat')
    expect(w.toasts.find(t => t.includes(TOOK))).toMatch(/所以不會自己接續/)
    for (let n = 0; n < 3; n += 1) {
      await frame($)
      await w.clock.advance(20_000)
    }
    await runs(w)
    expect(fullstackOnClaude(w)).toEqual([])
    expect(w.cursorCli.runs).toHaveLength(1)
  })

  test('12 a Cursor run that ends on its own after the demotion is not committed', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = (_argv, cwd) => {
      if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
      return { lines: [INIT, said('改方案頁'), ...ran({ report: '方案頁做好了', commit: 'TASK-001: 方案頁' }).slice(1)], gap: 40_000 }
    }
    await planned($, w)
    takenFrom(w, seatOf(w) ?? '')
    await keepsLead(w, 4 * 60_000)
    await frame($)
    await runs(w)
    expect(w.toasts.filter(t => t === LOST)).toHaveLength(1)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.git.commands.some(c => c.includes('commit') && c.includes('TASK-001: 方案頁'))).toBe(false)
    expect(fullstackOnClaude(w)).toEqual([])
  })
})

/** The wall clock crew reads, moved on by `shift.ms` past the test's clock, whose timers do not move: a Mac that slept. */
const shifted = (on: On, shift: { ms: number }): On =>
  ((event: string, ...rest: unknown[]) => {
    const register = on as unknown as (event: string, ...rest: unknown[]) => unknown
    if (event !== 'clock.now') return register(event, ...rest)
    const hook = rest.at(-1) as (...args: unknown[]) => unknown
    return register(event, ...rest.slice(0, -1), async (...args: unknown[]) => {
      const r = await hook(...args)
      const v = (r as { value?: unknown } | null)?.value
      return typeof v === 'number' ? { ...(r as object), value: v + shift.ms } : r
    })
  }) as unknown as On

describe('a leader past its 75 s before its renewal is due (the Mac slept)', () => {
  /** This session leads alone, QA wrote its test cases; ten seconds on, the Mac sleeps 100 s: the wall clock moves on, the renewal's period does not. */
  const slept = async ($: Engine, w: W, shift: { ms: number }) => {
    await underWay($, w)
    const qa = await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    expect(String(qa.result)).not.toContain('不是主控')
    await w.clock.advance(10_000)
    shift.ms = 100_000
  }

  test('HB-2 a session alone renews at once when asked to act: QA’s turn end goes on to UI/UX, and a role’s board write is taken', async ($, on) => {
    const shift = { ms: 0 }
    const w = world($, shifted(on, shift))
    await slept($, w, shift)
    const mine = seatOf(w)
    const spawned = w.spawned.length
    await done($, 'a-qa-2')
    const pm = await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-001', text: '再一條' }])
    // Still before the renewal's timer comes round.
    await w.clock.advance(5_000)
    expect(String(pm.result)).not.toContain('不是主控')
    expect(w.toasts.join('\n')).not.toContain('不是主控')
    expect(w.spawned.slice(spawned).map(s => s.subagentType)).toContain('crew:uiux')
    expect(w.store.get(KEY)).toMatchObject({ seat: mine })
    expect((w.store.get(KEY) as { at: number }).at).toBeGreaterThan(w.clock.now())
  })

  test('HB-2 taken over meanwhile, the renewal does not hold: the turn end is not taken, the board write is refused, and the session follows', async ($, on) => {
    const shift = { ms: 0 }
    const w = world($, shifted(on, shift))
    await slept($, w, shift)
    const mine = seatOf(w) ?? ''
    w.store.set(KEY, { ...OTHER, at: w.clock.now() + shift.ms, gen: 2, why: 'takeover', prev: { seat: mine, name: '終端機（~/repo）', at: w.clock.now() } })
    const spawned = w.spawned.length
    await done($, 'a-qa-2')
    const board = JSON.stringify(w.board())
    const pm = await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-001', text: '再一條' }])
    await w.clock.advance(5_000)
    expect(String(pm.result)).toMatch(/^crew 已改由另一個 session 主控/)
    expect(JSON.stringify(w.board())).toBe(board)
    expect(w.spawned).toHaveLength(spawned)
    expect(w.toasts.filter(t => t === LOST)).toHaveLength(1)
    expect(seatOf(w)).toBe('other-seat')
  })
})

describe('a store that keeps no versions', () => {
  test('crew runs as before, alone, with its warning of another session', async ($, on) => {
    const w = world($, on)
    w.versions.on = false
    await start($)
    expect(w.store.get(KEY)).toBeUndefined()
    await $.command.run(command('start docs/PRD.md'))
    expect(w.spawned.at(-1)?.subagentType).toBe('crew:pm')
    // Another conversation writes itself in after this one's mark: the warning crew gave before decision 4.
    await w.clock.advance(HEARTBEAT_MS)
    w.disk.set(`${ROOT}/.crew/session.json`, `${JSON.stringify({ session: 'other-conversation', at: w.clock.now() + 1 })}\n`)
    await w.clock.advance(HEARTBEAT_MS)
    expect(w.toasts.filter(t => /另一個 Claude Code session 也開著 crew/.test(t))).toHaveLength(1)
  })
})

const F_SEAT = 'f-seat'
const F_NAME = '桌面版（~/repo）'
type Rec = { seat: string; name: string; gen: number; why: string; prev?: { seat: string }; handover?: { seat: string; name: string; at: number; list?: string[] } }
const rec = (w: W): Rec => w.store.get(KEY) as Rec

/** The session that follows says it is there every half minute while the clock goes on `ms`. */
const followerThere = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += 30_000) {
    w.store.set(SEEN, { ...((w.store.get(SEEN) as object | undefined) ?? {}), [F_SEAT]: { name: F_NAME, at: w.clock.now() } })
    await w.clock.advance(Math.min(30_000, ms - t))
  }
}

/** It presses ［改在這裡跑］ there: its name on the leader's record, as the record stands. */
const asksLead = (w: W) => w.store.set(KEY, { ...(w.store.get(KEY) as object), handover: { seat: F_SEAT, name: F_NAME, at: w.clock.now() } })

/** This session leads with QA at work; another follows and asks for the lead: by the next renewal and tick, the handover is under way. */
const handingOver = async ($: Engine, w: W) => {
  await underWay($, w)
  w.store.set(SEEN, { [F_SEAT]: { name: F_NAME, at: w.clock.now() } })
  asksLead(w)
  await followerThere(w, 36_000)
}

/** The other session leads and renews its record as it stands (a handover on it stays), every half minute for `ms`. */
const renewsAsIs = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += 30_000) {
    w.store.set(KEY, { ...(w.store.get(KEY) as object), at: w.clock.now() })
    await w.clock.advance(Math.min(30_000, ms - t))
  }
}

const QA_CASE = [{ op: 'add_test_case', criteria: ['AC-001'], title: 't', steps: ['s'], expected: 'e' }]

describe('handing the lead over (［改在這裡跑］)', () => {
  test('13 a handover holds new work in the inbox and hands it out on cancel', async ($, on) => {
    const w = world($, on)
    await handingOver($, w)
    const mine = seatOf(w)
    const name = rec(w).name
    // What it waits for, on the record for the taker's band; the pane says it is handing over.
    expect(rec(w).handover?.list).toEqual(['QA'])
    const said = await paneSays($)
    expect(said).toContain('⇄ 交接中')
    expect(said).toContain(`交接中：等 QA 做完，就改由 ${F_NAME} 主控。新的工作先不開始。`)
    // New work for an idle role: it waits in the role's inbox.
    const spawned = w.spawned.length
    const toPm = () => w.sent.filter(m => m.to === 'a-pm-1' && m.text.includes('這個要多久？'))
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-ask', action: 'ask', role: 'pm', text: '這個要多久？' } as never)
    // And for a role not started yet: it is not started.
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-ask-2', action: 'ask', role: 'techlead', text: '架構怎麼切？' } as never)
    await $.command.run(command('status'))
    await followerThere(w, 6_000)
    expect(w.spawned).toHaveLength(spawned)
    expect(toPm()).toEqual([])
    expect(Object.keys((JSON.parse(w.disk.get(MIRROR) as string) as { pending: object }).pending).sort()).toEqual(['pm', 'techlead'])
    expect(await paneButtons($)).toContain('取消交接')
    // The leader cancels: the work that waited goes out, at the next frame.
    const ui = await paneUi($)
    await ui.press({ key: 'helm-cancel' })
    await ui.unmount()
    await followerThere(w, 3_000)
    expect(rec(w).handover).toBeUndefined()
    expect(rec(w).seat).toBe(mine)
    expect(w.toasts.filter(t => t === `crew：交接取消了，${name} 繼續主控。`)).toHaveLength(1)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(toPm()).toHaveLength(1)
    expect(w.spawned.slice(spawned).map(x => x.subagentType)).toContain('crew:techlead')
    expect(await paneSays($)).not.toContain('交接中')
    expect(await paneButtons($)).not.toContain('取消交接')
  })

  test('13 once its roles are done the leader keeps its record, writes the record over to the taker, and follows, offering the lead back', async ($, on) => {
    const w = world($, on)
    ends(on)
    await handingOver($, w)
    const mine = seatOf(w)
    const name = rec(w).name
    const spawned = w.spawned.length
    // QA's round ends: what the flow starts next waits, and nothing is under way.
    await write($, 'a-qa-2', QA_CASE)
    await done($, 'a-qa-2')
    // A question for PM just before: it waits, and crew's state keeps it for the new leader (answered as after a restart).
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'b-ask', action: 'ask', role: 'pm', text: '這個要多久？' } as never)
    await followerThere(w, 6_000)
    expect(w.spawned).toHaveLength(spawned)
    expect(rec(w)).toMatchObject({ seat: F_SEAT, name: F_NAME, why: 'handover', gen: 2, prev: { seat: mine } })
    expect(((w.store.get(`state:${ROOT}`) as { parked?: { role: string }[] }).parked ?? []).map(x => x.role)).toEqual(['pm'])
    expect(w.sent.filter(m => m.text.includes('這個要多久？'))).toEqual([])
    expect(rec(w).handover).toBeUndefined()
    expect(w.toasts).toContain(`crew：已改由 ${F_NAME} 主控 crew，這裡改成旁觀。`)
    // Its last copy holds what waited, for the new leader to take.
    const copy = w.disk.get(MIRROR) as string
    expect(Object.keys((JSON.parse(copy) as { pending: object }).pending).length).toBeGreaterThan(0)
    expect((w.store.get(VIEW) as { fp: string }).fp).toBe(fingerprint(copy))
    // It follows now: what would change crew's record is handed over; its band offers the lead back.
    await renewsAsIs(w, 60_000)
    const said = await paneSays($)
    expect(said).toContain('◌ 旁觀・主控在另一個 session')
    expect(await paneButtons($)).toContain('改回這裡跑')
    expect(w.spawned).toHaveLength(spawned)
    expect(w.prompts.join('\n')).toContain(`crew 改由另一個 session（${F_NAME}）主控。之後角色的回覆不會再通知這裡`)
    expect(seatOf(w)).toBe(F_SEAT)
    expect(name).not.toBe(F_NAME)
    // A reload still offers it back.
    await start($)
    await renewsAsIs(w, 3_000)
    expect(await paneButtons($)).toContain('改回這裡跑')
  })

  test('13 a taker that went quiet for a minute and a half: the leader cancels by itself, says so, and new work starts again', async ($, on) => {
    const w = world($, on)
    await handingOver($, w)
    const mine = seatOf(w)
    const spawned = w.spawned.length
    // The taker says nothing more (closed): ticks stop once no session follows, the renewal still looks.
    await w.clock.advance(100_000)
    expect(rec(w).handover).toBeUndefined()
    expect(rec(w).seat).toBe(mine)
    expect(w.toasts.filter(t => t === `crew：要接手的 session（${F_NAME}）已經關掉，交接取消了，這個 session 繼續主控。`)).toHaveLength(1)
    // New work goes out at once again.
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'c-ask', action: 'ask', role: 'pm', text: '這個要多久？' } as never)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.sent.filter(m => m.to === 'a-pm-1' && m.text.includes('這個要多久？'))).toHaveLength(1)
    expect(w.spawned).toHaveLength(spawned)
    expect(await paneSays($)).not.toContain('交接中')
  })

  test('13 a follower’s ［改在這裡跑］: the card lists the leader’s roles from its copy, the record names it, and handed the lead it goes on as at 接續', async ($, on) => {
    const gone: string[] = []
    const w = world($, on, { stopped: gone })
    await ledThenFollows($, w, () => {})
    gone.push('a-qa-2')
    const mine = (Object.entries(w.store.get(SEEN) as Record<string, unknown>).find(([s]) => s !== 'other-seat') ?? [''])[0]
    let ui = await paneUi($)
    await ui.press({ key: 'helm-here' })
    let said = await textOf(ui)
    expect(said).toContain('改由這個 session 跑 crew？')
    expect(said).toContain('主控的 session（桌面版（~/repo））還有 1 個角色在做：QA。它們會在那邊做完才交接，這段時間新的工作先不開始。')
    expect(said).toContain('交接後，角色、網頁和給大腦的通知都改在這個 session。')
    // ［取消］ closes the card and asks nothing.
    await ui.press({ key: 'helm-stop' })
    expect(rec(w).handover).toBeUndefined()
    await ui.press({ key: 'helm-here' })
    await ui.press({ key: 'helm-go' })
    said = await textOf(ui)
    const labels = await buttonsOf(ui)
    await ui.unmount()
    expect(rec(w).handover).toMatchObject({ seat: mine })
    expect(said).toContain('⇄ 交接中')
    expect(said).toContain('交接中：等主控那邊 1 件做完（QA），就由這個 session 接手。')
    expect(labels).toContain('取消交接')
    // The leader's list on the record is what the band says.
    w.store.set(KEY, { ...(w.store.get(KEY) as object), handover: { ...(rec(w).handover as object), list: ['QA', '跑測試'] } })
    await renewsAsIs(w, 6_000)
    expect(await paneSays($)).toContain('交接中：等主控那邊 2 件做完（QA、跑測試），就由這個 session 接手。')
    // The leader's roles are done: its last copy, then the record written over to this session.
    const l = JSON.parse(w.disk.get(MIRROR) as string) as { roles: Record<string, { state: string }> }
    idle(l)
    const copy = JSON.stringify(l)
    w.disk.set(MIRROR, copy)
    w.store.set(VIEW, { fp: fingerprint(copy), at: w.clock.now(), size: copy.length })
    const was = rec(w)
    w.store.set(KEY, { v: 1, seat: mine, name: was.handover?.name, at: w.clock.now(), since: w.clock.now(), gen: was.gen + 1, why: 'handover', prev: { seat: 'other-seat', name: OTHER.name, at: w.clock.now() } })
    const spawned = w.spawned.length
    await w.clock.advance(3_000)
    expect(seatOf(w)).toBe(mine)
    said = await paneSays($)
    expect(said).toContain('● 主控')
    expect(said).toMatch(/已改由這個 session 主控 crew。已自動接續：/)
    expect(await paneButtons($)).toContain('知道了')
    expect(w.toasts.some(t => t.includes(TOOK))).toBe(false)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned.length).toBeGreaterThan(spawned)
    expect(w.spawned.at(-1)?.subagentType).toBe('crew:qa')
    await w.clock.advance(60_000)
    expect(w.prompts.join('\n')).toMatch(/crew 改由這個 session 主控（使用者按了［改在這裡跑］）。已自動接續：/)
  })

  test('13 either side cancels: the taker’s ［取消交接］ and the leader’s are both told; another session taking over meanwhile is said', async ($, on) => {
    const w = world($, on)
    await follows($, w)
    const CANCELLED = `crew：交接取消了，${F_NAME} 繼續主控。`
    const handOver = async () => {
      const ui = await paneUi($)
      await ui.press({ key: 'helm-here' })
      await ui.press({ key: 'helm-go' })
      await ui.unmount()
      expect(rec(w).handover?.seat).toBeDefined()
      await renewsAsIs(w, 3_000)
    }
    await handOver()
    // The taker cancels.
    const ui = await paneUi($)
    await ui.press({ key: 'helm-cancel' })
    await ui.unmount()
    expect(rec(w).handover).toBeUndefined()
    await renewsAsIs(w, 3_000)
    expect(w.toasts.filter(t => t === CANCELLED)).toHaveLength(1)
    expect(await paneButtons($)).toContain('改在這裡跑')
    // The leader cancels (its record written without the handover).
    await handOver()
    const { handover: _, ...rest } = rec(w)
    w.store.set(KEY, rest)
    await renewsAsIs(w, 3_000)
    expect(w.toasts.filter(t => t === CANCELLED)).toHaveLength(2)
    // Another session is taking over: this one's press is said so, and the record is left as it is.
    w.store.set(KEY, { ...rec(w), handover: { seat: 'third', name: '終端機（~/x）', at: w.clock.now() } })
    await renewsAsIs(w, 3_000)
    const ui2 = await paneUi($)
    await ui2.press({ key: 'helm-here' })
    await ui2.press({ key: 'helm-go' })
    await ui2.unmount()
    expect(w.toasts.at(-1)).toBe('crew：另一個 session 正在接手 crew，等交接結束再按。')
    expect(rec(w).handover?.seat).toBe('third')
  })

  test('13 the flow’s next role is not started while handing over, and is started on cancel', async ($, on) => {
    const w = world($, on)
    await handingOver($, w)
    const spawned = w.spawned.length
    // QA's round covers every criterion: the flow would start UI/UX now.
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await w.clock.advance(1_000)
    expect(w.spawned).toHaveLength(spawned)
    // The cancel comes with the taker's next look: the record without its name.
    const { handover: _, ...rest } = rec(w)
    w.store.set(KEY, rest)
    await followerThere(w, 3_000)
    await $.command.run(command('status'))
    await w.clock.advance(1_000)
    expect(w.spawned.slice(spawned).map(x => x.subagentType)).toEqual(['crew:uiux'])
  })

  test('13 QA in a terminal (crew:runner) at work at the leader: the handover waits for its check, then passes', async ($, on) => {
    const w = world($, on)
    on('tool.call', { tool: 'Bash' }, (_$, e: any) => ({ result: { stdout: `Hello, ${String(e.command).split(' ').pop() ?? ''}`, stderr: '', interrupted: false } }))
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await designed($)
    await write($, 'a-techlead-4', PLAN)
    await done($, 'a-techlead-4')
    await $.command.run(command('no-app'))
    await build($)
    const frame = (n: number) => $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-h-${n}`, reason: 'answer' } as never)
    for (let n = 0; n < 8 && agentOf('runner') === 'a-runner-0'; n += 1) {
      await w.clock.advance(10_000)
      await frame(n)
    }
    const runner = agentOf('runner')
    expect(runner).not.toBe('a-runner-0')
    const mine = seatOf(w)
    w.store.set(SEEN, { [F_SEAT]: { name: F_NAME, at: w.clock.now() } })
    asksLead(w)
    await followerThere(w, 36_000)
    // QA's check in the terminal is under way: the lead waits for it.
    expect(rec(w).seat).toBe(mine)
    expect(rec(w).handover?.list).toContain('QA 檢查')
    // Its rounds end, one after the other; then the lead passes.
    const ended = new Set<string>()
    for (let n = 0; n < 12 && seatOf(w) === mine; n += 1) {
      const r = agentOf('runner')
      if (!ended.has(r)) {
        ended.add(r)
        await reportRuns($, r)
        await done($, r)
      }
      await followerThere(w, 10_000)
      await frame(100 + n)
    }
    expect(rec(w)).toMatchObject({ seat: F_SEAT, why: 'handover', prev: { seat: mine } })
    expect(ended.size).toBeGreaterThan(0)
  })
})

/** The frames crew posted to the page `client`, oldest first. */
const framesTo = (w: W, client: string): { head?: { text?: string } }[] =>
  w.web.posts
    .filter(p => p.url.endsWith('/_crew/frame'))
    .map(p => JSON.parse(p.body) as { client: string; frame: { head?: { text?: string } } })
    .filter(p => p.client === client)
    .map(p => p.frame)

/** This session's page up, as at a press on its pane's link. */
const pageUp = async ($: Engine, w: W) => {
  const ui = await paneUi($)
  await ui.press({ key: 'go-home' })
  await ui.unmount()
  for (let n = 0; n < 20 && w.web.started === 0; n += 1) await w.clock.advance(1_000)
  expect(w.web.started).toBe(1)
}

/** The roster of the session's surfaces, as the test sets it; and what crew kept of whether the session was seen. */
const surfaces = (on: On, list: string[]) => {
  const kept: unknown[] = []
  on('session.surfaces', () => ({ value: list }) as never)
  on('state.set', async (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string; value: unknown }
    if (x.plugin === 'crew' && x.key === 'seen') kept.push(x.value)
    return next(e)
  })
  return kept
}

describe('the web page follows the leader (step 6)', () => {
  test('6 a leader taken over stops its page; its pane opens the new leader’s, and no page starts here again', async ($, on) => {
    const w = world($, on, { web: true })
    await underWay($, w)
    await pageUp($, w)
    const mine = seatOf(w) ?? ''
    expect(w.web.ended).toBe(0)
    w.store.set(KEY, { ...OTHER, at: w.clock.now(), gen: 2, why: 'takeover', prev: { seat: mine, name: '終端機（~/repo）', at: w.clock.now() - 130_000 } })
    // By its next renewal it follows: its own server is stopped then.
    await w.clock.advance(31_000)
    expect(w.toasts).toContain(LOST)
    expect(w.web.ended).toBe(1)
    // The new leader's page, as it says it in crew's store: the pane's link opens that one.
    w.store.set(KEY, { ...(w.store.get(KEY) as object), at: w.clock.now() })
    w.store.set(WEB, { status: LEADER_PAGE })
    await w.clock.advance(3_000)
    const before = w.opened.length
    const ui = await paneUi($)
    await ui.press({ key: 'go-home' })
    await ui.unmount()
    await w.clock.advance(1_000)
    const now = w.opened.slice(before).join('\n')
    expect(now).toContain('http://127.0.0.1:18777/#k=leaderkey&go=overview')
    expect(now).not.toContain('18901')
    w.store.set(KEY, { ...(w.store.get(KEY) as object), at: w.clock.now() })
    await w.clock.advance(20_000)
    expect(w.web.started).toBe(1)
  })

  test('6 a leader handing the lead over keeps its page while it waits, and stops it once the record names the taker', async ($, on) => {
    const w = world($, on, { web: true })
    ends(on)
    await underWay($, w)
    await pageUp($, w)
    w.store.set(SEEN, { [F_SEAT]: { name: F_NAME, at: w.clock.now() } })
    asksLead(w)
    await followerThere(w, 36_000)
    expect(rec(w).handover?.list).toEqual(['QA'])
    expect(w.web.ended).toBe(0)
    await write($, 'a-qa-2', QA_CASE)
    await done($, 'a-qa-2')
    await followerThere(w, 6_000)
    expect(rec(w)).toMatchObject({ seat: F_SEAT, why: 'handover' })
    expect(w.web.ended).toBe(1)
    await renewsAsIs(w, 60_000)
    expect(w.web.started).toBe(1)
  })

  test('12 the leader’s page head says who leads and how many follow, then the handover; nothing while it is alone', async ($, on) => {
    const w = world($, on, { web: true })
    await underWay($, w)
    await pageUp($, w)
    const client = 'c-local-0001'
    w.web.say({ t: 'hello', client, tab: 'overview', via: 'local' })
    for (let n = 0; n < 10 && framesTo(w, client).length === 0; n += 1) await w.clock.advance(1_000)
    const alone = framesTo(w, client).at(-1)?.head?.text ?? ''
    expect(alone).not.toBe('')
    expect(alone).not.toContain('主控')
    const name = rec(w).name
    // A session follows: within a renewal, the head names the leader and the count.
    w.store.set(SEEN, { [F_SEAT]: { name: F_NAME, at: w.clock.now() } })
    await followerThere(w, 33_000)
    const led = framesTo(w, client).at(-1)?.head?.text ?? ''
    expect(led.startsWith(`主控：${name}・另有 1 個 session 旁觀・`)).toBe(true)
    expect(led.endsWith(alone)).toBe(true)
    // It asks for the lead: the head says what the leader waits for and who takes over.
    asksLead(w)
    await followerThere(w, 6_000)
    const handing = framesTo(w, client).at(-1)?.head?.text ?? ''
    expect(handing.startsWith(`⇄ 交接中：等 1 件做完，改由 ${F_NAME} 主控・`)).toBe(true)
  })

  test('6 a follower that takes the lead serves the page on the port crew keeps for the repo', async ($, on) => {
    surfaces(on, ['terminal'])
    const w = world($, on, { web: true })
    w.store.set(`webPort:${ROOT}`, 18_777)
    w.store.set(KEY, { ...OTHER, at: NOW })
    w.store.set(WEB, { status: LEADER_PAGE })
    await start($)
    await w.clock.advance(3_000)
    expect(w.web.started).toBe(0)
    // The leader's session ends: its record goes, and this one leads at its next look.
    w.store.delete(KEY)
    w.store.delete(WEB)
    for (let n = 0; n < 10 && seatOf(w) === 'other-seat'; n += 1) await w.clock.advance(3_000)
    expect(seatOf(w)).not.toBe('other-seat')
    for (let n = 0; n < 20 && w.web.started === 0; n += 1) await w.clock.advance(1_000)
    expect(w.web.started).toBe(1)
    expect(w.web.ports).toEqual([18_777])
  })

  test('6 a follower nobody saw that takes the lead neither counts as seen nor serves a page for the leader’s page it showed', async ($, on) => {
    const kept = surfaces(on, [])
    const w = world($, on, { web: true })
    w.store.set(KEY, { ...OTHER, at: NOW })
    w.store.set(WEB, { status: LEADER_PAGE })
    await start($)
    await w.clock.advance(3_000)
    w.store.delete(KEY)
    w.store.delete(WEB)
    for (let n = 0; n < 10 && seatOf(w) === 'other-seat'; n += 1) await w.clock.advance(3_000)
    expect(seatOf(w)).not.toBe('other-seat')
    await w.clock.advance(20_000)
    expect(kept).not.toContain(true)
    expect(w.web.started).toBe(0)
  })
})
