import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { causeOf, foundView, NO_BRAIN, REQS_TOLD } from './brainfix'
import { offsetFor } from './localday'
import { agentOf, build, checked, command, designed, done, paneText, PLAN, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * The 設定 tab's test commands the brain set: how the last run went for each,
 * even when it ran on a feature's own branch; the day it set them on this
 * computer's clock; and why crew asked the brain for them, as it was.
 */

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `s-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

type W = ReturnType<typeof world>

const FOUND = 'uv run python -m pytest -v'
const WITH = 'uv run --with pytest python -m pytest -v'
const PASSED = 'tests/test_plan.py::test_tc_001 PASSED\n1 passed in 0.10s'

const planned = async ($: Engine) => {
  await crew($, { action: 'start', path: 'docs/PRD.md' })
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
}

/** A command crew found that cannot run (pytest missing): crew asks the brain, which sets one it ran with Bash; crew runs it. */
const brainSetForBroken = async ($: Engine, on: On, w: W) => {
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: PASSED, stderr: '', interrupted: false } }))
  w.tests.stdout = 'Tests  5 passed (5)'
  w.git.grep = 'tests/test_plan.py\0TC-001\n'
  w.git.listed = ['pyproject.toml', 'uv.lock']
  w.git.blobs.set('pyproject.toml', '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n\n[dependency-groups]\ndev = ["pytest>=8"]\n')
  w.tests.by.set(FOUND, { stdout: '/repo/.venv/bin/python3: No module named pytest', exitCode: 1 })
  w.tests.by.set(WITH, { stdout: PASSED, exitCode: 0 })
  await start($)
  await planned($)
  await build($)
  await tested()
  await w.clock.advance(60_000)
  expect(w.prompts.filter(p => /測試指令跑不起來/.test(p))).toHaveLength(1)
  await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${WITH} 2>&1 | tail -20` } as never)
  expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/^換上了 1 條/)
  await tested()
  await w.clock.advance(1)
}

/** The lines of the 設定 tab about the brain's command: its source, how it last ran, and why the brain's stand. */
const brainLines = (text: string) => text.split('\n').filter(l => /大腦/.test(l) || /^上次：/.test(l))

/** How the brain's command last ran, as its row in the 設定 tab says: the line under its source. */
const brainLast = (text: string) => {
  const lines = text.split('\n')
  return lines[lines.findIndex(l => l.startsWith('來源：大腦從 ')) + 1]
}

type Ran = { sha: string; at: number; parts?: { cmd: string; exit: number; ms: number }[] }
type Work = { branch: string; ran?: Ran; features?: Record<string, { branch: string; ran?: Ran }> }

