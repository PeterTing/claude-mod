import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import type { FlowState } from './flow'
import { acceptStand } from './flow'
import type { Tracker } from './board'
import { APP_CMD, APP_URL, approve, checked, command, designed, done, paneText, paneUi, ROOT, SPLIT, tested, world, write } from './world'

/**
 * Each feature on a branch of its own: a PRD crew starts now gives each
 * feature a branch beside the PRD's, every task is built on a branch of its
 * own made from its feature's, and crew merges it back into that feature's
 * branch, testing it against that branch's last run alone. The shared tasks
 * (station base) go on a branch of their own, which each feature takes in.
 */

const ONE_EACH = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
]

const planned = async ($: Engine, plan: readonly unknown[] = ONE_EACH) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [
    { op: 'add_test_case', criteria: ['AC-001'], title: '選方案', steps: ['s'], expected: 'e' },
    { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
  ])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', [...plan])
  await done($, 'a-techlead-4')
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

/**
 * Lets a merge's end go all the way through: the flow is told of it on a
 * timer, and the build it lets start waits for the next hook (a frame) to
 * start a Claude agent in, as any build a timer starts does: the pane's.
 */
/** `null`: on crew's web page, whose pane has no tabs. */
const drain = async ($: Engine, tab: string | null = 'overview') => {
  await settle()
  await paneText($, tab ?? undefined)
  await settle()
}

type Kept = { branch: string; base: string; features?: Record<string, { branch: string; ran?: { sha: string } }>; tasks?: Record<string, { branch: string; dir: string; into?: string }> }
const kept = (w: ReturnType<typeof world>): Kept => w.store.get(`work:${ROOT}:docs/PRD.md`) as Kept

