import { describe, expect, test, type Engine } from 'claude-code/testing'

import { readAgyModels } from './agy'
import { AGY_LADDER, AGY_TIER, agyRung } from './agytable'
import { AGY_MODELS_OUT } from './agysamples'
import { agyAnswers, builds, signedInAgy } from './agyworld'
import { CURSOR_MODULE } from './cursorswitch'
import { answers, frame, fullstackOnClaude, planned, settle } from './cursorworld'
import { agentOf, approve, command, designed, done, paneText, paneUi, PLAN, ROOT, SPLIT, start, textOf, world, write } from './world'

/**
 * The routing table's order for the full-stack (D4, 2026-12-07 evaluation):
 * Cursor → Antigravity → Claude. Antigravity takes the full-stack's work only
 * when crew picks the engine: Cursor does not take it then (out, off), or that
 * piece was tried on Cursor before, and then it starts a rung higher. A run
 * that fails on Cursor goes to Claude as it always did. No other role goes to
 * Antigravity unless the person sets it there.
 */

type W = ReturnType<typeof world>

/** The model a run on agy was given. */
const modelOf = (w: W, n: number): string | undefined => {
  const argv = w.agyCli.runs[n]?.argv
  return argv?.[(argv?.indexOf('--model') ?? -2) + 1]
}

/** A model as crew's agy in these tests lists it (crew's own names live in the mod, not in this file). */
const agyLabel = (id: string): string => readAgyModels(AGY_MODELS_OUT).models.find(m => m.id === id)?.label ?? id

/** Cursor builds whatever task its run names, leaving a commit for it on the branch of the worktree it ran in. */
const cursorBuilds = (w: W) => {
  w.cursorCli.answer = (argv, cwd) => {
    const task = /請實作 (TASK-\d+)/.exec(argv.at(-1) ?? '')?.[1] ?? ''
    w.commit(`${task}: 做好了`, w.git.worktrees.get(cwd ?? '') ?? 'crew/prd')
    return { lines: answers({ report: `${task} 做好了` }) }
  }
}

/** The run of Cursor or agy that took up the Tech lead's changes on TASK-001: its prompt names the reason. */
const REASON = '缺少錯誤處理的畫面'

/** The model the board's pane gives a task: the third line after its id. */
const routeOf = (board: string, id: string): string | undefined => {
  const lines = board.split('\n')
  const at = lines.indexOf(id)
  return at === -1 ? undefined : lines[at + 3]
}

