import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { ACCEPTING_FLOW, handedRepo } from './handedworld'
import { command, paneText, paneUi, ROOT, start, world } from './world'

/**
 * A flow kept while features waited for the person's acceptance (stage
 * `accepting`, as finish keeps it) is read back as it was after a restart:
 * the cards and the count on 待你決定 stay, no role starts by itself, and the
 * person's 通過 and 要改 take the flow on as before the restart.
 */

const STATE = `state:${ROOT}`

type W = ReturnType<typeof world>

/** Claude Code started again on a repo whose crew record waits for the person's acceptance, the app set by this copy. */
const kept = (w: W) => {
  for (const [key, value] of Object.entries(handedRepo(w))) w.store.set(key, value)
  w.store.set(STATE, { prdPath: 'docs/PRD.md', flow: ACCEPTING_FLOW, questions: [], lead: 'person' })
  w.store.set(`start:${ROOT}`, { argv: ['npm', 'run', 'dev'] })
  w.store.set(`url:${ROOT}`, { url: 'http://localhost:3000' })
}

const flowOf = (w: W) => (w.store.get(STATE) as { flow: { stage: string; accepts?: Record<string, { state: string }> } }).flow

/** A feature's card on crew's decide page, as last written. */
const cardOf = (w: W, feature: string) => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: { feature: string }[] }
  return data.accept?.find(a => a.feature === feature)
}

/** Heartbeats pass with nothing done: what crew does by itself meanwhile. */
const idle = async (w: W, n = 6) => {
  for (let i = 0; i < n; i++) await w.clock.advance(30_000)
}

/** The count on crew's web page's 待你決定 tab, as the page opened on this computer last drew it. */
const decideCount = async (w: W): Promise<number | undefined> => {
  for (let n = 0; n < 5 && w.web.started === 0; n++) await w.clock.advance(1_000)
  w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
  const frame = () => w.web.posts.filter(p => p.url.endsWith('/_crew/frame')).at(-1)
  for (let n = 0; n < 10 && frame() === undefined; n++) await w.clock.advance(1_000)
  const nav = (JSON.parse(frame()?.body ?? '{}') as { frame?: { nav?: { tabs?: [string, string, number?][] } } }).frame?.nav
  return nav?.tabs?.find(t => t[0] === 'decide')?.[2]
}

const restarted = async ($: Engine, w: W) => {
  kept(w)
  await start($)
  await idle(w)
}

