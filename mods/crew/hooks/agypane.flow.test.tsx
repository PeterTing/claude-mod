import type { Engine } from 'claude-code/testing'
import { describe, expect, test } from 'claude-code/testing'

import { agyLogin, readAgyModels } from './agy'
import { AGY_MODELS_OUT, AGY_USAGE_OUT } from './agysamples'
import { AGY_MODULE, AGY_OFF } from './agyswitch'
import { AGY_LADDER, agyStart } from './agytable'
import { AGY_BIN, agyAnswers, builds, signedInAgy } from './agyworld'
import { frame, fullstackOnClaude, planned, settle, signedIn } from './cursorworld'
import { agentOf, command, done, paneUi, ROOT, SPLIT, start, textOf, world, write } from './world'

/**
 * Antigravity (agy) in the models tab, crew status and crew's web page, as
 * the person sees and presses it: its row in 引擎 (not on this machine, not
 * signed in with the command that signs it in, ready, a limit used up with
 * which and when it resets), its switch and 重新檢查, a role's 先用 and 自己挑選
 * set on it with the models agy lists, and today's tokens on it. Cursor's and
 * Codex's rows stay as they were.
 */

type W = ReturnType<typeof world>

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `ap-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

/** Opens the models tab, with one role's row opened when `role` is given. */
const openModels = async ($: Engine, role?: string) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-models' })
  if (role !== undefined) {
    const row = (await ui.find({ key: `models-${role}` })) as { props: { variant?: string } } | undefined
    if (row?.props.variant !== 'primary') await ui.press({ key: `models-${role}` })
  }
  return ui
}

/** The models tab's text, with one role's row opened when `role` is given. */
const modelsText = async ($: Engine, role?: string) => {
  const ui = await openModels($, role)
  const text = await textOf(ui)
  await ui.unmount()
  return text
}

/** A press in the models tab, with one role's row opened when `role` is given. */
const press = async ($: Engine, key: string, role?: string) => {
  const ui = await openModels($, role)
  await ui.press({ key })
  await ui.unmount()
}

/** Whether the models tab has a control by this key, with one role's row opened when `role` is given. */
const has = async ($: Engine, key: string, role?: string): Promise<boolean> => {
  const ui = await openModels($, role)
  const found = (await ui.find({ key })) !== undefined
  await ui.unmount()
  return found
}

/** A role's settings as crew keeps them. */
const settingOf = (w: W, role: string): Record<string, unknown> | undefined => (w.store.get(`settings:${ROOT}`) as { engines?: Record<string, Record<string, unknown>> } | undefined)?.engines?.[role]

/** The models crew's agy lists in these tests, as agy names them. */
const LISTED = readAgyModels(AGY_MODELS_OUT).models
const labelOf = (id: string): string => LISTED.find(m => m.id === id)?.label ?? id

/** The lines of the models tab that are Cursor's or Codex's, Antigravity's apart. */
const othersOf = (text: string): string[] => text.split('\n').filter(l => /Cursor|Codex|cursor-agent/.test(l) && !/Antigravity|agy/.test(l))

/** QA's test cases for both criteria, as a role on agy answers them. */
const qaAnswers = () => ({
  lines: agyAnswers({ report: '兩條驗收條件都有 test case 了', actions: [{ tool: 'board_write', input: JSON.stringify({ ops: [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }] }) }] }),
})

/** A PRD started and split: QA's work is next. */
const split = async ($: Engine, w: W) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await settle(w)
}

describe('the Antigravity row of the models tab', () => {
  test('agy not on this machine: said so, with how to make it usable; no agy command runs, and Cursor’s and Codex’s rows are as they were', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    await start($)
    await press($, 'cursor-check')
    await press($, 'agy-check')
    const text = await modelsText($)
    expect(text).toMatch(/Antigravity/)
    expect(text).toMatch(/✗ 這台電腦找不到 agy 指令・/)
    expect(text).toMatch(/裝好 Antigravity（Gemini app 裡的 agy 指令）後按［重新檢查］。在那之前角色都在 Claude 上。/)
    expect(text).not.toMatch(/還沒接上（評測中）/)
    expect(w.agyCli.calls).toEqual([])
    // Turned off, the Antigravity row alone changes: Cursor's and Codex's lines read the same either way.
    await press($, 'agy-off')
    const off = await modelsText($)
    expect(off).toMatch(/已停用，沒有工作交給 Antigravity/)
    expect(othersOf(off)).toEqual(othersOf(text))
    expect(othersOf(text).length).toBeGreaterThan(2)
    expect(text).toMatch(/先用 Cursor 的角色（預設是全端，各角色的「先用」可以改）每件工作先用 Composer 2\.5 做/)
  })

  test('crew’s agy not signed in: said so, with the command that signs it in, whole', async ($, on) => {
    const w = world($, on)
    signedInAgy(w)
    w.agyCli.signedOut = true
    await start($)
    await press($, 'agy-check')
    const login = agyLogin(AGY_BIN)
    expect(w.toasts.at(-1)).toContain(login)
    const text = await modelsText($)
    expect(text).toMatch(/✗ crew 的 Antigravity 還沒登入・/)
    expect(text).toContain(`在你自己的終端機執行 ${login}，登入完成後輸入 /exit，再按［重新檢查］。`)
    expect(text).toMatch(/不碰你自己的 Antigravity 設定和 MCP/)
  })

  test('ready: signed in, how many models it lists, and what it is used for, the ladder named as agy names its models', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    await start($)
    await press($, 'agy-check')
    expect(w.toasts.at(-1)).toMatch(/crew 的 Antigravity 已登入/)
    const text = await modelsText($)
    expect(text).toMatch(new RegExp(`✓ 已登入・${LISTED.length} 個模型可用・`))
    expect(text).toContain(`改用 Antigravity，依難易度從 ${AGY_LADDER.map(labelOf).join(' → ')} 往上（在 Cursor 上做過的從高一階開始）`)
    expect(text).toMatch(/全端預設的順序是 Cursor → Antigravity → Claude/)
    expect(text).toContain(`其他角色預設在 Claude 上，可以在下面角色的「先用」選［Antigravity］（不分難易度從 ${labelOf(agyStart('qa'))} 起）`)
    expect(text).toMatch(/審查都在 Claude 上/)
    // The models it lists, in the catalog of models on offer.
    expect(text).toContain(`Antigravity：${LISTED.map(m => m.label).join('・')}`)
    // No role was set on it: nobody is said to be on it.
    expect(text).not.toMatch(/先 Antigravity/)
  })

  test('a limit used up: which, and when it resets; 重新檢查 sets it aside once agy’s usage is back', async ($, on) => {
    const w = world($, on)
    signedInAgy(w)
    w.agyCli.usage = 'Gemini Models\tWeekly Limit Remaining\t0%\t2026-12-13T13:10:16Z\nGemini Models\tFive Hour Limit Remaining\t80%\t2026-12-07T02:59:42Z\n'
    w.agyCli.answer = builds(w)
    await planned($, w)
    await frame($)
    await settle(w)
    expect(w.agyCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toHaveLength(1)
    const held = await modelsText($, 'fullstack')
    expect(held).toMatch(/⚠ Antigravity 每週的額度用完了，[\d/]+ [\d:]+ 重置，在那之前都在 Claude 上/)
    expect(held).toMatch(/額度重置後 crew 會自己再用 Antigravity/)
    expect(held).toMatch(/先用 Antigravity，但 crew 的 Antigravity 現在不能用（Antigravity 每週的額度用完了/)
    const status = String((await crew($, { action: 'status' })).result)
    expect(status).toMatch(/Antigravity Antigravity 每週的額度用完了，[\d/]+ [\d:]+ 重置/)
    // The plan reset: the person checks again, at once.
    w.agyCli.usage = AGY_USAGE_OUT
    const calls = w.agyCli.calls.length
    await press($, 'agy-check')
    expect(w.agyCli.calls.slice(calls).map(c => c.argv.slice(1))).toEqual([['models']])
    const back = await modelsText($)
    expect(back).toMatch(/✓ 已登入・/)
    expect(back).not.toMatch(/⚠ Antigravity/)
  })
})

describe('the Antigravity switch', () => {
  test('停用 Antigravity keeps the switch off, offers no role Antigravity and says so; 使用 Antigravity turns it on again', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    await start($)
    expect(await has($, 'engine-qa-agy', 'qa')).toBe(true)
    await press($, 'agy-off')
    expect(w.store.get(AGY_MODULE)).toEqual({ on: false })
    expect(w.toasts.at(-1)).toContain(AGY_OFF)
    expect(await has($, 'agy-on')).toBe(true)
    expect(await has($, 'agy-check')).toBe(false)
    expect(await has($, 'engine-qa-agy', 'qa')).toBe(false)
    const calls = w.agyCli.calls.length
    await press($, 'agy-on')
    expect(w.store.get(AGY_MODULE)).toEqual({ on: true })
    expect(w.toasts.at(-1)).toMatch(/已使用 Antigravity。crew 的 Antigravity 已登入/)
    // Turned on, crew checks it at once.
    expect(w.agyCli.calls.slice(calls).map(c => c.argv.slice(1))).toEqual([['models']])
    expect(await has($, 'agy-check')).toBe(true)
    expect(await has($, 'agy-off')).toBe(true)
    expect(await has($, 'engine-qa-agy', 'qa')).toBe(true)
  })
})

describe('a role set on Antigravity in the models tab', () => {
  test('先用 Antigravity is kept, said with where it starts, shown in the role’s row, and the role’s next work runs on agy', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.agyCli.answer = qaAnswers
    await start($)
    await press($, 'engine-qa-agy', 'qa')
    expect(settingOf(w, 'qa')?.engine).toBe('agy')
    expect(w.toasts.at(-1)).toContain(`QA 每件工作先用 Antigravity（不分難易度從 ${labelOf(agyStart('qa'))} 起），沒過照分派表改用 Claude，從下一件工作開始。`)
    const text = await modelsText($, 'qa')
    expect(text).toMatch(/先 Antigravity，再 /)
    expect(text).toContain(`每件工作先用 Antigravity（不分難易度從 ${labelOf(agyStart('qa'))} 起），沒過照分派表改用 Claude；審查在 Claude 上`)
    await split($, w)
    expect(w.agyCli.runs).toHaveLength(1)
    expect(w.agyCli.runs[0]?.cwd).toBe(ROOT)
    expect(w.spawned.filter(s => s.subagentType === 'crew:qa')).toEqual([])
  })

  test('自己挑選 offers Antigravity beside Claude, its models from what agy lists; the one picked is kept', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    await start($)
    await press($, 'agy-check')
    await press($, 'mode-qa-fixed', 'qa')
    // The Codex module off, as crew ships: Claude and Antigravity.
    expect(await has($, 'fixed-qa-claude', 'qa')).toBe(true)
    expect(await has($, 'fixed-qa-codex', 'qa')).toBe(false)
    await press($, 'fixed-qa-agy', 'qa')
    expect(settingOf(w, 'qa')).toMatchObject({ mode: 'fixed', fixed: { engine: 'agy', model: agyStart('qa'), effort: '' } })
    const ui = await openModels($, 'qa')
    const pick = (await ui.find({ key: 'fixed-qa-model' })) as { props: { value: string; options: { value: string; label?: string }[] } } | undefined
    expect(pick?.props.value).toBe(agyStart('qa'))
    expect(pick?.props.options.map(o => o.value)).toEqual(LISTED.map(m => m.id))
    expect(pick?.props.options.map(o => o.label)).toEqual(LISTED.map(m => m.label))
    // No effort: agy takes none.
    expect(await ui.find({ key: 'fixed-qa-effort' })).toBeUndefined()
    const other = LISTED.find(m => m.id !== agyStart('qa'))?.id ?? ''
    await ui.select({ key: 'fixed-qa-model', value: other })
    await ui.unmount()
    expect(settingOf(w, 'qa')).toMatchObject({ mode: 'fixed', fixed: { engine: 'agy', model: other, effort: '' } })
    const text = await modelsText($, 'qa')
    expect(text).toContain(`固定 Antigravity ${labelOf(other)}`)
    expect(text).toMatch(/Antigravity 沒做完或現在不能用時，那件工作照分派表改在 Claude 上做/)
  })

  test('the tech lead set to 先用 Antigravity still reviews on Claude: no review runs on agy', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, { fullstack: { engine: 'claude' } })
    await planned($, w)
    expect(fullstackOnClaude(w)).toHaveLength(1)
    await press($, 'engine-techlead-agy', 'techlead')
    expect(settingOf(w, 'techlead')?.engine).toBe('agy')
    w.commit('TASK-001: 做好了')
    await done($, agentOf('fullstack'))
    await frame($)
    await settle(w)
    expect(w.agyCli.runs).toEqual([])
    const toTechlead = [...w.spawned.filter(s => s.subagentType === 'crew:techlead').map(s => s.prompt), ...w.sent.map(s => s.text)]
    expect(toTechlead.some(t => /TASK-001/.test(t) && /review_submit/.test(t))).toBe(true)
  })
})

describe('Antigravity in crew status and on crew’s web page', () => {
  test('crew status names the role on Antigravity, says whether agy can take work, and today’s tokens on it; the models tab says them too', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, { qa: { engine: 'agy' } })
    w.agyCli.answer = qaAnswers
    await start($)
    await split($, w)
    expect(w.agyCli.runs).toHaveLength(1)
    const status = String((await crew($, { action: 'status' })).result)
    expect(status).toMatch(/QA 先用 Antigravity（使用者選的，不分難易度從 .+ 起，沒過改用 Claude，Claude 下限 /)
    expect(status).toMatch(/Antigravity 可以用：全端在 Cursor 不能用、或那件工作在 Cursor 上做過時用，其他角色只有使用者設成先用 Antigravity 或固定 Antigravity 模型時用/)
    expect(status).toMatch(/今日 \S+ tok[^│]* · Antigravity \d/)
    const text = await modelsText($)
    expect(text.split('\n').some(l => /^今日 \S+ tok$/.test(l))).toBe(true)
  })

  test('the web page’s models tab, drawn from the same views, has the Antigravity row, its buttons and today’s tokens', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on, { web: true })
    signedInAgy(w, { qa: { engine: 'agy' } })
    w.agyCli.answer = qaAnswers
    await start($)
    for (let n = 0; n < 10 && w.web.started === 0; n++) await w.clock.advance(1_000)
    expect(w.web.started).toBeGreaterThan(0)
    await split($, w)
    expect(w.agyCli.runs).toHaveLength(1)
    const client = 'c-local-0001'
    w.web.say({ t: 'hello', client, tab: 'models', via: 'local' })
    await w.clock.advance(1_000)
    w.web.say({ t: 'press', client, key: 'agy-check', kind: 'press', id: 'p-1', via: 'local' })
    const frames = () =>
      w.web.posts
        .filter(p => p.url.endsWith('/_crew/frame'))
        .map(p => JSON.parse(p.body) as { client: string; frame: unknown })
        .filter(p => p.client === client)
        .map(p => JSON.stringify(p.frame))
    for (let n = 0; n < 10 && !frames().some(f => f.includes('✓ 已登入')); n++) await w.clock.advance(1_000)
    const last = frames().filter(f => f.includes('✓ 已登入')).at(-1) ?? ''
    expect(last).toContain('Antigravity')
    expect(last).toContain('"agy-check"')
    expect(last).toContain('"agy-off"')
    expect(last).toMatch(/今日 \S+ tok/)
    expect(last).toContain(`依難易度從 ${AGY_LADDER.map(labelOf).join(' → ')} 往上`)
    // What the press started goes to its end before the test does.
    await settle(w)
  })
})