describe('the brain’s test commands in the 設定 tab', () => {
  test('(a) show how the last run went when it ran on a feature’s own branch, not 還沒跑過', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await brainSetForBroken($, on, w)
    const key = `work:${ROOT}:docs/PRD.md`
    const work = w.store.get(key) as Work
    const ran = work.ran
    expect(ran?.parts?.map(p => p.cmd)).toContain(WITH)
    const before = brainLast(await paneText($, 'settings'))
    expect(before).toMatch(new RegExp(`^上次：commit ${ran?.sha.slice(0, 7)}・exit 0・跑了 .+・紀錄在 \\.crew/runs$`))

    // Each feature on a branch of its own: the run is the feature's, and the PRD's own branch keeps an older one that ran nothing.
    w.store.set(key, { ...work, ran: { ...ran, at: (ran?.at ?? 0) - 60_000, parts: [] }, features: { 'F-001': { branch: 'crew/prd-f-001', ran } } })
    const after = await paneText($, 'settings')
    expect(brainLast(after)).toBe(before)
  })

  test('(b) give the day the brain set it on this computer’s clock, not UTC or Taiwan’s', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    // UTC is 10/15 here; on Pago Pago's clock (UTC-11) it is still 10/14.
    w.env.set('TZ', 'Pacific/Pago_Pago')
    await brainSetForBroken($, on, w)
    const lines = brainLines(await paneText($, 'settings'))
    expect(lines.join('\n')).toContain('大腦從 HANDOFF.md 找到、用 Bash 試跑過（10/14 換上）')

    // On UTC+14 a brain's command set on 12/7 by UTC was set on 12/8 there.
    const at = Date.UTC(2026, 11, 7, 12, 0, 0)
    const brain = { ...NO_BRAIN, list: [{ argv: WITH.split(' '), from: 'HANDOFF.md', at }] }
    const view = foundView({ broken: {} } as never, [], brain, undefined, true, offsetFor('Pacific/Kiritimati'))
    expect(view.rows.find(r => r.brain === true)?.src).toBe('大腦從 HANDOFF.md 找到、用 Bash 試跑過（12/8 換上）')
    expect(foundView({ broken: {} } as never, [], brain, undefined, true, offsetFor('UTC')).rows.find(r => r.brain === true)?.src).toBe('大腦從 HANDOFF.md 找到、用 Bash 試跑過（12/7 換上）')
  })

  test('(c) say crew found no command for those tests when it asked the brain for that, and that a found one could not run when it was so', { timeoutMs: 60_000 }, async ($, on) => {
    // crew found no command for Python tests under requirements.txt: it asked the brain to find one.
    const w = world($, on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: PASSED, stderr: '', interrupted: false } }))
    const CMD = 'python3 -m pytest -v tests'
    w.store.delete(`tests:${ROOT}`)
    w.git.listed = ['requirements.txt', 'tests/test_plan.py']
    w.git.blobs.set('requirements.txt', 'pytest==8.3.0\n')
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.tests.by.set(CMD, { stdout: PASSED, exitCode: 0 })
    await start($)
    await planned($)
    await $.command.run(command('answer Q-03 先不設定'))
    await build($, undefined, agentOf('fullstack'))
    await w.clock.advance(60_000)
    expect(w.prompts.filter(p => /請你找一次/.test(p))).toHaveLength(1)
    await checked($)
    await tested()
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${CMD} 2>&1 | tail -20` } as never)
    expect(String((await crew($, { action: 'testcmd', text: CMD, path: 'requirements.txt' })).result)).toMatch(/^換上了 1 條/)
    expect(w.store.get(`brain:${ROOT}`)).toMatchObject({ cause: 'none' })
    const text = brainLines(await paneText($, 'settings')).join('\n')
    expect(text).toContain('crew 在專案裡找不到某些測試的指令，所以請大腦找一次。大腦從專案找出這條、用 Bash 試跑過再換上，排在你設定的後面。按［不要跑這條］就拿掉。拿掉之後，那些測試不會跑，沒有結果的 test case 在測試那一關算缺口。要跑的話，在上面自己加一條指令。')
    expect(text).not.toContain('crew 找到的跑不起來')
  })

  test('(c) a found command that could not run reads as before', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await brainSetForBroken($, on, w)
    expect((w.store.get(`brain:${ROOT}`) as { cause?: string }).cause).toBeUndefined()
    const text = brainLines(await paneText($, 'settings')).join('\n')
    expect(text).toContain('crew 找到的跑不起來，大腦從專案找出這條、用 Bash 試跑過再換上，排在你設定的後面。按［不要跑這條］就拿掉，之後跑不起來的改問你。')
    expect(text).not.toContain('找不到某些測試的指令')
  })

  test('(c) why crew asked the brain, from what it told it, and kept across the brain’s own commands that could not run', () => {
    const told = (keys: string[]) => Object.fromEntries(keys.map(k => [k, { why: 'x', at: 0, tries: 1 }]))
    expect(causeOf({ ...NO_BRAIN, told: told(['py:']) })).toBeUndefined()
    expect(causeOf({ ...NO_BRAIN, told: told([`${REQS_TOLD}`]) })).toBe('none')
    expect(causeOf({ ...NO_BRAIN, told: told([`${REQS_TOLD}svc`, 'py:']) })).toBe('both')
    // One of the brain's own that could not run: the cause stays as when it set it.
    expect(causeOf({ ...NO_BRAIN, cause: 'none', told: told(['brain:0123abcd']) })).toBe('none')
    expect(causeOf({ ...NO_BRAIN, cause: 'both', told: told(['brain:0123abcd']) })).toBe('both')
    expect(causeOf({ ...NO_BRAIN, told: told(['brain:0123abcd']) })).toBeUndefined()
    expect(causeOf({ ...NO_BRAIN, cause: 'none', told: told(['brain:0123abcd', 'py:']) })).toBe('both')
  })
})
