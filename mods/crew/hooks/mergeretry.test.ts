import { describe, expect, test } from 'claude-code/testing'

import { logOf } from './logbook'
import { namedWorse } from './merging'
import { againSaid, alsoBack, apartSaid, brokeSaid, namedItems, twice } from './mergeretry'

/** The two runs of a merge's tests, read together (mergeretry.ts): pure. */

const passed = (...ids: string[]) => Object.fromEntries(ids.map(id => [id, { result: 'passed' as const, mark: 'm' }]))
const part = (cmd: string, exit: number) => ({ cmd, exit, ms: 1, sum: '', counted: true })

describe('two runs of a merge’s tests, read together', () => {
  test('the second passes each thing the first failed: the failure came and went', () => {
    expect(twice({ cases: ['TC-069'], commands: [] }, { ran: { results: passed('TC-069', 'TC-070'), parts: [part('npm test', 0)] } })).toEqual({ is: 'flaky' })
    // A command that failed as a whole and ends 0 now.
    expect(twice({ cases: [], commands: ['npm test'] }, { ran: { results: {}, parts: [part('npm test', 0)] } })).toEqual({ is: 'flaky' })
  })

  test('the second gives no word on one of them: nothing says it passed, so the first run stands', () => {
    // It did not run at all.
    expect(twice({ cases: ['TC-069'], commands: [] }, {})).toEqual({ is: 'unknown' })
    // It ran, with no result for the case (its command could not run this time).
    expect(twice({ cases: ['TC-069'], commands: [] }, { ran: { results: passed('TC-070'), parts: [] } })).toEqual({ is: 'unknown' })
    // The command that failed did not run again.
    expect(twice({ cases: [], commands: ['npm test'] }, { ran: { results: {}, parts: [part('pytest', 0)] } })).toEqual({ is: 'unknown' })
  })

  test('both fail: only what failed both times is what the merge broke, and what failed once is named apart', () => {
    expect(twice({ cases: ['TC-069', 'TC-213'], commands: [] }, { worse: { cases: ['TC-069'], commands: [] } })).toEqual({ is: 'broke', cases: ['TC-069'], commands: [], once: { cases: ['TC-213'], commands: [] } })
    expect(twice({ cases: ['TC-069'], commands: ['pytest'] }, { worse: { cases: ['TC-069', 'TC-001'], commands: ['pytest'] } })).toEqual({ is: 'broke', cases: ['TC-069'], commands: ['pytest'], once: { cases: ['TC-001'], commands: [] } })
    // The same both times: nothing failed once.
    expect(twice({ cases: ['TC-069'], commands: [] }, { worse: { cases: ['TC-069'], commands: [] } })).toEqual({ is: 'broke', cases: ['TC-069'], commands: [], once: { cases: [], commands: [] } })
  })

  test('both fail and nothing is the same: neither the task’s doing nor a pass', () => {
    expect(twice({ cases: ['TC-069'], commands: [] }, { worse: { cases: ['TC-213'], commands: [] } })).toEqual({ is: 'apart' })
    // A case one time, the command as a whole the other: not the same thing failing twice.
    expect(twice({ cases: ['TC-069'], commands: [] }, { worse: { cases: [], commands: ['npm test'] } })).toEqual({ is: 'apart' })
  })
})

