import { describe, expect, test } from 'claude-code/testing'

import { BRAIN_CUT, BRAIN_UNNAMED, brainKeyOf, brainPlan, NO_BRAIN, type BrainRecord } from './brainfix'
import type { FoundScanRow } from './found'
import { idleSaid, noneFound, nothingFound, testedRun, testsLine } from './testsaid'
import { planFound, testedOf } from './found'

const BRAIN = ['uv', 'run', '--with', 'pytest', 'python', '-m', 'pytest', '-v']
const brain: BrainRecord = { list: [{ argv: BRAIN, from: '.github/workflows/test.yml', at: 0 }], instead: ['py:'], told: {}, sets: 1 }
const NODEP: FoundScanRow = { key: 'py:', dir: '', kind: 'py', file: 'pyproject.toml', said: '[tool.pytest.ini_options]', tool: 'uv', nodep: { file: 'pyproject.toml', tool: 'uv', ci: ['.github/workflows/test.yml'] } }
const rec = (rows: FoundScanRow[], broken: Record<string, string> = {}) => ({ off: [], back: [], broken, last: { sha: 'c0ffee', at: 0, rows, fresh: [] } })

describe('the test commands as the status and the finish say them', () => {
  test('before crew first looked: the person’s and the brain’s, counted', () => {
    expect(testsLine({ off: [], back: [], broken: {} }, [['npm', 'test']], NO_BRAIN)).toBe('crew 還沒找過（下次跑測試時找）；你自己設定的 1 條')
    expect(testsLine({ off: [], back: [], broken: {} }, [], brain)).toBe('crew 還沒找過（下次跑測試時找）；你自己設定的 0 條，大腦換上的 1 條')
  })

  test('crew’s found folder not run for pytest missing: why; once the brain set its command in its place, that it runs in its place', () => {
    expect(testsLine(rec([NODEP]), [], NO_BRAIN)).toMatch(/^crew 從專案找到 1 條，跑了 0 條；整個專案（根目錄）的 python 測試不自動跑：pytest 沒有列在 pyproject\.toml 的相依套件裡.*；你自己設定的 0 條$/)
    expect(testsLine(rec([NODEP]), [], brain)).toBe('crew 從專案找到 1 條，跑了 0 條、1 條由別條指令代跑；你自己設定的 0 條，大腦換上的 1 條')
    // The brain's command that could not start is named, with why.
    expect(testsLine(rec([NODEP], { [brainKeyOf(BRAIN)]: 'No module named fastapi' }), [], brain)).toMatch(/大腦換上的 uv run --with pytest python -m pytest -v 跑不起來：No module named fastapi；你自己設定的 0 條，大腦換上的 1 條$/)
  })

  test('on one line, whatever a folder’s name or a reason holds', () => {
    const odd: FoundScanRow = { ...NODEP, key: 'py:a\nb', dir: 'a\nb', bad: true }
    const line = testsLine(rec([odd], {}), [], NO_BRAIN)
    expect(line).not.toMatch(/\n/)
    expect(line).toMatch(/a\\nb\/ 的 python 測試不自動跑/)
  })

  test('the brain’s commands that run, past the person’s, by key', () => {
    const plan = planFound([NODEP], { user: [['npm', 'test'], BRAIN], mine: 1, off: new Set() })
    expect(testedRun(plan, {}, brain)).toMatchObject({ user: 1, brain: 1 })
  })

  test('a run with nothing to run: tests not run for pytest missing said as they are, not as none found', () => {
    const nodep = idleSaid(planFound([NODEP], { user: [], off: new Set() }), true, 'NONE')
    expect(nodep).toMatchObject({ nodep: true })
    expect(nodep.head).toMatch(/^沒有跑測試：crew 從專案找到 1 條，跑了 0 條；整個專案（根目錄）的 python 測試不自動跑：.*；你自己設定的 0 條。$/)
    expect(nodep.told).toBe(`${nodep.head}要跑測試，在「設定」分頁加一條。`)
    expect(idleSaid(planFound([], { user: [], off: new Set() }), true, 'NONE')).toMatchObject({ nodep: false, head: '沒有跑測試：crew 在專案找不到測試指令，你也沒有設定。', told: 'NONE' })
    expect(idleSaid(planFound([{ ...NODEP, nodep: undefined, argv: ['uv', 'run', 'python', '-m', 'pytest', '-v'] }], { user: [], off: new Set(['py:']) }), false, 'NONE').head).toBe('沒有跑測試：crew 找到的指令你都關掉了，你也沒有設定自己的。')
  })
})

describe('nothing crew found can run', () => {
  test('python crew does not run for pytest missing counts as nothing to run, but is not told as nothing found', () => {
    const NORULE: FoundScanRow = { key: 'py:svc', dir: 'svc', kind: 'py', file: 'svc/setup.py', said: '', norule: true }
    const NPM: FoundScanRow = { key: 'npm:', dir: '', kind: 'npm', file: 'package.json', said: 'scripts.test', tool: 'npm', argv: ['npm', 'test'] }
    const plan = (rows: FoundScanRow[]) => planFound(rows, { user: [], off: new Set() })
    expect([nothingFound(plan([])), noneFound(plan([]))]).toEqual([true, true])
    expect([nothingFound(plan([NODEP])), noneFound(plan([NODEP]))]).toEqual([true, false])
    expect([nothingFound(plan([NODEP, NORULE])), noneFound(plan([NORULE]))]).toEqual([true, true])
    expect([nothingFound(plan([NODEP, NPM])), noneFound(plan([NPM]))]).toEqual([false, false])
  })
})

describe('the status after a run', () => {
  test('says what the last run ran, and what is set now when that changed since', () => {
    const last = testedOf(planFound([NODEP], { user: [], off: new Set() }))
    const then = '上次跑測試時，crew 從專案找到 1 條，跑了 0 條；整個專案（根目錄）的 python 測試不自動跑：'
    const same = testsLine(rec([NODEP]), [], NO_BRAIN, last)
    expect(same.startsWith(then)).toBe(true)
    expect(same).not.toContain('照現在的設定')
    // The person set a command since: the status says so, and that the next run runs it.
    const added = testsLine(rec([NODEP]), [BRAIN], NO_BRAIN, last)
    expect(added.startsWith(then)).toBe(true)
    expect(added).toMatch(/；你自己設定的 0 條；照現在的設定，下次跑測試時：crew 從專案找到 1 條，跑了 0 條、1 條由別條指令代跑；你自己設定的 1 條$/)
  })
})

describe('a brain command that ran to its end but could not be read', () => {
  test('is said as read nothing from, not as one that could not start', () => {
    const plan = brainPlan([NODEP], rec([NODEP]), [], brain)
    const of = (why: string) => testedRun(plan, { [brainKeyOf(BRAIN)]: why }, brain).out.filter(o => o.what.startsWith('大腦換上的')).map(o => [o.how, o.why])
    expect(of(BRAIN_UNNAMED)).toEqual([['讀不出結果', BRAIN_UNNAMED]])
    expect(of(BRAIN_CUT)).toEqual([['讀不出結果', BRAIN_CUT]])
    expect(of('uv run 找不到 pytest')).toEqual([['跑不起來', 'uv run 找不到 pytest']])
  })
})
