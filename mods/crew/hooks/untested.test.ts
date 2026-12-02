import { describe, expect, test } from 'claude-code/testing'

import { applyOps, newTracker, type Task, type Tracker } from './board'
import { brokenNews, mergeNews, reasonOf, type BrainRecord } from './brainfix'
import { mergeHoldQuestion } from './flow'
import type { Ran } from './git'
import { ranOf, regressed } from './git'
import { logOf } from './logbook'
import { testMark } from './runs'
import {
  brokeSuspects,
  caughtBy,
  lessStanding,
  markRan,
  ownUntested,
  standingKept,
  suspectsIn,
  suspectsOf,
  suspectsSaid,
  untestedKept,
  untestedOf,
  untestedSaid,
  untestedToast,
  mergedTasksIn,
  passedThen,
  swappedSaid,
  swappedWorse,
  withBaseUntested,
  withSwapped,
} from './untested'

const RAN: Ran = { sha: 'abc1234', run: '20261128-101500', at: 1, exit: 0, results: { 'TC-001': { result: 'passed', mark: '✓' } } }

describe('what of a merge’s tests gave no result', () => {
  test('a person’s command that could not run: none of them did', () => {
    expect(untestedOf({ error: 'npm 沒辦法執行：spawn npm ENOENT' })).toEqual({ whole: true, why: 'npm 沒辦法執行：spawn npm ENOENT' })
  })

  test('commands that could not run beside some that did: a part, naming them; none that did: all', () => {
    const stopped = [{ cmd: 'uv run pytest', why: 'spawn uv ENOENT' }]
    expect(untestedOf({ ran: { parts: [{}], stopped } })).toEqual({ whole: false, why: 'uv run pytest（spawn uv ENOENT）', cmds: ['uv run pytest'] })
    expect(untestedOf({ ran: { parts: [], stopped } })).toEqual({ whole: true, why: 'uv run pytest（spawn uv ENOENT）' })
  })

  test('every command ran, or nothing ran at all: nothing to mark', () => {
    expect(untestedOf({ ran: { parts: [{}] } })).toBeUndefined()
    expect(untestedOf({})).toBeUndefined()
  })

  test('why is masked as crew keeps it: a secret in a command is not written to the log', () => {
    const key = 'sk-ant-api03-' + 'A'.repeat(40)
    expect(untestedOf({ error: `npm 沒辦法執行：ANTHROPIC_API_KEY=${key}` })?.why).not.toContain(key)
    expect(untestedOf({ ran: { parts: [], stopped: [{ cmd: `env TOKEN=${key} pytest`, why: 'x' }] } })?.why).not.toContain(key)
  })

  test('why is cut by characters, so a long reason does not fill the log nor split one', () => {
    const u = untestedOf({ error: 'x'.repeat(1000) })
    expect(u?.why).toHaveLength(400)
    expect(u?.why.endsWith('…')).toBe(true)
    expect([...(untestedOf({ error: '😀'.repeat(500) })?.why ?? '')]).toHaveLength(400)
  })
})

