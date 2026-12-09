import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { brainKeyOf } from './brainfix'
import { UNRUN_FIX, UNRUN_GO } from './flow'
import { HEARTBEAT_MS } from './live'
import { agentOf, build, checked, command, designed, done, PLAN, ROOT, SPLIT, start, tested, world, write } from './world'

/** A test command crew found that cannot run, while the brain leads: the brain finds one that runs, crew runs it, and the person is not asked. */

const crew = ($: Engine, input: Record<string, unknown>, agentId?: string) =>
  $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `b-${Math.random()}`, ...(agentId === undefined ? {} : { agentId }), ...input } as never) as Promise<{ result: unknown }>

/** What crew found in pyproject.toml and uv.lock, and what the project's CI runs instead. */
const FOUND = 'uv run python -m pytest -v'
const WITH = 'uv run --with pytest python -m pytest -v'

/** pytest in the dev group uv run installs: crew runs the command it found, which cannot run here. */
const PYPROJECT = '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n\n[dependency-groups]\ndev = ["pytest>=8"]\n'

type Saved = { questions: { status: string; text?: string; question?: string }[]; flow: { stage: string; brainFix?: true } }

const brainPlanned = async ($: Engine, person = false) => {
  if (person) await $.command.run(command('start docs/PRD.md'))
  else await crew($, { action: 'start', path: 'docs/PRD.md' })
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
}