describe('the full-stack on the table’s order: Cursor → Antigravity → Claude', () => {
  test('(1) Cursor can take it: the full-stack’s task runs on Cursor; agy runs nothing', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    cursorBuilds(w)
    w.agyCli.answer = builds(w)
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.cursorCli.runs[0]?.argv.at(-1)).toMatch(/請實作 TASK-001/)
    expect(w.agyCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toEqual([])
  })

  test('(2) a task Cursor built, sent back: the fix goes to Antigravity a rung higher (not Claude); agy failing it too, it goes to Claude, and later work on it stays there', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    cursorBuilds(w)
    w.agyCli.answer = () => ({ stderr: 'Error: something broke\n', code: 1 })
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    await frame($)
    await settle(w)
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', REASON)
    await frame($)
    await settle(w)
    // Its second try: on Antigravity, a rung above where an S task starts.
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.agyCli.runs).toHaveLength(1)
    expect(w.agyCli.runs[0]?.argv[2]).toMatch(/TASK-001[\s\S]*缺少錯誤處理的畫面/)
    expect(modelOf(w, 0)).toBe(AGY_LADDER[agyRung('fullstack', 'S') + 1])
    expect(modelOf(w, 0)).not.toBe(AGY_TIER.S)
    // agy did not get through: the work goes to Claude, as any miss of agy's does.
    await frame($)
    await settle(w)
    expect(fullstackOnClaude(w)).toHaveLength(1)
    expect(fullstackOnClaude(w)[0]?.prompt).toMatch(/這件原本在 Antigravity 上做，沒有完成/)
    // Tried on both: sent back again, it stays on Claude, with no run of either.
    w.commit('TASK-001: 補上錯誤處理')
    await done($, agentOf('fullstack'))
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', '錯誤訊息還是空的')
    await frame($)
    await settle(w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.agyCli.runs).toHaveLength(1)
  })

  test('a run that fails on Cursor goes to Claude at once, as it always did: no agy run for it', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.cursorCli.answer = () => ({ stderr: 'Error: something broke\n', code: 1 })
    w.agyCli.answer = builds(w)
    await planned($, w)
    await frame($)
    await settle(w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toHaveLength(1)
    expect(w.agyCli.runs).toEqual([])
  })

  test('a task tried on Cursor before (its record kept): Antigravity takes it a rung higher, an L task on the third rung', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    cursorBuilds(w)
    w.agyCli.answer = builds(w)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    w.store.set(`cursor:tried:${ROOT}`, ['docs/PRD.md#fullstack:TASK-001', 'docs/PRD.md#fullstack:TASK-002'])
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await designed($)
    await write($, 'a-techlead-4', [{ ...PLAN[0], size: 'L' }, PLAN[1]])
    await done($, 'a-techlead-4')
    await settle(w)
    expect(w.cursorCli.runs).toEqual([])
    expect(w.agyCli.runs).toHaveLength(1)
    // L starts on the second rung; tried on Cursor, on the third.
    expect(modelOf(w, 0)).toBe(AGY_LADDER[2])
    expect(modelOf(w, 0)).not.toBe(AGY_TIER.L)
    expect(fullstackOnClaude(w)).toEqual([])
    // TASK-002 (S), tried on Cursor too and not started: with crew's Cursor checked and signed in, the board plans it on Antigravity a rung above S's.
    const ui = await paneUi($)
    await ui.press({ key: 'tab-models' })
    await ui.press({ key: 'cursor-check' })
    await ui.unmount()
    expect(routeOf(await paneText($, 'board'), 'TASK-002')).toContain(agyLabel(AGY_LADDER[agyRung('fullstack', 'S') + 1] ?? ''))
  })

  test('(3) crew’s Cursor not signed in, Antigravity signed in: the full-stack goes straight to Antigravity, by the work’s size', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.cursorCli.loggedIn = false
    w.agyCli.answer = builds(w)
    await planned($, w, [{ ...PLAN[0], size: 'XL' }, PLAN[1]])
    expect(w.cursorCli.runs).toEqual([])
    expect(w.agyCli.runs).toHaveLength(1)
    expect(w.agyCli.runs[0]?.argv[2]).toMatch(/請實作 TASK-001/)
    expect(modelOf(w, 0)).toBe(AGY_TIER.XL)
    expect(fullstackOnClaude(w)).toEqual([])
  })

  test('(3) the Cursor module off: the full-stack goes to Antigravity on the first rung for an S task, and the board says so', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.store.set(CURSOR_MODULE, { on: false })
    w.agyCli.answer = builds(w)
    await planned($, w)
    expect(w.cursorCli.runs).toEqual([])
    expect(w.agyCli.runs).toHaveLength(1)
    expect(modelOf(w, 0)).toBe(AGY_TIER.S)
    expect(modelOf(w, 0)).toBe(AGY_LADDER[0])
    expect(fullstackOnClaude(w)).toEqual([])
    // The next task, not started, is planned on Antigravity's model for its size.
    expect(routeOf(await paneText($, 'board'), 'TASK-002')).toMatch(/Gemini 4 Hydrogen \(High\)/)
  })

  test('the full-stack set to 先用 Cursor by the person is on the same order: Cursor not signed in, its task goes to Antigravity', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, { fullstack: { engine: 'cursor' } })
    w.cursorCli.loggedIn = false
    w.agyCli.answer = builds(w)
    await planned($, w)
    expect(w.cursorCli.runs).toEqual([])
    expect(w.agyCli.runs).toHaveLength(1)
    expect(modelOf(w, 0)).toBe(AGY_TIER.S)
    expect(fullstackOnClaude(w)).toEqual([])
  })

  test('the full-stack the person set on Claude stays there, Cursor out and agy signed in', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, { fullstack: { engine: 'claude' } })
    w.cursorCli.loggedIn = false
    w.agyCli.answer = builds(w)
    await planned($, w)
    expect(w.cursorCli.runs).toEqual([])
    expect(w.agyCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toHaveLength(1)
  })

  test('a role the person set to 先用 Antigravity (QA) starts on the second rung, its work being judgement, whatever its size', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, { qa: { engine: 'agy' } })
    w.agyCli.answer = () => ({
      lines: agyAnswers({ report: '兩條驗收條件都有 test case 了', actions: [{ tool: 'board_write', input: JSON.stringify({ ops: [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }] }) }] }),
    })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await settle(w)
    expect(w.agyCli.runs).toHaveLength(1)
    expect(w.agyCli.runs[0]?.cwd).toBe(ROOT)
    expect(modelOf(w, 0)).toBe(AGY_LADDER[1])
    expect(modelOf(w, 0)).not.toBe(AGY_LADDER[0])
  })

  test('(4) neither can take it (Cursor off, agy signed out): the full-stack is on Claude as it was, agy runs nothing', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.store.set(CURSOR_MODULE, { on: false })
    w.agyCli.signedOut = true
    w.agyCli.answer = builds(w)
    await planned($, w)
    expect(w.cursorCli.runs).toEqual([])
    expect(w.agyCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toHaveLength(1)
  })

  test('(5) the PM, nobody having set it there, never runs on Antigravity, though agy is signed in and Cursor off; nor do QA, UI/UX or the Tech lead', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.store.set(CURSOR_MODULE, { on: false })
    w.agyCli.answer = builds(w)
    await planned($, w)
    for (const role of ['pm', 'qa', 'uiux', 'techlead']) expect(w.spawned.some(s => s.subagentType === `crew:${role}`)).toBe(true)
    // agy's one run is the full-stack's task.
    expect(w.agyCli.runs).toHaveLength(1)
    expect(w.agyCli.runs[0]?.argv[2]).toMatch(/請實作 TASK-001/)
    expect(w.agyCli.runs[0]?.cwd).not.toBe(ROOT)
  })
})