describe('the run a merge leaves as its branch’s latest', () => {
  test('a run with every result is as it ran', () => {
    expect(markRan(RAN, { ...RAN, untested: [{ task: 'TASK-002' }] }, 'TASK-003', undefined)).toEqual(RAN)
  })

  test('a part untested: this run, naming the task with the commands that gave none', () => {
    expect(markRan(RAN, undefined, 'TASK-002', { whole: false, why: 'x', cmds: ['uv run pytest'] })).toEqual({ ...RAN, untested: [{ task: 'TASK-002', cmds: ['uv run pytest'] }] })
  })

  test('none ran: the run before stays what the next is compared with, naming each task since, once, newest last', () => {
    const prior: Ran = { ...RAN, untested: [{ task: 'TASK-002' }, { task: 'TASK-004', cmds: ['a'] }] }
    expect(markRan(undefined, prior, 'TASK-002', { whole: true, why: 'x' })?.untested).toEqual([{ task: 'TASK-004', cmds: ['a'] }, { task: 'TASK-002' }])
    expect(markRan(undefined, prior, 'TASK-005', { whole: true, why: 'x' })?.untested?.map(e => e.task)).toEqual(['TASK-002', 'TASK-004', 'TASK-005'])
  })

  test('what the person let stand on the task is no case that passed before it, in the run before or what a run carried', () => {
    const prior: Ran = { ...RAN, results: { 'TC-001': { result: 'passed', mark: '✓' }, 'TC-002': { result: 'passed', mark: '✓' } } }
    const waived = { cases: ['TC-002'], commands: [] }
    expect(Object.keys(markRan(undefined, prior, 'TASK-002', { whole: true, why: 'x' }, waived)?.results ?? {})).toEqual(['TC-001'])
    const carried: Ran = { ...RAN, carried: { parts: [{ cmd: 'a', exit: 0, ms: 1, sum: '', counted: true }], results: { 'TC-002': { result: 'passed', mark: '✓', by: 0 } } } }
    const kept = markRan(carried, undefined, 'TASK-002', { whole: false, why: 'x', cmds: ['a'] }, waived)
    expect(kept?.carried?.results).toEqual({})
    expect(kept?.results).toEqual(RAN.results)
  })

  test('the commands the person let stand are kept with the run, beside those let stand before', () => {
    const waived = { cases: [], commands: ['npm test'] }
    expect(markRan(undefined, { ...RAN, letStand: ['make test'] }, 'TASK-002', { whole: true, why: 'x' }, waived)?.letStand).toEqual(['make test', 'npm test'])
    expect(markRan(undefined, RAN, 'TASK-002', { whole: true, why: 'x' }, { cases: ['TC-001'], commands: [] })).not.toHaveProperty('letStand')
  })

  test('a command let stand that ran this time, in part untested, is compared from its new exit on: not let stand', () => {
    const ran: Ran = { ...RAN, parts: [{ cmd: 'npm test', exit: 0, ms: 1, sum: '', counted: true }] }
    const waived = { cases: [], commands: ['npm test', 'uv run pytest'] }
    expect(markRan(ran, undefined, 'TASK-002', { whole: false, why: 'x', cmds: ['uv run pytest'] }, waived)?.letStand).toEqual(['uv run pytest'])
    expect(markRan(ran, undefined, 'TASK-002', { whole: false, why: 'x', cmds: ['uv run pytest'] }, { cases: [], commands: ['npm test'] })).not.toHaveProperty('letStand')
  })

  test('no run now and none before: nothing', () => {
    expect(markRan(undefined, undefined, 'TASK-002', { whole: true, why: 'x' })).toBeUndefined()
  })

  test('only the newest twenty are named', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ task: `TASK-${100 + i}` }))
    expect(markRan(undefined, { ...RAN, untested: many }, 'TASK-999', { whole: true, why: 'x' })?.untested).toEqual([...many.slice(1), { task: 'TASK-999' }])
  })
})

describe('the tasks a new run keeps', () => {
  const kept = { untested: [{ task: 'TASK-002' }, { task: 'TASK-003', cmds: ['a', 'b'] }, { task: 'TASK-004', cmds: ['b'] }] }

  test('none ran: every task stays as it was', () => {
    expect(untestedKept([], [{ cmd: 'a' }, { cmd: 'b' }], kept)).toEqual(kept)
  })

  test('some ran: each keeps only the commands that still gave none; one with none left is done with', () => {
    expect(untestedKept(['b'], [{ cmd: 'a' }], kept)).toEqual({ untested: [{ task: 'TASK-002', cmds: ['a'] }, { task: 'TASK-003', cmds: ['a'] }] })
  })

  test('every command gave its results: none is kept', () => {
    expect(untestedKept(['a', 'b'], [], kept)).toEqual({})
    expect(untestedKept(['a'], [{ cmd: 'x' }], undefined)).toEqual({})
  })

  test('a command that is not run any more is no command still to give results', () => {
    expect(untestedKept(['c'], [{ cmd: 'x' }], { untested: [{ task: 'TASK-003', cmds: ['a'] }] })).toEqual({})
  })
})

