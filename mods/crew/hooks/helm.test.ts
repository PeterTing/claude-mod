import { describe, expect, test } from 'claude-code/testing'

import { afterLead, agoWords, answersOf, askHandover, claim, decide, doneKey, dropHandover, enqueue, handMove, helmKey, helmLocal, inboxKey, itemsOf, observe, passLead, readHelm, recordOf, released, renew, rolesAtWork, rolesBusy, seatLabel, workAt, SEEN_STALE_MS, serveInbox, takeInbox, TAKEOVER_MS, TICK_MS, verbLocal } from './helm'
import type { HelmActs, HelmItem, HelmObs, HelmRead, HelmRecord, HelmWas } from './helm'
import { FENCE_MS, helm, joinedAs, mayAct } from './helmflag'

/**
 * Which session leads crew on a repo (decision 4), the parts that need no
 * session: two seats on one versioned store, played here as Claude Code's
 * store answers (a version beside each value, a write only at the version
 * asked for), and a clock the test sets.
 */

const KEY = helmKey('/repo')
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0)

/** One store two seats share: every answer comes a moment later, so two calls at once interleave as two sessions' do. */
const shared = () => {
  const values = new Map<string, unknown>()
  const versions = new Map<string, number>()
  let next = 5_000
  const later = async () => {
    await Promise.resolve()
    await Promise.resolve()
  }
  return {
    values,
    get: async (k: string, o?: { isVersioned?: boolean }) => {
      await later()
      return o?.isVersioned === true ? { value: values.get(k), version: versions.get(k) ?? 0 } : values.get(k)
    },
    set: async (k: string, v: unknown, o?: { ifVersion?: number }) => {
      await later()
      const was = versions.get(k) ?? 0
      if (o?.ifVersion !== undefined && o.ifVersion !== was) return { isSet: false, version: was }
      next += 11
      values.set(k, JSON.parse(JSON.stringify(v)))
      versions.set(k, next)
      return { isSet: true, version: next }
    },
    delete: async (k: string, o?: { ifVersion?: number }) => {
      await later()
      const was = versions.get(k) ?? 0
      if (o?.ifVersion !== undefined && o.ifVersion !== was) return { isDeleted: false, version: was }
      values.delete(k)
      versions.delete(k)
      return { isDeleted: true, version: 0 }
    },
  }
}

const clockAt = (t: { now: number }) => ({
  now: async () => t.now,
  after: () => ({ cancel: () => {} }),
  every: () => ({ cancel: () => {} }),
})

/** A session's `$` as helm.ts uses it: the shared store and the test's clock. */
const seat = (store: ReturnType<typeof shared>, t: { now: number }) => ({ store, clock: clockAt(t), ui: { log: () => {} } })

const record = (seat_: string, at: number): HelmRecord => ({ v: 1, seat: seat_, name: `session ${seat_}`, at, since: at, gen: 1, why: 'start' })

/** A follower's looks every three seconds from `from` to `to`: the move at each, until it is not `follow`. */
const looks = (read_: HelmRead, from: number, to: number, obs?: HelmObs): { move: string; at: number; obs: HelmObs } => {
  let o = obs
  for (let now = from; now <= to; now += TICK_MS) {
    o = observe(o, read_, now)
    const move = decide('B', read_, o, now)
    if (move !== 'follow') return { move, at: now, obs: o }
  }
  return { move: 'follow', at: to, obs: o as HelmObs }
}

