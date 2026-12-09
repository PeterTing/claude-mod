import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { build, checked, command, designed, done, PLAN, SPLIT, start, termChecked, world, write } from './world'

/** The label of QA's run in Claude Code's task list says where QA checks: in a terminal, or operating the app. */

const terminal = (on: On) =>
  on('tool.call', { tool: 'Bash' }, (_$, e: any) => ({ result: { stdout: `Hello, ${String(e.command).split(' ').pop()}`, stderr: '', interrupted: false } }))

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

describe('the label of QA’s run', () => {
  test('in a terminal: crew QA 在終端機驗證', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    await start($)
    await planned($)
    await $.command.run(command('no-app'))
    await build($)
    await termChecked($)
    const runs = w.spawned.filter(s => s.subagentType === 'crew:runner')
    expect(runs.length).toBeGreaterThan(0)
    for (const s of runs) expect(s.description).toBe('crew QA 在終端機驗證')
  })

  test('in the app: crew QA 實際操作, as before', async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    await build($)
    await checked($)
    const runs = w.spawned.filter(s => s.subagentType === 'crew:checker')
    expect(runs.length).toBeGreaterThan(0)
    for (const s of runs) expect(s.description).toBe('crew QA 實際操作')
  })
})