/** The builder crew started on a task: agents are named in the order they were started. */
const builderOf = (w: ReturnType<typeof world>, task: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(`請實作 ${task}`))
  return i === -1 ? (w.sent.filter(x => x.text.includes(`請實作 ${task}`)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

/** The subjects on a branch, newest first. */
/** The full-stack a question went to: the agent started with it, or the one it was sent to. */
const askedOf = (w: ReturnType<typeof world>, text: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(text))
  return i === -1 ? (w.sent.filter(x => x.text.includes(text)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

const subjects = (w: ReturnType<typeof world>, branch: string): string[] => (w.git.branches.get(branch) ?? []).map(c => c.subject)

describe('each feature on a branch of its own', () => {
  test('a task is built on its own branch made from its feature’s, and merges back into that feature’s branch alone', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    const base = kept(w).base
    // One agent at a time, still on a branch of its own: made from the feature's, which starts at the PRD's base.
    const first = w.spawned.filter(s => s.subagentType === 'crew:fullstack')
    expect(first.map(s => s.cwd)).toEqual([`${ROOT}/.crew/work/prd-t001`])
    expect(kept(w).features?.['PRD-001']?.branch).toBe('crew/prd-prd-001')
    expect(kept(w).tasks?.['TASK-001']).toMatchObject({ branch: 'crew/prd-task-001', into: 'crew/prd-prd-001' })
    expect(w.git.branches.get('crew/prd-prd-001')?.[0]?.sha).toBe(base)

    const one = w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    expect(subjects(w, 'crew/prd-prd-001')[0]).toBe('crew: 合回 TASK-001')
    // The PRD's own branch takes nothing: it stays at its base.
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(base)
    // Merged, its branch and worktree go, as the old way's do.
    expect(w.git.branches.has('crew/prd-task-001')).toBe(false)
    // The run on the merge is that feature's.
    expect(kept(w).features?.['PRD-001']?.ran?.sha).toBe(w.git.branches.get('crew/prd-prd-001')?.[0]?.sha)

    // The second feature's task is made from its own feature's branch, which holds nothing of the first's.
    const second = w.spawned.filter(s => s.subagentType === 'crew:fullstack').at(-1)
    expect(second?.cwd).toBe(`${ROOT}/.crew/work/prd-t002`)
    expect(kept(w).tasks?.['TASK-002']?.into).toBe('crew/prd-prd-002')
    const agent = builderOf(w, 'TASK-002')
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, agent)
    await approve($, 'TASK-002')
    await settle()
    expect(subjects(w, 'crew/prd-prd-002')[0]).toBe('crew: 合回 TASK-002')
    expect((w.git.branches.get('crew/prd-prd-002') ?? []).some(c => c.sha === one)).toBe(false)
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(base)
    // Both merges were tested in crew's worktree, the workbench, which is back on the PRD's branch.
    expect(w.tests.runs.length).toBeGreaterThanOrEqual(2)
    expect(w.tests.runs.every(r => r.cwd === `${ROOT}/.crew/work/prd`)).toBe(true)
    expect(w.git.worktrees.get(`${ROOT}/.crew/work/prd`)).toBe('crew/prd')
    // Each task is merged on the board, by the branch it went into.
    const tasks = w.board()?.prd_items.flatMap(i => i.tasks ?? []) as { id: string; crew_unmerged?: string }[]
    expect(tasks.map(t => t.crew_unmerged)).toEqual([undefined, undefined])
  })

  test('a merge is compared with its own feature’s last run: what fails of another feature there does not take it back', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    // TC-001 passed on the first feature's branch; it fails on the second's, which has none of its work.
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    const agent = builderOf(w, 'TASK-002')
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, agent)
    await approve($, 'TASK-002')
    await settle()
    expect(subjects(w, 'crew/prd-prd-002')[0]).toBe('crew: 合回 TASK-002')
    expect(w.sent.filter(s => s.to === agent).some(s => /原本通過的測試失敗了/.test(s.text))).toBe(false)
    // Each feature's test case keeps its own branch's result: TC-001 passed on its feature's.
    const cases = w.board()?.prd_items.flatMap(i => i.test_cases) as { id: string; crew_result?: { result: string } }[]
    expect(cases.map(c => [c.id, c.crew_result?.result])).toEqual([
      ['TC-001', 'passed'],
      ['TC-002', 'passed'],
    ])
  })

  test('the shared tasks go on a branch of their own, and a feature’s branch is made from it and takes in what comes after', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base' },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'], after: ['TASK-001'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-002'] },
    ])
    expect(kept(w).tasks?.['TASK-001']?.into).toBe('crew/prd-base')
    const auth = w.commit('TASK-001: 共用版面', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await settle()
    expect(subjects(w, 'crew/prd-base')[0]).toBe('crew: 合回 TASK-001')
    await drain($)
    // The feature's branch is made once its first task starts: from the shared tasks' branch, so it holds the login.
    expect(kept(w).tasks?.['TASK-002']?.into).toBe('crew/prd-prd-001')
    expect((w.git.branches.get('crew/prd-prd-001') ?? []).some(c => c.sha === auth)).toBe(true)
    expect((w.git.branches.get('crew/prd-task-002') ?? []).some(c => c.sha === auth)).toBe(true)
  })

  test('shared work merged after a feature’s branch has work of its own comes into it by a merge, before its next task starts', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案 API', detail: '', size: 'S', touches: ['src/api.ts'], after: ['TASK-002'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-003'] },
    ])
    const plan = w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($)
    // The shared task starts from the PRD's base: nothing of the feature's work is in it.
    expect(kept(w).tasks?.['TASK-002']?.into).toBe('crew/prd-base')
    expect((w.git.branches.get('crew/prd-task-002') ?? []).some(c => c.sha === plan)).toBe(false)
    const agent = builderOf(w, 'TASK-002')
    const auth = w.commit('TASK-002: 共用版面', 'crew/prd-task-002')
    await done($, agent)
    await approve($, 'TASK-002')
    await drain($)
    // The feature's branch takes the shared work by a merge of crew's, and the next task of it starts with both.
    const feature = w.git.branches.get('crew/prd-prd-001') ?? []
    expect(feature[0]?.subject).toBe('crew: 帶進共用基礎')
    expect(feature.some(c => c.sha === auth) && feature.some(c => c.sha === plan)).toBe(true)
    const next = w.git.branches.get('crew/prd-task-003') ?? []
    expect(next.some(c => c.sha === auth) && next.some(c => c.sha === plan)).toBe(true)
    // The other feature's branch is not made till a task of it starts.
    expect(w.git.branches.has('crew/prd-prd-002')).toBe(false)
  })

  test('QA checks each feature on its own branch; the tests run on each feature’s branch, and a run of the person’s on each again', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($)
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    // QA checks each feature in the app on that feature's own branch, as merged.
    await checked($)
    const qa = w.git.commands.filter(c => c.join(' ').includes('/.crew/work/prd-qa') && (c.includes('--detach') || c.includes('add'))).map(c => c.at(-1))
    expect(qa).toContain(w.git.branches.get('crew/prd-prd-001')?.[0]?.sha)
    expect(qa).toContain(w.git.branches.get('crew/prd-prd-002')?.[0]?.sha)
    // Every test case has its result from its feature's last merge: the flow runs nothing more, and hands the features over.
    const merged = w.tests.runs.length
    expect(merged).toBe(2)
    expect((await $.command.run(command('status'))).text).toMatch(/^crew（accepting）/)
    // The person's own run runs on each feature's branch again, in crew's worktree, which ends back on the PRD's branch.
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    expect(w.tests.runs.length).toBe(merged + 2)
    expect(w.toasts.some(t => /測試跑完，每個功能在自己的分支（PRD-001 \w{7} exit 0；PRD-002 \w{7} exit 0）/.test(t))).toBe(true)
    expect(w.git.worktrees.get(`${ROOT}/.crew/work/prd`)).toBe('crew/prd')
    expect(kept(w).features?.['PRD-002']?.ran?.sha).toBe(w.git.branches.get('crew/prd-prd-002')?.[0]?.sha)
  })

  test('with no app set, QA looks for how to start it once the first feature’s own tests pass, while the other is still built', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($)
    // The second feature is still being built: nothing of it is merged.
    expect(subjects(w, 'crew/prd-prd-002')).not.toContain('crew: 合回 TASK-002')
    // QA looks for how to start the app, on the first feature's branch as merged.
    expect(w.spawned.filter(s => s.subagentType === 'crew:finder')).toHaveLength(1)
    const qa = w.git.commands.filter(c => c.join(' ').includes('/.crew/work/prd-qa') && (c.includes('--detach') || c.includes('add'))).map(c => c.at(-1))
    expect(qa).toContain(w.git.branches.get('crew/prd-prd-001')?.[0]?.sha)
    // Once: the second feature's merge does not have it look again.
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    expect(subjects(w, 'crew/prd-prd-002')[0]).toBe('crew: 合回 TASK-002')
    expect(w.spawned.filter(s => s.subagentType === 'crew:finder')).toHaveLength(1)
  })

  test('a feature checked and handed over keeps its own evidence while the other is merged: its card is not held back for it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await $.command.run(command(`start-command ${APP_CMD}`))
    await $.command.run(command(`app-url ${APP_URL}`))
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($, null)
    await checked($)
    const flow = (): FlowState => (w.store.get(`state:${ROOT}`) as { flow: FlowState }).flow
    // Handed over while the other feature is still built.
    expect(flow().stage).toBe('building')
    expect(flow().accepts?.['PRD-001']).toBeDefined()
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($, null)
    expect(subjects(w, 'crew/prd-prd-002')[0]).toBe('crew: 合回 TASK-002')
    // The other feature's merge moved only its own branch: the first's result is still for its branch as it stands.
    const cases = w.board()?.prd_items.flatMap(i => i.test_cases) as { id: string; crew_result?: { result: string; stale?: boolean } }[]
    expect(cases.find(c => c.id === 'TC-001')?.crew_result).toEqual(expect.objectContaining({ result: 'passed' }))
    expect(cases.find(c => c.id === 'TC-001')?.crew_result?.stale).toBeUndefined()
    const a = flow().accepts?.['PRD-001']
    expect(a === undefined ? undefined : acceptStand(flow(), w.board() as Tracker, 'PRD-001', a)).not.toBe('proving')
    // On crew's web page its card is there while the other is built, and says the branch it is on, its own.
    const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
    const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: { feature: string; branch?: unknown }[] }
    expect(data.accept?.find(c => c.feature === 'PRD-001')?.branch).toEqual({ name: 'crew/prd-prd-001', own: true })
  })

  test('a shared task merged after its feature’s own last task comes into that feature’s branch as it merges, before QA checks it', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-002'] },
    ])
    const plan = w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($)
    const auth = w.commit('TASK-002: 共用版面', 'crew/prd-task-002')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    // No task of PRD-001 is left to start: the shared work comes into its branch as it merges.
    const feature = w.git.branches.get('crew/prd-prd-001') ?? []
    expect(feature.some(c => c.sha === auth) && feature.some(c => c.sha === plan)).toBe(true)
  })

  test('a feature whose tasks are all shared ones is checked and tested on the shared tasks’ branch', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base' },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
    ])
    w.commit('TASK-001: 共用版面', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($)
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    await checked($)
    // PRD-001 has no branch of its own: QA checks it where its work is, the shared tasks' branch, not the PRD's empty one.
    expect(kept(w).features?.['PRD-001']).toBeUndefined()
    const qa = w.git.commands.filter(c => c.join(' ').includes('/.crew/work/prd-qa') && (c.includes('--detach') || c.includes('add'))).map(c => c.at(-1))
    expect(qa).toContain(w.git.branches.get('crew/prd-base')?.[0]?.sha)
    expect(qa).not.toContain(kept(w).base)
    // The person's run runs there too, for its test cases.
    const runs = w.tests.runs.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    expect(w.tests.runs.length).toBe(runs + 2)
    expect(w.toasts.some(t => /測試跑完，每個功能在自己的分支（共用基礎 \w{7} exit 0；PRD-002 \w{7} exit 0）/.test(t))).toBe(true)
  })

  test('a test run that cannot start on a feature’s branch stops the run and says so, as on the PRD’s one branch', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($)
    w.commit('TASK-002: 取消流程', 'crew/prd-task-002')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    w.tests.fails = 'ENOENT: npm'
    const runs = w.tests.runs.length
    const told = w.toasts.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    // Not taken for a run with nothing to run: the person hears why, with the branch it could not run on.
    expect(w.toasts.slice(told).filter(t => /^crew：在 crew\/prd-prd-001（\w{7}）跑測試沒有成功，所以這次沒有跑完：npm 沒辦法執行：.*ENOENT: npm$/.test(t))).toHaveLength(1)
    // It stops there: PRD-002's branch is not tried with the same command.
    expect(w.tests.runs.length - runs).toBe(1)
    expect(w.toasts.some(t => /測試跑完，每個功能在自己的分支/.test(t.slice(0, 40)) && t.includes('crew 的工作目錄'))).toBe(false)
    expect(w.git.worktrees.get(`${ROOT}/.crew/work/prd`)).toBe('crew/prd')
  })

  test('a test run on the features’ branches keeps crew’s worktree there while a builder starts meanwhile', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    await drain($)
    // TASK-001 at work, TASK-002 waiting for a builder: the person's run takes a minute on each feature's branch.
    expect(builderOf(w, 'TASK-002')).toBe('')
    w.tests.ms = 60_000
    const runs = w.tests.runs.length
    const from = w.git.commands.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    for (let n = 0; n < 10 && w.tests.runs.length === runs; n += 1) await w.clock.advance(1_000)
    expect(w.tests.runs.length).toBe(runs + 1)
    const room = await paneUi($)
    await room.press({ key: 'tab-settings' })
    await room.press({ key: 'agents-2' })
    await room.unmount()
    for (let n = 0; n < 20 && builderOf(w, 'TASK-002') === ''; n += 1) {
      await w.clock.advance(1_000)
      await paneText($, 'overview')
    }
    expect(builderOf(w, 'TASK-002')).not.toBe('')
    expect(w.tests.runs.length).toBe(runs + 1)
    // The run still under way on a feature's branch: the builder's start does not check crew's worktree out back onto the PRD's branch.
    const dir = `${ROOT}/.crew/work/prd`
    expect(w.git.commands.slice(from).filter(c => c.includes(dir) && (c.includes('--abort') || (c.includes('checkout') && !c.includes('--detach')))).map(c => c.join(' '))).toEqual([])
  })

  test('a question to the full-stack waits while the tests run on the features’ branches, and goes in after', async ($, on) => {
    const w = world($, on, { split: true })
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    w.tests.ms = 60_000
    const runs = w.tests.runs.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    for (let n = 0; n < 10 && w.tests.runs.length === runs; n += 1) await w.clock.advance(1_000)
    expect(w.tests.runs.length).toBe(runs + 1)
    // crew's worktree is on a feature's branch for the run: nothing goes to a full-stack that would work there.
    await $.command.run(command('ask fullstack 用了什麼框架？'))
    expect(askedOf(w, '用了什麼框架')).toBe('')
    expect(await paneText($, 'overview')).toMatch(/等 crew 跑完測試/)
    for (let n = 0; n < 200 && askedOf(w, '用了什麼框架') === ''; n += 1) await w.clock.advance(1_000)
    expect(askedOf(w, '用了什麼框架')).not.toBe('')
  })

  test('a test run on the features’ branches waits for a full-stack at work in crew’s worktree, and starts once its run ends', async ($, on) => {
    const w = world($, on, { split: true })
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    await $.command.run(command('ask fullstack 用了什麼框架？'))
    const asker = askedOf(w, '用了什麼框架')
    expect(asker).not.toBe('')
    const runs = w.tests.runs.length
    const from = w.git.commands.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await w.clock.advance(30_000)
    // Its files stay as they are: the run waits, said once.
    expect(w.tests.runs.length).toBe(runs)
    expect(w.git.commands.slice(from).filter(c => c.includes(`${ROOT}/.crew/work/prd`) && c.includes('checkout'))).toEqual([])
    expect(w.toasts.filter(t => /全端正在 crew 的工作目錄工作，測試等它這一輪做完/.test(t))).toHaveLength(1)
    await done($, asker)
    for (let n = 0; n < 60 && w.tests.runs.length === runs; n += 1) await w.clock.advance(1_000)
    expect(w.tests.runs.length).toBeGreaterThan(runs)
  })

  test('what kept the shared work out of a feature’s branch is cleared once the shared work is all in it', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-002'] },
    ])
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001')
    await drain($)
    w.commit('TASK-002: 共用版面', 'crew/prd-task-002')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    expect(subjects(w, 'crew/prd-prd-001')[0]).toBe('crew: 帶進共用基礎')
    // Kept from a clash before (the person settled it by hand): the shared work is all in the branch now.
    const key = `work:${ROOT}:docs/PRD.md`
    const now = w.store.get(key) as Kept
    w.store.set(key, { ...now, features: { ...now.features, 'PRD-001': { ...now.features?.['PRD-001'], clash: 'crew/prd-base 和 crew/prd-prd-001 有衝突' } } })
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    expect((kept(w).features?.['PRD-001'] as { clash?: string } | undefined)?.clash).toBeUndefined()
  })

  test('a test run waits for QA’s app from the moment its check is past the tests before it, though the app is not up yet', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await $.command.run(command(`start-command ${APP_CMD}`))
    await $.command.run(command(`app-url ${APP_URL}`))
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, 'a-fullstack-5')
    const frames = async (until: () => boolean, most = 60) => {
      for (let n = 0; n < most && !until(); n += 1) {
        await w.clock.advance(1_000)
        await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-wait-${w.clock.now()}`, reason: 'answer' } as never)
      }
    }
    // QA's check of PRD-001 looks at the app's address first: slowly, while the person's run starts.
    w.slow.run = { argv0: '/usr/bin/curl', ms: 20_000, held: 0 }
    await approve($, 'TASK-001')
    await frames(() => w.slow.run.held > 0)
    expect(w.slow.run.held).toBe(1)
    w.tests.ms = 30_000
    let runs = w.tests.runs.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test-1', action: 'test' } as never)
    await frames(() => w.tests.runs.length > runs, 10)
    expect(w.tests.runs.length).toBeGreaterThan(runs)
    // The check waits for that run; its next look, once the run is done, is slow too.
    w.slow.run = { argv0: '/usr/bin/curl', ms: 20_000, held: 0 }
    w.tests.ms = 0
    await frames(() => w.slow.run.held > 0, 90)
    expect(w.slow.run.held).toBe(1)
    expect(w.app.up).toBe(false)
    // Meanwhile the person's next run waits for the app, as it would with the app up.
    runs = w.tests.runs.length
    const starts = w.app.starts.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test-2', action: 'test' } as never)
    await w.clock.advance(5_000)
    expect(w.tests.runs.length).toBe(runs)
    for (let n = 0; n < 30 && w.app.starts.length === starts; n += 1) await w.clock.advance(1_000)
    expect(w.app.starts.length).toBeGreaterThan(starts)
    expect(w.tests.runs.length).toBe(runs)
  })

  test('a full-stack’s work left waiting for the tests by the load of crew before (reloaded meanwhile) goes in at the next look', async ($, on) => {
    const w = world($, on, { split: true })
    w.store.set(`settings:${ROOT}`, { agents: 4 })
    // What the load before left in crew's record: a full-stack's work waiting for its test run, which went with it.
    const left: { lane?: string; role?: Record<string, unknown>; pending?: Record<string, unknown>[]; on: boolean } = { on: false }
    on('state.get', async (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string }
      const r = (await next(e)) as unknown as Record<string, any>
      if (x.plugin !== 'crew' || x.key !== 'live') return r as never
      const read = typeof r.version === 'number' ? r : r.value
      const l = read?.value
      if (l === undefined) return r as never
      const lanes: [string, Record<string, unknown>][] = [...Object.entries(l.roles ?? {}), ...Object.entries(l.slots ?? {})] as never
      if (!left.on) {
        const at = lanes.find(([lane, role]) => role?.doing === '等 crew 跑完測試' && (l.pending?.[lane] ?? []).length > 0)
        if (left.lane === undefined && at !== undefined) Object.assign(left, { lane: at[0], role: at[1], pending: l.pending[at[0]] })
        return r as never
      }
      const lane = left.lane ?? ''
      const slot = lane in (l.roles ?? {}) ? { roles: { ...l.roles, [lane]: left.role } } : { slots: { ...l.slots, [lane]: left.role } }
      const had = { ...read, value: { ...l, ...slot, pending: { ...l.pending, [lane]: left.pending } } }
      return (typeof r.version === 'number' ? had : { ...r, value: had }) as never
    })
    on('state.set', (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string }
      if (left.on && x.plugin === 'crew' && x.key === 'live') left.on = false
      return next(e)
    })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($)
    w.commit('TASK-001: 方案頁', 'crew/prd-task-001')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    w.tests.ms = 60_000
    const runs = w.tests.runs.length
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    for (let n = 0; n < 30 && w.tests.runs.length === runs; n += 1) await w.clock.advance(1_000)
    await $.command.run(command('ask fullstack 用了什麼框架？'))
    await paneText($, 'overview')
    expect(left.lane).toBeDefined()
    w.tests.ms = 0
    for (let n = 0; n < 200 && askedOf(w, '用了什麼框架') === ''; n += 1) await w.clock.advance(1_000)
    await done($, askedOf(w, '用了什麼框架'))
    await drain($)
    // Crew reloads: the work held for those tests is back in its record, and no test run is under way to let it go.
    left.pending = (left.pending ?? []).map(p => ({ ...p, text: String(p.text).replace('用了什麼框架？', '用了哪個資料庫？') }))
    left.on = true
    await paneText($, 'overview')
    expect(askedOf(w, '用了哪個資料庫')).toBe('')
    await w.clock.advance(HEARTBEAT_MS)
    for (let n = 0; n < 30 && askedOf(w, '用了哪個資料庫') === ''; n += 1) await w.clock.advance(1_000)
    expect(askedOf(w, '用了哪個資料庫')).not.toBe('')
  })

  test('a shared task merged untested comes with its mark into each feature’s branch that takes its work', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '角色', detail: '', size: 'S', touches: ['src/role.ts'], station: 'base', after: ['TASK-002'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案 API', detail: '', size: 'S', touches: ['src/api.ts'], after: ['TASK-003'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-004'] },
    ])
    for (const [task, title] of [['TASK-001', '方案頁'], ['TASK-002', '共用版面']] as const) {
      w.commit(`${task}: ${title}`, `crew/prd-${task.toLowerCase()}`)
      await done($, builderOf(w, task))
      await approve($, task)
      await drain($)
    }
    // The second shared task's tests give no result: it goes in marked on the shared tasks' branch, and the feature takes its work.
    w.commit('TASK-003: 角色', 'crew/prd-task-003')
    await done($, builderOf(w, 'TASK-003'))
    w.tests.fails = 'spawn npm ENOENT'
    await approve($, 'TASK-003')
    await drain($)
    w.tests.fails = ''
    expect(w.toasts.some(t => /TASK-003 合回 crew\/prd-base 了（[0-9a-f]{7}），但測試沒跑出結果/.test(t))).toBe(true)
    expect(subjects(w, 'crew/prd-prd-001')[0]).toBe('crew: 帶進共用基礎')
    const marks = (f: string) => (kept(w).features?.[f] as { ran?: { untested?: unknown } } | undefined)?.ran?.untested
    expect(marks('base')).toEqual([{ task: 'TASK-003' }])
    expect(marks('PRD-001')).toEqual([{ task: 'TASK-003' }])
    // The feature's next merge breaks a case that passed on its branch: taken back, naming the shared task merged untested.
    const feature = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha
    w.commit('TASK-004: 方案 API', 'crew/prd-task-004')
    await done($, builderOf(w, 'TASK-004'))
    w.tests.stdout = '✗ TC-001 fails'
    w.tests.exitCode = 1
    await approve($, 'TASK-004')
    await drain($)
    expect(w.git.branches.get('crew/prd-prd-001')?.[0]?.sha).toBe(feature)
    expect(w.sent.filter(s => s.to === builderOf(w, 'TASK-004')).at(-1)?.text).toMatch(/原本通過的測試失敗了（TC-001[\s\S]*在這之前 TASK-003 合回時，這些測試沒跑出結果（沒測到），退步也可能是它們造成的/)
    // A run of the whole PRD, each feature on its branch, tells the person the same.
    expect((await $.command.run(command('test'))).text).toMatch(/開始跑測試/)
    await drain($)
    expect(w.toasts.some(t => /^crew：測試跑完，每個功能在自己的分支[\s\S]*在這之前 TASK-003 合回時，這些測試沒跑出結果（沒測到），失敗也可能是它們造成的。$/.test(t))).toBe(true)
  })
})

