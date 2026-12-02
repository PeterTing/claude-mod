import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { approve, command, designed, done, paneText, ROOT, SPLIT, tested, world, write } from './world'

/**
 * A feature that needs another of the PRD's (the PM says it ships after it, or
 * the tech lead put a task of it after a task of that one) has that feature's
 * work taken into its own branch, by a merge of crew's, before a task of it
 * starts, merges back or is tested there: its tasks build on it, and its tests
 * and QA see it. A feature that needs none takes nothing of the others'.
 */

type W = ReturnType<typeof world>

/** The PM splits the PRD (with `pm` besides), QA writes the cases, the designs pass, the tech lead plans `plan`. */
const planned = async ($: Engine, plan: readonly unknown[], pm: readonly unknown[] = []) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', [...SPLIT, ...pm])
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

/** A merge's end all the way through: the flow is told of it on a timer, and the build it lets start waits for a frame. */
const drain = async ($: Engine) => {
  for (let i = 0; i < 5; i += 1) await tested()
  await paneText($, 'overview')
  for (let i = 0; i < 5; i += 1) await tested()
}

type Kept = { base: string; features?: Record<string, { branch: string; ran?: { sha: string } }>; tasks?: Record<string, { branch: string; into?: string }> }
const kept = (w: W): Kept => w.store.get(`work:${ROOT}:docs/PRD.md`) as Kept