describe('the tasks named for what failed', () => {
  const untested = [{ task: 'TASK-002' }, { task: 'TASK-003', cmds: ['a'] }, { task: 'TASK-004', cmds: ['b'] }]

  test('a merge taken back: those none of whose commands ran, and those whose untested commands caught it', () => {
    expect(suspectsOf(untested, caughtBy({ 'TC-001': ['a'] }, ['TC-001'], []))).toEqual(['TASK-002', 'TASK-003'])
    expect(suspectsOf(untested, caughtBy({}, [], ['b']))).toEqual(['TASK-002', 'TASK-004'])
    expect(suspectsOf(untested, caughtBy({ 'TC-001': ['c'] }, ['TC-001'], []))).toEqual(['TASK-002'])
    expect(suspectsOf(undefined, ['a'])).toEqual([])
  })

  test('the commands that caught it, once each', () => {
    expect(caughtBy({ 'TC-001': ['a', 'b'], 'TC-002': ['a'], 'TC-003': ['c'] }, ['TC-001', 'TC-002'], ['b', 'd'])).toEqual(['a', 'b', 'd'])
  })

  test('a run of the flow’s: only for what it broke since the last with results, not a case that failed then too', () => {
    expect(brokeSuspects(untested, undefined)).toEqual([])
    expect(brokeSuspects(untested, { cases: [], commands: [] })).toEqual([])
    expect(brokeSuspects(untested, { cases: ['TC-001'], commands: [], by: { 'TC-001': ['a'] } })).toEqual(['TASK-002', 'TASK-003'])
    expect(brokeSuspects(untested, { cases: [], commands: [{ cmd: 'b' }] })).toEqual(['TASK-002', 'TASK-004'])
  })

  test('said, and read back for the person’s question', () => {
    const said = suspectsSaid(['TASK-002', 'TASK-004'])
    expect(said).toBe('在這之前 TASK-002、TASK-004 合回時，這些測試沒跑出結果（沒測到），退步也可能是它們造成的。')
    expect(suspectsSaid(['TASK-002'], '失敗')).toMatch(/失敗也可能是它們造成的。$/)
    expect(suspectsSaid([])).toBe('')
    expect(suspectsIn(`合回 crew/prd 後，原本通過的測試失敗了（TC-001；輸出在 .crew/runs/x.log）。${said}在 TASK-005 自己的分支`)).toBe('TASK-002、TASK-004')
    expect(suspectsIn('合回 crew/prd 後，原本通過的測試失敗了（TC-001）。')).toBeUndefined()
    expect(suspectsIn(`${said}${suspectsSaid(['TASK-004', 'TASK-007'], '失敗')}`)).toBe('TASK-002、TASK-004、TASK-007')
  })

  test('the person asked about a merge crew kept taking back hears of the merges before it that went in untested', () => {
    const task = { id: 'TASK-005', title: '方案說明' } as Task
    const notes = `（crew 合回後跑測試）合回 crew/prd 後，原本通過的測試失敗了（TC-001；輸出在 .crew/runs/x.log）。${suspectsSaid(['TASK-002'])}在 TASK-005 自己的分支先把 crew/prd 合進來`
    expect(mergeHoldQuestion(newTracker('shop'), task, 4, notes)).toMatch(/在這之前 TASK-002 合回時，這些測試沒跑出結果（測試指令沒跑起來），所以也可能是它們弄壞的，不一定是 TASK-005。/)
    expect(mergeHoldQuestion(newTracker('shop'), task, 4, notes.replace(suspectsSaid(['TASK-002']), ''))).not.toMatch(/在這之前/)
  })

  test('a feature’s branch keeps its own tasks’ marks', () => {
    const ran = ownUntested({ ...RAN, untested }, t => t !== 'TASK-003')
    expect(ran.untested?.map(e => e.task)).toEqual(['TASK-002', 'TASK-004'])
    expect(ownUntested({ ...RAN, untested }, () => false)).toEqual(RAN)
  })
})