describe('who leads', () => {
  test('1 two seats claiming at once: exactly one leads', async () => {
    const was = { ...helm }
    const store = shared()
    const t = { now: T0 }
    const [a, b] = await Promise.all([claim(seat(store, t), KEY, 'A', 'a'), claim(seat(store, t), KEY, 'B', 'b')])
    expect([a.mode, b.mode].sort()).toEqual(['follow', 'lead'])
    const held = recordOf(store.values.get(KEY))
    // The one that leads is the one the record names, and the other read that same record.
    expect(held?.seat).toBe(a.mode === 'lead' ? 'A' : 'B')
    expect((a.mode === 'lead' ? b : a).read.value?.seat).toBe(held?.seat)
    Object.assign(helm, was)
  })

  test('2 a follower takes over only after 2 minutes of its own unbroken looks', async () => {
    const store = shared()
    // The leader's last renewal long ago: the record's own time does not count, only this follower's looks.
    await store.set(KEY, record('A', T0 - 10 * 60_000))
    const read_ = await readHelm({ store }, KEY)
    const r = looks(read_, T0, T0 + 10 * 60_000)
    expect(r.move).toBe('take')
    expect(r.at - T0).toBe(TAKEOVER_MS)
    // One look short of it is still a follower's.
    const short = looks(read_, T0, T0 + TAKEOVER_MS - 1)
    expect(short.move).toBe('follow')
  })

  test('2b a record that changes between looks starts the count again', async () => {
    const store = shared()
    await store.set(KEY, record('A', T0))
    const first = await readHelm({ store }, KEY)
    const r = looks(first, T0, T0 + 60_000)
    expect(r.move).toBe('follow')
    // Renewed: a new version.
    await store.set(KEY, record('A', T0 + 60_000))
    const renewed = await readHelm({ store }, KEY)
    const after = looks(renewed, T0 + 60_000 + TICK_MS, T0 + 10 * 60_000, r.obs)
    expect(after.at - (T0 + 60_000 + TICK_MS)).toBe(TAKEOVER_MS)
  })

  test('3 a gap of more than 45 s in the follower’s own looks starts the count again', async () => {
    const store = shared()
    await store.set(KEY, record('A', T0))
    const read_ = await readHelm({ store }, KEY)
    const before = looks(read_, T0, T0 + 60_000)
    expect(before.move).toBe('follow')
    // The machine slept 46 seconds: the next look starts the count, and waits two minutes more of looks.
    const woke = T0 + 60_000 + 46_000
    const after = looks(read_, woke, T0 + 10 * 60_000, before.obs)
    expect(after.move).toBe('take')
    expect(after.at - woke).toBe(TAKEOVER_MS)
    // A gap of 45 seconds exactly is still one watch: two minutes from the first look.
    const kept = looks(read_, T0 + 60_000 + 45_000, T0 + 10 * 60_000, before.obs)
    expect(kept.at - T0).toBe(TAKEOVER_MS)
  })

  test('4 joining over another seat’s stale record follows first and takes over only after 2 minutes of looks', async () => {
    const store = shared()
    const t = { now: T0 }
    // A crash left a record an hour old.
    await store.set(KEY, record('A', T0 - 3_600_000))
    const joined = await claim(seat(store, t), KEY, 'B', 'b')
    expect(joined.mode).toBe('follow')
    expect(recordOf(store.values.get(KEY))?.seat).toBe('A')
    const r = looks(joined.read, T0, T0 + 10 * 60_000)
    expect(r.move).toBe('take')
    expect(r.at - T0).toBe(TAKEOVER_MS)
    // The leader gone (the record deleted): the next look claims it at once.
    await store.delete(KEY)
    const gone = await readHelm({ store }, KEY)
    expect(decide('B', gone, observe(undefined, gone, T0), T0)).toBe('claim')
  })

  test('5 a leader that has not renewed for 75 s may not act, and gives up when the seat is another’s', async () => {
    const was = { ...helm }
    const t = { now: T0 }
    const $ = { clock: clockAt(t) }
    try {
      joinedAs('lead')
      helm.renewedAt = T0
      t.now = T0 + FENCE_MS - 1
      expect(await mayAct($)).toBe(true)
      t.now = T0 + FENCE_MS
      expect(await mayAct($)).toBe(false)
      // A clock set back is no renewal either.
      t.now = T0 - 1
      expect(await mayAct($)).toBe(false)
      // A follower never acts; one alone (no versions) always does.
      joinedAs('follow')
      t.now = T0
      expect(await mayAct($)).toBe(false)
      joinedAs('solo')
      expect(await mayAct($)).toBe(true)
      // The renewal finds another seat's record: lost, and the fence is not moved on.
      const store = shared()
      await store.set(KEY, record('B', T0))
      helm.renewedAt = T0 - FENCE_MS
      expect(await renew(seat(store, t), KEY, 'A')).toBe('lost')
      expect(helm.renewedAt).toBe(T0 - FENCE_MS)
      expect(helm.leader).toBe('session B')
      // Its own record renews, and moves the fence on.
      await store.set(KEY, record('A', T0 - 40_000))
      t.now = T0 + 5_000
      expect(await renew(seat(store, t), KEY, 'A')).toBe('held')
      expect(helm.renewedAt).toBe(T0 + 5_000)
      expect(recordOf(store.values.get(KEY))?.at).toBe(T0 + 5_000)
    } finally {
      Object.assign(helm, was)
    }
  })

  test('6 the same seat after a reload or /clear leads on, renewing before anything else', async () => {
    const was = { ...helm }
    const store = shared()
    const t = { now: T0 + 100_000 }
    try {
      // Its own record, last renewed 100 seconds ago (a reload that took a while, under two minutes).
      await store.set(KEY, { ...record('A', T0), gen: 3, why: 'takeover' })
      const before = (await readHelm({ store }, KEY)).version
      const c = await claim(seat(store, t), KEY, 'A', 'a again')
      expect(c.mode).toBe('lead')
      const held = recordOf(store.values.get(KEY))
      expect(held).toMatchObject({ seat: 'A', at: T0 + 100_000, since: T0, gen: 3, why: 'takeover', name: 'a again' })
      expect(c.read.version).not.toBe(before)
      expect(helm.renewedAt).toBe(T0 + 100_000)
    } finally {
      Object.assign(helm, was)
    }
  })
  const was_ = (over: Partial<HelmWas>): HelmWas => ({ list: [], busy: 0, seen: true, fresh: true, ...over })

  test('7 afterLead: paused stays paused; a stale view does not resume; a takeover with roles at work waits; a handover or a leader that left resumes', () => {
    expect(afterLead(was_({ paused: 'offer' }), 'takeover')).toEqual({ kind: 'paused' })
    expect(afterLead(was_({ paused: 'user', list: ['QA'] }), 'takeover')).toEqual({ kind: 'paused' })
    expect(afterLead(was_({ fresh: false }), 'takeover')).toEqual({ kind: 'stale' })
    // A flow held as the copy said, the copy not the latest: not for sure, so the person looks first.
    expect(afterLead(was_({ fresh: false, paused: 'offer' }), 'left')).toEqual({ kind: 'stale' })
    expect(afterLead(was_({ list: ['QA', '全端 1 TASK-001'] }), 'takeover')).toEqual({ kind: 'wait', n: 2, list: ['QA', '全端 1 TASK-001'] })
    expect(afterLead(was_({ busy: 1 }), 'takeover')).toEqual({ kind: 'wait', n: 1, list: [] })
    // The old leader handed over or left: its roles are not running on.
    expect(afterLead(was_({ list: ['QA'], busy: 1 }), 'handover')).toEqual({ kind: 'resume' })
    expect(afterLead(was_({ list: ['QA'] }), 'left')).toEqual({ kind: 'resume' })
    expect(afterLead(was_({}), 'takeover')).toEqual({ kind: 'resume' })
  })

  test('7 a view whose live has not changed for minutes is still current: a leader that left or handed over after idling resumes', () => {
    // Nothing in afterLead's word is a time: the copy is the latest by its fingerprint and no over, however long ago it was written.
    expect(afterLead(was_({}), 'left')).toEqual({ kind: 'resume' })
    expect(afterLead(was_({}), 'handover')).toEqual({ kind: 'resume' })
    expect(released({ seat: 'A', at: T0, seen: true, fresh: true }, { at: T0 + 30 * 60_000, busy: 0 }, 'offer')).toBe('resume')
  })

  test('7 a takeover over a stale view with busy > 0 in the old seat’s last helmSeen waits first, and does not resume when the roles stop', () => {
    expect(afterLead(was_({ fresh: false, busy: 2 }), 'takeover')).toEqual({ kind: 'wait', n: 2, list: [], stale: true })
    expect(afterLead(was_({ fresh: false, list: ['QA'] }), 'takeover')).toEqual({ kind: 'wait', n: 1, list: ['QA'], stale: true })
    const w = { seat: 'A', at: T0, seen: true, fresh: false }
    // Still at work, or its word from before the take: wait.
    expect(released(w, { at: T0 + 30_000, busy: 1 }, 'offer')).toBe('wait')
    expect(released(w, { at: T0 - 1, busy: 0 }, 'offer')).toBe('wait')
    // Stopped, or gone as it ended: the person looks first.
    expect(released(w, { at: T0 + 30_000, busy: 0 }, 'offer')).toBe('stale')
    expect(released(w, undefined, 'offer')).toBe('stale')
  })

  test('7 released: the latest copy goes on only while the flow is held for 接續; the person who went on or held it meanwhile is left alone', () => {
    const w = { seat: 'A', at: T0, seen: true, fresh: true }
    expect(released(w, { at: T0 + 30_000 }, 'offer')).toBe('resume')
    expect(released(w, undefined, 'offer')).toBe('resume')
    expect(released(w, { at: T0 + 30_000, busy: 0 }, 'user')).toBe('gone')
    expect(released(w, { at: T0 + 30_000, busy: 0 }, undefined)).toBe('gone')
    // A seat that was never among the sessions is not taken as gone for not being there.
    expect(released({ ...w, seen: false }, undefined, 'offer')).toBe('wait')
  })

  test('7 rolesAtWork names the roles at work, a full-stack slot by its number, with its task, and their agents', () => {
    const l = {
      roles: { qa: { state: 'working', agentId: 'a-qa-1' }, pm: { state: 'idle', agentId: 'a-pm-1' }, techlead: { state: 'working', item: 'TASK-003' } },
      slots: { 'fullstack-2': { state: 'working', agentId: 'a-fs-2', item: 'TASK-001' }, 'fullstack-1': { state: 'done' } },
    }
    expect(rolesAtWork(l)).toEqual({ list: ['QA', 'Tech lead TASK-003', '全端 2 TASK-001'], ids: ['a-qa-1', 'a-fs-2'] })
    expect(rolesAtWork(undefined)).toEqual({ list: [], ids: [] })
    expect(rolesAtWork({ roles: { qa: null } })).toEqual({ list: [], ids: [] })
  })
})