/** The builder crew started on a task: agents are named in the order they were started. */
const builderOf = (w: W, task: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(`請實作 ${task}`))
  return i === -1 ? (w.sent.filter(x => x.text.includes(`請實作 ${task}`)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

let turns = 0
/** The brain's turn ends: the engine's next frame, where crew starts the builder a merge let start. */
const frame = async ($: Engine) => {
  turns += 1
  await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-needs-${turns}`, reason: 'answer' } as never)
  for (let i = 0; i < 5; i += 1) await tested()
}

/** A task built on its own branch, approved and merged back: once crew has started its builder there. */
const built = async ($: Engine, w: W, task: string, subject: string): Promise<string> => {
  for (let n = 0; n < 10 && (kept(w).tasks?.[task] === undefined || builderOf(w, task) === ''); n++) await frame($)
  expect(builderOf(w, task)).not.toBe('')
  expect(kept(w).tasks?.[task]?.branch).toBeDefined()
  const sha = w.commit(`${task}: ${subject}`, kept(w).tasks?.[task]?.branch ?? '')
  await done($, builderOf(w, task))
  await approve($, task)
  await drain($)
  return sha
}

/** Which of `tasks` crew started a builder on first, once it has. */
const nextOf = async ($: Engine, w: W, tasks: readonly string[]): Promise<string> => {
  for (let n = 0; n < 10 && !tasks.some(t => builderOf(w, t) !== ''); n++) await frame($)
  return tasks.find(t => builderOf(w, t) !== '') ?? ''
}

const commits = (w: W, branch: string) => w.git.branches.get(branch) ?? []
const has = (w: W, branch: string, sha: string): boolean => commits(w, branch).some(c => c.sha === sha)

describe('a feature that needs another takes its work in', () => {
  test('a task the tech lead put after another feature’s task starts from its feature’s branch with that feature’s work merged in', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
    ])
    const plan = await built($, w, 'TASK-001', '方案頁')
    // The second feature's branch is made from the PRD's base, then takes the first feature's work in by a merge of crew's.
    expect(kept(w).tasks?.['TASK-002']?.into).toBe('crew/prd-prd-002')
    const feature = commits(w, 'crew/prd-prd-002')
    expect(feature[0]).toMatchObject({ subject: 'crew: 帶進 PRD-001', parents: [kept(w).base, commits(w, 'crew/prd-prd-001')[0]?.sha] })
    expect(has(w, 'crew/prd-prd-002', plan)).toBe(true)
    // The task's own branch is made from it: the full-stack builds on the first feature's work.
    expect(has(w, 'crew/prd-task-002', plan)).toBe(true)
    const cancel = await built($, w, 'TASK-002', '取消流程')
    // Its own merge goes on top of crew's merge that took the first feature's work in (nothing new to take in since);
    // the first feature's branch takes nothing of it.
    const top = commits(w, 'crew/prd-prd-002')[0]
    expect(top?.subject).toBe('crew: 合回 TASK-002')
    expect(commits(w, 'crew/prd-prd-002').find(c => c.sha === top?.parents?.[0])?.subject).toBe('crew: 帶進 PRD-001')
    expect(commits(w, 'crew/prd-prd-002').filter(c => c.subject === 'crew: 帶進 PRD-001')).toHaveLength(1)
    expect(has(w, 'crew/prd-prd-001', cancel)).toBe(false)
    expect(commits(w, 'crew/prd-prd-001').map(c => c.subject)).not.toContain('crew: 帶進 PRD-002')
    // Its test run is on its branch as merged: the first feature's work and its own.
    expect(kept(w).features?.['PRD-002']?.ran?.sha).toBe(commits(w, 'crew/prd-prd-002')[0]?.sha)
  })

  test('the PM’s word that it ships after another: what that one merges later comes in before its branch is tested again; the PM’s word is kept over a task’s after the other way', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned(
      $,
      [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
        // After the second feature's task, the other way round: the PM's word stands, so the first takes nothing of the second's.
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案 API', detail: '', size: 'S', touches: ['src/api.ts'], after: ['TASK-002'] },
      ],
      [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }],
    )
    // One builder: crew takes first the task another waits for, the second feature's, before the first feature has any work.
    const cancel = await built($, w, 'TASK-002', '取消流程')
    expect(commits(w, 'crew/prd-prd-002').map(c => c.subject)).not.toContain('crew: 帶進 PRD-001')
    // Then the first feature's two, in the order crew takes them.
    const first = await nextOf($, w, ['TASK-001', 'TASK-003'])
    const second = first === 'TASK-001' ? 'TASK-003' : 'TASK-001'
    const made: Record<string, string> = { [first]: await built($, w, first, first) }
    made[second] = await built($, w, second, second)
    expect(Object.keys(made).sort()).toEqual(['TASK-001', 'TASK-003'])
    // The first feature takes nothing of the second's, though TASK-003 comes after TASK-002: the PM's word stands.
    expect(commits(w, 'crew/prd-prd-001').map(c => c.subject)).not.toContain('crew: 帶進 PRD-002')
    expect(has(w, 'crew/prd-prd-001', cancel)).toBe(false)
    // The person runs the tests: the second feature's branch takes all the first's work in first, and is tested as it then is.
    const before = commits(w, 'crew/prd-prd-002')[0]?.sha
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    const top = commits(w, 'crew/prd-prd-002')[0]
    expect(top).toMatchObject({ subject: 'crew: 帶進 PRD-001', parents: [before, commits(w, 'crew/prd-prd-001')[0]?.sha] })
    expect(has(w, 'crew/prd-prd-002', made['TASK-001'] ?? '-')).toBe(true)
    expect(has(w, 'crew/prd-prd-002', made['TASK-003'] ?? '-')).toBe(true)
    expect(kept(w).features?.['PRD-002']?.ran?.sha).toBe(top?.sha)
    // Nothing new to take in: the next run makes no merge.
    const tip = commits(w, 'crew/prd-prd-002')[0]?.sha
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test-2', action: 'test' } as never)
    await drain($)
    expect(commits(w, 'crew/prd-prd-002')[0]?.sha).toBe(tip)
  })

  test('a feature that needs none takes nothing of the others’', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
    ])
    const plan = await built($, w, 'TASK-001', '方案頁')
    await built($, w, 'TASK-002', '取消流程')
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    expect(has(w, 'crew/prd-prd-002', plan)).toBe(false)
    expect(commits(w, 'crew/prd-prd-002').map(c => c.subject)).not.toContain('crew: 帶進 PRD-001')
  })

  test('a task of a feature that needs another does not start while a merge is under way: it starts once the merges are through, with that one’s work merged in', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned(
      $,
      [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
      ],
      [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }],
    )
    // One builder, and no task waits for another: the first comes first.
    expect(await nextOf($, w, ['TASK-001', 'TASK-002'])).toBe('TASK-001')
    for (let n = 0; n < 10 && kept(w).tasks?.['TASK-001'] === undefined; n++) await frame($)
    expect(kept(w).tasks?.['TASK-001']?.branch).toBeDefined()
    const plan = w.commit('TASK-001: 方案頁', kept(w).tasks?.['TASK-001']?.branch ?? '')
    await done($, builderOf(w, 'TASK-001'))
    // Its merge back takes a while. The builder is free meanwhile; the second feature's task started now would lack the first's work.
    w.slow.git = { has: 'crew: 合回 TASK-001', ms: 60_000, held: 0 }
    await approve($, 'TASK-001')
    for (let n = 0; n < 30 && w.slow.git.held === 0; n += 1) await w.clock.advance(1_000)
    expect(w.slow.git.held).toBe(1)
    for (let n = 0; n < 3; n++) await frame($)
    expect(builderOf(w, 'TASK-002')).toBe('')
    expect(kept(w).tasks?.['TASK-002']).toBeUndefined()
    // The merge goes through: the task starts, its branch made with the first feature's work merged in.
    await w.clock.advance(60_000)
    await drain($)
    for (let n = 0; n < 10 && (kept(w).tasks?.['TASK-002'] === undefined || builderOf(w, 'TASK-002') === ''); n++) await frame($)
    expect(builderOf(w, 'TASK-002')).not.toBe('')
    expect(has(w, 'crew/prd-prd-001', plan)).toBe(true)
    expect(has(w, 'crew/prd-prd-002', plan)).toBe(true)
    expect(has(w, kept(w).tasks?.['TASK-002']?.branch ?? '-', plan)).toBe(true)
  })

  test('the work of a feature it needs already in by its changes, not by its commits: no merge that takes in nothing', async ($, on) => {
    const w = world($, on, { split: true })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
    ])
    await built($, w, 'TASK-001', '方案頁')
    await built($, w, 'TASK-002', '取消流程')
    const brought = () => commits(w, 'crew/prd-prd-002').filter(c => c.subject === 'crew: 帶進 PRD-001').length
    expect(brought()).toBe(1)
    // A commit on the first feature's branch whose change the second's has already (the same change made there, picked or
    // squashed): merging it in would change nothing.
    const same = w.commit('TASK-001: 同一個修正', 'crew/prd-prd-001')
    const tip = commits(w, 'crew/prd-prd-002')[0]?.sha ?? '-'
    for (const cs of w.git.branches.values()) for (const c of cs) if (c.sha === tip) Object.assign(c, { tree: 'f'.repeat(40), has: [same] })
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    expect(commits(w, 'crew/prd-prd-002')[0]?.sha).toBe(tip)
    expect(brought()).toBe(1)
    expect(kept(w).features?.['PRD-002']?.ran?.sha).toBe(tip)
  })
})