/** The models tab's text with the full-stack's row open. */
const fullstackModels = async ($: Engine): Promise<string> => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-models' })
  const row = (await ui.find({ key: 'models-fullstack' })) as { props: { variant?: string } } | undefined
  if (row?.props.variant !== 'primary') await ui.press({ key: 'models-fullstack' })
  const text = await textOf(ui)
  await ui.unmount()
  return text
}

describe('the table’s order as the pane and crew status say it', () => {
  test('Cursor signed in: the full-stack is on Cursor first, Antigravity next; the Antigravity row says the full-stack’s order and ladder', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    await start($)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-models' })
    await ui.press({ key: 'agy-check' })
    await ui.press({ key: 'cursor-check' })
    await ui.unmount()
    const ladder = AGY_LADDER.map(agyLabel).join(' → ')
    expect(ladder).toBe('Gemini 4 Hydrogen (High) → Gemini 4 Neon (High) → Claude Opus 5.5 (Medium)')
    const text = await fullstackModels($)
    expect(text).toMatch(/先 Composer 2\.5，再 Antigravity，再 /)
    expect(text).toContain('每件工作先用 Cursor 的 Composer 2.5，沒過照分派表改用 Claude；Cursor 不能用、或那件工作在 Cursor 上做過時，先用 Antigravity')
    expect(text).toContain(`全端預設的順序是 Cursor → Antigravity → Claude：Cursor 不能用、或那件工作在 Cursor 上做過時改用 Antigravity，依難易度從 ${ladder} 往上`)
    const status = String(((await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'ar-1', action: 'status' } as never)) as { result: unknown }).result)
    expect(status).toContain('全端 先用 Cursor（系統預設，沒過改用 Claude；Cursor 不能用或那件工作在 Cursor 上做過時先用 Antigravity，依難易度從 Gemini 4 Hydrogen (High) 起，在 Cursor 上做過的從高一階開始，')
  })

  test('Cursor not signed in: the full-stack is said to be on Antigravity now, by its ladder', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.cursorCli.loggedIn = false
    await start($)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-models' })
    await ui.press({ key: 'agy-check' })
    await ui.press({ key: 'cursor-check' })
    await ui.unmount()
    const text = await fullstackModels($)
    expect(text).toContain(`先用 Cursor，但 crew 的 Cursor 現在不能用（還沒登入），工作先用 Antigravity（依難易度：${AGY_LADDER.map(agyLabel).join(' → ')}），沒過照分派表改用 Claude；審查在 Claude 上`)
    // crew status says the full-stack's order and that Cursor is not signed in, as it says Cursor's state for every role.
    const status = String(((await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'ar-2', action: 'status' } as never)) as { result: unknown }).result)
    expect(status).toContain('全端 先用 Cursor（系統預設，沒過改用 Claude；Cursor 不能用或那件工作在 Cursor 上做過時先用 Antigravity，')
    expect(status).toContain('crew 的 Cursor 還沒登入')
  })

  test('the Cursor module off: the pane and crew status say the full-stack is on Antigravity first, by the table', async ($, on) => {
    const w = world($, on)
    signedInAgy(w, {})
    w.store.set(CURSOR_MODULE, { on: false })
    await start($)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-models' })
    await ui.press({ key: 'agy-check' })
    await ui.unmount()
    const text = await fullstackModels($)
    expect(text).toMatch(/先 Antigravity，再 /)
    expect(text).toContain(`每件工作先用 Antigravity（系統預設，依難易度：${AGY_LADDER.map(agyLabel).join(' → ')}），沒過照分派表改用 Claude；審查在 Claude 上`)
    const status = String(((await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'ar-3', action: 'status' } as never)) as { result: unknown }).result)
    expect(status).toContain('全端 先用 Antigravity（系統預設，Cursor 不能用，依難易度從 Gemini 4 Hydrogen (High) 起，沒過改用 Claude，')
    // No other role is said to be on it.
    expect(status).toMatch(/PM Claude（系統預設/)
  })
})