describe('what a follower does itself', () => {
  test('10 helmLocal: view-, close-design, reset, ask-pm, detail-, recall, go-home, tab- are local; reset-confirm, ask-pm-text, approve-, web-restart are not', () => {
    for (const key of ['view-SCR-001', 'close-design', 'reset', 'ask-pm', 'detail-R-1', 'recall', 'go-home', 'tab-board', 'helm-here']) expect(helmLocal(key)).toBe(true)
    expect(helmLocal('recall', 'login')).toBe(true)
    expect(helmLocal('reset-confirm')).toBe(false)
    expect(helmLocal('ask-pm-text', '問題')).toBe(false)
    expect(helmLocal('approve-SCR-001')).toBe(false)
    expect(helmLocal('web-restart')).toBe(false)
  })

  test('11 seatLabel and agoWords say 桌面版（worktree x）, 終端機（~/p）, 12 秒, 3 分鐘', () => {
    expect(seatLabel(['desktop'], '/Users/u/p/.claude/worktrees/x', '/Users/u')).toBe('桌面版（worktree x）')
    expect(seatLabel(['terminal'], '/Users/u/p', '/Users/u')).toBe('終端機（~/p）')
    expect(seatLabel([], '/srv/p', '')).toBe('session（/srv/p）')
    expect(agoWords(12_000)).toBe('12 秒')
    expect(agoWords(180_000)).toBe('3 分鐘')
  })

  test('L-3 seatLabel says when the session was opened, so two in one folder read apart', () => {
    expect(seatLabel(['terminal'], '/Users/u/p', '/Users/u', '23:32')).toBe('終端機（~/p，23:32 開的）')
    expect(seatLabel(['terminal'], '/Users/u/p', '/Users/u', '23:35')).not.toBe(seatLabel(['terminal'], '/Users/u/p', '/Users/u', '23:32'))
    expect(seatLabel(['desktop'], '/Users/u/p/.claude/worktrees/x', '/Users/u', '09:05')).toBe('桌面版（worktree x，09:05 開的）')
  })

  test('L-4 the work a takeover waits on counts QA’s check beside the roles: its feature, and its agent once started', () => {
    const roles = { pm: { state: 'idle' }, fullstack: { state: 'working', agentId: 'a-fs-1', item: 'TASK-003' } }
    expect(workAt({ roles, checking: { feature: 'PRD-002', round: 1, phase: 'checking', terminal: true, agentId: 'a-run-1' } })).toEqual({ list: ['全端 TASK-003', 'QA 檢查 PRD-002'], ids: ['a-fs-1', 'a-run-1'] })
    expect(workAt({ roles: { pm: { state: 'idle' } }, checking: { feature: 'PRD-002', round: 1, phase: 'starting' } })).toEqual({ list: ['QA 檢查 PRD-002'], ids: [] })
    expect(workAt({ roles })).toEqual(rolesAtWork({ roles }))
    // The handover's lists stay the roles alone: what else is under way there it asks the leader itself.
    expect(rolesAtWork({ roles: { pm: { state: 'idle' } }, checking: { feature: 'PRD-002', agentId: 'a-run-1' } })).toEqual({ list: [], ids: [] })
  })

  test('12 a store that answers with no version is not one crew can tell sessions apart on', async () => {
    let err: unknown
    try {
      await readHelm({ store: { get: async () => ({ value: undefined, version: null }) } }, KEY)
    } catch (e) {
      err = e
    }
    expect(String(err)).toContain('no version')
    // A record of another shape is none.
    expect(recordOf({ v: 2, seat: 'A', at: 1 })).toBeUndefined()
    expect(recordOf({ v: 1, seat: '', at: 1 })).toBeUndefined()
  })
})