describe('a found test command that cannot run, while the brain leads', () => {
  test('goes to the brain, which sets one it ran with Bash; crew runs it and asks the person nothing', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    // The engine's Bash, beneath crew's hooks: the brain's run of the command.
    const bash: string[] = []
    on('tool.call', { tool: 'Bash' }, (_$, e: any) => {
      bash.push(String(e.command))
      return { result: { stdout: 'tests/test_plan.py::test_tc_001 PASSED\n1 passed', stderr: '', interrupted: false } }
    })
    w.tests.stdout = 'Tests  5 passed (5)'
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', PYPROJECT)
    w.tests.by.set(FOUND, { stdout: '/repo/.venv/bin/python3: No module named pytest', exitCode: 1 })
    w.tests.by.set(WITH, { stdout: 'tests/test_plan.py::test_tc_001 PASSED\n1 passed in 0.10s', exitCode: 0 })
    const saved = () => w.store.get(`state:${ROOT}`) as Saved
    await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)

    // The brain is told at once; the person is asked nothing, and the flow waits at testing.
    expect(w.prompts.filter(p => /測試指令跑不起來/.test(p))).toHaveLength(1)
    expect(w.prompts.find(p => /測試指令跑不起來/.test(p))).toMatch(/uv run python -m pytest -v[\s\S]*No module named pytest[\s\S]*testcmd/)
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])
    expect(saved().flow).toMatchObject({ stage: 'testing', brainFix: true })
    expect(w.toasts.some(t => /已請大腦從專案找出能跑的指令/.test(t))).toBe(true)

    // A command the brain did not run, or a role's call, is refused.
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/沒有用 Bash 單獨跑過/)
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' }, 'a-qa-2')).result)).toMatch(/只給主對話用/)
    // A role's Bash run of it does not count as the brain's.
    await $.tool.call({ tool: 'Bash', command: WITH, agentId: 'a-fullstack-5' } as never)
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/沒有用 Bash 單獨跑過/)

    // The brain runs it with Bash in crew's worktree, then sets it.
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${WITH} 2>&1 | tail -20` } as never)
    expect(bash.at(-1)).toMatch(/uv run --with pytest/)
    const r = String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)
    expect(r).toMatch(/^換上了 1 條：uv run --with pytest python -m pytest -v[\s\S]*現在重跑測試/)
    expect(w.store.get(`brain:${ROOT}`)).toMatchObject({ list: [{ argv: WITH.split(' '), from: 'HANDOFF.md' }], instead: ['py:'], sets: 1 })
    await tested()
    await w.clock.advance(1)

    // crew ran the brain's command in place of the one that could not run, and the test case it names passed.
    const runs = w.tests.runs.filter(x => x.cwd === `${ROOT}/.crew/work/prd`).map(x => x.argv.join(' '))
    expect(runs.at(-1)).toBe(WITH)
    expect(runs.slice(runs.lastIndexOf('npm test'))).not.toContain(FOUND)
    expect(saved().flow.brainFix).toBeUndefined()
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])
    const board = JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { test_cases: { crew_result?: { result: string } }[] }[] }
    expect(board.prd_items[0]?.test_cases[0]?.crew_result).toMatchObject({ result: 'passed' })
    expect(brainKeyOf(WITH.split(' '))).toMatch(/^brain:/)
  })

  test('sends back a command the brain set that runs to its end but cannot be read (dots alone, cut at 4 MiB), till ones that can', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '1 passed', stderr: '', interrupted: false } }))
    // The project's addopts holds -q: -v is cancelled and pytest prints dots; -vv names each test.
    const NAMED = 'uv run --with pytest python -m pytest -vv'
    w.tests.stdout = 'Tests  5 passed (5)'
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', '[tool.pytest.ini_options]\ntestpaths = ["tests"]\naddopts = "-q"\n')
    w.tests.by.set(FOUND, { stdout: '/repo/.venv/bin/python3: No module named pytest', exitCode: 1 })
    w.tests.by.set(WITH, { stdout: '.                                                                        [100%]\n1 passed in 0.10s', exitCode: 0 })
    // Named, but too much for crew to read whole; split in two, each named and read whole.
    w.tests.by.set(NAMED, { stdout: 'tests/test_plan.py::test_tc_001 PASSED                                   [100%]', exitCode: 0, cut: true })
    const ONE = 'PYTEST_SHARD=1/2 uv run --with pytest python -m pytest -vv'
    const TWO = 'PYTEST_SHARD=2/2 uv run --with pytest python -m pytest -vv'
    w.tests.by.set(`env ${ONE}`, { stdout: 'tests/test_plan.py::test_tc_001 PASSED                                   [100%]\n1 passed in 0.10s', exitCode: 0 })
    w.tests.by.set(`env ${TWO}`, { stdout: 'tests/test_other.py::test_other PASSED                                   [100%]\n1 passed in 0.10s', exitCode: 0 })
    const saved = () => w.store.get(`state:${ROOT}`) as Saved
    await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${WITH}` } as never)
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/^換上了 1 條/)
    await tested()
    await w.clock.advance(60_000)

    // crew ran it to its end, read no test case from it and told the brain why, with how to make pytest name them; the person is asked nothing.
    const asks = w.prompts.filter(p => /測試指令跑不起來/.test(p))
    expect(asks).toHaveLength(2)
    expect(asks.at(-1)).toMatch(/uv run --with pytest python -m pytest -v（你之前從 HANDOFF\.md 換上的）：跑完了（exit 0），但 crew 讀不出每個測試的結果：輸出只有總數/)
    expect(asks.at(-1)).toMatch(/addopts）有 -q 時 -v 會被抵掉，要用 -vv/)
    expect(saved().flow).toMatchObject({ stage: 'testing', brainFix: true })
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])

    // It sets one that names each test, but prints more than crew reads: the brain is told so, and still nothing goes to the person.
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${NAMED} 2>&1 | tail -50` } as never)
    expect(String((await crew($, { action: 'testcmd', text: NAMED, path: 'HANDOFF.md' })).result)).toMatch(/^換上了 1 條：uv run --with pytest python -m pytest -vv/)
    await tested()
    await w.clock.advance(60_000)
    const cut = w.prompts.filter(p => /測試指令跑不起來/.test(p))
    expect(cut).toHaveLength(3)
    expect(cut.at(-1)).toMatch(/pytest -vv（你之前從 HANDOFF\.md 換上的）：跑完了（exit 0），但輸出超過 4 MiB，crew 只讀到前面一段/)
    expect(saved().flow).toMatchObject({ stage: 'testing', brainFix: true })
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])

    // It splits it in two by the project's own shards, each run with Bash: the test case passes and the flow goes on.
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${ONE} > /tmp/one.txt 2>&1` } as never)
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${TWO} > /tmp/two.txt 2>&1` } as never)
    expect(String((await crew($, { action: 'testcmd', text: `${ONE}\n${TWO}`, path: 'HANDOFF.md' })).result)).toMatch(/^換上了 2 條/)
    await tested()
    await w.clock.advance(1)
    const ran = w.tests.runs.map(x => x.argv.join(' '))
    expect(ran.slice(-2)).toEqual([`env ${ONE}`, `env ${TWO}`])
    expect(saved().flow.brainFix).toBeUndefined()
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])
    const board = JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { test_cases: { crew_result?: { result: string } }[] }[] }
    expect(board.prd_items[0]?.test_cases[0]?.crew_result).toMatchObject({ result: 'passed' })
  })

  test('asks the person after the brain gives up', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    w.tests.stdout = 'Tests  5 passed (5)'
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', PYPROJECT)
    w.tests.by.set(FOUND, { stdout: '/repo/.venv/bin/python3: No module named pytest', exitCode: 1 })
    const saved = () => w.store.get(`state:${ROOT}`) as Saved
    await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)
    expect(saved().flow).toMatchObject({ stage: 'testing', brainFix: true })
    const r = String((await crew($, { action: 'testcmd', text: '', path: '專案裡找不到 CI 設定，也沒有交接文件寫測試怎麼跑' })).result)
    expect(r).toMatch(/改問使用者/)
    await tested()
    await w.clock.advance(60_000)
    // Asked now, as when the brain is not there: the flow stops waiting.
    expect(saved().flow.brainFix).toBeUndefined()
    expect(saved().questions.filter(q => q.status === 'open').length).toBeGreaterThan(0)
  })

  test('asks the person after an hour without a command from the brain', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    w.tests.stdout = 'Tests  5 passed (5)'
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', PYPROJECT)
    w.tests.by.set(FOUND, { stdout: '/repo/.venv/bin/python3: No module named pytest', exitCode: 1 })
    const saved = () => w.store.get(`state:${ROOT}`) as Saved
    await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)
    expect(saved().flow).toMatchObject({ stage: 'testing', brainFix: true })
    // Within the hour the heartbeat leaves the flow waiting.
    await w.clock.advance(30 * 60_000)
    expect(saved().flow.brainFix).toBe(true)
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])
    await w.clock.advance(40 * 60_000)
    await tested()
    await w.clock.advance(60_000)
    expect(saved().flow.brainFix).toBeUndefined()
    expect(saved().questions.filter(q => q.status === 'open').length).toBeGreaterThan(0)
  })

  test('sends a command the brain set that cannot run in crew’s worktree back to the brain, not to the full-stack', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    // The engine's Bash: refused by the person's settings first, then run with tests failing (exit code 1).
    const bash = { deny: true }
    on('tool.call', { tool: 'Bash' }, (_$, e: any) =>
      /^cd \/nope/.test(String(e.command))
        ? { isError: true, result: 'Exit code 1\n(eval):cd:1: no such file or directory: /nope' }
        : /^missing-tool/.test(String(e.command))
          ? { isError: true, result: 'Exit code 127\n(eval):1: command not found: missing-tool' }
          : bash.deny ? { deny: '使用者拒絕了這個指令' } : { isError: true, result: 'Exit code 1\n1 failed, 0 passed' },
    )
    w.tests.stdout = 'Tests  5 passed (5)'
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', PYPROJECT)
    w.tests.by.set(FOUND, { stdout: '/repo/.venv/bin/python3: No module named pytest', exitCode: 1 })
    // The brain's shell had pytest; crew's worktree has none.
    w.tests.by.set(WITH, { stdout: '/repo/.crew/work/prd/.venv/bin/python3: No module named pytest', exitCode: 1 })
    const saved = () => w.store.get(`state:${ROOT}`) as Saved
    await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)
    // A program that could not start ran nothing.
    await $.tool.call({ tool: 'Bash', command: 'missing-tool run' } as never)
    expect(String((await crew($, { action: 'testcmd', text: 'missing-tool run', path: 'HANDOFF.md' })).result)).toMatch(/沒有用 Bash 單獨跑過/)
    // A cd that failed ran nothing after its &&.
    await $.tool.call({ tool: 'Bash', command: `cd /nope && ${WITH}` } as never)
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/沒有用 Bash 單獨跑過/)
    // A run the person's settings refused did not run.
    await $.tool.call({ tool: 'Bash', command: WITH } as never)
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/沒有用 Bash 單獨跑過/)
    // One that ended with exit code 1 (tests failing) ran.
    bash.deny = false
    await $.tool.call({ tool: 'Bash', command: WITH } as never)
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/^換上了 1 條/)
    const sent = w.sent.length
    await tested()
    await w.clock.advance(60_000)
    const asks = w.prompts.filter(p => /測試指令跑不起來/.test(p))
    expect(asks).toHaveLength(2)
    expect(asks[1]).toMatch(/uv run --with pytest python -m pytest -v（你之前從 HANDOFF\.md 換上的）：「\/repo\/\.crew\/work\/prd\/\.venv\/bin\/python3: No module named pytest」/)
    expect(saved().flow).toMatchObject({ stage: 'testing', brainFix: true })
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])
    // Nothing went to the full-stack to fix.
    expect(w.sent.slice(sent).filter(m => /a-fullstack/.test(String(m.to)))).toEqual([])
  })

  test('keeps a command the brain sets while the person holds the flow, and runs no tests till they go on', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '1 passed', stderr: '', interrupted: false } }))
    // The person holds the flow: each of crew's writes of its record from here keeps it held.
    const hold = { on: false }
    on('state.set', (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string; value: Record<string, unknown> }
      if (!hold.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
      return next({ ...x, value: { ...x.value, paused: 'person' } } as never)
    })
    w.tests.stdout = 'Tests  5 passed (5)'
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', PYPROJECT)
    w.tests.by.set(FOUND, { stdout: '/repo/.venv/bin/python3: No module named pytest', exitCode: 1 })
    w.tests.by.set(WITH, { stdout: 'tests/test_plan.py::test_tc_001 PASSED\n1 passed', exitCode: 0 })
        await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)
    hold.on = true
    // The heartbeat writes crew's record: held from here.
    await w.clock.advance(5 * 60_000)
    const runs = w.tests.runs.length
    await $.tool.call({ tool: 'Bash', command: WITH } as never)
    expect(String((await crew($, { action: 'testcmd', text: WITH, path: 'HANDOFF.md' })).result)).toMatch(/流程暫停中：使用者按［接續］之後 crew 才跑測試/)
    await tested()
    await w.clock.advance(10 * 60_000)
    expect(w.tests.runs).toHaveLength(runs)
    expect(w.store.get(`brain:${ROOT}`)).toMatchObject({ list: [{ argv: WITH.split(' ') }] })
  })
})

describe('python tests crew does not run for pytest missing from the dependencies, while the brain leads', () => {
  test('go to the brain with why and the file that runs pytest; its command runs in their place, and the person is asked nothing', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: 'tests/test_plan.py::test_tc_001 PASSED\n1 passed', stderr: '', interrupted: false } }))
    w.tests.stdout = 'Tests  5 passed (5)'
    // The test file names TC-001; the project's CI runs pytest with --with (as a project's pyproject.toml was on 2026-11-18).
    w.git.grep = 'tests/test_plan.py\0TC-001\n.github/workflows/test.yml\0uv run --with pytest python -m pytest\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', '[project]\nname = "x"\ndependencies = ["pypdf==5.9.0"]\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\naddopts = "-q"\n')
    // As in that project, the person set no command of their own: crew has nothing it runs.
    w.store.delete(`tests:${ROOT}`)
    w.tests.by.set(WITH, { stdout: 'tests/test_plan.py::test_tc_001 PASSED\n1 passed in 0.10s', exitCode: 0 })
    const saved = () => w.store.get(`state:${ROOT}`) as Saved
    await start($)
    await brainPlanned($)
    // With no command of the person's, crew asks of the app first: not set now.
    await $.command.run(command('answer Q-03 先不設定'))
    await build($, undefined, agentOf('fullstack'))
    await checked($)
    await tested()
    await w.clock.advance(60_000)

    // crew ran nothing sure not to find pytest: the brain is told why, and where the project runs pytest.
    const workRuns = () => w.tests.runs.filter(x => x.cwd === `${ROOT}/.crew/work/prd`).map(x => x.argv.join(' '))
    expect(workRuns()).not.toContain(FOUND)
    const asks = w.prompts.filter(p => /測試指令跑不起來/.test(p))
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatch(/整個專案（根目錄）的 python 測試[\s\S]*pytest 沒有列在 pyproject\.toml 的相依套件裡[\s\S]*\.github\/workflows\/test\.yml 有跑 pytest[\s\S]*testcmd/)
    // crew wrote that reason, and built no command there: the brain is told so.
    expect(asks[0]).toContain('（crew 照 pyproject.toml 找到，pytest 沒有列在相依套件裡，crew 沒有替它組指令、不自動跑）')
    expect(asks[0]).not.toContain('crew 照 pyproject.toml 組的')
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])
    expect(saved().flow).toMatchObject({ stage: 'testing', brainFix: true })
    // The person hears the brain sets one, not that they should add one.
    expect(w.toasts.some(t => /已請大腦從專案找出能跑的指令/.test(t))).toBe(true)
    expect(w.toasts.some(t => /要跑測試，在「設定」分頁加一條/.test(t))).toBe(false)

    // The brain runs the CI's command with Bash and sets it: it runs in place of the folder crew did not run.
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${WITH} 2>&1 | tail -20` } as never)
    const r = String((await crew($, { action: 'testcmd', text: WITH, path: '.github/workflows/test.yml' })).result)
    expect(r).toMatch(/^換上了 1 條：uv run --with pytest python -m pytest -v。整個專案（根目錄）的 python 測試 改由你換上的指令跑。/)
    expect(w.store.get(`brain:${ROOT}`)).toMatchObject({ instead: ['py:'], sets: 1 })
    await tested()
    await w.clock.advance(1)
    expect(workRuns()).toEqual([WITH])
    expect(saved().flow.brainFix).toBeUndefined()
    expect(saved().questions.filter(q => q.status === 'open')).toEqual([])
    const board = JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { test_cases: { crew_result?: { result: string } }[] }[] }
    expect(board.prd_items[0]?.test_cases[0]?.crew_result).toMatchObject({ result: 'passed' })

    // The status says what ran: none of crew's, one set in its place, the brain's own.
    const status = String((await crew($, { action: 'status' })).result)
    expect(status).toMatch(/測試指令：上次跑測試時，crew 從專案找到 1 條，跑了 0 條、1 條由別條指令代跑；你自己設定的 0 條，大腦換上的 1 條/)
  })

  test('asks the person, with why and what to do, when the brain does not lead', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    w.tests.stdout = 'Tests  5 passed (5)'
    w.git.grep = 'tests/test_plan.py\0TC-001\n'
    w.git.listed = ['pyproject.toml', 'uv.lock']
    w.git.blobs.set('pyproject.toml', '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n')
    w.store.delete(`tests:${ROOT}`)
    const saved = () => w.store.get(`state:${ROOT}`) as Saved
    await start($)
    // The person starts crew themself: the brain does not lead it.
    await brainPlanned($, true)
    await $.command.run(command('answer Q-03 先不設定'))
    await build($, undefined, agentOf('fullstack'))
    await checked($)
    await tested()
    await w.clock.advance(60_000)
    expect(w.prompts.filter(p => /測試指令跑不起來/.test(p))).toEqual([])
    expect(saved().flow.brainFix).toBeUndefined()
    const open = saved().questions.filter(q => q.status === 'open')
    expect(open.length).toBeGreaterThan(0)
    expect(open.map(q => q.question ?? '').join('\n')).toMatch(/crew 不自動跑 專案根目錄 的 python 測試：pytest 沒有列在 pyproject\.toml 的相依套件裡/)
    // Told once that crew found tests it does not run, with why: not that it found none.
    expect(w.toasts.filter(t => /沒有跑測試：crew 從專案找到 1 條，跑了 0 條；整個專案（根目錄）的 python 測試不自動跑：pytest 沒有列在/.test(t))).toHaveLength(1)
    expect(w.toasts.some(t => /專案裡找不到測試指令/.test(t))).toBe(false)
  })
})

