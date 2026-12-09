import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { applyOps, DEFAULT_PREFIXES, newTracker } from './board'
import type { Op } from './board'
import { command, paneText, PLAN, ROOT, SPLIT, start, world } from './world'

/**
 * crew's replies to the person on QA's checks of a project with no app (the
 * person's own word), QA checking in a terminal: their answer on a check QA
 * could not finish, their 接續 of a check crew stopped. Each says the
 * terminal; a project with an app reads as before. So do the pane's lines on
 * those checks. (A new PRD while one waits
 * for acceptance is in termwords.test.ts: a flow waiting for acceptance is not
 * one crew loads from its store, so a test cannot start there.)
 */

type W = ReturnType<typeof world>
type Check = { round: number; tips: string; state: string; terminal?: true; unread?: true; unkept?: true; asked?: { id?: string }; redo?: { auto: number; asks: number; stopped?: true }; why?: string; recheck?: string; partial?: { passed: number; blocked: number }; unseen?: true }

/** The board planned (two features, PRD-001 and PRD-002), and crew's state as `flow` and `questions` say, `noApp` the person's word. */
const preload = async ($: Engine, w: W, flow: Record<string, unknown>, opts: { noApp?: boolean; questions?: unknown[] } = {}) => {
  let t = newTracker('repo')
  for (const [by, ops] of [
    ['pm', SPLIT],
    ['qa', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }]],
    ['uiux', [
      { op: 'add_design', feature: 'PRD-001', title: '方案選擇 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
      { op: 'add_design', feature: 'PRD-002', title: '取消訂閱 畫面', kind: 'none', body: '沒有新畫面：用既有頁面。' },
    ]],
    ['techlead', PLAN],
  ] as const) {
    const r = applyOps(t, ops as unknown as Op[], { by, today: '2026-10-15', prefixes: DEFAULT_PREFIXES })
    if (!r.ok) throw new Error(r.errors.join())
    t = r.tracker
  }
  w.disk.set(`${ROOT}/.crew/prd-tracker.json`, JSON.stringify(t))
  w.store.set(`state:${ROOT}`, { prdPath: 'docs/PRD.md', flow, questions: opts.questions ?? [], lead: 'person' })
  if (opts.noApp === true) w.store.set(`appnone:${ROOT}`, { at: 1, by: 'command' })
  await start($)
}

const check = (more: Partial<Check> = {}): Check => ({ round: 1, tips: 'TASK-001:abc0001', state: 'error', why: 'QA 這一輪沒能完成', ...more })
const crewAsk = (id: string) => ({ id, question: '**crew 有事要問你：PRD-001**', item: 'PRD-001', from: 'crew', status: 'open', t: 1 })
const reply = async ($: Engine, args: string) => (await $.command.run(command(args))).text ?? ''

describe('F7-2 crew’s reply on the person’s answer on a check QA could not finish', () => {
  test('in the terminal: QA checks again in the terminal; with an app, as before', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'building', round: 0, retries: 0, checks: { 'PRD-001': check({ terminal: true, asked: { id: 'Q-001' } }) } }, { noApp: true, questions: [crewAsk('Q-001')] })
    const said = await reply($, 'answer Q-001 好了')
    expect(said).toContain('已記下 Q-001 的回答，crew 會再請 QA 在終端機驗證一次。')
    expect(said).not.toMatch(/在 app 裡/)
  })

  test('the project now said to have no app, the check having run in the app: the next run is in the terminal, and said so', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'building', round: 0, retries: 0, checks: { 'PRD-001': check({ asked: { id: 'Q-001' } }) } }, { noApp: true, questions: [crewAsk('Q-001')] })
    expect(await reply($, 'answer Q-001 好了')).toContain('已記下 Q-001 的回答，crew 會再請 QA 在終端機驗證一次。')
  })

  test('with an app: word for word as before', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'building', round: 0, retries: 0, checks: { 'PRD-001': check({ asked: { id: 'Q-001' } }) } }, { questions: [crewAsk('Q-001')] })
    expect(await reply($, 'answer Q-001 好了')).toContain('已記下 Q-001 的回答，crew 會再請 QA 在 app 裡操作一次。')
  })

  test('an accounts file crew could not read: in the terminal, read first, then QA in the terminal; with an app, as before', async ($, on) => {
    const term = world($, on)
    await preload($, term, { stage: 'building', round: 0, retries: 0, checks: { 'PRD-001': check({ terminal: true, unread: true, asked: { id: 'Q-001' } }) } }, { noApp: true, questions: [crewAsk('Q-001')] })
    const said = await reply($, 'answer Q-001 檔案權限改好了')
    expect(said).toContain('已記下 Q-001 的回答，crew 會再讀一次帳號檔：讀得到才請 QA 在終端機驗證，還是讀不到就再問你一次。')
  })

  test('an accounts file crew could not read, with an app: as before', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'building', round: 0, retries: 0, checks: { 'PRD-001': check({ unread: true, asked: { id: 'Q-001' } }) } }, { questions: [crewAsk('Q-001')] })
    expect(await reply($, 'answer Q-001 檔案權限改好了')).toContain('已記下 Q-001 的回答，crew 會再讀一次帳號檔：讀得到才請 QA 在 app 裡操作，還是讀不到就再問你一次。')
  })
})

