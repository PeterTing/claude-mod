import type { Engine } from 'claude-code/testing'
import { describe, expect, test } from 'claude-code/testing'

import { answers, fullstackOnClaude, planned, settle, signedIn } from './cursorworld'
import { command, designed, done, PLAN, paneText, paneUi, ROOT, SPLIT, start, textOf, world, write } from './world'

/**
 * What crew says of Cursor where it decides which roles take Cursor's turn:
 * the brain's tune of a role that goes to Cursor first (it takes the role off
 * Cursor, and says so), crew status and the models tab as the person set each
 * role, crew's Cursor not yet checked, and the board's model for a task not
 * started.
 */

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `cw-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

/** The models tab, with one role's row opened when `role` is given. */
const modelsText = async ($: Engine, role?: string) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-models' })
  if (role !== undefined) {
    const row = (await ui.find({ key: `models-${role}` })) as { props: { variant?: string } } | undefined
    if (row?.props.variant !== 'primary') await ui.press({ key: `models-${role}` })
  }
  const text = await textOf(ui)
  await ui.unmount()
  return text
}

/** A press in the models tab, with one role's row opened when `role` is given. */
const pressModels = async ($: Engine, key: string, role?: string) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-models' })
  if (role !== undefined) {
    const row = (await ui.find({ key: `models-${role}` })) as { props: { variant?: string } } | undefined
    if (row?.props.variant !== 'primary') await ui.press({ key: `models-${role}` })
  }
  await ui.press({ key })
  await ui.unmount()
}

/** A PRD split, tested and designed: the tech lead's plan, and so the full-stack's first task, still to come. */
const designedOnly = async ($: Engine) => {
  await start($)
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
}

/** The tech lead's plan: the full-stack's first task goes out. */
const plan = async ($: Engine, w: ReturnType<typeof world>) => {
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
  await settle(w)
}

/** The model the board gives a task: its row is its id, its title, its role, then its tier and model. */
const routeOf = (board: string, id: string): string | undefined => {
  const lines = board.split('\n')
  const at = lines.indexOf(id)
  return at === -1 ? undefined : lines[at + 3]
}

const STAYS = '這個角色的工作不再先用 Cursor，都在 Claude 上；要回去，到「模型」分頁按「先用」的［Cursor］'

describe('the brain’s tune of a role that takes Cursor’s turn first', () => {
  test('engine claude is a move: asked with what it takes off Cursor, the work then runs on Claude, and the person’s Cursor brings it back', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = () => ({ lines: answers({ report: '做好了', commit: 'TASK-001: 方案頁' }) })
    await designedOnly($)
    // crew's Cursor checked and signed in: the full-stack's work would go there first.
    await pressModels($, 'cursor-check')
    const r = String((await crew($, { action: 'tune', role: 'fullstack', engine: 'claude', text: 'Cursor 做的一直被退回' })).result)
    expect(r).not.toMatch(/已經在 Claude 上/)
    expect(r).toMatch(new RegExp(`已提出，等使用者在面板的「模型的事」回答（M-\\d+）：全端之後的工作改用 Claude[^\\n]*。核准後${STAYS}。`))
    const id = /（(M-\d+)）/.exec(r)?.[1] ?? ''
    expect(id).not.toBe('')
    let ui = await paneUi($)
    expect(await textOf(ui)).toMatch(new RegExp(`${id} 大腦想把全端換到 Claude[^\\n]*：Cursor 做的一直被退回。核准後${STAYS}`))
    await ui.press({ key: `model-yes-${id}` })
    await ui.unmount()
    await plan($, w)
    // The brain's engine holds the full-stack on Claude: no Cursor run.
    expect(w.cursorCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toHaveLength(1)
    expect(await modelsText($, 'fullstack')).toMatch(/先用 Cursor，但大腦調整了這個角色的引擎或模型（Cursor 做的一直被退回），工作在 Claude 上；要回去，按「先用」的［Cursor］/)
    // The task not started is on Claude on the board while the brain's move stands.
    expect(routeOf(await paneText($, 'board'), 'TASK-002')).toBe('易 Sonnet 5.5・high')
    // The person's 先用 Cursor: the brain's move goes, and the next task is on Composer 2.5 again.
    await pressModels($, 'engine-fullstack-cursor', 'fullstack')
    expect(await modelsText($, 'fullstack')).toMatch(/每件工作先用 Cursor 的 Composer 2\.5，沒過照分派表改用 Claude/)
    expect(routeOf(await paneText($, 'board'), 'TASK-002')).toBe('易 Composer 2.5')
  })

  test('a model alone takes the role off Cursor too: the question and the reply say so, and so does a move the brain takes alone', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    await designedOnly($)
    await pressModels($, 'cursor-check')
    const r = String((await crew($, { action: 'tune', role: 'fullstack', model: 'opus', text: '省一點 Cursor' })).result)
    expect(r).toMatch(new RegExp(`已提出，等使用者在面板的「模型的事」回答（M-\\d+）：全端之後的工作改用 Opus 5\\.5。核准後${STAYS}。`))
    const id = /（(M-\d+)）/.exec(r)?.[1] ?? ''
    const ui = await paneUi($)
    expect(await textOf(ui)).toMatch(new RegExp(`${id} 大腦想把全端改用 Opus 5\\.5：省一點 Cursor。核准後${STAYS}`))
    await ui.press({ key: `model-no-${id}` })
    await ui.unmount()
    // The brain acting alone, as the person let it: its reply says what changed.
    w.store.set(`settings:${ROOT}`, { ...(w.store.get(`settings:${ROOT}`) as object), askBeforeSwitch: false })
    const alone = String((await crew($, { action: 'tune', role: 'fullstack', model: 'opus', text: '省一點 Cursor' })).result)
    expect(alone).toMatch(new RegExp(`已處置（DEC-\\d+）：全端之後的工作改用 Opus 5\\.5。之後${STAYS}。`))
    // Once off Cursor, a further move says nothing of it.
    const again = String((await crew($, { action: 'tune', role: 'fullstack', effort: 'xhigh', text: '再高一點' })).result)
    expect(again).not.toMatch(/先用 Cursor/)
  })

  test('crew’s Cursor not signed in at its last check: engine claude moves nothing, and a model says nothing of Cursor', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.loggedIn = false
    await designedOnly($)
    await pressModels($, 'cursor-check')
    expect(String((await crew($, { action: 'tune', role: 'fullstack', engine: 'claude' })).result)).toMatch(/全端已經在 Claude 上，沒有換/)
    expect(String((await crew($, { action: 'tune', role: 'fullstack', model: 'opus', text: 'x' })).result)).not.toMatch(/先用 Cursor/)
  })
})

describe('which roles take Cursor first, as the person set them', () => {
  test('crew status and the models tab name the roles set to 先用 Cursor, not the full-stack set to Claude', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { fullstack: { engine: 'claude' }, qa: { engine: 'cursor' } } })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await pressModels($, 'cursor-check')
    const status = String((await crew($, { action: 'status' })).result)
    expect(status).toMatch(/QA 先用 Cursor（系統預設，使用者選的，沒過改用 Claude，Claude 下限 Sonnet 5\.5・medium）/)
    expect(status).not.toMatch(/全端 先用 Cursor/)
    expect(status).toMatch(/全端 Claude（系統預設，下限 Sonnet 5\.5・high）/)
    expect(status).toMatch(/Cursor 可以用：先用 Cursor 的角色每件工作先用 Composer 2\.5，沒過照分派表改用 Claude（tune 不能換到 Cursor；調了引擎或模型的角色不再先用 Cursor）/)
    expect(status).not.toMatch(/全端的每件工作/)
    const models = await modelsText($)
    expect(models).not.toMatch(/全端的每件工作/)
    expect(models).not.toMatch(/其他角色都在 Claude 上/)
    expect(models).not.toMatch(/規劃、設計、審查、QA，和 Cursor 沒做完的工作，都在 Claude 上/)
    expect(models).toMatch(/審查、沒有先用 Cursor 的角色的工作，和 Cursor 沒做完的工作，都在 Claude 上。/)
    expect(models).toMatch(/先用 Cursor 的角色（預設是全端，各角色的「先用」可以改）每件工作先用 Composer 2\.5 做/)
  })

  test('by default the full-stack alone takes Cursor first, in crew status', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await pressModels($, 'cursor-check')
    const status = String((await crew($, { action: 'status' })).result)
    expect(status).toMatch(/全端 先用 Cursor（系統預設，沒過改用 Claude，Claude 下限 Sonnet 5\.5・high）/)
    expect(status).toMatch(/PM Claude（系統預設，下限 Sonnet 5\.5・high）/)
  })
})

describe('crew’s Cursor not yet checked', () => {
  test('the models tab says crew checks it before the work, not that Cursor is missing or the work is on Claude', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    await start($)
    // The check the models tab starts holds before its sign-in question: the tab is drawn with Cursor not yet checked, as after a restart.
    w.slow.run = { argv0: '/bin/mkdir', ms: 60_000, held: 0 }
    const models = await modelsText($, 'fullstack')
    expect(w.slow.run.held).toBe(1)
    expect(models).toMatch(/還沒檢查/)
    expect(models).toMatch(/crew 還沒檢查它的 Cursor：下一件先用 Cursor 的工作開始前會自己檢查，也可以按［重新檢查］。/)
    expect(models).toMatch(/先用 Cursor（開始工作前 crew 會先檢查能不能用）/)
    expect(models).not.toMatch(/裝好 Cursor 的命令列工具/)
    expect(models).not.toMatch(/工作都在 Claude 上/)
  })
})

describe('the board’s model for a task not started', () => {
  test('Composer 2.5 while crew’s Cursor takes the full-stack’s work; the task Cursor built is not', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = () => ({ lines: answers({ report: '做好了', commit: 'TASK-001: 方案頁' }) })
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    const board = await paneText($, 'board')
    expect(routeOf(board, 'TASK-002')).toBe('易 Composer 2.5')
    // Tried on Cursor already: any later work on it is on Claude.
    expect(routeOf(board, 'TASK-001')).toBe('易 Sonnet 5.5・high')
  })
})
