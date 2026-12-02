import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { CODEX_WAIT } from './model'
import { command, designed, done, NOW, paneText, paneUi, ROOT, SPLIT, start, world, write } from './world'
import { CODEX_MODULE } from './codexswitch'

/**
 * The Codex module turned off. A project set up while it was on runs on Claude:
 * the roles the person set, fixed or floored on Codex, the brain's moves to it,
 * the questions only Codex could answer and the roles stopped to wait for it
 * all go on on Claude, and crew never runs `codex`. What the person set on
 * Codex is kept, and comes back when they turn the module on again.
 */

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `n-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

/** Lets the work crew started go to its end. */
const settle = async (w: ReturnType<typeof world>) => {
  for (let i = 0; i < 10; i += 1) await w.clock.advance(1_000)
}

/** The live record as crew last wrote it, and what crew's looks found, each once. */
type Seen = { roles?: Record<string, { state: string; doing: string }>; tuned?: Record<string, unknown>; modelAsks?: { id: string }[] }

/**
 * Watches crew's live record: the last one written and what crew's looks
 * found. `carry` is what an earlier crew left in it, carried over a reload:
 * once armed, it is applied to crew's reads of the record until crew's first
 * write after one, which holds it from then on as the carried record would.
 */
const liveSeen = (on: On) => {
  const last: { l?: Seen } = {}
  const found: string[] = []
  const carry: { patch?: (l: any) => any; read: boolean } = { read: false }
  on('state.get', async (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string }
    const r = (await next(e)) as unknown as Record<string, any>
    if (carry.patch === undefined || x.plugin !== 'crew' || x.key !== 'live') return r as never
    const read = typeof r.version === 'number' ? r : r.value
    const l = read?.value
    if (l === undefined || l === null) return r as never
    carry.read = true
    const had = { ...read, value: carry.patch(l) }
    return (typeof r.version === 'number' ? had : { ...r, value: had }) as never
  })
  on('state.set', (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string; value: any }
    if (x.plugin === 'crew' && x.key === 'live') {
      if (carry.patch !== undefined && carry.read) Object.assign(carry, { patch: undefined, read: false })
      let v = x.value
      while (v !== null && typeof v === 'object' && v.roles === undefined && v.value !== undefined) v = v.value
      if (v?.roles !== undefined) last.l = v
      const f = v?.resident?.found
      if (typeof f === 'string' && found.at(-1) !== f) found.push(f)
    }
    return next(e)
  })
  return { found, carry, live: () => last.l }
}

/** Every `codex` crew ran or started: its own checks, and runs of a role. */
const codexRuns = (w: ReturnType<typeof world>): string[][] => [...w.codexCli.calls, ...w.app.starts.filter(s => s.argv[0] === 'codex').map(s => s.argv)]

/** A frame of the engine's: a press in the pane. A role the heartbeat starts waits for one. */
const frame = async ($: Engine) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-threads' })
  await ui.unmount()
}

/** The brain's digests so far. */
const digests = (w: ReturnType<typeof world>): string => w.prompts.filter(p => /例行回報/.test(p)).join('\n')

describe('the Codex module off', () => {
  test('with no record of the switch, roles set, fixed or floored on Codex run on Claude, a Claude floor holds, and crew never runs codex', async ($, on) => {
    const w = world($, on)
    // No record of the switch on this machine: the module is off.
    w.store.delete(CODEX_MODULE)
    // Codex is still installed and logged in on this machine: crew leaves it alone.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    w.store.set(`settings:${ROOT}`, {
      agents: 1,
      engines: {
        pm: { mode: 'fixed', fixed: { engine: 'codex', model: 'gpt-6.1-terra', effort: 'high' } },
        qa: { engine: 'codex' },
        uiux: { engine: 'codex', floors: { codex: { model: 'gpt-6.1-sol', effort: 'medium' } } },
        // A Claude floor holds even where a Codex floor sat beside it.
        techlead: { engine: 'codex', floors: { claude: { model: 'opus', effort: 'max' }, codex: { model: 'gpt-6.2-sol', effort: 'max' } } },
      },
    })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await settle(w)
    expect(w.spawned[0]).toMatchObject({ subagentType: 'crew:pm' })
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await settle(w)
    expect(w.spawned[1]).toMatchObject({ subagentType: 'crew:qa' })
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await designed($)
    await settle(w)
    // UI/UX drew on Claude; the tech lead plans on its Claude floor.
    expect(w.spawned.map(s => s.subagentType)).toEqual(['crew:pm', 'crew:qa', 'crew:uiux', 'crew:techlead'])
    expect(w.spawned[3]?.model).toBe('opus')
    // Heartbeats come and go: nothing asks Codex anything.
    await w.clock.advance(HEARTBEAT_MS)
    await w.clock.advance(HEARTBEAT_MS)
    expect(codexRuns(w)).toEqual([])
    // The models tab says the module is off, each role's Claude start, and none of Codex's.
    const models = await paneText($, 'models')
    expect(models).toMatch(/Codex 模組：已停用，角色都在 Claude 上/)
    expect(models).toMatch(/起點/)
    expect(models).not.toMatch(/gpt-|6\.1 |6\.2 |（讀 codex 的清單）/)
    // Opening the tab asks Codex nothing either.
    await settle(w)
    expect(codexRuns(w)).toEqual([])
    // What the person set on Codex is kept in the store.
    expect((w.store.get(`settings:${ROOT}`) as { engines: Record<string, unknown> }).engines.pm).toEqual({ mode: 'fixed', fixed: { engine: 'codex', model: 'gpt-6.1-terra', effort: 'high' } })
  })

  test('the brain’s moves to Codex are taken back as crew loads, its rotation thresholds stay, and the brain hears it', async ($, on) => {
    const w = world($, on)
    w.store.set(CODEX_MODULE, { on: false })
    const seen = liveSeen(on)
    // Codex installed and logged in: any codex command crew ran would show in codexRuns.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    w.store.set(`state:${ROOT}`, {
      prdPath: 'docs/PRD.md',
      questions: [],
      lead: 'brain',
      tuned: {
        fullstack: { engine: 'codex', effort: 'xhigh', why: 'Claude 的 worktree 保護擋住寫入' },
        pm: { engine: 'codex', model: 'gpt-6-astra', effort: 'high', limit: 120_000 },
        techlead: { limit: 150_000 },
      },
      tunings: [],
      modelAsks: [],
    })
    await start($)
    await settle(w)
    expect(seen.live()?.tuned).toEqual({ pm: { limit: 120_000 }, techlead: { limit: 150_000 } })
    // A move to Codex cannot be made again.
    const said = String((await crew($, { action: 'tune', role: 'fullstack', engine: 'codex', text: '全端寫不進 worktree' })).result)
    expect(said).toMatch(/Codex 模組已停用，角色都在 Claude 上，不能把角色換到 Codex/)
    // It says where the person turns it on, so the brain can tell them.
    expect(said).toMatch(/crew 網頁的「模型」分頁按［打開 Codex］/)
    expect(seen.live()?.tuned).toEqual({ pm: { limit: 120_000 }, techlead: { limit: 150_000 } })
    await w.clock.advance(30 * 60_000)
    expect(digests(w)).toMatch(/Codex 模組已停用，角色都在 Claude 上：你換到 Codex 的角色回到 Claude/)
    expect(codexRuns(w)).toEqual([])
  })

  test('a question only Codex could answer is answered for Claude on the next heartbeat, its work goes on there, and the brain’s move to Codex is dropped', async ($, on) => {
    const w = world($, on)
    w.store.set(CODEX_MODULE, { on: false })
    const seen = liveSeen(on)
    // Codex installed and logged in: any codex command crew ran would show in codexRuns.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    const route = { tier: 'S', model: 'sonnet', label: 'Sonnet 5.5', effort: 'high', limit: 60_000 }
    w.store.set(`state:${ROOT}`, {
      prdPath: 'docs/PRD.md',
      questions: [],
      lead: 'brain',
      tuned: {},
      tunings: [],
      modelAskSeq: 2,
      modelAsks: [
        {
          id: 'M-1',
          kind: 'switch',
          role: 'uiux',
          from: 'crew',
          at: NOW,
          text: 'UI/UX 設成用 Codex，但 Codex 還沒登入。',
          yes: '這次改用 Claude',
          no: '等 Codex',
          pick: { engine: 'claude', model: 'sonnet', label: 'Sonnet 5.5', effort: 'high' },
          fallback: 'Codex 還沒登入',
          onlyThis: true,
          work: { kind: 'start', route, text: '請看一下 SCR-001 的按鈕文字', run: 'person' },
        },
        {
          id: 'M-2',
          kind: 'switch',
          role: 'fullstack',
          from: 'brain',
          at: NOW,
          text: '大腦建議把全端換到 Codex',
          yes: '換',
          no: '不換',
          change: { engine: 'codex', effort: 'xhigh' },
          reason: 'Claude 的 worktree 保護擋住寫入',
        },
      ],
    })
    await start($)
    await settle(w)
    // As crew loads, UI/UX's work waits on the question.
    expect(seen.live()?.roles?.uiux).toMatchObject({ state: 'blocked', doing: expect.stringMatching(/M-1/) })
    expect(w.spawned).toEqual([])
    await w.clock.advance(HEARTBEAT_MS)
    await settle(w)
    expect(seen.live()?.modelAsks ?? []).toEqual([])
    expect(seen.found.join('\n')).toMatch(/Codex 模組已停用，角色都在 Claude 上：UI\/UX 回到 Claude/)
    // Started from the heartbeat, the work waits for a frame of the engine's, and then goes on on Claude at the pick the question offered.
    expect(w.spawned).toEqual([])
    await frame($)
    const uiux = w.spawned.find(s => s.subagentType === 'crew:uiux')
    expect(uiux?.prompt).toMatch(/請看一下 SCR-001 的按鈕文字/)
    expect(uiux?.model).toBe('sonnet')
    expect(seen.live()?.roles?.uiux?.state).toBe('working')
    await w.clock.advance(30 * 60_000)
    expect(digests(w)).toMatch(/你的建議 M-2 沒有執行：Codex 模組已停用，角色都在 Claude 上/)
    expect(codexRuns(w)).toEqual([])
  })

  test('a role an earlier crew stopped to wait for Codex goes on on Claude at the next heartbeat', async ($, on) => {
    const w = world($, on)
    w.store.set(CODEX_MODULE, { on: false })
    const seen = liveSeen(on)
    // Codex installed and logged in: any codex command crew ran would show in codexRuns.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    const carry = seen.carry
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await settle(w)
    // The PM's run is cut; the crew before told it to wait for Codex, and the reload carried that over.
    await $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 'turn-cut', reason: 'error', agentId: 'a-pm-1' } as never)
    await settle(w)
    carry.patch = l => ({ ...l, roles: { ...l.roles, pm: { ...l.roles.pm, state: 'blocked', doing: `${CODEX_WAIT}登入（PM 設成用 Codex）` } } })
    await w.clock.advance(HEARTBEAT_MS)
    await settle(w)
    expect(carry.patch).toBeUndefined()
    expect(seen.found.join('\n')).toMatch(/Codex 模組已停用，角色都在 Claude 上：PM 回到 Claude → 接續 docs\/PRD\.md/)
    // Started from the heartbeat, the PM waits for a frame of the engine's.
    expect(w.spawned.filter(s => s.subagentType === 'crew:pm')).toHaveLength(1)
    await frame($)
    expect(w.spawned.filter(s => s.subagentType === 'crew:pm')).toHaveLength(2)
    expect(seen.live()?.roles?.pm?.state).toBe('working')
    expect(codexRuns(w)).toEqual([])
  })

  test('an old question’s pick on Codex starts its work on Claude with codex at hand, and the brain’s move to Codex is not taken on a yes', async ($, on) => {
    const w = world($, on)
    w.store.set(CODEX_MODULE, { on: false })
    const seen = liveSeen(on)
    // Codex is still installed and logged in on this machine: crew leaves it alone.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    const route = { tier: 'S', model: 'sonnet', label: 'Sonnet 5.5', effort: 'high', limit: 60_000 }
    w.store.set(`state:${ROOT}`, {
      prdPath: 'docs/PRD.md',
      questions: [],
      lead: 'brain',
      tuned: {},
      tunings: [],
      modelAskSeq: 3,
      modelAsks: [
        {
          id: 'M-1',
          kind: 'climb',
          role: 'uiux',
          from: 'crew',
          at: NOW,
          text: 'UI/UX 的「看按鈕」難易度是「難」，要從 6.1 Terra・medium 升到 6.1 Sol・high 嗎？',
          yes: '升級',
          no: '照舊',
          pick: { engine: 'codex', model: 'gpt-6.1-sol', label: '6.1 Sol', effort: 'high' },
          keep: { engine: 'codex', model: 'gpt-6.1-terra', label: '6.1 Terra', effort: 'medium' },
          work: { kind: 'start', route, text: '請看一下 SCR-001 的按鈕文字', run: 'person' },
        },
        {
          id: 'M-2',
          kind: 'switch',
          role: 'fullstack',
          from: 'brain',
          at: NOW,
          text: '大腦建議把全端換到 Codex',
          yes: '換',
          no: '不換',
          change: { engine: 'codex', effort: 'xhigh' },
          reason: 'Claude 的 worktree 保護擋住寫入',
        },
      ],
    })
    await start($)
    await settle(w)
    // Before any heartbeat, the person says yes to both.
    const ui = await paneUi($)
    await ui.press({ key: 'model-yes-M-2' })
    await ui.press({ key: 'model-yes-M-1' })
    await ui.unmount()
    await settle(w)
    // The brain's move is not taken: no tuning and no decision kept for it.
    expect(seen.live()?.tuned ?? {}).toEqual({})
    expect(w.disk.get(`${ROOT}/.crew/memory/memories.jsonl`) ?? '').not.toMatch(/M-2/)
    // UI/UX's work started on Claude, never on Codex.
    const uiux = w.spawned.find(s => s.subagentType === 'crew:uiux')
    expect(uiux?.prompt).toMatch(/請看一下 SCR-001 的按鈕文字/)
    expect(uiux?.model).toMatch(/^(haiku|sonnet|opus|fable)/)
    expect(seen.live()?.modelAsks ?? []).toEqual([])
    await w.clock.advance(30 * 60_000)
    expect(digests(w)).toMatch(/你的建議 M-2 沒有執行：Codex 模組已停用，角色都在 Claude 上/)
    expect(codexRuns(w)).toEqual([])
  })

  test('while crew is stopped, the brain’s move to Codex and a question that held the flow’s work go at the heartbeat with nothing started, and 接續 gives that work again on Claude', async ($, on) => {
    const w = world($, on)
    w.store.set(CODEX_MODULE, { on: false })
    const seen = liveSeen(on)
    // Codex installed and logged in: any codex command crew ran would show in codexRuns.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    const carry = seen.carry
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await settle(w)
    // The PM's run is cut; the crew before asked about its model on Codex and was stopped, and the reload carried that over.
    await $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 'turn-cut', reason: 'error', agentId: 'a-pm-1' } as never)
    await settle(w)
    const route = { tier: 'S', model: 'sonnet', label: 'Sonnet 5.5', effort: 'high', limit: 60_000 }
    carry.patch = l => ({
      ...l,
      paused: 'person',
      modelAskSeq: 3,
      modelAsks: [
        {
          id: 'M-1',
          kind: 'climb',
          role: 'pm',
          from: 'crew',
          at: NOW,
          text: 'PM 的「請拆 PRD」難易度是「難」，要從 6.1 Terra・medium 升到 6.1 Sol・high 嗎？',
          yes: '升級',
          no: '照舊',
          pick: { engine: 'codex', model: 'gpt-6.1-sol', label: '6.1 Sol', effort: 'high' },
          keep: { engine: 'codex', model: 'gpt-6.1-terra', label: '6.1 Terra', effort: 'medium' },
          work: { kind: 'start', route, text: '請把 docs/PRD.md 拆成功能', run: 'flow' },
        },
        { id: 'M-2', kind: 'switch', role: 'fullstack', from: 'brain', at: NOW, text: '大腦建議把全端換到 Codex', yes: '換', no: '不換', change: { engine: 'codex', effort: 'xhigh' }, reason: 'Claude 的 worktree 保護擋住寫入' },
      ],
      roles: { ...l.roles, pm: { ...l.roles.pm, state: 'blocked', doing: '等你在「模型的事」決定（M-1）' } },
    })
    await w.clock.advance(HEARTBEAT_MS)
    await settle(w)
    expect(carry.patch).toBeUndefined()
    // Both questions went and the PM is free, with nothing started while crew was stopped.
    expect(seen.live()?.modelAsks ?? []).toEqual([])
    expect(seen.live()?.roles?.pm).toMatchObject({ state: 'idle' })
    expect(seen.found.join('\n')).toMatch(/Codex 模組已停用，角色都在 Claude 上：PM 回到 Claude/)
    expect(w.spawned.filter(s => s.subagentType === 'crew:pm')).toHaveLength(1)
    // 接續 gives the PM's work again, on Claude.
    await $.command.run(command('resume'))
    await settle(w)
    const pms = w.spawned.filter(s => s.subagentType === 'crew:pm')
    expect(pms).toHaveLength(2)
    expect(pms[1]?.model).toMatch(/^(haiku|sonnet|opus|fable)/)
    await w.clock.advance(30 * 60_000)
    expect(digests(w)).toMatch(/你的建議 M-2 沒有執行：Codex 模組已停用，角色都在 Claude 上/)
    expect(codexRuns(w)).toEqual([])
  })

  test('a proposal of the brain’s waiting under 待你決定 that moves a role to Codex takes only its threshold when approved, and one with nothing else is not taken', async ($, on) => {
    const w = world($, on)
    w.store.set(CODEX_MODULE, { on: false })
    const seen = liveSeen(on)
    // Codex installed and logged in: any codex command crew ran would show in codexRuns.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    w.store.set(`state:${ROOT}`, {
      prdPath: null,
      flow: { stage: 'idle', round: 0, retries: 0 },
      questions: [
        { id: 'Q-01', question: '大腦建議：全端之後的工作改用 Codex xhigh，全端的輪替門檻改成 120K', item: 'tune', from: 'brain', t: NOW, status: 'open' },
        { id: 'Q-02', question: '大腦建議：PM 之後的工作改用 Codex', item: 'tune', from: 'brain', t: NOW, status: 'open' },
      ],
      lead: 'brain',
      tunings: [
        { id: 'Q-01', pending: true, role: 'fullstack', text: '全端之後的工作改用 Codex xhigh，全端的輪替門檻改成 120K', change: { engine: 'codex', effort: 'xhigh', limit: 120_000 }, reason: 'x', before: '今日佔 80%', wakes: 0, at: NOW },
        { id: 'Q-02', pending: true, role: 'pm', text: 'PM 之後的工作改用 Codex', change: { engine: 'codex' }, reason: 'x', before: '今日佔 80%', wakes: 0, at: NOW },
      ],
    })
    await start($)
    const ui = await paneUi($)
    await ui.press({ key: 'approve-Q-01' })
    await ui.press({ key: 'approve-Q-02' })
    await ui.unmount()
    // Only the threshold is taken, and neither the decision kept nor what the person is told names Codex.
    expect(seen.live()?.tuned).toMatchObject({ fullstack: { limit: 120_000 } })
    expect(JSON.stringify(seen.live()?.tuned ?? {})).not.toMatch(/codex/)
    expect(w.disk.get(`${ROOT}/.crew/memory/memories.jsonl`) ?? '').not.toMatch(/Codex/)
    const told = w.toasts.join('\n')
    expect(told).toMatch(/已執行大腦的建議（DEC-\d+）：全端的輪替門檻改成 120K/)
    expect(told).toMatch(/沒有執行大腦的建議：Codex 模組已停用，角色都在 Claude 上/)
    expect(told).not.toMatch(/改用 Codex/)
    await w.clock.advance(30 * 60_000)
    expect(digests(w)).toMatch(/你的建議 Q-02 沒有執行：Codex 模組已停用，角色都在 Claude 上/)
    expect(codexRuns(w)).toEqual([])
  })

  test('turned off in the models tab, roles set on Codex run on Claude with their Codex settings kept and no codex run; turned on again, they are back', async ($, on) => {
    const w = world($, on)
    // The module on (the world's), Codex installed and logged in, roles the person set on it.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    const engines = {
      pm: { mode: 'fixed', fixed: { engine: 'codex', model: 'gpt-6.1-terra', effort: 'high' } },
      qa: { engine: 'codex' },
      uiux: { engine: 'codex', floors: { codex: { model: 'gpt-6.1-sol', effort: 'medium' } } },
    }
    w.store.set(`settings:${ROOT}`, { agents: 1, engines })
    await start($)
    await settle(w)
    const before = await paneText($, 'models')
    expect(before).toMatch(/Codex ✓ 已登入/)
    expect(before).toMatch(/固定 6\.1 Terra/)
    await settle(w)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-models' })
    await ui.press({ key: 'codex-off' })
    await ui.unmount()
    await settle(w)
    expect(w.store.get(CODEX_MODULE)).toEqual({ on: false })
    expect(w.toasts.join('\n')).toMatch(/已停用 Codex 模組：角色都在 Claude 上跑；你在 Codex 的設定都留著/)
    // What the person set on Codex stays in the store as they set it.
    expect((w.store.get(`settings:${ROOT}`) as { engines: unknown }).engines).toEqual(engines)
    const ran = codexRuns(w).length
    const off = await paneText($, 'models')
    expect(off).toMatch(/Codex 模組：已停用，角色都在 Claude 上/)
    expect(off).not.toMatch(/固定 6\.1 Terra|Codex ✓/)
    // The flow runs all on Claude, the PM fixed on Codex included, and crew runs no codex.
    await $.command.run(command('start docs/PRD.md'))
    await settle(w)
    expect(w.spawned[0]).toMatchObject({ subagentType: 'crew:pm' })
    expect(w.spawned[0]?.model).toMatch(/^(haiku|sonnet|opus|fable)/)
    await w.clock.advance(HEARTBEAT_MS)
    await paneText($, 'models')
    expect(codexRuns(w)).toHaveLength(ran)
    // A role's Codex choices cannot be picked while it is off.
    const said = String((await crew($, { action: 'tune', role: 'qa', engine: 'codex', text: 'x' })).result)
    expect(said).toMatch(/Codex 模組已停用，角色都在 Claude 上，不能把角色換到 Codex/)
    // Turned on again: Codex is checked at once, and the person's settings on it are back.
    const ui2 = await paneUi($)
    await ui2.press({ key: 'tab-models' })
    await ui2.press({ key: 'codex-on' })
    await ui2.unmount()
    await settle(w)
    expect(w.store.get(CODEX_MODULE)).toEqual({ on: true })
    expect(w.toasts.join('\n')).toMatch(/已打開 Codex 模組：Codex 已登入（codex-cli 0\.172\.0）/)
    expect(codexRuns(w).length).toBeGreaterThan(ran)
    const back = await paneText($, 'models')
    expect(back).toMatch(/Codex ✓ 已登入/)
    expect(back).toMatch(/固定 6\.1 Terra/)
    expect((w.store.get(`settings:${ROOT}`) as { engines: unknown }).engines).toEqual(engines)
  })

  test('turned off just as crew asks Codex for a role fixed on it: the role runs on Claude, with no question, nothing blocked and no word of quota', async ($, on) => {
    const w = world($, on)
    const seen = liveSeen(on)
    // The module on (the world's), Codex installed and logged in, the PM fixed on it.
    Object.assign(w.codexCli, { version: '0.172.0', loggedIn: true })
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { pm: { mode: 'fixed', fixed: { engine: 'codex', model: 'gpt-6.1-terra', effort: 'high' } } } })
    // The person turns the module off (in another session) while crew asks Codex its version.
    w.codexCli.during = argv => {
      if (argv[1] === '--version') w.store.set(CODEX_MODULE, { on: false })
    }
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await settle(w)
    expect(w.store.get(CODEX_MODULE)).toEqual({ on: false })
    // crew did ask Codex, and nothing after: the PM went on on Claude.
    expect(codexRuns(w)).toEqual([['codex', '--version']])
    expect(w.spawned[0]).toMatchObject({ subagentType: 'crew:pm' })
    expect(w.spawned[0]?.model).toMatch(/^(haiku|sonnet|opus|fable)/)
    expect(seen.live()?.modelAsks ?? []).toEqual([])
    expect(seen.live()?.roles?.pm?.state).not.toBe('blocked')
    expect(w.toasts.join('\n')).not.toMatch(/額度用完|固定用 Codex/)
  })
})