describe('what the person let stand', () => {
  const worse = { cases: ['TC-001', 'TC-002'], commands: [{ cmd: 'npm test', exit: 1 }, { cmd: 'make test', exit: 2 }], by: { 'TC-001': ['a'] } }

  test('is no regression: on this task’s merge taken back, or on a merge that went in untested since', () => {
    expect(lessStanding(worse, { cases: ['TC-002'], commands: ['make test'] }, undefined)).toEqual({ ...worse, cases: ['TC-001'], commands: [{ cmd: 'npm test', exit: 1 }] })
    expect(lessStanding(worse, undefined, ['npm test'])).toEqual({ ...worse, commands: [{ cmd: 'make test', exit: 2 }] })
    expect(lessStanding(worse, undefined, undefined)).toEqual(worse)
  })

  test('is kept while the command cannot run again; once it runs, its new exit is what the next run is compared with', () => {
    expect(standingKept([{ cmd: 'npm test' }], { letStand: ['npm test', 'make test'] })).toEqual({ letStand: ['npm test'] })
    expect(standingKept([], { letStand: ['npm test'] })).toEqual({})
    expect(standingKept([{ cmd: 'x' }], undefined)).toEqual({})
  })
})

describe('a command swapped in for one that gave no result', () => {
  const SET = 'uv run pytest'
  const NEW = 'uv run pytest -p no:cacheprovider'
  const part = (cmd: string) => ({ cmd, exit: 0, ms: 1, sum: '', counted: true })
  // TASK-002 went in with SET not running: its part and the cases it passed then are carried.
  const was: Ran = {
    ...RAN,
    results: { 'TC-001': { result: 'passed', mark: 'm1', by: 0 } },
    parts: [part('npm test')],
    stopped: [{ cmd: SET, why: 'spawn uv ENOENT' }],
    carried: { parts: [part(SET)], results: { 'TC-002': { result: 'passed', mark: 'm2', by: 0 } } },
    untested: [{ task: 'TASK-002', cmds: [SET] }, { task: 'TASK-003', cmds: ['other'] }],
  }

  test('fails a case the one it took the place of passed: the case and the merges untested for that one are named', () => {
    const now = { 'TC-001': { result: 'passed', mark: 'm1' }, 'TC-002': { result: 'failed', mark: 'm2' } } as const
    expect(swappedWorse(was, ['npm test', NEW], now)).toEqual({ cases: ['TC-002'], tasks: ['TASK-002'] })
  })

  test('nothing when no command is gone, the case changed since, it passes, or it was not the gone one that passed it', () => {
    expect(swappedWorse(was, ['npm test', SET], { 'TC-002': { result: 'failed', mark: 'm2' } })).toBeUndefined()
    expect(swappedWorse(was, ['npm test', NEW], { 'TC-002': { result: 'failed', mark: 'other' } })).toBeUndefined()
    expect(swappedWorse(was, ['npm test', NEW], { 'TC-002': { result: 'passed', mark: 'm2' } })).toBeUndefined()
    expect(swappedWorse(was, [NEW], { 'TC-001': { result: 'failed', mark: 'm1' } })).toBeUndefined()
    expect(swappedWorse(undefined, [NEW], { 'TC-002': { result: 'failed', mark: 'm2' } })).toBeUndefined()
  })

  test('a case the merge broke, or the person let stand, is told of already: not named again as the swapped one’s', () => {
    expect(swappedWorse(was, ['npm test', NEW], { 'TC-002': { result: 'failed', mark: 'm2' } }, ['TC-002'])).toBeUndefined()
  })

  test('a case read as regressed reads it: the run’s own failed result wins over what it carried', () => {
    const own: Ran = { ...was, results: { ...was.results, 'TC-002': { result: 'failed', mark: 'm2' } } }
    expect(swappedWorse(own, ['npm test', NEW], { 'TC-002': { result: 'failed', mark: 'm2' } })).toBeUndefined()
    expect(passedThen(was, 'TC-002')).toBe(SET)
    expect(passedThen(was, 'TC-001')).toBe('npm test')
    expect(passedThen(was, 'TC-009')).toBeUndefined()
  })

  test('a merge none of whose commands ran is named too', () => {
    expect(swappedWorse({ ...was, untested: [{ task: 'TASK-004' }] }, ['npm test', NEW], { 'TC-002': { result: 'failed', mark: 'm2' } })?.tasks).toEqual(['TASK-004'])
  })

  test('said: the merge is not taken back for it, and who may have broken it', () => {
    const said = swappedSaid({ cases: ['TC-002'], tasks: ['TASK-002'] })
    expect(said).toBe('換上的測試指令讓 TC-002 失敗了（換掉的那條之前跑是通過的）；新換上的指令沒有拿來和之前比對，所以沒有因此退回。在這之前 TASK-002 合回時，這些測試沒跑出結果（沒測到），失敗也可能是它們造成的。')
    expect(suspectsIn(said)).toBe('TASK-002')
    expect(withSwapped('crew：TASK-003 合回 crew/prd 了（abcdef0）', { cases: ['TC-002'], tasks: ['TASK-002'] })).toBe(`crew：TASK-003 合回 crew/prd 了（abcdef0）。${said}`)
    expect(withSwapped('a。', { cases: ['TC-002'], tasks: ['TASK-002'] })).toBe(`a。${said}`)
    expect(withSwapped('a', undefined)).toBe('a')
  })

  test('the log line of a merge that named it', () => {
    const log = logOf([JSON.stringify({ t: 1, kind: 'merge', task: 'TASK-003', into: 'crew/prd', commit: 'abcdef0123', swapped: swappedSaid({ cases: ['TC-002'], tasks: ['TASK-002'] }) })], 10)
    expect(JSON.stringify(log.find(e => e.item === 'TASK-003'))).toMatch(/TASK-003 併進 crew\/prd（commit abcdef0）。換上的測試指令讓 TC-002 失敗了/)
  })
})