const STOPPED = { auto: 1, asks: 2, stopped: true as const }

describe('F7-2 the person’s 接續 of a check crew stopped', () => {
  test('beside the feature, in the terminal: QA checks it again in the terminal; with an app, as before', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'done', round: 0, retries: 0, checks: { 'PRD-001': check({ terminal: true, redo: STOPPED }) }, accepts: { 'PRD-002': { state: 'passed', round: 1, seq: 1 } } }, { noApp: true })
    const said = await reply($, 'resume PRD-001')
    expect(said).toBe('crew 會再請 QA 在終端機執行指令驗證 PRD-001（之前 QA 一直送不出 crew 收得下的回報，crew 停下了）。')
  })

  test('beside the feature, with an app: as before', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'done', round: 0, retries: 0, checks: { 'PRD-001': check({ redo: STOPPED }) }, accepts: { 'PRD-002': { state: 'passed', round: 1, seq: 1 } } })
    expect(await reply($, 'resume PRD-001')).toBe('crew 會再請 QA 在 app 裡實際操作 PRD-001（之前 QA 一直送不出 crew 收得下的回報，crew 停下了）。')
  })

  test('the 接續 of the whole flow under way, in the terminal: QA checks the stopped one again in the terminal; with an app, as before', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'building', round: 0, retries: 0, checks: { 'PRD-001': check({ terminal: true, redo: STOPPED }) } }, { noApp: true })
    const said = await reply($, 'resume')
    expect(said).toMatch(/^接續 docs\/PRD\.md（building）。[\s\S]*crew 也會再請 QA 在終端機執行指令驗證 PRD-001（之前 crew 停下了）。$/)
    expect(said).not.toMatch(/在 app 裡/)
  })

  test('the 接續 of the whole flow under way, with an app: as before', async ($, on) => {
    const w = world($, on)
    await preload($, w, { stage: 'building', round: 0, retries: 0, checks: { 'PRD-001': check({ redo: STOPPED }) } })
    expect(await reply($, 'resume')).toMatch(/^接續 docs\/PRD\.md（building）。[\s\S]*crew 也會再請 QA 在 app 裡實際操作 PRD-001（之前 crew 停下了）。$/)
  })
})


describe('F7-3 the pane’s lines on QA’s checks', () => {
  const lines = async ($: Engine, w: W, terminal: boolean) => {
    const t = terminal ? { terminal: true as const } : {}
    await preload($, w, { stage: 'done', round: 0, retries: 0, checks: { 'PRD-001': check({ ...t, redo: STOPPED }), 'PRD-002': check({ ...t, state: 'passed', why: undefined, partial: { passed: 1, blocked: 1 } }) } }, terminal ? { noApp: true } : {})
    return { overview: await paneText($, 'overview'), settings: await paneText($, 'settings') }
  }

  test('a check crew stopped and one passed in part, run in the terminal: each says the terminal', async ($, on) => {
    const w = world($, on)
    const { overview, settings } = await lines($, w, true)
    expect(overview).toMatch(/⚠ QA 在終端機執行指令驗證 PRD-001 方案選擇：已停下/)
    expect(settings).toMatch(/PRD-002 取消訂閱：第 1 輪 部分通過：1 個 test case 在終端機通過，1 個沒辦法操作/)
    expect(`${overview}\n${settings}`).not.toMatch(/在 app 裡/)
  })

  test('the same in the app: word for word as before', async ($, on) => {
    const w = world($, on)
    const { overview, settings } = await lines($, w, false)
    expect(overview).toMatch(/⚠ QA 在 app 裡實際操作 PRD-001 方案選擇：已停下/)
    expect(settings).toMatch(/PRD-002 取消訂閱：第 1 輪 部分通過：1 個 test case 在 app 裡通過，1 個沒辦法操作/)
  })

  const looks = async ($: Engine, w: W, terminal: boolean) => {
    const t = terminal ? { terminal: true as const } : {}
    await preload($, w, { stage: 'done', round: 0, retries: 0, checks: { 'PRD-001': check({ ...t, recheck: '印出的不是 Hello', asked: undefined }), 'PRD-002': check({ ...t, state: 'skipped', unseen: true, why: undefined }) } }, terminal ? { noApp: true } : {})
    return paneText($, 'settings')
  }

  test('QA asked to look again, and one QA confirmed nothing of, in the terminal: each says the terminal', async ($, on) => {
    const settings = await looks($, world($, on), true)
    expect(settings).toMatch(/PRD-001 方案選擇：第 1 輪 你請 QA 再檢查一次，等 QA 在終端機驗證/)
    expect(settings).toMatch(/PRD-002 取消訂閱：第 1 輪 沒有在終端機確認任何 test case/)
    expect(settings).not.toMatch(/在 app 裡/)
  })

  test('the same in the app: word for word as before', async ($, on) => {
    const settings = await looks($, world($, on), false)
    expect(settings).toMatch(/PRD-001 方案選擇：第 1 輪 你請 QA 再檢查一次，等 QA 在 app 裡操作/)
    expect(settings).toMatch(/PRD-002 取消訂閱：第 1 輪 沒有在 app 裡確認任何 test case/)
  })
})