describe('the brain’s fix on a question on test cases with no result', () => {
  test('is not taken when it would let them go on as they are; another of its answers is', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    type Q = { id: string; status: string; brain?: unknown; options?: string[] }
    const saved = () => w.store.get(`state:${ROOT}`) as { questions: Q[]; fixes?: { id: string; state: string; qs: string[] }[] }
    // The run names no test case: each has no result, none failed.
    w.tests.stdout = 'Tests  5 passed (5)'
    await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)
    const held = saved().questions.find(q => q.status === 'open' && (q.options ?? []).includes(UNRUN_GO))
    expect(held?.brain).toBeDefined()
    expect(held?.options).toContain(UNRUN_FIX)
    const id = held?.id ?? ''

    // The brain says it fixed the cause but picks none of the answers: crew keeps the question in the brain's hands.
    const refused = String((await crew($, { action: 'fix', question: id, outcome: 'fixed', cause: '測試少了依賴', did: ['裝好依賴'], text: '已裝好依賴，請重跑' })).result)
    expect(refused).toMatch(new RegExp(`${id} crew 沒有收下：讓沒有結果的 test case 照現在繼續`))
    expect(refused).toContain(`「${UNRUN_FIX}」`)
    expect(refused).not.toMatch(/已記成 .* 修好/)
    const still = saved().questions.find(q => q.id === id)
    expect(still).toMatchObject({ status: 'open' })
    expect(still?.brain).toBeDefined()
    expect(saved().fixes?.find(f => f.qs.includes(id))?.state).toBe('working')

    // The same as the person's own pick of going on: not the brain's to make.
    expect(String((await crew($, { action: 'fix', question: id, outcome: 'fixed', cause: '測試少了依賴', text: UNRUN_GO })).result)).toMatch(/crew 沒有收下/)
    expect(saved().questions.find(q => q.id === id)?.status).toBe('open')

    // Another of its answers is taken, as crew's own.
    const taken = String((await crew($, { action: 'fix', question: id, outcome: 'fixed', cause: '測試少了依賴', text: UNRUN_FIX })).result)
    expect(taken).not.toMatch(/crew 沒有收下/)
    expect(taken).toMatch(/已記成 .* 修好/)
    expect(saved().questions.find(q => q.id === id)?.status).not.toBe('open')
  })
})

