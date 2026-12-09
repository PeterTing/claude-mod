import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { agentOf, build, command, designed, done, paneText, PLAN, ROOT, SPLIT, start, termChecked, world, write } from './world'

/**
 * A feature crew passed by itself (nothing on it for the person, every test
 * case with its evidence) one of whose test cases the person sets to confirm
 * themselves afterwards: it has something for them now. Not started going
 * live, it is theirs to look at again, its card listing what to confirm; one
 * that has started stays crew's pass, its card saying the test case was set
 * to theirs after crew passed it. With no way changed, crew's pass stands.
 */

const terminal = (on: On) =>
  on('tool.call', { tool: 'Bash' }, (_$, e: any) => ({ result: { stdout: `Hello, ${String(e.command).split(' ').pop()}`, stderr: '', interrupted: false } }))

/** Two features: PRD-001 with two test cases, PRD-002 with one; each set to QA, so QA's run in a terminal is their evidence. */
const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [
    { op: 'add_test_case', criteria: ['AC-001'], title: '選月繳', steps: ['打開方案頁'], expected: '看到月繳' },
    { op: 'add_test_case', criteria: ['AC-001'], title: '月繳說明', steps: ['看說明文字'], expected: '說明寫清楚' },
    { op: 'add_test_case', criteria: ['AC-002'], title: '取消後可用', steps: ['取消'], expected: '用到期末' },
  ])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
  for (const id of ['TC-001', 'TC-002', 'TC-003']) await $.command.run(command(`verify ${id} qa`))
  await $.command.run(command('no-app'))
}

type W = ReturnType<typeof world>
type Accept = { state?: string; bare?: true; auto?: true; autoTold?: true }
const stateOf = (w: W) => w.store.get(`state:${ROOT}`) as { flow: { stage?: string; accepts?: Record<string, Accept> }; questions: { id: string; status: string; verify?: unknown }[] }

/** The 待你驗收 card of a feature on crew's decide page, as last written. */
const cardOf = (w: W, feature: string) => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: { feature: string; state?: string; confirm?: { id: string }[] }[] }
  return data.accept?.find(x => x.feature === feature)
}

/** Everything crew told the person and the brain so far. */
const told = (w: W): string => [...w.toasts, ...w.shown, ...w.sent.map(m => m.text), ...w.submitted.map(m => m.text)].join('\n')

/** Both features built and checked by QA in a terminal: crew passes both itself. Then QA proposes the person confirm TC-002 themselves. */
const passedThenProposed = async ($: Engine, w: W, web = true) => {
  await planned($)
  await build($)
  await termChecked($)
  expect(stateOf(w).flow.stage).toBe('done')
  if (web) expect(cardOf(w, 'PRD-001')?.state).toBe('auto')
  if (web) expect(cardOf(w, 'PRD-002')?.state).toBe('auto')
  await $.command.run(command('ask qa 看一下 TC-002'))
  const qa = agentOf('qa')
  expect(String((await write($, qa, [{ op: 'propose_check', id: 'TC-002', method: 'accept', reason: '說明文字要人看' }])).result)).toMatch(/已寫入/)
  await done($, qa)
  const q = stateOf(w).questions.find(x => x.verify !== undefined && x.status === 'open')
  expect(q).toBeDefined()
  return q?.id ?? ''
}

