import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { requirementsOf } from './prd'
import { accepted, agentOf, approve, command, designed, done, ROOT, SPLIT, tested, world, write } from './world'

/**
 * What crew left on the disk and looks at again after each merge and on 接續
 * (sweep.ts): the worktree of a task merged back that stayed then, and the
 * old logs of its runs. Only what is merged for sure, with nothing in it, goes.
 */

/** Three tasks on files of their own: each built in its own worktree and merged by itself. */
const APART = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案說明', detail: '', size: 'S', touches: ['src/note.ts'] },
]

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', APART)
  await done($, 'a-techlead-4')
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

const started = async ($: Engine, w: ReturnType<typeof world>) => {
  w.store.set(`settings:${ROOT}`, { agents: 4 })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
  await planned($)
}

const WORK = `${ROOT}/.crew/work`
const dirOf = (n: number): string => `${WORK}/prd-t00${n}`

type Kept = { dir: string; qa?: string; tasks?: Record<string, { dir: string; branch: string }> }
const kept = (w: ReturnType<typeof world>, path = 'docs/PRD.md'): Kept => (w.store.get(`work:${ROOT}:${path}`) as Kept | undefined) ?? { dir: '' }

/** crew's day logs, as written. */
const dayLog = (w: ReturnType<typeof world>): string =>
  [...w.disk.entries()]
    .filter(([k]) => k.includes('/.crew/log/'))
    .map(([, v]) => v)
    .join('\n')

const notes = (w: ReturnType<typeof world>, re: RegExp): number => dayLog(w).split('\n').filter(line => re.test(line)).length

/** Every /bin/rm crew ran (the fake world keeps them with the app's own commands). */
const removals = (w: ReturnType<typeof world>): string[][] => w.app.calls.filter(c => c[0] === '/bin/rm')

/** A removal that names one file right in `.crew/runs`, after `-f --`, and nothing else. */
const inRuns = (argv: string[]): boolean => {
  const file = argv[3] ?? ''
  const runs = `${ROOT}/.crew/runs/`
  return argv.length === 4 && argv[1] === '-f' && argv[2] === '--' && file.startsWith(runs) && !file.slice(runs.length).includes('/') && !file.slice(runs.length).startsWith('.')
}

/** A task's builder commits and ends, and the tech lead approves it: crew merges it back. */
const merged = async ($: Engine, w: ReturnType<typeof world>, n: number, title: string) => {
  w.commit(`TASK-00${n}: ${title}`, `crew/prd-task-00${n}`)
  await done($, `a-fullstack-${n + 4}`)
  await approve($, `TASK-00${n}`)
  await settle()
  expect(w.git.branches.get('crew/prd')?.[0]?.subject).toBe(`crew: 合回 TASK-00${n}`)
}