describe('what a follower hands over', () => {
  const ROOT_ = '/repo'
  const head = (id: string, from: string, at: number) => ({ id, at, from, name: `session ${from}` })
  /** The leader's doings, each written down: a press on an old drawing (`old-`) is not done. */
  const doing = (did: string[]): HelmActs =>
    ({
      press: async (k: string) => (did.push(`press ${k}`), !k.startsWith('old-')),
      verb: async (v: string) => (did.push(`verb ${v}`), `did ${v}`),
      tool: async (n: string) => (did.push(`tool ${n}`), '已存成 DEC-001。'),
      restartWeb: async () => {
        did.push('restart')
      },
    }) as unknown as HelmActs

  test('8 inbox: two followers’ items are both kept; the leader takes each once; items past 10 minutes come back dropped', async () => {
    const store = shared()
    const t = { now: T0 }
    const A = seat(store, t)
    const B = seat(store, t)
    const L = seat(store, t)
    const a: HelmItem = { ...head('a1', 'A', T0), kind: 'press', key: 'rotate-qa' }
    const b: HelmItem = { ...head('b1', 'B', T0), kind: 'verb', verb: 'start', rest: ['docs/PRD.md'], typed: true }
    // Two followers put theirs in at once: both are there.
    expect(await Promise.all([enqueue(A, ROOT_, a), enqueue(B, ROOT_, b)])).toEqual([undefined, undefined])
    expect(itemsOf(store.values.get(inboxKey(ROOT_))).map(i => i.id).sort()).toEqual(['a1', 'b1'])
    // Two takes at once (a tick and one that ran late): each item goes to one of them, never to both.
    const [x, y] = await Promise.all([takeInbox(L, ROOT_), takeInbox(L, ROOT_)])
    expect([...x, ...y].map(i => i.id).sort()).toEqual(['a1', 'b1'])
    expect(await takeInbox(L, ROOT_)).toEqual([])
    // Served: one past ten minutes is not done; the rest each as asked, a press on an old drawing said stale.
    t.now = T0 + 60_000
    const queue: HelmItem[] = [
      { ...head('o1', 'A', T0 - 541_000), kind: 'verb', verb: 'reset', rest: [], typed: true },
      { ...head('t1', 'B', T0), kind: 'tool', tool: 'mcp__crew__memory_save', args: { type: 'DEC', text: 'x' }, ran: ['npm test'] },
      { ...head('p1', 'A', T0), kind: 'press', key: 'old-approve-SCR-001' },
      { ...head('w1', 'A', T0), kind: 'press', key: 'web-restart' },
      { ...head('v1', 'B', T0), kind: 'verb', verb: 'answer', rest: ['Q-01', '好'], typed: true },
    ]
    for (const i of queue) expect(await enqueue(A, ROOT_, i)).toBeUndefined()
    const did: string[] = []
    const was = { ...helm }
    joinedAs('solo')
    try {
      await serveInbox(L, ROOT_, doing(did))
    } finally {
      Object.assign(helm, was)
    }
    expect(did).toEqual(['tool mcp__crew__memory_save', 'press old-approve-SCR-001', 'restart', 'verb answer'])
    const said = answersOf(store.values.get(doneKey(ROOT_)))
    expect(said.o1).toMatchObject({ kind: 'dropped', to: 'A', of: 'verb', what: '/crew reset' })
    expect(said.t1).toMatchObject({ kind: 'done', to: 'B', of: 'tool', what: 'mcp__crew__memory_save', text: '已存成 DEC-001。' })
    expect(said.p1).toMatchObject({ kind: 'stale', of: 'press' })
    expect(said.w1).toMatchObject({ kind: 'done', of: 'press' })
    expect(said.v1).toMatchObject({ kind: 'done', text: 'did answer' })
    expect(itemsOf(store.values.get(inboxKey(ROOT_)))).toEqual([])
  })

  test('8 a full queue, or an item past 8 KB, is not put in', async () => {
    const store = shared()
    const t = { now: T0 }
    const A = seat(store, t)
    for (let n = 0; n < 20; n += 1) expect(await enqueue(A, ROOT_, { ...head(`n${n}`, 'A', T0), kind: 'press', key: 'rotate-qa' })).toBeUndefined()
    expect(await enqueue(A, ROOT_, { ...head('n20', 'A', T0), kind: 'press', key: 'rotate-qa' })).toBe('已經有 20 件在等主控 session 收下')
    expect(itemsOf(store.values.get(inboxKey(ROOT_)))).toHaveLength(20)
    expect(await enqueue(seat(shared(), t), ROOT_, { ...head('big', 'A', T0), kind: 'tool', tool: 'mcp__crew__memory_save', args: { text: 'x'.repeat(9_000) } })).toBe('這個動作的內容超過 8 KB')
  })

  test('8 a leader that may no longer act puts what it took back', async () => {
    const store = shared()
    const t = { now: T0 }
    const L = seat(store, t)
    await enqueue(L, ROOT_, { ...head('a1', 'A', T0), kind: 'verb', verb: 'start', rest: [], typed: true })
    const did: string[] = []
    const was = { ...helm }
    joinedAs('follow')
    try {
      await serveInbox(L, ROOT_, doing(did))
    } finally {
      Object.assign(helm, was)
    }
    expect(did).toEqual([])
    expect(itemsOf(store.values.get(inboxKey(ROOT_))).map(i => i.id)).toEqual(['a1'])
  })

  test('10b /crew words that only read, or that crew does not know, run in a follower; the rest are handed over', () => {
    for (const v of ['', 'status', 'recall', 'demo', 'thread', 'design', 'nosuchword']) expect(verbLocal(v)).toBe(true)
    for (const v of ['start', 'answer', 'approve', 'reject', 'reset', 'resume', 'ask', 'remember', 'lead']) expect(verbLocal(v)).toBe(false)
  })
})