/**
 * A problem the load of crew before handed the brain and saved, whose note to
 * the brain went with that load (crew reloaded, or Claude Code closed, before
 * it went out): its record and its question held for it, put in crew's live
 * state as crew reads it, till crew writes them there itself. Armed again with
 * another change, it puts that in the same way (`kept` says crew wrote it).
 */
const carried = (on: On) => {
  const s: { patch?: (l: any) => any; kept?: (l: any) => boolean } = {}
  on('state.get', async (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string }
    const r = (await next(e)) as unknown as Record<string, any>
    if (s.patch === undefined || x.plugin !== 'crew' || x.key !== 'live') return r as never
    const read = typeof r.version === 'number' ? r : r.value
    const l = read?.value
    if (l === undefined || l === null || s.kept?.(l) === true) return r as never
    const had = { ...read, value: s.patch(l) }
    return (typeof r.version === 'number' ? had : { ...r, value: had }) as never
  })
  on('state.set', (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string; value: unknown }
    if (s.patch !== undefined && x.plugin === 'crew' && x.key === 'live' && s.kept?.(x.value) === true) {
      s.patch = undefined
      s.kept = undefined
    }
    return next(e)
  })
  return s
}

const LOST_ASKED = 'QA 開不了 app 截圖：準備指令 npm run db:setup 失敗（exit 1），輸出在 .crew/logs/prep.log'
const lostRecord = (at: number) => ({ id: 'B-009', qs: ['Q-90'], from: 'crew', what: 'QA 開不了 app 截圖', asked: LOST_ASKED, t: at, state: 'working', key: 'k' })
const lostQuestion = (at: number) => ({ id: 'Q-90', question: LOST_ASKED, status: 'open', from: 'crew', t: at, brain: { rec: 'B-009', at } })
const hasLost = (l: any) => (l?.fixes ?? []).some((f: { id: string }) => f.id === 'B-009')
const withLost = (at: number) => (l: any) => (hasLost(l) ? l : { ...l, fixes: [...(l.fixes ?? []), lostRecord(at)], questions: [...l.questions, lostQuestion(at)] })
const reminders = (prompts: readonly string[]) => prompts.filter(p => /crew 重新載入後提醒/.test(p))