describe('what a merge broke, command by command', () => {
  const board = (): Tracker => {
    const r = applyOps(
      newTracker('shop'),
      [
        { op: 'add_feature', title: '方案選擇', summary: 's' },
        { op: 'add_criterion', feature: 'PRD-001', text: '可以選月繳方案' },
      ],
      { by: 'pm', today: '2026-11-28', prefixes: { feature: 'PRD-', testCase: 'TC-' } },
    )
    if (!r.ok) throw new Error(r.errors.join('; '))
    const qa = applyOps(
      r.tracker,
      [
        { op: 'add_test_case', criteria: ['AC-001'], title: 'a', steps: ['s'], expected: 'e' },
        { op: 'add_test_case', criteria: ['AC-001'], title: 'b', steps: ['s'], expected: 'e' },
      ],
      { by: 'qa', today: '2026-11-28', prefixes: { feature: 'PRD-', testCase: 'TC-' } },
    )
    if (!qa.ok) throw new Error(qa.errors.join('; '))
    return qa.tracker
  }

  test('names the command a case it broke passed by then, though another fails it now', () => {
    const b = board()
    const [, two] = b.prd_items[0]?.test_cases ?? []
    if (two === undefined) throw new Error('no case')
    // TC-002 passed by the brain's command, carried while it could not run; the person's fails it now.
    const was: Ran = { ...RAN, results: {}, parts: [{ cmd: 'npm', exit: 0, ms: 1, sum: '', counted: true }], carried: { parts: [{ cmd: 'uv', exit: 0, ms: 1, sum: '', counted: true }], results: { 'TC-002': { result: 'passed', mark: testMark(two), by: 0 } } } }
    const r = regressed(was, ['npm'], [{ cmd: 'npm', exit: 1, ms: 1, output: '✗ TC-002 fails' }], b, 'TC-')
    expect(r.by).toEqual({ 'TC-002': ['npm', 'uv'] })
    expect(brokeSuspects([{ task: 'TASK-002', cmds: ['uv'] }], r)).toEqual(['TASK-002'])
  })

  test('names the commands that fail each case it broke', () => {
    const b = board()
    const [one, two] = b.prd_items[0]?.test_cases ?? []
    if (one === undefined || two === undefined) throw new Error('no cases')
    const was: Ran = { ...RAN, results: { 'TC-001': { result: 'passed', mark: testMark(one), by: 0 }, 'TC-002': { result: 'passed', mark: testMark(two), by: 1 } }, parts: [{ cmd: 'a', exit: 0, ms: 1, sum: '', counted: true }, { cmd: 'b', exit: 0, ms: 1, sum: '', counted: true }] }
    const parts = [
      { cmd: 'a', exit: 1, ms: 1, output: '✗ TC-001 fails\n✓ TC-002 passes' },
      { cmd: 'b', exit: 1, ms: 1, output: '✗ TC-001 fails\n✗ TC-002 fails' },
    ]
    const r = regressed(was, ['a', 'b'], parts, b, 'TC-')
    expect(r.cases).toEqual(['TC-001', 'TC-002'])
    expect(r.by).toEqual({ 'TC-001': ['a', 'b'], 'TC-002': ['b'] })
    expect(brokeSuspects([{ task: 'TASK-002', cmds: ['a'] }, { task: 'TASK-003', cmds: ['c'] }], r)).toEqual(['TASK-002'])
  })
})

