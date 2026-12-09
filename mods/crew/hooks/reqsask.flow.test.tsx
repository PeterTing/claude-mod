import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { BRAIN_WAIT_MS, REQS_GAVE_SAID } from './brainfix'
import { HEARTBEAT_MS } from './live'
import { agentOf, build, checked, command, designed, done, PLAN, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * Python tests under requirements.txt with no pytest settings: crew finds no
 * command for them. While the brain leads, crew asks it once to find one
 * (2026-12-07, 5A); when the person leads, nothing changes.
 */

const crew = ($: Engine, input: Record<string, unknown>, agentId?: string) =>
  $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `r-${Math.random()}`, ...(agentId === undefined ? {} : { agentId }), ...input } as never) as Promise<{ result: unknown }>

/** The command the brain finds (the project's tests, with pytest installed on this machine). */
const CMD = 'python3 -m pytest -v tests'
const PASSED = 'tests/test_plan.py::test_tc_001 PASSED\n1 passed in 0.10s'

type Saved = { questions: { status: string }[]; flow: { stage: string; brainFix?: true } }
type World = ReturnType<typeof world>

/** A project with only requirements.txt (pytest in it) and a test that names TC-001; the person set no command of their own. */
const project = (w: World, listed: string[] = ['requirements.txt', 'tests/test_plan.py']) => {
  w.store.delete(`tests:${ROOT}`)
  w.git.listed = listed
  w.git.blobs.set('requirements.txt', 'pytest==8.3.0\n')
  w.git.grep = 'tests/test_plan.py\0TC-001\n'
  w.tests.by.set(CMD, { stdout: PASSED, exitCode: 0 })
}

/** The engine's Bash, beneath crew's hooks: the brain's run of the command. */
const brainBash = (on: On) => on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: PASSED, stderr: '', interrupted: false } }))

/** The PRD planned, started by the brain (or the person), the app not set when crew asks. */
const planned = async ($: Engine, person = false) => {
  if (person) await $.command.run(command('start docs/PRD.md'))
  else await crew($, { action: 'start', path: 'docs/PRD.md' })
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
  await $.command.run(command('answer Q-03 先不設定'))
}

const asks = (w: World) => w.prompts.filter(p => /請你找一次/.test(p))
const noTests = (w: World) => w.toasts.filter(t => /專案裡找不到測試指令/.test(t))
const asked = (w: World) => w.toasts.filter(t => /已請大腦找一次能跑的指令/.test(t))
const ended = (w: World) => w.toasts.filter(t => /大腦這次沒有找到能跑/.test(t))
const prdRuns = (w: World) => w.tests.runs.filter(x => x.cwd === `${ROOT}/.crew/work/prd`).map(x => x.argv.join(' '))
const tc001 = (w: World) => (JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { test_cases: { crew_result?: { result: string } }[] }[] }).prd_items[0]?.test_cases[0]?.crew_result
const saved = (w: World) => w.store.get(`state:${ROOT}`) as Saved
const open = (w: World) => saved(w).questions.filter(q => q.status === 'open')
/** How many times the person is told no command was found, as before this change. */
const NO_TESTS_SAID: Record<string, number> = { 'no requirements file': 1, 'a pyproject.toml with no pytest settings': 1 }
const owed = (w: World) => (w.store.get(`reqsAsked:${ROOT}`) as { owed?: true } | undefined)?.owed