describe('the worktree of a task merged back that stayed', () => {
  test('stays with a note while a file there is not committed, and goes at the next merge once it is clean', async ($, on) => {
    const w = world($, on)
    await started($, w)
    // The builder left a file of its own, not committed: git refuses to remove the worktree at the merge.
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    w.git.dirtyIn.set(dirOf(1), '?? scratch.txt')
    await approve($, 'TASK-001')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.subject).toBe('crew: 合回 TASK-001')
    expect(w.git.worktrees.has(dirOf(1))).toBe(true)
    expect(kept(w).tasks?.['TASK-001']).toBeDefined()
    // Why it stayed is in the day's log, once, though crew looked at it twice (at the merge, and right after it).
    expect(notes(w, /"kind":"workdir","kept":"\/repo\/\.crew\/work\/prd-t001","task":"TASK-001","why":"changes"/)).toBe(1)
    // Another merge while it is still not clean: it stays, and nothing more is noted.
    await merged($, w, 2, '取消流程')
    expect(w.git.worktrees.has(dirOf(1))).toBe(true)
    expect(w.git.worktrees.has(dirOf(2))).toBe(false)
    expect(notes(w, /"kind":"workdir","kept":"\/repo\/\.crew\/work\/prd-t001"/)).toBe(1)
    expect(w.toasts.some(t => /清掉了/.test(t))).toBe(false)
    // The person removes the file. The next merge takes the worktree away, with its branch and its record.
    w.git.dirtyIn.delete(dirOf(1))
    await merged($, w, 3, '方案說明')
    expect(w.git.worktrees.has(dirOf(1))).toBe(false)
    expect(kept(w).tasks?.['TASK-001']).toBeUndefined()
    expect(w.git.branches.has('crew/prd-task-001')).toBe(false)
    expect(notes(w, /"kind":"workdir","swept":"\/repo\/\.crew\/work\/prd-t001","task":"TASK-001"/)).toBe(1)
    expect(w.toasts.filter(t => /^crew：清掉了 1 個已經合回的任務留下的工作目錄（TASK-001）$/.test(t))).toHaveLength(1)
    // crew's own worktree for the PRD is never one of them.
    expect(w.git.worktrees.has(`${WORK}/prd`)).toBe(true)
  })

  test('stays while the session is in it, and goes on 接續 once the session is elsewhere', async ($, on) => {
    const w = world($, on)
    let here = ROOT
    on('session.cwd', () => ({ value: here }) as never)
    await started($, w)
    // The brain went into the task's worktree to look at something: removing it would leave the session in a folder that is gone.
    here = `${dirOf(1)}/src`
    await merged($, w, 1, '方案頁')
    expect(w.git.worktrees.has(dirOf(1))).toBe(true)
    await merged($, w, 2, '取消流程')
    expect(w.git.worktrees.has(dirOf(1))).toBe(true)
    expect(notes(w, /"kind":"workdir","kept":"\/repo\/\.crew\/work\/prd-t001","task":"TASK-001","why":"session-cwd"/)).toBe(1)
    // 接續 while it is still there changes nothing.
    await $.command.run(command('resume'))
    await settle()
    expect(w.git.worktrees.has(dirOf(1))).toBe(true)
    here = ROOT
    await $.command.run(command('resume'))
    await settle()
    expect(w.git.worktrees.has(dirOf(1))).toBe(false)
    expect(kept(w).tasks?.['TASK-001']).toBeUndefined()
    expect(w.git.branches.has('crew/prd-task-001')).toBe(false)
    expect(w.toasts.some(t => /^crew：清掉了 1 個已經合回的任務留下的工作目錄（TASK-001）$/.test(t))).toBe(true)
    // 接續's own checks do not open it again.
    const removed = w.git.commands.findIndex(c => c.includes('worktree') && c.includes('remove') && c.at(-1) === dirOf(1))
    expect(removed).toBeGreaterThan(-1)
    expect(w.git.commands.slice(removed).some(c => c.includes('worktree') && c.includes('add') && c.includes(dirOf(1)))).toBe(false)
  })

  test('a task not merged back keeps its worktree, clean or not: one waiting for its review, and one its builder has not committed in yet', async ($, on) => {
    const w = world($, on)
    await started($, w)
    // TASK-002 is committed and waits for its review; TASK-003's builder is at work with nothing committed.
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, 'a-fullstack-6')
    for (const n of [2, 3]) expect(w.git.worktrees.has(dirOf(n))).toBe(true)
    // TASK-001 merges, crew looks at the worktrees it made, and 接續 has it look again.
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    const reviewing = (w.store.get(`state:${ROOT}`) as { flow?: { reviewing?: { task?: string } } } | undefined)?.flow?.reviewing?.task ?? ''
    // The tech lead reads them in the order they came: whichever it is on, TASK-001 is approved when its turn comes.
    if (reviewing === 'TASK-002') {
      // Sent back, so it stays not merged for this test.
      await approve($, 'TASK-002', 'a-techlead-4', 'changes', '少了取消後的提示')
      await settle()
    }
    await approve($, 'TASK-001')
    await settle()
    expect(w.git.branches.get('crew/prd')?.[0]?.subject).toBe('crew: 合回 TASK-001')
    expect(w.git.worktrees.has(dirOf(1))).toBe(false)
    await $.command.run(command('resume'))
    await settle()
    for (const n of [2, 3]) {
      expect(w.git.worktrees.has(dirOf(n))).toBe(true)
      expect(kept(w).tasks?.[`TASK-00${n}`]).toBeDefined()
      expect(w.git.branches.has(`crew/prd-task-00${n}`)).toBe(true)
    }
    expect(w.git.commands.some(c => c.includes('worktree') && c.includes('remove') && (c.at(-1) === dirOf(2) || c.at(-1) === dirOf(3)))).toBe(false)
    expect(w.toasts.some(t => /清掉了/.test(t))).toBe(false)
  })

  test('of an earlier PRD goes too once clean, and that PRD’s own worktree and QA’s are left alone', async ($, on) => {
    const w = world($, on)
    await started($, w)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    w.git.dirtyIn.set(dirOf(1), ' M src/scratch.ts')
    await approve($, 'TASK-001')
    await settle()
    await merged($, w, 2, '取消流程')
    await merged($, w, 3, '方案說明')
    expect(w.git.worktrees.has(dirOf(1))).toBe(true)
    await accepted($)
    const qa = kept(w).qa ?? ''
    // The next PRD starts on the same board; the first one's task worktree is still there, clean by now.
    const second = '# 帳單\n\n每月寄出電子發票。'
    w.disk.set(`${ROOT}/docs/BILLING.md`, second)
    await $.command.run(command('start docs/BILLING.md'))
    const pm = agentOf('pm')
    await write($, pm, [
      { op: 'add_feature', title: '電子發票', summary: '', sources: [requirementsOf(second)[0]?.id ?? ''] },
      { op: 'add_criterion', feature: 'PRD-003', text: '每月寄出發票' },
    ])
    expect(w.git.worktrees.has(dirOf(1))).toBe(true)
    w.git.dirtyIn.delete(dirOf(1))
    await $.command.run(command('resume'))
    await settle()
    expect(w.git.worktrees.has(dirOf(1))).toBe(false)
    expect(kept(w).tasks?.['TASK-001']).toBeUndefined()
    // The earlier PRD's own worktree, and QA's, are the person's to decide: crew removes neither.
    expect(w.git.worktrees.has(`${WORK}/prd`)).toBe(true)
    expect(kept(w).dir).toBe(`${WORK}/prd`)
    if (qa !== '') expect(w.git.worktrees.has(qa)).toBe(true)
    expect(w.git.commands.some(c => c.includes('worktree') && c.includes('remove') && (c.at(-1) === `${WORK}/prd` || c.at(-1) === qa))).toBe(false)
  })
})