describe('the shared tasks’ marks', () => {
  test('come to a feature’s branch with their work, each once', () => {
    const mine: Ran = { ...RAN, untested: [{ task: 'TASK-002', cmds: ['a'] }] }
    const base: Ran = { ...RAN, untested: [{ task: 'TASK-002', cmds: ['b'] }, { task: 'TASK-009' }] }
    expect(withBaseUntested(mine, base, ['TASK-002', 'TASK-009']).untested).toEqual([{ task: 'TASK-002', cmds: ['a'] }, { task: 'TASK-009' }])
    expect(withBaseUntested(RAN, base, ['TASK-002', 'TASK-009']).untested).toEqual(base.untested)
    expect(withBaseUntested(mine, undefined, ['TASK-009'])).toBe(mine)
    expect(withBaseUntested(mine, { ...RAN, untested: [{ task: 'TASK-002' }] }, ['TASK-002'])).toBe(mine)
  })

  test('only of the merges that come in now: one that came in before was tested on the feature’s branch since', () => {
    const base: Ran = { ...RAN, untested: [{ task: 'TASK-002' }, { task: 'TASK-009' }] }
    expect(withBaseUntested(RAN, base, ['TASK-009']).untested).toEqual([{ task: 'TASK-009' }])
    expect(withBaseUntested(RAN, base, [])).toBe(RAN)
  })

  test('the tasks a log of what comes in holds, by crew’s merge message', () => {
    const log = ['a1\tcrew: 合回 TASK-009', 'b2\tTASK-009: 權限', 'c3\tcrew: 合回 TASK-002', 'd4\tcrew: 合回 TASK-009', 'e5\tcrew: 帶進共用基礎', 'f6\tcrew: 合回 TASK 7'].join('\n')
    expect(mergedTasksIn(log)).toEqual(['TASK-009', 'TASK-002'])
    expect(mergedTasksIn('')).toEqual([])
  })
})

describe('the mark kept with the run', () => {
  test('read back as written, a task alone as before too; what is no task id is left out', () => {
    expect(ranOf({ ...RAN, untested: [{ task: 'TASK-002', cmds: ['a', 7] }, 7, { task: 'TASK 3' }, 'TASK-004', { task: 'TASK-005', cmds: [] }] })?.untested).toEqual([
      { task: 'TASK-002', cmds: ['a'] },
      { task: 'TASK-004' },
      { task: 'TASK-005' },
    ])
    expect(ranOf({ ...RAN, untested: [] })).not.toHaveProperty('untested')
    expect(ranOf(RAN)).not.toHaveProperty('untested')
  })

  test('the commands let stand are read back, once each', () => {
    expect(ranOf({ ...RAN, letStand: ['npm test', 'npm test', 7, ''] })?.letStand).toEqual(['npm test'])
    expect(ranOf(RAN)).not.toHaveProperty('letStand')
  })

  test('only the newest twenty are read back', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ task: `TASK-${100 + i}` }))
    expect(ranOf({ ...RAN, untested: many })?.untested).toEqual(many.slice(-20))
  })
})