describe('what crew says of a merge whose tests it ran twice', () => {
  test('what both runs failed is said as a run says it, so what the person lets stand reads back the same', () => {
    const one = brokeSaid({ cases: ['TC-069'], commands: [] }, { run: '20261126-114500-task-376', parts: [part('npm test', 1)] })
    expect(one).toBe('TC-069；輸出在 .crew/runs/20261126-114500-task-376.log')
    expect(namedWorse(`（crew 合回時測試退步）合回 crew/prd 後，原本通過的測試失敗了（${one}）。在 TASK-376 自己的分支`, '20261126-114500-task-376', ['npm test'], 'TC-')).toEqual({ cases: ['TC-069'], commands: [] })
    // A command that failed as a whole: named when the run had more than one, with its exit in the second run.
    expect(brokeSaid({ cases: [], commands: ['pytest'] }, { run: 'r', parts: [part('npm test', 0), part('pytest', 2)] })).toBe('測試指令 pytest 原本 exit 0，現在 exit 2；輸出在 .crew/runs/r.log')
    expect(brokeSaid({ cases: [], commands: ['pytest'] }, { run: 'r', parts: [part('pytest', 2)] })).toBe('測試指令原本 exit 0，現在 exit 2；輸出在 .crew/runs/r.log')
    // More than ten cases: ten named, and how many in all.
    const many = Array.from({ length: 12 }, (_, i) => `TC-${String(i + 1).padStart(3, '0')}`)
    expect(brokeSaid({ cases: many, commands: [] }, { run: 'r', parts: [] })).toBe(`${many.slice(0, 10).join('、')} 等 12 個；輸出在 .crew/runs/r.log`)
  })

  test('the builder is told crew ran them twice, and what failed only once is not held against the task', () => {
    expect(againSaid({ once: { cases: [], commands: [] } }, [])).toBe('crew 在同一個合併結果上重跑了一次，兩次都是這些測試失敗。')
    expect(againSaid({ once: { cases: ['TC-213'], commands: ['pytest'] } }, [])).toBe('crew 在同一個合併結果上重跑了一次：上面這些兩次都失敗；只失敗一次的（TC-213；測試指令 pytest）當成偶發，沒有算進來。')
  })

  test('other tasks sent back for the same tests are a hint only, added to what the builder reads', () => {
    const work = {
      mergeBack: {
        'TASK-371': { sha: 'a'.repeat(40), ran: {} as never, worse: { cases: ['TC-069'], commands: [] } },
        'TASK-372': { sha: 'b'.repeat(40), ran: {} as never, worse: { cases: ['TC-500'], commands: [] } },
        'TASK-376': { sha: 'c'.repeat(40), ran: {} as never, worse: { cases: ['TC-069'], commands: [] } },
        // A record from before `worse` was kept names nothing.
        'TASK-100': { sha: 'd'.repeat(40), ran: {} as never },
      },
    }
    expect(alsoBack(work, 'TASK-376', { cases: ['TC-069'], commands: [] })).toEqual(['TASK-371'])
    expect(alsoBack(undefined, 'TASK-376', { cases: ['TC-069'], commands: [] })).toEqual([])
    expect(againSaid({ once: { cases: [], commands: [] } }, ['TASK-371'])).toBe(
      'crew 在同一個合併結果上重跑了一次，兩次都是這些測試失敗。TASK-371 合回時也被同樣的測試退回過：也可能是測試共用的環境（例如同一個資料庫）造成的，先看輸出確認原因再改。',
    )
  })

  test('two runs with nothing in common are said as crew’s own stop, with what each failed', () => {
    expect(namedItems({ cases: [], commands: [] })).toBe('')
    expect(apartSaid('TASK-376', 'crew/prd', { cases: ['TC-069'], commands: [] }, { cases: [], commands: ['npm test'] })).toBe(
      '合回 crew/prd 後的測試跑了兩次，兩次失敗的項目完全不一樣（第一次：TC-069；重跑：測試指令 npm test），看起來是偶發失敗，不能算是 TASK-376 弄壞的，所以沒有退回給全端，這次也先不合回',
    )
  })

  test('the log shows each run again, and what came of it', () => {
    const line = (t: number, e: object) => JSON.stringify({ t, ...e })
    const log = logOf(
      [
        line(1, { kind: 'retest', task: 'TASK-001', sha: 'a', into: 'crew/prd', how: 'flaky', first: 'TC-069；輸出在 .crew/runs/r.log' }),
        line(2, { kind: 'retest', task: 'TASK-002', sha: 'b', into: 'crew/prd', how: 'same', once: 'TC-213' }),
        line(3, { kind: 'retest', task: 'TASK-003', sha: 'c', into: 'crew/prd', how: 'apart', first: 'TC-069', second: 'TC-213' }),
        line(4, { kind: 'retest', task: 'TASK-004', sha: 'd', into: 'crew/prd', how: 'none' }),
        line(5, { kind: 'retest', task: 'TASK-005', sha: 'e', into: 'crew/prd', how: 'else' }),
      ],
      10,
    )
    const texts = log.map(x => `${x.word}｜${x.full ?? x.text}`)
    expect(texts).toHaveLength(4)
    expect(texts.some(x => /^重跑測試｜TASK-001：合回 crew\/prd 後有原本通過的測試失敗，crew 在同一個合併結果上重跑了一次，這次通過：第一次的失敗當成偶發（TC-069；輸出在 \.crew\/runs\/r\.log），照常合回$/.test(x))).toBe(true)
    expect(texts.some(x => /TASK-002：[^\n]*重跑了一次，還是失敗；只失敗一次的（TC-213）當成偶發，沒有算進來$/.test(x))).toBe(true)
    expect(texts.some(x => /TASK-003：[^\n]*兩次失敗的項目完全不一樣（第一次：TC-069；重跑：TC-213）：當成偶發失敗，沒有退回給全端，這次先不合回$/.test(x))).toBe(true)
    expect(texts.some(x => /TASK-004：[^\n]*但重跑沒有跑出結果：照第一次的結果處理$/.test(x))).toBe(true)
  })
})