describe('python tests with only requirements.txt, while the brain leads', () => {
  test('asks the brain once for a project with only requirements.txt; the command it sets runs and gives results', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    brainBash(on)
    project(w)
    await start($)
    await planned($)
    await build($, undefined, agentOf('fullstack'))
    // crew's notes reach the brain a minute on, with nothing else for it.
    await w.clock.advance(60_000)

    // The merge after TASK-001 said nothing of it; the tests' turn asked the brain, once, and the person heard so.
    expect(asks(w)).toHaveLength(1)
    expect(asks(w)[0]).toContain('- 整個專案（根目錄）：1 個 Python 測試檔（例如 tests/test_plan.py），只有 requirements.txt，沒有 pytest.ini、pyproject.toml、setup.cfg')
    expect(asks(w)[0]).toContain(`crew 的工作目錄 ${ROOT}/.crew/work/prd`)
    expect(asked(w)).toEqual(['crew：整個專案（根目錄）的 Python 測試只有 requirements 檔、沒有 pytest 設定，crew 找不到測試指令：已請大腦找一次能跑的指令、試跑過再換上；換好 crew 會自己重跑，不用你做什麼。'])
    expect(noTests(w)).toEqual([])
    expect(prdRuns(w)).toEqual([])
    await checked($)
    await tested()
    expect(saved(w).flow.stage).toBe('accepting')
    expect(open(w)).toEqual([])

    // The brain runs it with Bash in crew's worktree and sets it: crew runs it now, and the test case it names passes.
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${CMD} 2>&1 | tail -20` } as never)
    const r = String((await crew($, { action: 'testcmd', text: CMD, path: 'requirements.txt' })).result)
    expect(r).toMatch(/^換上了 1 條：python3 -m pytest -v tests。[\s\S]*現在重跑測試。$/)
    await tested()
    await w.clock.advance(1)
    expect(prdRuns(w)).toEqual([CMD])
    expect(tc001(w)).toMatchObject({ result: 'passed' })
    expect(noTests(w)).toEqual([])
    expect(ended(w)).toEqual([])
    expect(open(w)).toEqual([])
    expect(owed(w)).toBeUndefined()
  })

  test('asks no more for the same requirements.txt, and once more when it changes', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    project(w)
    await start($)
    await planned($)
    await build($, undefined, agentOf('fullstack'))
    await checked($)
    await w.clock.advance(60_000)
    expect(asks(w)).toHaveLength(1)
    // The brain has not answered: another run asks it nothing, and says nothing of no command.
    await $.command.run(command('test'))
    await tested()
    await w.clock.advance(60_000)
    expect(asks(w)).toHaveLength(1)
    expect(noTests(w)).toEqual([])
    expect(asked(w)).toHaveLength(1)
    // requirements.txt changed: asked once more.
    w.git.blobs.set('requirements.txt', 'pytest==8.3.0\nrequests==2.32.0\n')
    await $.command.run(command('test'))
    await tested()
    await w.clock.advance(60_000)
    expect(asks(w)).toHaveLength(2)
    expect(asks(w)[1]).toContain('只有 requirements.txt')
    expect(asked(w)).toHaveLength(2)
    expect(noTests(w)).toEqual([])
    expect(open(w)).toEqual([])
  })

  test('seven folders: five asked of first, the other two at the next run, then none (F5-3)', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const dirs = ['g', 'f', 'e', 'd', 'c', 'b', 'a']
    project(w, dirs.flatMap(d => [`${d}/requirements.txt`, `${d}/tests/test_${d}.py`]))
    for (const d of dirs) w.git.blobs.set(`${d}/requirements.txt`, 'pytest==8.3.0\n')
    const line = (d: string) => `- ${d}/：1 個 Python 測試檔（例如 ${d}/tests/test_${d}.py），只有 ${d}/requirements.txt，`
    await start($)
    await planned($)
    await build($, undefined, agentOf('fullstack'))
    await checked($)
    await w.clock.advance(60_000)
    expect(asks(w)).toHaveLength(1)
    for (const d of ['a', 'b', 'c', 'd', 'e']) expect(asks(w)[0]).toContain(line(d))
    for (const d of ['f', 'g']) expect(asks(w)[0]).not.toContain(line(d))
    // The brain has not answered: the next run asks it of the other two only.
    await $.command.run(command('test'))
    await tested()
    await w.clock.advance(60_000)
    expect(asks(w)).toHaveLength(2)
    for (const d of ['f', 'g']) expect(asks(w)[1]).toContain(line(d))
    for (const d of ['a', 'b', 'c', 'd', 'e']) expect(asks(w)[1]).not.toContain(line(d))
    expect(asked(w)).toHaveLength(2)
    // Then none more.
    await $.command.run(command('test'))
    await tested()
    await w.clock.advance(60_000)
    expect(asks(w)).toHaveLength(2)
    expect(noTests(w)).toEqual([])
    expect(open(w)).toEqual([])
  })

  test('goes back to how it is when the brain gives up: nothing runs, no question, the person is told once', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    project(w)
    await start($)
    await planned($)
    await build($, undefined, agentOf('fullstack'))
    await checked($)
    await tested()
    expect(saved(w).flow.stage).toBe('accepting')
    const r = String((await crew($, { action: 'testcmd', text: '', path: '這台電腦沒有 pytest' })).result)
    expect(r).toBe(`${REQS_GAVE_SAID}現在重跑測試。`)
    await tested()
    await w.clock.advance(1)
    expect(w.toasts.some(t => /跑不起來的改問你/.test(t))).toBe(false)
    expect(ended(w)).toEqual(['crew：大腦這次沒有找到能跑 整個專案（根目錄）的 Python 測試的指令（這台電腦沒有 pytest）：照現在的做法，不跑這些測試，沒有結果的 test case 在測試那一關算缺口；要跑的話，在「設定」分頁加一條測試指令。requirements 檔改了，crew 會再請大腦找一次。'])
    expect(noTests(w)).toEqual([])
    // As before from now: no command, told once that none was found, and the brain is asked no more.
    await $.command.run(command('test'))
    await tested()
    await w.clock.advance(60_000)
    expect(ended(w)).toHaveLength(1)
    expect(asks(w)).toHaveLength(1)
    expect(noTests(w)).toHaveLength(1)
    expect(prdRuns(w)).toEqual([])
    expect(open(w)).toEqual([])
  })

  test('after an hour without an answer, the next run says so once and asks no more', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    project(w)
    await start($)
    await planned($)
    await build($, undefined, agentOf('fullstack'))
    await checked($)
    await w.clock.advance(BRAIN_WAIT_MS)
    expect(ended(w)).toEqual([])
    await $.command.run(command('test'))
    await tested()
    await w.clock.advance(60_000)
    expect(ended(w)).toHaveLength(1)
    expect(ended(w)[0]).toContain('（一小時內沒有回）')
    expect(asks(w)).toHaveLength(1)
    await $.command.run(command('test'))
    await tested()
    expect(ended(w)).toHaveLength(1)
    expect(asks(w)).toHaveLength(1)
    expect(open(w)).toEqual([])
  })

  test('the brain’s command set while QA looks for the app runs once QA is through', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    brainBash(on)
    project(w)
    await start($)
    await planned($)
    await build($, undefined, agentOf('fullstack'))
    expect(saved(w).flow.stage).toBe('building')
    expect(prdRuns(w)).toEqual([])
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${CMD}` } as never)
    const r = String((await crew($, { action: 'testcmd', text: CMD, path: 'requirements.txt' })).result)
    expect(r).toMatch(/^換上了 1 條：python3 -m pytest -v tests。[\s\S]*流程到測試那一關時會用。$/)
    expect(owed(w)).toBe(true)
    // QA still at the app: not yet.
    await w.clock.advance(HEARTBEAT_MS + 61_000)
    expect(saved(w).flow.stage).toBe('building')
    expect(prdRuns(w)).toEqual([])
    // QA through: the next heartbeat runs it.
    await checked($)
    await w.clock.advance(HEARTBEAT_MS + 61_000)
    expect(prdRuns(w)).toEqual([CMD])
    expect(tc001(w)).toMatchObject({ result: 'passed' })
    expect(owed(w)).toBeUndefined()
    await w.clock.advance(HEARTBEAT_MS + 61_000)
    expect(prdRuns(w)).toEqual([CMD])
    expect(open(w)).toEqual([])
  })

  test('a give-up while QA looks for the app is told once QA is through', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    project(w)
    await start($)
    await planned($)
    await build($, undefined, agentOf('fullstack'))
    expect(saved(w).flow.stage).toBe('building')
    const r = String((await crew($, { action: 'testcmd', text: '', path: '這台電腦沒有 pytest' })).result)
    expect(r).toBe(`${REQS_GAVE_SAID}流程到測試那一關時會用。`)
    expect(owed(w)).toBe(true)
    await checked($)
    await w.clock.advance(HEARTBEAT_MS + 61_000)
    expect(ended(w)).toHaveLength(1)
    expect(ended(w)[0]).toContain('（這台電腦沒有 pytest）')
    expect(owed(w)).toBeUndefined()
    expect(prdRuns(w)).toEqual([])
    expect(open(w)).toEqual([])
    expect(w.toasts.some(t => /跑不起來的改問你/.test(t))).toBe(false)
  })
})

