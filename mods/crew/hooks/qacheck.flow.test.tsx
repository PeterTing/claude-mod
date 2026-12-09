import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { APP_YES } from './live'
import { agentOf, APP_CMD, APP_URL, build, command, designed, done, PLAN, qaDone, reportShots, ROOT, SPLIT, start, world, write } from './world'

/** QA's suggested app settings and the end of QA's check: what crew keeps and runs after. */

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
}

type Question = { id: string; status: string; app?: { proposal?: { start: string[]; url: string; stop?: string[] } } }
const questions = (w: { store: Map<string, unknown> }): Question[] => (w.store.get(`state:${ROOT}`) as { questions?: Question[] } | undefined)?.questions ?? []

const frames = async ($: Engine, w: ReturnType<typeof world>, until: () => boolean, most = 8) => {
  for (let n = 0; n < most && !until(); n++) {
    await w.clock.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-q-${Math.random()}`, reason: 'answer' } as never)
  }
}

const setup = ($: Engine, agentId: string, over: Record<string, unknown> = {}) =>
  $.tool.call({
    tool: 'mcp__crew__app_setup',
    tool_use_id: `s-${Math.random()}`,
    agentId,
    start: 'npm run dev',
    url: 'http://localhost:3000',
    where_start: 'package.json 的 scripts.dev',
    where_url: 'README.md 的「本機開發」',
    accounts_none: '這個 app 不用登入',
    ...over,
  } as never) as Promise<{ result: unknown }>

/** A stop command the person set once, then QA finds how to start the app again and suggests its settings: the card the person presses. */
const suggested = async ($: Engine, w: ReturnType<typeof world>, over: Record<string, unknown> = {}): Promise<string> => {
  await start($)
  await $.command.run(command('stop-command docker compose down'))
  expect(w.store.get(`stop:${ROOT}`)).toEqual({ argv: ['docker', 'compose', 'down'] })
  await planned($)
  await build($)
  await frames($, w, () => agentOf('finder') !== 'a-finder-0')
  const finder = agentOf('finder')
  expect(String((await setup($, finder, over)).result)).toMatch(/收到/)
  await qaDone($, finder)
  return questions(w).find(x => x.app !== undefined && x.status === 'open')?.id ?? ''
}

describe('QA’s suggested app settings', () => {
  test('with no stop command, pressing to take them clears the one set before, and says so', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const q = await suggested($, w)
    expect(q).not.toBe('')
    const said = (await $.command.run(command(`answer ${q} ${APP_YES}`))).text
    expect(said).toMatch(/已照 QA 的建議設定 app/)
    expect(said).toMatch(/原本的關掉指令（docker compose down）已清除，要用的話到「設定」分頁再設/)
    expect(w.store.get(`stop:${ROOT}`)).toBeUndefined()
    expect((await $.command.run(command('stop-command'))).text).toMatch(/還沒有設定關掉 app 的指令/)
  })

  test('with a stop command, pressing to take them keeps the one QA suggested', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const q = await suggested($, w, { start: 'docker compose up -d', stop: 'docker compose stop', where_stop: 'README.md 的「關掉」' })
    const said = (await $.command.run(command(`answer ${q} ${APP_YES}`))).text
    expect(said).toMatch(/已照 QA 的建議設定 app/)
    expect(said).not.toMatch(/原本的關掉指令/)
    expect(w.store.get(`stop:${ROOT}`)).toEqual({ argv: ['docker', 'compose', 'stop'] })
  })
})

const BOARD = `${ROOT}/.crew/prd-tracker.json`
type Check = { state?: string; round?: number }
const checksOf = (w: { store: Map<string, unknown> }): Record<string, Check> => (w.store.get(`state:${ROOT}`) as { flow?: { checks?: Record<string, Check> } } | undefined)?.flow?.checks ?? {}

/** Built and the app set: the engine's frames until QA's first check in the app is under way; its agent and feature. */
const checking = async ($: Engine, w: ReturnType<typeof world>): Promise<{ qa: string; feature: string }> => {
  await start($)
  await planned($)
  await build($)
  await $.command.run(command(`start-command ${APP_CMD}`))
  await $.command.run(command(`app-url ${APP_URL}`))
  let finder = ''
  for (let n = 0; n < 20 && agentOf('checker') === 'a-checker-0'; n++) {
    await w.clock.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-c-${n}`, reason: 'answer' } as never)
    if (agentOf('finder') !== 'a-finder-0' && agentOf('finder') !== finder) {
      finder = agentOf('finder')
      await done($, finder)
    }
  }
  const feature = /請在 app 裡實際操作 (\S+)/.exec(w.spawned.filter(x => x.subagentType === 'crew:checker').at(-1)?.prompt ?? '')?.[1] ?? ''
  return { qa: agentOf('checker'), feature }
}

describe('the board as QA’s check ends', () => {
  test('read again while it cannot be read: once it can, the flow hears the check and the feature goes on', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const { qa, feature } = await checking($, w)
    expect(feature).not.toBe('')
    expect(String((await reportShots($, qa)).result)).toMatch(/^收到 /)
    // As QA's run ends, the board is midway through another write.
    const good = w.disk.get(BOARD) ?? ''
    w.disk.set(BOARD, '{ broken')
    await done($, qa)
    await w.clock.advance(500)
    expect(checksOf(w)[feature]?.state).toBe('running')
    // Readable again before crew's last look: the flow hears how the check went.
    w.disk.set(BOARD, good)
    for (let n = 0; n < 4 && checksOf(w)[feature]?.state === 'running'; n++) await w.clock.advance(2_000)
    expect(checksOf(w)[feature]?.state).not.toBe('running')
  })

  test('still unreadable: the person is told, the result is let go, and taking the flow up again once it is fixed checks the feature again', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const { qa, feature } = await checking($, w)
    expect(String((await reportShots($, qa)).result)).toMatch(/^收到 /)
    const good = w.disk.get(BOARD) ?? ''
    w.disk.set(BOARD, '{ broken')
    const checkers = w.spawned.filter(s => s.subagentType === 'crew:checker').length
    await done($, qa)
    for (let n = 0; n < 6; n++) await w.clock.advance(2_000)
    expect(w.toasts.some(t => t.includes(`QA 看完 ${feature}，但 crew 讀不到看板，這一輪的結果沒有記下`) && t.includes('讀不懂'))).toBe(true)
    expect(checksOf(w)[feature]?.state).toBe('running')
    // Fixed, and taken up again: QA checks the same feature again.
    w.disk.set(BOARD, good)
    await $.command.run(command('resume'))
    for (let n = 0; n < 10 && w.spawned.filter(s => s.subagentType === 'crew:checker').length === checkers; n++) {
      await w.clock.advance(10_000)
      await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-r-${n}`, reason: 'answer' } as never)
    }
    const again = w.spawned.filter(s => s.subagentType === 'crew:checker')
    expect(again.length).toBe(checkers + 1)
    expect(again.at(-1)?.prompt).toContain(`請在 app 裡實際操作 ${feature}`)
  })
})