describe('the old logs in .crew/runs', () => {
  test('go once older than fourteen days when nothing names them; a named one, a setup log of a worktree still there, a shelf patch and any other file stay', async ($, on) => {
    const w = world($, on)
    const runs = `${ROOT}/.crew/runs`
    const gone = ['20260901-100000.log', '20260901-100000-1.log', 'setup-TASK-009-20260901-100000.log', 'app-PRD-001-r1-20260901-100000.log']
    const stay = ['20260901-110000-task-009.log', 'setup-crew-20260901-100000.log', 'shelf-TASK-009-0123456789ab.patch', 'notes.log']
    for (const name of [...gone, ...stay]) w.disk.set(`${runs}/${name}`, 'x')
    // The prep's record still names one of them.
    w.store.set(`setupRuns:${ROOT}`, { last: { dir: `${WORK}/prd-t009`, exit: 1, log: '.crew/runs/20260901-110000-task-009.log' } })
    // More than fourteen days go by before this session.
    await w.clock.advance(15 * 86_400_000)
    await started($, w)
    await merged($, w, 1, '方案頁')
    for (const name of gone) expect(w.disk.has(`${runs}/${name}`)).toBe(false)
    for (const name of stay) expect(w.disk.has(`${runs}/${name}`)).toBe(true)
    // What this merge's own test run wrote is new, and stays.
    expect([...w.disk.keys()].filter(k => k.startsWith(`${runs}/`) && /-task-001(-\d+)?\.log$/.test(k)).length).toBeGreaterThan(0)
    expect(w.toasts.filter(t => /^crew：清掉了 4 份超過 14 天、沒有地方用到的測試紀錄（\.crew\/runs）$/.test(t))).toHaveLength(1)
    expect(notes(w, /"kind":"runs","swept":4/)).toBe(1)
    // Each log went by a removal of its own, of one file right in .crew/runs and nothing else.
    expect(removals(w)).toHaveLength(gone.length)
    for (const argv of removals(w)) expect({ argv, inRuns: inRuns(argv) }).toEqual({ argv, inRuns: true })
    // Nothing left to remove: the next look says nothing.
    await $.command.run(command('resume'))
    await settle()
    expect(w.toasts.filter(t => /清掉了/.test(t))).toHaveLength(1)
  })

  test('are left alone while none is old enough: no record is read, nothing is removed', async ($, on) => {
    const w = world($, on)
    const runs = `${ROOT}/.crew/runs`
    w.disk.set(`${runs}/20261010-100000.log`, 'x')
    await started($, w)
    await merged($, w, 1, '方案頁')
    expect(w.disk.has(`${runs}/20261010-100000.log`)).toBe(true)
    expect(removals(w)).toHaveLength(0)
    expect(w.toasts.some(t => /清掉了/.test(t))).toBe(false)
  })
})