describe('python tests with only requirements.txt, otherwise', () => {
  test('the person leading: nothing changes', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    project(w)
    await start($)
    await planned($, true)
    await build($, undefined, agentOf('fullstack'))
    await checked($)
    await tested()
    await w.clock.advance(60_000)
    expect(asks(w)).toEqual([])
    expect(asked(w)).toEqual([])
    expect(noTests(w)).toHaveLength(1)
    expect(w.store.get(`reqsAsked:${ROOT}`)).toBeUndefined()
    expect(saved(w).flow.stage).toBe('accepting')
    expect(open(w)).toEqual([])
  })

  for (const [name, listed] of [
    ['no requirements file', ['tests/test_plan.py']],
    ['a pyproject.toml with no pytest settings', ['requirements.txt', 'pyproject.toml', 'tests/test_plan.py']],
  ] as const)
    test(`other projects that find no command are as before: ${name}`, { timeoutMs: 60_000 }, async ($, on) => {
      const w = world($, on)
      project(w, [...listed])
      w.git.blobs.set('pyproject.toml', '[project]\nname = "x"\n')
      await start($)
      await planned($)
      await build($, undefined, agentOf('fullstack'))
      await checked($)
      await tested()
      expect(asks(w)).toEqual([])
      expect(asked(w)).toEqual([])
      expect(w.store.get(`reqsAsked:${ROOT}`)).toBeUndefined()
      expect(noTests(w)).toHaveLength(NO_TESTS_SAID[name] ?? -1)
      expect(open(w)).toEqual([])
    })
})