describe('the brain told at a merge', () => {
  const rec = (told: BrainRecord['told']): BrainRecord => ({ list: [], instead: [], told, sets: 0 })

  test('of a command it was not told of; what it was told of another branch’s run stays', () => {
    const r = mergeNews(rec({ k1: { why: 'a', at: 1, tries: 1 } }), { k2: 'b' }, 2)
    expect(r.tell).toEqual(['k2'])
    expect(Object.keys(r.rec.told)).toEqual(['k1', 'k2'])
    expect(r.fixing).toBe(true)
  })

  test('not again of one it was told of, though its reason names what changed since; no try counted', () => {
    const r = mergeNews(rec({ k1: { why: 'a（在 commit abc 跑得起來）', at: 1, tries: 2 } }), { k1: 'a（在 commit abc 跑得起來，之後改了 package.json）' }, 2)
    expect(r.tell).toEqual([])
    expect(r.rec.told.k1).toEqual({ why: 'a（在 commit abc 跑得起來）', at: 1, tries: 2 })
    expect(r.fixing).toBe(true)
  })

  test('given up on, or told long ago: not fixing, and nothing told', () => {
    expect(mergeNews(rec({ k1: { why: 'a', at: 1, tries: 1, gave: true } }), { k1: 'a', k2: 'b' }, 2)).toMatchObject({ tell: [], fixing: false })
    expect(mergeNews(rec({ k1: { why: 'a', at: 1, tries: 1 } }), { k1: 'a' }, 1 + 3_600_000).fixing).toBe(false)
  })

  test('the flow’s own run tells it again of another reason, not of when it last ran growing with each commit', () => {
    const at = '（在 commit abcdef0 跑得起來，之後改了 package.json）'
    expect(reasonOf(`沒有裝 pytest${at}`)).toBe('沒有裝 pytest')
    expect(reasonOf('沒有裝 pytest')).toBe('沒有裝 pytest')
    const was = rec({ k1: { why: '沒有裝 pytest（在 commit abcdef0 跑得起來）', at: 1, tries: 1 } })
    expect(brokenNews(was, { k1: `沒有裝 pytest${at}` }, 2)).toMatchObject({ tell: [], fixing: true })
    expect(brokenNews(was, { k1: `spawn uv ENOENT${at}` }, 2).tell).toEqual(['k1'])
  })

  test('the flow’s own run, as before, keeps only what it ran', () => {
    expect(Object.keys(brokenNews(rec({ k1: { why: 'a', at: 1, tries: 1 } }), { k2: 'b' }, 2).rec.told)).toEqual(['k2'])
  })
})

describe('what crew says of a merge that went in untested', () => {
  test('who fixes the commands: the brain while it leads, else the person in 設定; why comes last', () => {
    expect(untestedSaid({ whole: true, why: 'spawn npm ENOENT' }, false)).toBe('合回後的測試沒跑出結果，這次沒測到。測試指令可以在 crew 網頁「設定」分頁修改，下一次有結果時，crew 會和上一次有結果的那次比對。原因：spawn npm ENOENT')
    expect(untestedSaid({ whole: false, why: 'x' }, true)).toMatch(/^合回後有測試指令沒跑出結果，這次有一部分沒測到。已請大腦修測試指令，/)
  })

  test('the toast, with the start of why', () => {
    expect(untestedToast('TASK-002', 'crew/prd', 'abcdef0123', { whole: true, why: 'spawn npm ENOENT' }, false)).toBe('crew：TASK-002 合回 crew/prd 了（abcdef0），但測試沒跑出結果，這次沒測到（spawn npm ENOENT）。下一次有結果時再比對。')
    expect(untestedToast('TASK-002', 'crew/prd', 'abcdef0123', { whole: false, why: 'y'.repeat(100) }, true)).toBe(`crew：TASK-002 合回 crew/prd 了（abcdef0），但有測試指令沒跑出結果，這次有一部分沒測到（${'y'.repeat(60)}…）。已請大腦修測試指令；下一次有結果時再比對。`)
  })

  test('the log tab: a merge marked, all or in part; a plain one as before', () => {
    const line = (t: number, e: Record<string, unknown>) => JSON.stringify({ t, ...e })
    const log = logOf(
      [
        line(1, { kind: 'merge', task: 'TASK-001', into: 'crew/prd', commit: 'abcdef0123' }),
        line(2, { kind: 'merge', task: 'TASK-002', into: 'crew/prd', commit: 'bcdef01234', untested: 'spawn npm ENOENT' }),
        line(3, { kind: 'merge', task: 'TASK-003', into: 'crew/prd', commit: 'cdef012345', untested: 'uv（x）', partly: true, brain: true }),
      ],
      10,
    )
    const of = (task: string) => log.find(e => e.item === task)
    expect(of('TASK-001')?.word).not.toMatch(/沒測到/)
    expect(of('TASK-002')?.word).toBe('合回（沒測到）')
    expect(of('TASK-003')?.word).toBe('合回（部分沒測到）')
    expect(JSON.stringify(of('TASK-003'))).toMatch(/已請大腦修測試指令/)
  })
})