describe('a flow kept at 待你驗收, read back after a restart', () => {
  test('stays waiting for the person: the cards and the count on 待你決定, and no role started', async ($, on) => {
    const w = world($, on, { web: true })
    await restarted($, w)
    expect(flowOf(w).stage).toBe('accepting')
    expect(Object.keys(flowOf(w).accepts ?? {})).toEqual(['PRD-001', 'PRD-002'])
    expect(cardOf(w, 'PRD-001')).toBeDefined()
    expect(cardOf(w, 'PRD-002')).toBeDefined()
    // 待你決定 counts both features to accept: on the pane and on crew's web page's tab.
    const pane = await paneText($)
    expect(pane).toMatch(/2 件事等你決定/)
    // Nothing is held for 接續: the person's presses on the cards work at once.
    expect(pane).not.toMatch(/要接續嗎|⏸/)
    expect(await decideCount(w)).toBe(2)
    expect(w.spawned).toEqual([])
    expect(w.sent).toEqual([])
  })

  test('the person’s 要改 on one card goes to the tech lead as before the restart', async ($, on) => {
    const w = world($, on)
    await restarted($, w)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-overview' })
    await ui.input({ key: 'acc-change-PRD-002', text: '按鈕文字改成「取消訂閱」' })
    await ui.unmount()
    await idle(w, 2)
    expect(flowOf(w).accepts?.['PRD-002']?.state).toBe('fixing')
    const tl = w.spawned.find(s => s.subagentType === 'crew:techlead')
    expect(tl?.prompt).toMatch(/PRD-002/)
    expect(tl?.prompt).toMatch(/按鈕文字改成取消訂閱/)
  })

  test('kept while the tech lead looked at a fix in hand: its run went with the restart, so the person’s 要改 still reaches the tech lead', async ($, on) => {
    const w = world($, on)
    kept(w)
    // The tech lead was answering a builder's question on a fix of the test runs as the features were handed over (finish keeps it so).
    w.store.set(STATE, { prdPath: 'docs/PRD.md', flow: { ...ACCEPTING_FLOW, talking: true, jobs: { 'TASK-002': { retries: 0, reviews: 0, tips: 'TASK-002:abc0002', asking: true } } }, questions: [], lead: 'person' })
    await start($)
    await idle(w)
    expect(w.spawned).toEqual([])
    const ui = await paneUi($)
    await ui.press({ key: 'tab-overview' })
    await ui.input({ key: 'acc-change-PRD-001', text: '按鈕改成藍色' })
    await ui.unmount()
    await idle(w, 2)
    expect(w.spawned.find(s => s.subagentType === 'crew:techlead')?.prompt).toMatch(/按鈕改成藍色/)
    // The fix's job waits on no answer of the run that went: it is the tech lead's to look at again.
    expect((flowOf(w) as { jobs?: Record<string, unknown> }).jobs?.['TASK-002']).toEqual({ retries: 0, reviews: 0, tips: 'TASK-002:abc0002' })
  })

  test('the person passing every card takes the flow to its end', async ($, on) => {
    const w = world($, on)
    await restarted($, w)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-overview' })
    await ui.press({ key: 'acc-pass-PRD-001' })
    await ui.press({ key: 'acc-pass-PRD-002' })
    await ui.unmount()
    await idle(w, 2)
    expect(flowOf(w).stage).toBe('done')
    expect(flowOf(w).accepts).toMatchObject({ 'PRD-001': { state: 'passed' }, 'PRD-002': { state: 'passed' } })
    expect(w.spawned).toEqual([])
  })

  test('the person’s ［開 app］ on a card starts the app for their acceptance, as before the restart', async ($, on) => {
    const w = world($, on, { web: true })
    await restarted($, w)
    expect(w.app.starts).toEqual([])
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
    w.web.say({ t: 'decide', client: 'c-local-0001', id: 'd-1', text: 'crew 驗收 app：開 PRD-001', via: 'local' })
    for (let n = 0; n < 30 && !w.web.answers().some(a => a.id === 'd-1'); n++) await w.clock.advance(1_000)
    expect(w.web.answers().find(a => a.id === 'd-1')?.text).toMatch(/crew 開始開 app 了/)
    for (let n = 0; n < 30 && w.app.starts.length === 0; n++) await w.clock.advance(1_000)
    expect(w.app.starts[0]).toMatchObject({ argv: ['npm', 'run', 'dev'], cwd: `${ROOT}/.crew/work/prd-qa` })
    expect(flowOf(w).stage).toBe('accepting')
  })

  test('saved again after the restart (the person answering a question that has nothing to do with it), the store still holds it as it was', async ($, on) => {
    const w = world($, on)
    kept(w)
    // A question of the PM's the person left open, beside the features to accept.
    const asked = { id: 'Q-01', from: 'pm', question: '年繳方案要不要這一版做？', status: 'open', t: 1, item: 'PRD-001' }
    w.store.set(STATE, { ...(w.store.get(STATE) as object), questions: [asked] })
    await start($)
    await idle(w)
    expect((await $.command.run(command('answer Q-01 這一版不做'))).text).not.toMatch(/找不到/)
    const saved = w.store.get(STATE) as { flow: { stage: string; accepts?: Record<string, { state: string }> }; questions: { id: string; status: string }[] }
    expect(saved.questions.find(q => q.id === 'Q-01')?.status).toBe('answered')
    expect(saved.flow.stage).toBe('accepting')
    expect(saved.flow.accepts).toMatchObject({ 'PRD-001': { state: 'waiting' }, 'PRD-002': { state: 'waiting' } })
  })
})
