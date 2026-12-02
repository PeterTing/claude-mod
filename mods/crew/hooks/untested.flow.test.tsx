import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { approve, command, designed, done, NOW, paneText, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * A merge whose tests give no result (each command could not run, or ran
 * past its time): it goes in all the same, marked 沒測到 (the person chose
 * so on 2026-11-28); the brain, while it leads, is asked to fix the commands
 * and may set them; the next run with results is compared with the last one
 * that had them, and a test it breaks names the merges that went in untested.
 */

/** Three tasks on files of their own: each built and merged by itself. */
const APART = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案說明', detail: '', size: 'S', touches: ['src/note.ts'] },
]

const crew = ($: Engine, input: Record<string, unknown>, agentId?: string) =>
  $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `u-${Math.random()}`, ...(agentId === undefined ? {} : { agentId }), ...input } as never) as Promise<{ result: unknown }>

/** One test case for both criteria; or one each (`two`): TC-001 for AC-001, TC-002 for AC-002. */
const ONE = [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }]
const TWO = [
  { op: 'add_test_case', criteria: ['AC-001'], title: '選方案', steps: ['s'], expected: 'e' },
  { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
]

const planned = async ($: Engine, brain = false, cases: readonly unknown[] = ONE) => {
  if (brain) await crew($, { action: 'start', path: 'docs/PRD.md' })
  else await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', cases as never)
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', APART)
  await done($, 'a-techlead-4')
}

/** crew's day logs, as written. */
const dayLog = (w: ReturnType<typeof world>): string =>
  [...w.disk.entries()]
    .filter(([k]) => k.includes('/.crew/log/'))
    .map(([, v]) => v)
    .join('\n')

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

/** What the brain set, from the project's CI; and what it sets in its place once told. */
const SET = 'uv run --with pytest python -m pytest -v'
const NEW = 'uv run --with pytest python -m pytest -v -p no:cacheprovider'

describe('a merge whose tests give no result', () => {
  test('goes in marked 沒測到, and the next merge that breaks a test that passed names it', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    // The first merge's tests pass: the run the next ones are compared with.
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    const first = w.git.branches.get('crew/prd')?.[0]?.sha
    expect(first).toBeDefined()

    // The second's: the person's command runs past its time, so no test gives a result. It goes in, marked.
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    w.tests.fails = 'crew: $.process.run(npm) aborted: still running after 600000ms'
    await approve($, 'TASK-002')
    await settle()
    w.tests.fails = ''
    const second = w.git.branches.get('crew/prd')?.[0]?.sha
    expect(second).not.toBe(first)
    expect(w.toasts.some(t => /TASK-002 合回 crew\/prd 了（[0-9a-f]{7}），但測試沒跑出結果，這次沒測到（npm 沒辦法執行：[^）]+）。下一次有結果時再比對/.test(t))).toBe(true)
    // The log's line says it and who fixes the commands; why, in full, is in the day's log.
    expect(await paneText($, 'log')).toMatch(/合回（沒測到）\ncrew：TASK-002 併進 crew\/prd（commit [0-9a-f]{7}）。合回後的測試沒跑出結果，這次沒測到。測試指令可以在 crew 網頁「設定」分頁修改，下一次有結果時，crew 會和上一次有結果的那次比對。/)
    expect(dayLog(w)).toMatch(/"kind":"merge","task":"TASK-002"[^\n]*"untested":"npm 沒辦法執行：[^"]*aborted: still running after 600000ms"}/)
    // The builder is not sent back: the merge stands.
    expect(w.sent.filter(s => s.to === 'a-fullstack-6').at(-1)?.text ?? '').not.toMatch(/沒有合回|原本通過的測試失敗了/)

    // The third's tests run and fail TC-001, which passed in the first: compared with that run, it is taken back,
    // and the merge that went in untested is named as what may have broken it.
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    w.tests.stdout = '✗ TC-001 fails'
    w.tests.exitCode = 1
    await approve($, 'TASK-003')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(second)
    const back = w.sent.filter(s => s.to === 'a-fullstack-7').at(-1)
    expect(back?.text).toMatch(/TASK-003[\s\S]*原本通過的測試失敗了（TC-001[\s\S]*在這之前 TASK-002 合回時，這些測試沒跑出結果（沒測到），退步也可能是它們造成的/)
  })

  test('a merge whose tests all give results leaves no mark, and names no merge before it', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    // Untested once, then tested again: the mark is done with.
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    w.tests.fails = 'spawn npm ENOENT'
    await approve($, 'TASK-002')
    await settle()
    w.tests.fails = ''
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    await approve($, 'TASK-003')
    await settle()
    expect(w.toasts.filter(t => /沒測到/.test(t))).toHaveLength(1)
    expect(w.toasts.some(t => /^crew：TASK-003 合回 crew\/prd 了（[0-9a-f]{7}）$/.test(t))).toBe(true)
    // The branch's latest run, every command's results in it, names no merge that went in untested.
    const works = [...(w.store as Map<string, unknown>).entries()].filter(([k]) => k.startsWith('work:'))
    expect(works.length).toBeGreaterThan(0)
    expect(JSON.stringify(works)).not.toMatch(/"untested"/)
  })

  test('while the brain leads, its command that cannot run at a merge goes to the brain, which may then set another; the merge goes in', async ($, on) => {
    const w = world($, on)
    const bash: string[] = []
    on('tool.call', { tool: 'Bash' }, (_$, e: any) => {
      bash.push(String(e.command))
      return { result: { stdout: 'tests/test_plan.py::test_tc_001 PASSED\n1 passed', stderr: '', interrupted: false } }
    })
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    // The brain set a command before: it runs at each merge, beside the person's.
    w.store.set(`brain:${ROOT}`, { list: [{ argv: SET.split(' '), from: '.github/workflows/test.yml', at: NOW }], instead: [], told: {}, sets: 1 })
    await start($)
    await planned($, true)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    const before = w.git.branches.get('crew/prd')?.[0]?.sha
    w.tests.failsFor = SET
    await approve($, 'TASK-001')
    await settle()
    // It went in, with the part that could not run marked.
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).not.toBe(before)
    expect(w.toasts.some(t => /TASK-001 合回 crew\/prd 了（[0-9a-f]{7}），但有測試指令沒跑出結果，這次有一部分沒測到（uv run --with pytest[^。]*）。已請大腦修測試指令；/.test(t))).toBe(true)
    expect(await paneText($, 'log')).toMatch(/合回（部分沒測到）\ncrew：TASK-001 併進 crew\/prd（commit [0-9a-f]{7}）。合回後有測試指令沒跑出結果，這次有一部分沒測到。已請大腦修測試指令，下一次有結果時/)
    expect(dayLog(w)).toMatch(/"kind":"merge","task":"TASK-001"[^\n]*"untested":"uv run --with pytest python -m pytest -v（[^）"]*spawn uv ENOENT）","partly":true,"brain":true}/)
    // The brain is told once, as on the flow's own run (its notes go out on crew's next ticks), and may now set another.
    await w.clock.advance(60_000)
    const asked = w.prompts.filter(p => /測試指令跑不起來，請你處理/.test(p))
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatch(/uv run --with pytest python -m pytest -v[\s\S]*spawn uv ENOENT[\s\S]*testcmd/)
    // It sets one for the next merges: crew says so, not that it runs the tests again now.
    expect(asked[0]).toMatch(/換上後，下一次合回和流程到測試那一關都會用/)
    expect(w.toasts.some(t => /已請大腦從專案找出能跑的指令、試跑過再換上；換好之後下一次合回就會用/.test(t))).toBe(true)
    // The other two merge with it still not running; a run of the whole PRD after them (asked for here) keeps the marks with the branch's latest run.
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    await approve($, 'TASK-002')
    await settle()
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    await approve($, 'TASK-003')
    await settle()
    expect(String((await crew($, { action: 'test' })).result)).toMatch(/開始跑測試/)
    await settle()
    expect(dayLog(w)).toMatch(/"kind":"merge","task":"TASK-003"[\s\S]*"kind":"tests"/)
    const marks = [...(w.store as Map<string, unknown>).entries()].filter(([k]) => k.startsWith('work:')).map(([, v]) => (v as { ran?: { untested?: unknown[] } }).ran?.untested)
    expect(marks).toContainEqual(['TASK-001', 'TASK-002', 'TASK-003'].map(task => ({ task, cmds: [SET] })))
    // Told once of it, at the first merge: the merges after it tell it nothing new.
    await w.clock.advance(60_000)
    expect(w.prompts.filter(p => /測試指令跑不起來，請你處理/.test(p))).toHaveLength(1)
    w.tests.failsFor = ''
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${NEW} 2>&1 | tail -20` } as never)
    expect(bash.at(-1)).toMatch(/no:cacheprovider/)
    expect(String((await crew($, { action: 'testcmd', text: NEW, path: '.github/workflows/test.yml' })).result)).toMatch(/^換上了 1 條：uv run --with pytest python -m pytest -v -p no:cacheprovider/)
  })
  test('the flow’s own run of the PRD that fails, the first with results since, names the merges that went in untested', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    await approve($, 'TASK-002')
    await settle()
    // The last merge's tests give no result: the flow's own run at the tests' step is the first with results since.
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    w.tests.fails = 'spawn npm ENOENT'
    await approve($, 'TASK-003')
    await settle()
    expect(w.toasts.some(t => /TASK-003 合回 crew\/prd 了（[0-9a-f]{7}），但測試沒跑出結果/.test(t))).toBe(true)
    // The flow's own run could not run either, and asked the person; the command fixed, they run the tests again.
    w.tests.fails = ''
    w.tests.stdout = '✗ TC-001 fails'
    w.tests.exitCode = 1
    expect((await $.command.run(command('test'))).text).toMatch(/開始跑測試/)
    await settle()
    const told = w.sent.map(s => s.text).filter(t => /整體結果/.test(t))
    expect(told.some(t => /整體結果：[^）]*；在這之前 TASK-003 合回時，這些測試沒跑出結果（沒測到），失敗也可能是它們造成的/.test(t))).toBe(true)
  })

  test('while the brain leads, a merge taken back for a test it broke tells the brain of its command that could not run', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    w.store.set(`brain:${ROOT}`, { list: [{ argv: SET.split(' '), from: '.github/workflows/test.yml', at: NOW }], instead: [], told: {}, sets: 1 })
    await start($)
    await planned($, true)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    const first = w.git.branches.get('crew/prd')?.[0]?.sha
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    w.tests.failsFor = SET
    w.tests.stdout = '✗ TC-001 fails'
    w.tests.exitCode = 1
    await approve($, 'TASK-002')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(first)
    expect(w.sent.filter(s => s.to === 'a-fullstack-6').at(-1)?.text).toMatch(/原本通過的測試失敗了（TC-001/)
    // TASK-001's run gave every result: no merge before it is named.
    expect(w.sent.filter(s => s.to === 'a-fullstack-6').at(-1)?.text).not.toMatch(/在這之前/)
    await w.clock.advance(60_000)
    expect(w.prompts.filter(p => /測試指令跑不起來，請你處理/.test(p) && p.includes(SET))).toHaveLength(1)
  })

  test('while the brain leads, the person’s own command that cannot run is the person’s to fix, not the brain’s', async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    await start($)
    await planned($, true)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    const before = w.git.branches.get('crew/prd')?.[0]?.sha
    w.tests.fails = 'spawn npm ENOENT'
    await approve($, 'TASK-001')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).not.toBe(before)
    const marked = w.toasts.find(t => /TASK-001 合回 crew\/prd 了/.test(t)) ?? ''
    expect(marked).toMatch(/但測試沒跑出結果，這次沒測到/)
    expect(marked).not.toMatch(/大腦/)
    expect(await paneText($, 'log')).toMatch(/合回（沒測到）\ncrew：TASK-001 併進 crew\/prd（commit [0-9a-f]{7}）。合回後的測試沒跑出結果，這次沒測到。測試指令可以在 crew 網頁「設定」分頁修改/)
    await w.clock.advance(60_000)
    expect(w.prompts.filter(p => /測試指令跑不起來，請你處理/.test(p))).toEqual([])
  })
  test('while the brain leads, a merge tells it only of what it was not told: what it heard of another merge stays', async ($, on) => {
    const w = world($, on)
    const other = 'python3 -m pytest -v tests/api'
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    w.store.set(`brain:${ROOT}`, {
      list: [
        { argv: SET.split(' '), from: '.github/workflows/test.yml', at: NOW },
        { argv: other.split(' '), from: '.github/workflows/test.yml', at: NOW },
      ],
      instead: [],
      told: {},
      sets: 1,
    })
    await start($)
    await planned($, true)
    const merge = async (task: string, title: string, builder: string, cannot: string) => {
      w.commit(`${task}: ${title}`, `crew/prd-${task.toLowerCase()}`)
      await done($, builder)
      w.tests.failsFor = cannot
      await approve($, task)
      await settle()
      await w.clock.advance(60_000)
    }
    await merge('TASK-001', '方案頁', 'a-fullstack-5', SET)
    await merge('TASK-002', '取消流程', 'a-fullstack-6', other)
    await merge('TASK-003', '方案說明', 'a-fullstack-7', SET)
    const of = (cmd: string) => w.prompts.filter(p => /測試指令跑不起來，請你處理/.test(p) && p.includes(`- ${cmd}（`))
    expect(of(SET)).toHaveLength(1)
    expect(of(other)).toHaveLength(1)
  })

  /** The person's command runs TC-001; the brain's, TC-002: each named only in its own output. */
  const apart = (w: ReturnType<typeof world>) => {
    w.tests.by.set('npm test', { stdout: '✓ TC-001 passes', exitCode: 0 })
    w.tests.by.set(SET, { stdout: '✓ TC-002 passes\n1 passed', exitCode: 0 })
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    w.store.set(`brain:${ROOT}`, { list: [{ argv: SET.split(' '), from: '.github/workflows/test.yml', at: NOW }], instead: [], told: {}, sets: 1 })
  }
  /** TASK-001 merged with every command running; TASK-002 with the brain's not starting: a part untested. */
  const partly = async ($: Engine, w: ReturnType<typeof world>) => {
    await start($)
    await planned($, true, TWO)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    w.tests.failsFor = SET
    await approve($, 'TASK-002')
    await settle()
    w.tests.failsFor = ''
    expect(w.toasts.some(t => /TASK-002 合回 crew\/prd 了（[0-9a-f]{7}），但有測試指令沒跑出結果，這次有一部分沒測到/.test(t))).toBe(true)
    return w.git.branches.get('crew/prd')?.[0]?.sha
  }

  test('a merge taken back for a case the person’s command breaks does not name one untested only for the brain’s', async ($, on) => {
    const w = world($, on)
    apart(w)
    const second = await partly($, w)
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    w.tests.by.set('npm test', { stdout: '✗ TC-001 fails', exitCode: 1 })
    await approve($, 'TASK-003')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(second)
    const back = w.sent.filter(s => s.to === 'a-fullstack-7').at(-1)?.text ?? ''
    expect(back).toMatch(/原本通過的測試失敗了（TC-001/)
    expect(back).not.toMatch(/在這之前/)
  })

  test('a merge taken back for a case the brain’s command breaks, running again, names the one untested for it', async ($, on) => {
    const w = world($, on)
    apart(w)
    const second = await partly($, w)
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    w.tests.by.set(SET, { stdout: '✗ TC-002 fails\n1 failed', exitCode: 1 })
    await approve($, 'TASK-003')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(second)
    expect(w.sent.filter(s => s.to === 'a-fullstack-7').at(-1)?.text).toMatch(/原本通過的測試失敗了（TC-002[\s\S]*在這之前 TASK-002 合回時，這些測試沒跑出結果（沒測到），退步也可能是它們造成的/)
  })

  test('a command the brain swaps in that fails a case the one before passed names the merge untested for it; the next merge goes in', async ($, on) => {
    const w = world($, on)
    apart(w)
    const second = await partly($, w)
    // The brain's command in its place, set while no run followed (crew reloaded): the next merge's run is the first with it.
    const rec = w.store.get(`brain:${ROOT}`) as Record<string, unknown>
    w.store.set(`brain:${ROOT}`, { ...rec, list: [{ argv: NEW.split(' '), from: '.github/workflows/test.yml', at: NOW }], told: {} })
    w.tests.by.set(NEW, { stdout: '✗ TC-002 fails\n1 failed', exitCode: 1 })
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    await approve($, 'TASK-003')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).not.toBe(second)
    expect(w.toasts.some(t => /^crew：TASK-003 合回 crew\/prd 了（[0-9a-f]{7}）。換上的測試指令讓 TC-002 失敗了（換掉的那條之前跑是通過的）；新換上的指令沒有拿來和之前比對，所以沒有因此退回。在這之前 TASK-002 合回時，這些測試沒跑出結果（沒測到），失敗也可能是它們造成的。$/.test(t))).toBe(true)
    expect(await paneText($, 'log')).toMatch(/合回\ncrew：TASK-003 併進 crew\/prd（commit [0-9a-f]{7}）。換上的測試指令讓 TC-002 失敗了/)
    expect(w.sent.filter(s => s.to === 'a-fullstack-7').at(-1)?.text ?? '').not.toMatch(/沒有合回|原本通過的測試失敗了/)
  })

  test('a command the brain swaps in, first run by a run of the whole PRD, names to the person the merge untested for the one it replaced', async ($, on) => {
    const w = world($, on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '✗ TC-002 fails\n1 failed', stderr: '', interrupted: false } }))
    apart(w)
    await partly($, w)
    await w.clock.advance(60_000)
    w.tests.by.set(NEW, { stdout: '✗ TC-002 fails\n1 failed', exitCode: 1 })
    await $.tool.call({ tool: 'Bash', command: `cd ${ROOT}/.crew/work/prd && ${NEW} 2>&1 | tail -20` } as never)
    expect(String((await crew($, { action: 'testcmd', text: NEW, path: '.github/workflows/test.yml' })).result)).toMatch(/^換上了 1 條/)
    await settle()
    expect(String((await crew($, { action: 'test' })).result)).toMatch(/開始跑測試/)
    await settle()
    expect(w.toasts.some(t => /^crew：測試跑完（[^）]*-p no:cacheprovider[^）]*）[\s\S]*在這之前 TASK-002 合回時，這些測試沒跑出結果（沒測到），失敗也可能是它們造成的。$/.test(t))).toBe(true)
  })

  test('a command the person let stand failing, gone in untested since, does not take the next merge back when it fails again', async ($, on) => {
    const w = world($, on)
    apart(w)
    await start($)
    await planned($, true, TWO)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    // TASK-002 was taken back for the brain's command failing as a whole, and the person let that stand; its merge now
    // goes in with that command not starting.
    const key = `work:${ROOT}:docs/PRD.md`
    w.store.set(key, { ...(w.store.get(key) as object), waived: { 'TASK-002': { cases: [], commands: [SET] } } })
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    w.tests.failsFor = SET
    await approve($, 'TASK-002')
    await settle()
    w.tests.failsFor = ''
    const second = w.git.branches.get('crew/prd')?.[0]?.sha
    expect((w.store.get(key) as { ran?: { letStand?: string[] } }).ran?.letStand).toEqual([SET])
    // The next merge's run fails it as a whole again, as the person let stand: it goes in.
    w.tests.by.set(SET, { stdout: 'tests/test_other.py::test_x FAILED\n1 failed', exitCode: 1 })
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    await approve($, 'TASK-003')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).not.toBe(second)
    expect(w.sent.filter(s => s.to === 'a-fullstack-7').at(-1)?.text ?? '').not.toMatch(/原本通過的測試失敗了/)
    // It ran: from its new exit on, the next run is compared with that.
    expect((w.store.get(key) as { ran?: { letStand?: string[] } }).ran).not.toHaveProperty('letStand')
  })

  test('a command the person let stand, still not starting at the next merge, stays let stand', async ($, on) => {
    const w = world($, on)
    apart(w)
    await start($)
    await planned($, true, TWO)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    const key = `work:${ROOT}:docs/PRD.md`
    w.store.set(key, { ...(w.store.get(key) as object), waived: { 'TASK-002': { cases: [], commands: [SET] } } })
    w.tests.failsFor = SET
    for (const [task, title, builder] of [['TASK-002', '取消流程', 'a-fullstack-6'], ['TASK-003', '方案說明', 'a-fullstack-7']] as const) {
      w.commit(`${task}: ${title}`, `crew/prd-${task.toLowerCase()}`)
      await done($, builder)
      await approve($, task)
      await settle()
    }
    expect((w.store.get(key) as { ran?: { letStand?: string[] } }).ran?.letStand).toEqual([SET])
  })

  test('a case the person’s command breaks that passed by the brain’s before, the brain’s swapped since, names the merge untested for it once', async ($, on) => {
    const w = world($, on)
    apart(w)
    const second = await partly($, w)
    const rec = w.store.get(`brain:${ROOT}`) as Record<string, unknown>
    w.store.set(`brain:${ROOT}`, { ...rec, list: [{ argv: NEW.split(' '), from: '.github/workflows/test.yml', at: NOW }], told: {} })
    // Both commands tell TC-002 now, and both fail it: what the merge broke, and who may have, said once.
    w.tests.by.set('npm test', { stdout: '✓ TC-001 passes\n✗ TC-002 fails', exitCode: 1 })
    w.tests.by.set(NEW, { stdout: '✗ TC-002 fails\n1 failed', exitCode: 1 })
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    await approve($, 'TASK-003')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(second)
    const back = w.sent.filter(s => s.to === 'a-fullstack-7').at(-1)?.text ?? ''
    expect(back).toMatch(/原本通過的測試失敗了（TC-002[\s\S]*在這之前 TASK-002 合回時，這些測試沒跑出結果（沒測到），退步也可能是它們造成的/)
    expect(back).not.toMatch(/換上的測試指令/)
  })

  test('a merge taken back for a case the person’s command breaks tells the full-stack too of another the brain’s swapped one fails', async ($, on) => {
    const w = world($, on)
    apart(w)
    const second = await partly($, w)
    const rec = w.store.get(`brain:${ROOT}`) as Record<string, unknown>
    w.store.set(`brain:${ROOT}`, { ...rec, list: [{ argv: NEW.split(' '), from: '.github/workflows/test.yml', at: NOW }], told: {} })
    // TC-001 the person's command passed before and fails now: taken back. TC-002 the swapped-out one passed, the new one fails: named.
    w.tests.by.set('npm test', { stdout: '✗ TC-001 fails', exitCode: 1 })
    w.tests.by.set(NEW, { stdout: '✗ TC-002 fails\n1 failed', exitCode: 1 })
    w.commit('TASK-003: 方案說明', 'crew/prd-task-003')
    await done($, 'a-fullstack-7')
    await approve($, 'TASK-003')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(second)
    const back = w.sent.filter(s => s.to === 'a-fullstack-7').at(-1)?.text ?? ''
    expect(back).toMatch(/原本通過的測試失敗了（TC-001/)
    expect(back).toMatch(/換上的測試指令讓 TC-002 失敗了（換掉的那條之前跑是通過的）；新換上的指令沒有拿來和之前比對，所以沒有因此退回。在這之前 TASK-002 合回時，這些測試沒跑出結果（沒測到），失敗也可能是它們造成的。/)
  })
})