describe('a test case set to the person’s after crew passed its feature', () => {
  test('one not started going live goes back to the person: its card lists what to confirm, never that nothing is theirs', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    await start($)
    const q = await passedThenProposed($, w)
    expect((await $.command.run(command(`answer ${q} 照這樣設`))).text).toMatch(/TC-002 改用「你驗收時確認」/)
    const a = stateOf(w).flow.accepts?.['PRD-001']
    expect(a?.state).toBe('waiting')
    expect(a?.auto).toBeUndefined()
    expect(a?.bare).toBeUndefined()
    expect(a?.autoTold).toBeUndefined()
    expect(stateOf(w).flow.stage).toBe('accepting')
    // The other feature, none of whose test cases changed, stays crew's pass.
    expect(stateOf(w).flow.accepts?.['PRD-002']).toMatchObject({ state: 'passed', auto: true })
    await w.clock.advance(1_000)
    expect(cardOf(w, 'PRD-001')).toMatchObject({ state: 'waiting', confirm: [{ id: 'TC-002' }] })
    expect(cardOf(w, 'PRD-002')?.state).toBe('auto')
    expect(told(w)).toMatch(/PRD-001 方案選擇 先前是 crew 自動通過的，之後你把 TC-002 改成你驗收時確認，所以改成交給你驗收/)
    expect(told(w)).not.toMatch(/PRD-001[^\n]*證據不見了/)
  })

  test('one started going live stays crew’s pass, its card saying the test case was set to the person’s after', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    await start($)
    const q = await passedThenProposed($, w)
    // Its pull request is open for the person's press: it has started going live.
    w.store.set(`shipped:${ROOT}:docs/PRD.md`, { 'PRD-001': { seq: 1, from: 'crew/prd-prd-001', at: 1, state: 'ready', pr: 7 } })
    await $.command.run(command(`answer ${q} 照這樣設`))
    expect(stateOf(w).flow.accepts?.['PRD-001']).toMatchObject({ state: 'passed', auto: true, bare: true })
    expect(stateOf(w).flow.stage).toBe('done')
    await w.clock.advance(1_000)
    expect(cardOf(w, 'PRD-001')).toMatchObject({ state: 'auto', confirm: [{ id: 'TC-002' }] })
    expect(told(w)).not.toMatch(/改成交給你驗收/)
  })

  test('in the pane: one taken back is listed with what to confirm; one kept as crew’s pass says the test case was set to the person’s after', async ($, on) => {
    const w = world($, on)
    terminal(on)
    await start($)
    const kept = await passedThenProposed($, w, false)
    expect(await paneText($, 'overview')).toMatch(/crew 自動通過（2）/)
    w.store.set(`shipped:${ROOT}:docs/PRD.md`, { 'PRD-001': { seq: 1, from: 'crew/prd-prd-001', at: 1, state: 'ready', pr: 7 } })
    await $.command.run(command(`answer ${kept} 照這樣設`))
    const pane = await paneText($, 'overview')
    expect(pane).toMatch(/PRD-001 方案選擇\ncrew 通過之後，TC-002 才改成你驗收時確認：它已經開始上線，crew 沒有拉回給你。要自己確認就按［我要自己驗］。/)
    expect(pane).not.toMatch(/PRD-002 取消訂閱\ncrew 通過之後/)
    // The other one, not started going live, set to the person's on its own test case's page: it goes back to them.
    await $.command.run(command('verify TC-003 accept'))
    expect(stateOf(w).flow.accepts?.['PRD-002']?.state).toBe('waiting')
    expect(stateOf(w).flow.accepts?.['PRD-002']?.auto).toBeUndefined()
    expect(told(w)).toMatch(/PRD-002 取消訂閱 先前是 crew 自動通過的，之後你把 TC-003 改成你驗收時確認/)
    const after = await paneText($, 'overview')
    expect(after).toMatch(/待你驗收（1）/)
    expect(after).toMatch(/PRD-002 取消訂閱\nQA 看過（第 1 輪），等你看[\s\S]*有 1 項要你驗收時確認/)
    expect(after).toMatch(/crew 自動通過（1）[\s\S]*PRD-001 方案選擇\ncrew 通過之後，TC-002 才改成你驗收時確認/)
  })

  test('with no way changed, crew’s pass stands', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    await start($)
    const q = await passedThenProposed($, w)
    expect((await $.command.run(command(`answer ${q} 都不要`))).text).toMatch(/不採用 QA 對 TC-002 的提議/)
    expect(stateOf(w).flow.accepts?.['PRD-001']).toMatchObject({ state: 'passed', auto: true, bare: true })
    expect(stateOf(w).flow.stage).toBe('done')
    await w.clock.advance(1_000)
    expect(cardOf(w, 'PRD-001')?.state).toBe('auto')
    expect(cardOf(w, 'PRD-001')?.confirm).toBeUndefined()
  })
})