describe('a problem handed to the brain whose note a reload of crew lost', () => {
  test('is told to the brain once on the heartbeat after, in short; one told in this load is not told again', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const lost = carried(on)
    w.tests.stdout = 'Tests  5 passed (5)'
    await start($)
    await brainPlanned($)
    await build($)
    await tested()
    await w.clock.advance(60_000)
    type Q = { id: string; status: string; brain?: { rec: string } }
    const saved = () => w.store.get(`state:${ROOT}`) as { questions: Q[]; fixes?: { id: string; state: string }[] }
    // A problem handed to the brain in this load, told as it was taken: no reminder of it, heartbeat after heartbeat.
    const held = saved().questions.find(q => q.status === 'open' && q.brain !== undefined)
    expect(held).toBeDefined()
    const told = held?.brain?.rec ?? ''
    expect(w.prompts.filter(p => p.includes(told)).length).toBeGreaterThan(0)
    await w.clock.advance(3 * HEARTBEAT_MS)
    expect(reminders(w.prompts)).toEqual([])

    // One the load before took, its note lost: the next heartbeat tells the brain of it, once, with what was asked.
    const at = w.clock.now()
    lost.kept = hasLost
    lost.patch = withLost(at)
    await w.clock.advance(HEARTBEAT_MS + 61_000)
    expect(reminders(w.prompts)).toHaveLength(1)
    const said = reminders(w.prompts)[0] ?? ''
    expect(said).toMatch(/B-009/)
    expect(said).toMatch(/Q-90/)
    expect(said).toContain('npm run db:setup 失敗')
    expect(said).toMatch(/已經在處理就繼續/)
    expect(said).toMatch(/action=fix/)
    // Not the whole hand-over again (the brain may be at it already), and not the one this load told.
    expect(said).not.toMatch(/crew 把一個系統問題先交給你處理/)
    expect(said).not.toContain(told)
    await w.clock.advance(3 * HEARTBEAT_MS)
    expect(reminders(w.prompts)).toHaveLength(1)
    // Still the brain's: not handed to the person.
    expect(w.toasts.some(t => /B-009|Q-90/.test(t))).toBe(false)
  })

  test('waits while the flow waits for 接續, and is told once the person goes on', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    const lost = carried(on)
    await start($)
    // As the load before left it: the brain leading the PRD it started, the flow held for 接續 (a restart's offer).
    const at = w.clock.now()
    lost.kept = (l: any) => hasLost(l) && l.lead === 'brain' && l.paused === 'offer'
    lost.patch = (l: any) => ({ ...withLost(at)(l), lead: 'brain', paused: 'offer' })
    await w.clock.advance(3 * HEARTBEAT_MS)
    expect(reminders(w.prompts)).toEqual([])
    // The person goes on: crew is free to spend on the brain again.
    lost.kept = (l: any) => hasLost(l) && l.lead === 'brain' && l.paused === undefined
    lost.patch = (l: any) => {
      const { paused: _, ...going } = withLost(at)(l)
      return { ...going, lead: 'brain' }
    }
    await w.clock.advance(HEARTBEAT_MS + 61_000)
    expect(reminders(w.prompts)).toHaveLength(1)
    expect(reminders(w.prompts)[0]).toMatch(/B-009/)
    // Still the brain's meanwhile: not handed to the person.
    expect(w.toasts.some(t => /B-009|Q-90/.test(t))).toBe(false)
  })
})
