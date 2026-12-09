import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { command, designed, done, PLAN, SPLIT, start, tested, world, write } from './world'

/**
 * Work for a full-stack whose run is under way, when crew cannot look at its
 * worktree just then (git cannot run): the run goes on, and the work waits
 * in the lane's inbox for its end, as it does when a prep or a merge holds it.
 */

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

const status = async ($: Engine): Promise<string> => (await $.command.run(command('status'))).text ?? ''

describe('work for a full-stack at work, when its worktree cannot be looked at', () => {
  test('waits in its inbox and leaves the run as it is: handed over when the run ends', async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    // The full-stack is at work on TASK-001, and asks the person something.
    expect(await status($)).toMatch(/全端 請實作/)
    const asked = await $.tool.call({ tool: 'mcp__crew__ask_person', tool_use_id: 'q', agentId: 'a-fullstack-5', question: '報表要用哪一種格式？', item: 'TASK-001' } as never)
    const id = /Q-\d+/.exec(String((asked as { result: unknown }).result))?.[0] ?? ''
    expect(id).not.toBe('')
    const before = w.sent.filter(m => m.to === 'a-fullstack-5').length
    // git cannot run for a moment (as under load) just as the person's answer goes to the builder.
    w.git.repo = false
    await $.command.run(command(`answer ${id} 用 CSV`))
    w.git.repo = true
    // Its run goes on: the lane is not marked as one that could not start, and the answer waits for the run's end.
    expect(await status($)).toMatch(/全端 請實作/)
    expect(w.toasts.some(t => /全端沒有開始：這個資料夾不是 git repo/.test(t))).toBe(true)
    expect(w.sent.filter(m => m.to === 'a-fullstack-5').length).toBe(before)
    // The run ends: the answer goes to it then.
    w.commit('TASK-001: 方案頁')
    await done($, 'a-fullstack-5')
    for (let i = 0; i < 5; i += 1) await tested()
    expect(w.sent.filter(m => m.to === 'a-fullstack-5').some(m => m.text.includes('用 CSV'))).toBe(true)
  })
})
