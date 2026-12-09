import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { approve, command, designed, done, paneText, ROOT, SPLIT, tested, world, write } from './world'

/**
 * A merge whose tests say it broke one is tested once more on the same merge
 * (mergeretry.ts): tests that share a database fail now and then for no
 * change of the task's, and one run alone sent the task back for it.
 */

/** Three tasks on files of their own: each built and merged by itself. */
const APART = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案說明', detail: '', size: 'S', touches: ['src/note.ts'] },
]

/** One test case each: TC-001 for AC-001, TC-002 for AC-002. */
const TWO = [
  { op: 'add_test_case', criteria: ['AC-001'], title: '選方案', steps: ['s'], expected: 'e' },
  { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
]

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', TWO)
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', APART)
  await done($, 'a-techlead-4')
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

/** crew's day logs, as written. */
const dayLog = (w: ReturnType<typeof world>): string =>
  [...w.disk.entries()]
    .filter(([k]) => k.includes('/.crew/log/'))
    .map(([, v]) => v)
    .join('\n')

/** How long each run of the person's tests takes here: the test says what each prints while it runs. */
const RUN_MS = 2000

/** The first task merged with every test passing: the run the next merges are compared with. */
const firstMerged = async ($: Engine, w: ReturnType<typeof world>) => {
  w.store.set(`settings:${ROOT}`, { agents: 4 })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
  await planned($)
  w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
  await done($, 'a-fullstack-5')
  await approve($, 'TASK-001')
  await settle()
  expect(w.git.branches.get('crew/prd')?.[0]?.subject).toBe('crew: 合回 TASK-001')
}

/**
 * TASK-002 approved, and the runs of its merge's tests, one after another:
 * each prints what `prints` says for it and ends 1 when a line fails. Returns
 * how many runs there were.
 */
const mergedWith = async ($: Engine, w: ReturnType<typeof world>, prints: readonly string[]): Promise<number> => {
  const before = w.tests.runs.length
  w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
  await done($, 'a-fullstack-6')
  w.tests.ms = RUN_MS
  await approve($, 'TASK-002')
  for (const [i, out] of prints.entries()) {
    // The run is under way: what it prints is read as it ends.
    for (let n = 0; n < 50 && w.tests.runs.length < before + i + 1; n += 1) await tested()
    if (w.tests.runs.length < before + i + 1) break
    w.tests.stdout = out
    w.tests.exitCode = out.includes('✗') ? 1 : 0
    await w.clock.advance(RUN_MS)
  }
  w.tests.ms = 0
  w.tests.stdout = ''
  w.tests.exitCode = 0
  await settle()
  return w.tests.runs.length - before
}

const ALL_PASS = '✓ TC-001 passes\n✓ TC-002 passes'

describe('a merge whose tests say it broke one', () => {
  test('is tested once more on the same merge: a failure that does not come again is not the task’s, and the merge goes in', async ($, on) => {
    const w = world($, on)
    await firstMerged($, w)
    const first = w.git.branches.get('crew/prd')?.[0]?.sha
    // TC-001 fails the first time (a deadlock in the database the tests share), and passes the second.
    const runs = await mergedWith($, w, ['✗ TC-001 fails\n✓ TC-002 passes', ALL_PASS])
    expect(runs).toBe(2)
    // Both runs were on the same merge, in crew's worktree.
    expect(w.tests.runs.slice(-2).map(r => r.cwd)).toEqual([`${ROOT}/.crew/work/prd`, `${ROOT}/.crew/work/prd`])
    expect(w.git.branches.get('crew/prd')?.[0]?.subject).toBe('crew: 合回 TASK-002')
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).not.toBe(first)
    // The builder is not sent back, and no review asking for changes is written.
    expect(w.sent.filter(s => s.to === 'a-fullstack-6').some(s => /沒有合回|原本通過的測試失敗了/.test(s.text))).toBe(false)
    expect(w.toasts.some(t => /TASK-002 沒有合回/.test(t))).toBe(false)
    // The person, the log and the day's record say the first failure came and went.
    expect(w.toasts.some(t => /^crew：TASK-002 合回 crew\/prd 後的測試第一次失敗、重跑通過（偶發）：第一次失敗的是 TC-001；輸出在 \.crew\/runs\/[\w-]+\.log。crew 照常合回。$/.test(t))).toBe(true)
    expect(await paneText($, 'log')).toMatch(/重跑測試\ncrew：TASK-002：合回 crew\/prd 後有原本通過的測試失敗，crew 在同一個合併結果上重跑了一次，這次通過：第一次的失敗當成偶發（TC-001；/)
    expect(dayLog(w)).toMatch(/"kind":"retest","task":"TASK-002"[^\n]*"how":"flaky","first":"TC-001；輸出在 \.crew\/runs\/[\w-]+\.log"/)
    expect(dayLog(w)).toMatch(/"kind":"merge","task":"TASK-002"[^\n]*"into":"crew\/prd","commit":"[0-9a-f]+"/)
    // The branch's latest run is the second: the next merge is compared with a run where TC-001 passed.
    const work = [...(w.store as Map<string, unknown>).entries()].find(([k]) => k.startsWith('work:'))?.[1] as { ran?: { results?: Record<string, { result: string }> }; mergeBack?: object; reviewed?: Record<string, { verdict: string }> }
    expect(work.ran?.results?.['TC-001']?.result).toBe('passed')
    expect(work.mergeBack).toBeUndefined()
    expect(work.reviewed?.['TASK-002']?.verdict).toBe('approve')
  })

  test('is taken back as before when the same test fails both times, and only for what failed both times', async ($, on) => {
    const w = world($, on)
    await firstMerged($, w)
    const first = w.git.branches.get('crew/prd')?.[0]?.sha
    // TC-001 fails both times; TC-002 only the first.
    const runs = await mergedWith($, w, ['✗ TC-001 fails\n✗ TC-002 fails', '✗ TC-001 fails\n✓ TC-002 passes'])
    expect(runs).toBe(2)
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(first)
    const back = w.sent.filter(s => s.to === 'a-fullstack-6').at(-1)?.text ?? ''
    // What the merge broke names TC-001 alone, with the second run's log; what failed once is said apart, not held against the task.
    expect(back).toMatch(/原本通過的測試失敗了（TC-001；輸出在 \.crew\/runs\/[\w-]+\.log）。crew 在同一個合併結果上重跑了一次：上面這些兩次都失敗；只失敗一次的（TC-002）當成偶發，沒有算進來。在 TASK-002 自己的分支先把 crew\/prd 合進來/)
    expect(back).not.toMatch(/失敗了（TC-001、TC-002/)
    const work = [...(w.store as Map<string, unknown>).entries()].find(([k]) => k.startsWith('work:'))?.[1] as { mergeBack?: Record<string, { worse?: { cases: string[]; commands: string[] } }>; reviewed?: Record<string, { verdict: string; notes?: string }> }
    expect(work.mergeBack?.['TASK-002']?.worse).toEqual({ cases: ['TC-001'], commands: [] })
    expect(work.reviewed?.['TASK-002']?.verdict).toBe('changes')
    expect(dayLog(w)).toMatch(/"kind":"retest","task":"TASK-002"[^\n]*"how":"same","once":"TC-002"/)
    expect(await paneText($, 'log')).toMatch(/重跑測試\ncrew：TASK-002：合回 crew\/prd 後有原本通過的測試失敗，crew 在同一個合併結果上重跑了一次，還是失敗；只失敗一次的（TC-002）當成偶發，沒有算進來/)
  })

  test('stops as crew’s own trouble, with no review written, when the two runs fail nothing in common: tried again on the person’s word', async ($, on) => {
    const w = world($, on)
    await firstMerged($, w)
    const first = w.git.branches.get('crew/prd')?.[0]?.sha
    const questions = () => ((w.store.get(`state:${ROOT}`) as { questions?: { status: string }[] } | undefined)?.questions ?? []).filter(q => q.status === 'open').length
    const open = questions()
    // TC-001 fails the first time, TC-002 the second: neither is shown to be the task's.
    const runs = await mergedWith($, w, ['✗ TC-001 fails\n✓ TC-002 passes', '✓ TC-001 passes\n✗ TC-002 fails'])
    expect(runs).toBe(2)
    // Not merged, and put back: crew's branch is where it was.
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(first)
    // No review is written, and the builder is not sent back.
    const work = () => [...(w.store as Map<string, unknown>).entries()].find(([k]) => k.startsWith('work:'))?.[1] as { mergeBack?: object; reviewed?: Record<string, { verdict: string }> }
    expect(work().reviewed?.['TASK-002']?.verdict).toBe('approve')
    expect(work().mergeBack).toBeUndefined()
    expect(w.sent.filter(s => s.to === 'a-fullstack-6').some(s => /沒有合回|原本通過的測試失敗了/.test(s.text))).toBe(false)
    // The person is told why, as crew's own trouble; no question on the worktree's prep is asked.
    expect(w.toasts.some(t => /^crew：TASK-002 沒有合回：合回 crew\/prd 後的測試跑了兩次，兩次失敗的項目完全不一樣（第一次：TC-001；重跑：TC-002），看起來是偶發失敗，不能算是 TASK-002 弄壞的，所以沒有退回給全端，這次也先不合回。處理好後在面板的「設定」分頁按［接續］。$/.test(t))).toBe(true)
    expect(questions()).toBe(open)
    expect(dayLog(w)).toMatch(/"kind":"retest","task":"TASK-002"[^\n]*"how":"apart","first":"TC-001","second":"TC-002"/)
    // 接續 tries the merge again: the tests pass this time, and it goes in.
    await $.command.run(command('resume'))
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.subject).toBe('crew: 合回 TASK-002')
  })

  test('a merge whose tests pass the first time runs them once', async ($, on) => {
    const w = world($, on)
    await firstMerged($, w)
    const runs = await mergedWith($, w, [ALL_PASS])
    expect(runs).toBe(1)
    expect(w.git.branches.get('crew/prd')?.[0]?.subject).toBe('crew: 合回 TASK-002')
    expect(dayLog(w)).not.toMatch(/"kind":"retest"/)
  })
})