describe('handing the lead over', () => {
  test('9 handover: waits while busy, passes when idle, either side cancels', async () => {
    const was = { ...helm }
    const store = shared()
    const t = { now: T0 }
    const A = seat(store, t)
    const B = seat(store, t)
    try {
      expect((await claim(A, KEY, 'A', 'session A')).mode).toBe('lead')
      expect((await claim(B, KEY, 'B', 'session B')).mode).toBe('follow')
      // B presses ［改在這裡跑］: it names itself on the record; a third session asking meanwhile is told another is taking over.
      expect(await askHandover(B, KEY, 'B', 'session B')).toBe('asked')
      expect(await askHandover(seat(store, t), KEY, 'C', 'session C')).toBe('other')
      expect(await askHandover(A, KEY, 'A', 'session A')).toBe('mine')
      let r = await readHelm(A, KEY)
      expect(r.value?.handover).toMatchObject({ seat: 'B', name: 'session B', at: T0 })
      const seen = { B: { name: 'session B', at: T0 } }
      // The leader waits while anything is under way, passes once nothing is; only the leader acts on it.
      expect(handMove(r.value, 'A', false, ['QA'], seen, T0 + TICK_MS)).toBe('hold')
      expect(handMove(r.value, 'A', true, ['跑測試'], seen, T0 + TICK_MS)).toBe('hold')
      expect(handMove(r.value, 'A', true, [], seen, T0 + TICK_MS)).toBe('pass')
      expect(handMove(r.value, 'B', false, [], seen, T0 + TICK_MS)).toBe('none')
      // The taker quiet for a minute and a half: gone; one that said it is there since: held on.
      expect(handMove(r.value, 'A', true, ['QA'], seen, T0 + SEEN_STALE_MS)).toBe('gone')
      expect(handMove(r.value, 'A', true, ['QA'], { B: { name: 'session B', at: T0 + 60_000 } }, T0 + SEEN_STALE_MS)).toBe('hold')
      // A renewal keeps the handover on the record.
      t.now = T0 + 30_000
      expect(await renew(A, KEY, 'A')).toBe('held')
      const before = await readHelm(A, KEY)
      expect(before.value?.handover?.seat).toBe('B')
      // A pass on a record written over since it was read does not go through.
      t.now = T0 + 31_000
      expect(await renew(A, KEY, 'A')).toBe('held')
      expect(await passLead(A, KEY, before, t.now)).toBe(false)
      expect(recordOf(store.values.get(KEY))?.seat).toBe('A')
      expect(await passLead(A, KEY, await readHelm(A, KEY), t.now)).toBe(true)
      r = await readHelm(B, KEY)
      expect(r.value).toMatchObject({ seat: 'B', name: 'session B', at: t.now, since: t.now, gen: 2, why: 'handover', prev: { seat: 'A', name: 'session A', at: T0 + 31_000 } })
      expect(r.value?.handover).toBeUndefined()
      // B's next look finds the seat its own; A's next renewal finds it another's.
      expect(decide('B', r, observe(undefined, r, t.now), t.now)).toBe('lead')
      expect(await renew(A, KEY, 'A')).toBe('lost')
      // Cancelled by the taker: off the record, and the leader that was handing it over sees it cancelled.
      expect(await askHandover(A, KEY, 'A', 'session A')).toBe('asked')
      expect(await dropHandover(A, KEY)).toBe(true)
      r = await readHelm(B, KEY)
      expect(r.value?.handover).toBeUndefined()
      expect(r.value?.seat).toBe('B')
      expect(handMove(r.value, 'B', true, ['QA'], seen, t.now)).toBe('cancelled')
      expect(handMove(r.value, 'B', false, ['QA'], seen, t.now)).toBe('none')
      // Cancelled by the leader the same way.
      expect(await askHandover(A, KEY, 'A', 'session A')).toBe('asked')
      expect(await dropHandover(B, KEY)).toBe(true)
      expect((await readHelm(A, KEY)).value?.handover).toBeUndefined()
      // A cancel and a pass at once: one of the two, never the record passed with the handover still on it.
      expect(await askHandover(A, KEY, 'A', 'session A')).toBe('asked')
      const [passed] = await Promise.all([readHelm(B, KEY).then(x => passLead(B, KEY, x, t.now)), dropHandover(A, KEY)])
      const after = recordOf(store.values.get(KEY))
      expect(after?.handover).toBeUndefined()
      expect(after?.seat).toBe(passed ? 'A' : 'B')
    } finally {
      Object.assign(helm, was)
    }
  })

  test('9 rolesBusy counts a role at work only while its agent still runs here (or it is starting)', () => {
    const l = { roles: { qa: { state: 'working', agentId: 'a-qa-1' }, pm: { state: 'working' }, uiux: { state: 'working', agentId: 'a-uiux-1' }, techlead: { state: 'idle', agentId: 'a-tl' } } }
    expect(rolesBusy(l, new Set(['a-qa-1']))).toEqual(['QA', 'PM'])
    expect(rolesAtWork(l).list).toEqual(['QA', 'PM', 'UI/UX'])
  })
})
