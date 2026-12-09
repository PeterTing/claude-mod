import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { approve, command, designed, done, paneText, paneUi, ROOT, SPLIT, tested, world, write } from './world'

/**
 * A PRD crew began on its branch alone, the old way, moved to a branch per
 * feature once the person's crew takes the new way: each feature's commits
 * picked onto a branch of its own once nothing of it is under way, tested
 * there; one that clashes, does worse there, or shares its commits stays on
 * the PRD's branch and says why; the PRD's branch is left as it was.
 */

const THREE = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消 API', detail: '', size: 'S', touches: ['src/cancel-api.ts'], after: ['TASK-002'] },
]

const planned = async ($: Engine, plan: readonly unknown[] = THREE.slice(0, 2)) => {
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

/** A merge's end and the build it lets start, which waits for the next frame: the pane's. */
const drain = async ($: Engine) => {
  await settle()
  await paneText($, 'overview')
  await settle()
}

type Kept = { branch: string; base: string; split?: { from: string; whole?: string; pending?: string[] }; features?: Record<string, { branch: string; legacy?: string; ran?: { sha: string } }>; tasks?: Record<string, { branch: string; into?: string }> }
const kept = (w: ReturnType<typeof world>): Kept => w.store.get(`work:${ROOT}:docs/PRD.md`) as Kept

/** The builder crew put on a task: agents are named in the order they started. */
const builderOf = (w: ReturnType<typeof world>, task: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(`請實作 ${task}`))
  return i === -1 ? (w.sent.filter(x => x.text.includes(`請實作 ${task}`)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

const subjects = (w: ReturnType<typeof world>, branch: string): string[] => (w.git.branches.get(branch) ?? []).map(c => c.subject)

/** Both features built the old way, one agent in crew's worktree, each task's commit on the PRD's branch. */
const builtOldWay = async ($: Engine, w: ReturnType<typeof world>) => {
  await planned($)
  const one = w.commit('TASK-001: 方案頁')
  await done($, builderOf(w, 'TASK-001'))
  await approve($, 'TASK-001')
  await drain($)
  const two = w.commit('TASK-002: 取消流程')
  await done($, builderOf(w, 'TASK-002'))
  await approve($, 'TASK-002')
  await drain($)
  return { one, two }
}

/** The full-stack a question went to: the agent started with it, or the one it was sent to. */
const askedOf = (w: ReturnType<typeof world>, text: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(text))
  return i === -1 ? (w.sent.filter(x => x.text.includes(text)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

/** The person's crew takes the new way, and its next look at the PRD comes. */
const newWay = async ($: Engine, w: ReturnType<typeof world>) => {
  w.env.delete('CREW_SPLIT')
  await look($, w)
}

const look = async ($: Engine, w: ReturnType<typeof world>) => {
  await w.clock.advance(HEARTBEAT_MS)
  await drain($)
}

describe('a PRD begun on its branch alone, moved to a branch per feature', () => {
  test('each feature’s commits go onto a branch of its own, tested there; the PRD’s branch is left as it was', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    const { one, two } = await builtOldWay($, w)
    const tip = w.git.branches.get('crew/prd')?.[0]?.sha
    expect(kept(w).features).toBeUndefined()
    const runs = w.tests.runs.length
    await newWay($, w)
    // Each feature's commit, picked onto its own branch from the PRD's base, under crew's word: no task's new commit.
    expect(subjects(w, 'crew/prd-prd-001')[0]).toBe(`crew: 搬來 ${one.slice(0, 7)}（TASK-001: 方案頁）`)
    expect(subjects(w, 'crew/prd-prd-002')[0]).toBe(`crew: 搬來 ${two.slice(0, 7)}（TASK-002: 取消流程）`)
    expect(w.git.branches.get('crew/prd-prd-002')?.some(c => c.subject.includes('TASK-001'))).toBe(false)
    expect(w.git.branches.get('crew/prd-prd-001')?.at(-1)?.sha).toBe(w.git.branches.get('crew/prd')?.at(-1)?.sha)
    // The PRD's branch as it was; crew's worktree back on it, the tests run there on each feature's branch.
    expect(w.git.branches.get('crew/prd')?.[0]?.sha).toBe(tip)
    expect(w.git.worktrees.get(`${ROOT}/.crew/work/prd`)).toBe('crew/prd')
    expect(w.tests.runs.length).toBe(runs + 2)
    expect(kept(w).split).toEqual({ from: tip })
    expect(kept(w).features?.['PRD-001']?.ran?.sha).toBe(w.git.branches.get('crew/prd-prd-001')?.[0]?.sha)
    expect(w.toasts.some(t => /crew 把這份 PRD 換成每個功能一條分支（原本的 crew\/prd 沒有動）：PRD-001 → crew\/prd-prd-001（搬了 1 個 commit，測試 exit 0）；PRD-002 → crew\/prd-prd-002/.test(t))).toBe(true)
    // From now on the PRD's tests run on each feature's branch.
    await $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: 'v-test', action: 'test' } as never)
    await drain($)
    expect(w.toasts.some(t => /測試跑完，每個功能在自己的分支（PRD-001 \w{7}/.test(t))).toBe(true)
    // Moved once: the next look moves nothing again.
    const said = w.toasts.length
    await look($, w)
    expect(w.toasts.slice(said).some(t => t.includes('每個功能一條分支'))).toBe(false)
  })

  test('a feature whose own test case does worse on its branch than on the PRD’s stays on the PRD’s branch, and says why', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    // On its own branch, TC-001 fails: what it needs is not in it.
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await newWay($, w)
    expect(kept(w).features?.['PRD-001']?.legacy).toMatch(/搬到 crew\/prd-prd-001 後 TC-001 沒有通過（在 crew\/prd 上是通過的）/)
    expect(w.git.branches.has('crew/prd-prd-001')).toBe(false)
    expect(kept(w).features?.['PRD-002']?.legacy).toBeUndefined()
    expect(w.git.branches.has('crew/prd-prd-002')).toBe(true)
    expect(w.toasts.some(t => /PRD-001 留在 crew\/prd：搬到 crew\/prd-prd-001 後 TC-001 沒有通過/.test(t))).toBe(true)
  })

  test('a commit that clashes once picked keeps its feature on the PRD’s branch; the others move', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    const { two } = await builtOldWay($, w)
    w.git.conflicts.set(two, ['src/cancel.ts'])
    await newWay($, w)
    expect(kept(w).features?.['PRD-002']?.legacy).toMatch(new RegExp(`${two.slice(0, 7)}（TASK-002: 取消流程）搬過去會衝突`))
    expect(w.git.branches.has('crew/prd-prd-002')).toBe(false)
    expect(w.git.branches.has('crew/prd-prd-001')).toBe(true)
  })

  test('a commit on the PRD’s branch of no task keeps the whole PRD there, said once, and it is not tried again', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    w.commit('fix typo')
    await newWay($, w)
    expect(kept(w).features).toBeUndefined()
    expect(kept(w).split?.whole).toMatch(/fix typo/)
    expect([...w.git.branches.keys()].some(b => b.startsWith('crew/prd-prd-'))).toBe(false)
    expect(w.toasts.filter(t => t.includes('crew 沒有把這份 PRD 換成每個功能一條分支'))).toHaveLength(1)
    await look($, w)
    expect(w.toasts.filter(t => t.includes('crew 沒有把這份 PRD 換成每個功能一條分支'))).toHaveLength(1)
  })

  test('a feature with a task under way waits for it; its work goes on the PRD’s branch till then, and moves with it after', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, THREE)
    w.commit('TASK-001: 方案頁')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    // TASK-002 is at work in crew's worktree itself, the old way: nothing moves while it is.
    await newWay($, w)
    expect(kept(w).features).toBeUndefined()
    const two = w.commit('TASK-002: 取消流程')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    // The next task is built on a branch of its own, from the PRD's branch: its feature is not moved yet.
    expect(kept(w).tasks?.['TASK-003']).toMatchObject({ branch: 'crew/prd-task-003' })
    expect(kept(w).tasks?.['TASK-003']?.into).toBeUndefined()
    await look($, w)
    // The first feature moves; the second waits for its task.
    expect(kept(w).features?.['PRD-001']?.branch).toBe('crew/prd-prd-001')
    expect(kept(w).split?.pending).toEqual(['PRD-002'])
    expect(w.toasts.some(t => /PRD-002 還有任務在做，做完再搬（這之前照舊合回 crew\/prd）/.test(t))).toBe(true)
    w.commit('TASK-003: 取消 API', 'crew/prd-task-003')
    await done($, builderOf(w, 'TASK-003'))
    await approve($, 'TASK-003')
    await drain($)
    expect(subjects(w, 'crew/prd')[0]).toBe('crew: 合回 TASK-003')
    await look($, w)
    // Its task merged: it moves with all of its commits, crew's merge back taken whole.
    expect(kept(w).split?.pending).toBeUndefined()
    expect(subjects(w, 'crew/prd-prd-002').slice(0, 2)).toEqual([expect.stringMatching(/^crew: 搬來 \w{7}（crew: 合回 TASK-003）$/), `crew: 搬來 ${two.slice(0, 7)}（TASK-002: 取消流程）`])
    expect(w.toasts.some(t => /crew 接著把等任務做完的功能搬到自己的分支：PRD-002 → crew\/prd-prd-002（搬了 2 個 commit/.test(t))).toBe(true)
  })

  test('what the person’s prep left in crew’s worktree does not keep the PRD from moving', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    // The prep linked the packages into crew's worktree, untracked: no one's change.
    const dir = `${ROOT}/.crew/work/prd`
    w.git.dirtyIn.set(dir, '?? node_modules')
    w.store.set(`setupRuns:${ROOT}`, { ...((w.store.get(`setupRuns:${ROOT}`) as object | undefined) ?? {}), left: { [dir]: ['node_modules'] } })
    await newWay($, w)
    expect(w.toasts.some(t => t.includes('有還沒 commit 的修改'))).toBe(false)
    expect(kept(w).features?.['PRD-001']?.branch).toBe('crew/prd-prd-001')
  })

  test('a task built on its own branch from the PRD’s, merged but its branch still kept, keeps its feature waiting: it would merge back there', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, THREE)
    w.commit('TASK-001: 方案頁')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    await newWay($, w)
    w.commit('TASK-002: 取消流程')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    await look($, w)
    expect(kept(w).split?.pending).toEqual(['PRD-002'])
    w.commit('TASK-003: 取消 API', 'crew/prd-task-003')
    await done($, builderOf(w, 'TASK-003'))
    // Something left in its worktree keeps crew from taking it away once merged: its record stays.
    w.git.dirtyIn.set(`${ROOT}/.crew/work/prd-t003`, ' M src/scratch.ts')
    await approve($, 'TASK-003')
    await drain($)
    expect(subjects(w, 'crew/prd')[0]).toBe('crew: 合回 TASK-003')
    expect(kept(w).tasks?.['TASK-003']).toBeDefined()
    await look($, w)
    expect(kept(w).split?.pending).toEqual(['PRD-002'])
    expect(w.git.branches.has('crew/prd-prd-002')).toBe(false)
  })

  test('a shared task merged after the move reaches the PRD’s branch too, while a feature stays there', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      ...THREE.slice(0, 2),
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案 API', detail: '', size: 'S', touches: ['src/plan-api.ts'], after: ['TASK-002'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-003'] },
    ])
    w.commit('TASK-001: 方案頁')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    // TASK-002 is at work in crew's worktree itself, the old way: nothing moves while it is.
    await newWay($, w)
    const two = w.commit('TASK-002: 取消流程')
    // PRD-002's commit clashes once picked: it stays on the PRD's branch.
    w.git.conflicts.set(two, ['src/cancel.ts'])
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    await look($, w)
    expect(kept(w).features?.['PRD-002']?.legacy).toMatch(/搬過去會衝突/)
    w.commit('TASK-003: 方案 API', 'crew/prd-task-003')
    await done($, builderOf(w, 'TASK-003'))
    await approve($, 'TASK-003')
    await drain($)
    // The shared task, built after the move, merges into the shared tasks' branch: the PRD's branch takes it in too.
    expect(kept(w).tasks?.['TASK-004']?.into).toBe('crew/prd-base')
    const auth = w.commit('TASK-004: 共用版面', 'crew/prd-task-004')
    await done($, builderOf(w, 'TASK-004'))
    await approve($, 'TASK-004')
    await drain($)
    expect(subjects(w, 'crew/prd-base')[0]).toBe('crew: 合回 TASK-004')
    expect((w.git.branches.get('crew/prd') ?? []).some(c => c.sha === auth)).toBe(true)
    // crew's worktree is on the PRD's branch as it is now.
    expect(w.git.worktrees.get(`${ROOT}/.crew/work/prd`)).toBe('crew/prd')
  })

  test('a feature that waits keeps moving once its task is done, after the shared tasks came into the PRD’s branch meanwhile', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      THREE[0],
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-002'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '共用 API', detail: '', size: 'S', touches: ['src/api.ts'], station: 'base', after: ['TASK-003'] },
    ])
    w.commit('TASK-001: 方案頁')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    // The shared task at work in crew's worktree itself, the old way: nothing moves while it is.
    await newWay($, w)
    w.commit('TASK-002: 共用版面')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    // PRD-002's task, on a branch of its own from the PRD's: the shared tasks and PRD-001 move, PRD-002 waits.
    await look($, w)
    expect(kept(w).features?.base?.branch).toBe('crew/prd-base')
    expect(kept(w).split?.pending).toEqual(['PRD-002'])
    w.commit('TASK-003: 取消流程', 'crew/prd-task-003')
    await done($, builderOf(w, 'TASK-003'))
    // Merged, its worktree kept for what is left in it: PRD-002 still waits.
    w.git.dirtyIn.set(`${ROOT}/.crew/work/prd-t003`, ' M src/scratch.ts')
    await approve($, 'TASK-003')
    await drain($)
    expect(kept(w).tasks?.['TASK-003']).toBeDefined()
    // A shared task of PRD-002's merges into the shared tasks' branch, and crew takes it into the PRD's, where PRD-002 is.
    w.commit('TASK-004: 共用 API', 'crew/prd-task-004')
    await done($, builderOf(w, 'TASK-004'))
    await approve($, 'TASK-004')
    await drain($)
    expect(subjects(w, 'crew/prd')[0]).toBe('crew: 帶進共用基礎')
    // Its worktree emptied: crew tidies it at the next look, and PRD-002 moves, crew's merge of the shared tasks no commit of anyone's.
    w.git.dirtyIn.delete(`${ROOT}/.crew/work/prd-t003`)
    await look($, w)
    expect(kept(w).tasks?.['TASK-003']).toBeUndefined()
    expect(kept(w).features?.['PRD-002']).toEqual(expect.objectContaining({ branch: 'crew/prd-prd-002' }))
    expect(kept(w).features?.['PRD-002']?.legacy).toBeUndefined()
    expect(kept(w).split?.pending).toBeUndefined()
  })

  test('a task of a feature that stays on the PRD’s branch starts with crew’s worktree left as it is', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      ...THREE.slice(0, 2),
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案 API', detail: '', size: 'S', touches: ['src/plan-api.ts'], after: ['TASK-002'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用 API', detail: '', size: 'S', touches: ['src/api.ts'], station: 'base', after: ['TASK-003'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消 API', detail: '', size: 'S', touches: ['src/cancel-api.ts'], after: ['TASK-004'] },
    ])
    w.commit('TASK-001: 方案頁')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    await newWay($, w)
    // PRD-002's commit clashes once picked: it stays on the PRD's branch.
    const two = w.commit('TASK-002: 取消流程')
    w.git.conflicts.set(two, ['src/cancel.ts'])
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    await look($, w)
    expect(kept(w).features?.['PRD-002']?.legacy).toMatch(/搬過去會衝突/)
    w.commit('TASK-003: 方案 API', 'crew/prd-task-003')
    await done($, builderOf(w, 'TASK-003'))
    await approve($, 'TASK-003')
    await drain($)
    await look($, w)
    expect(kept(w).features?.['PRD-001']?.branch).toBe('crew/prd-prd-001')
    // A shared task of PRD-001's alone moves the shared tasks' branch on: the PRD's branch, PRD-002's, does not need it.
    w.commit('TASK-004: 共用 API', 'crew/prd-task-004')
    await done($, builderOf(w, 'TASK-004'))
    await approve($, 'TASK-004')
    await drain($)
    expect(subjects(w, 'crew/prd-base')[0]).toBe('crew: 合回 TASK-004')
    // PRD-002's next task starts from the PRD's branch as it is: crew moves neither it nor crew's worktree as the task starts.
    expect(kept(w).tasks?.['TASK-005']).toMatchObject({ branch: 'crew/prd-task-005' })
    expect(kept(w).tasks?.['TASK-005']?.into).toBeUndefined()
    expect(subjects(w, 'crew/prd')[0]).not.toBe('crew: 帶進共用基礎')
  })

  test('a task of a feature begun as it moves keeps that feature waiting, its new branch gone; crew does not stop starting tasks meanwhile', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      ...THREE,
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消通知', detail: '', size: 'S', touches: ['src/cancel-mail.ts'], after: ['TASK-002'] },
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案 API', detail: '', size: 'S', touches: ['src/plan-api.ts'], after: ['TASK-002'] },
    ])
    w.commit('TASK-001: 方案頁')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    await newWay($, w)
    w.commit('TASK-002: 取消流程')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    // One builder: PRD-002's next task at work on a branch of its own; PRD-001's next not handed to anyone yet.
    expect(builderOf(w, 'TASK-005')).toBe('')
    w.tests.ms = 60_000
    const runs = w.tests.runs.length
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    // More builders while the move's tests run: PRD-001's next task starts at once, crew's move holding no task back.
    const from = w.git.commands.length
    const room = await paneUi($)
    await room.press({ key: 'tab-settings' })
    await room.press({ key: 'agents-3' })
    await room.unmount()
    for (let n = 0; n < 20 && builderOf(w, 'TASK-005') === ''; n += 1) {
      await w.clock.advance(1_000)
      await paneText($, 'overview')
    }
    expect(builderOf(w, 'TASK-005')).not.toBe('')
    expect(w.tests.runs.length).toBe(runs + 1)
    // Its worktree made while the move's tests still run (the branch the move made is there till it saves).
    expect(kept(w).tasks?.['TASK-005']).toBeDefined()
    expect(w.git.branches.has('crew/prd-prd-001')).toBe(true)
    expect(kept(w).features?.['PRD-001']).toBeUndefined()
    // crew's worktree stays where the move's tests run: the builder's start does not check it out back onto the PRD's branch.
    const dir = `${ROOT}/.crew/work/prd`
    expect(w.git.commands.slice(from).filter(c => c.includes(dir) && (c.includes('--abort') || (c.includes('checkout') && !c.includes('--detach')))).map(c => c.join(' '))).toEqual([])
    await w.clock.advance(180_000)
    await drain($)
    // PRD-001 waits for the task begun meanwhile (cut from the PRD's branch, it merges back there); its branch made in the move is gone.
    expect(kept(w).tasks?.['TASK-005']?.into).toBeUndefined()
    expect(kept(w).split?.pending).toContain('PRD-001')
    expect(kept(w).features?.['PRD-001']).toBeUndefined()
    expect(w.git.branches.has('crew/prd-prd-001')).toBe(false)
    expect(w.toasts.some(t => /PRD-001 搬的時候有任務開始做，做完再搬/.test(t))).toBe(true)
  })

  test('a move whose tests cannot run on a feature’s branch leaves that feature for the next look, not on the old way', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    w.tests.fails = 'spawn npm ENOENT'
    await newWay($, w)
    expect(kept(w).features?.['PRD-001']).toBeUndefined()
    expect(kept(w).split?.pending).toEqual(expect.arrayContaining(['PRD-001', 'PRD-002']))
    expect(w.toasts.some(t => /PRD-001 測試這次沒有跑完（.*），下次再搬/.test(t))).toBe(true)
    expect(w.git.branches.has('crew/prd-prd-001')).toBe(false)
    // They run again: the next look moves them.
    w.tests.fails = ''
    await look($, w)
    expect(kept(w).features?.['PRD-001']?.branch).toBe('crew/prd-prd-001')
    expect(kept(w).features?.['PRD-001']?.legacy).toBeUndefined()
  })

  test('a full-stack at work in crew’s worktree (a question of the person’s) holds the move till its run ends', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    await $.command.run(command('ask fullstack 用了什麼框架？'))
    const asker = askedOf(w, '用了什麼框架')
    expect(asker).not.toBe('')
    const from = w.git.commands.length
    await newWay($, w)
    // Its files stay as they are: no feature's branch made, crew's worktree not checked out under it.
    expect([...w.git.branches.keys()].some(b => b.startsWith('crew/prd-prd-'))).toBe(false)
    expect(w.git.commands.slice(from).filter(c => c.includes(`${ROOT}/.crew/work/prd`) && c.includes('checkout'))).toEqual([])
    // Its run over: the next look moves the PRD.
    await done($, asker)
    await look($, w)
    expect(w.git.branches.has('crew/prd-prd-001')).toBe(true)
  })

  test('a feature’s branch a move made and did not keep (crew reloaded first) is made again in its place, not beside it', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    const { one } = await builtOldWay($, w)
    const base = w.git.branches.get('crew/prd')?.at(-1) ?? { sha: '', subject: '' }
    // The pick an earlier move made, its branch left as crew reloaded before it was kept.
    w.git.branches.set('crew/prd-prd-001', [{ sha: '9e'.padEnd(40, 'e'), subject: `crew: 搬來 ${one.slice(0, 7)}（TASK-001: 方案頁）` }, base])
    await newWay($, w)
    expect(kept(w).features?.['PRD-001']?.branch).toBe('crew/prd-prd-001')
    expect(subjects(w, 'crew/prd-prd-001')).toEqual([`crew: 搬來 ${one.slice(0, 7)}（TASK-001: 方案頁）`, base.subject])
    expect(w.git.branches.get('crew/prd-prd-001')?.[0]?.sha).not.toBe('9e'.padEnd(40, 'e'))
    expect([...w.git.branches.keys()].filter(b => b.startsWith('crew/prd-prd-001-'))).toEqual([])
  })

  test('a branch of a feature’s name with work crew did not pick is left as it is: the feature moves to one beside it', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    const { one } = await builtOldWay($, w)
    const base = w.git.branches.get('crew/prd')?.at(-1) ?? { sha: '', subject: '' }
    const theirs = { sha: '8d'.padEnd(40, 'd'), subject: '我自己的試驗' }
    w.git.branches.set('crew/prd-prd-001', [theirs, base])
    await newWay($, w)
    expect(w.git.branches.get('crew/prd-prd-001')).toEqual([theirs, base])
    const moved = kept(w).features?.['PRD-001']?.branch ?? ''
    expect(moved).toMatch(/^crew\/prd-prd-001-\w+$/)
    expect(subjects(w, moved)[0]).toBe(`crew: 搬來 ${one.slice(0, 7)}（TASK-001: 方案頁）`)
  })

  test('a full-stack let go in crew’s worktree and not at work yet holds the move as one at work does', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    // Its start takes a while: crew's worktree is looked at for it, its agent not started yet.
    w.slow.git = { has: '--is-inside-work-tree', ms: 900_000, held: 0 }
    const asking = $.command.run(command('ask fullstack 用了什麼框架？'))
    for (let n = 0; n < 30 && w.slow.git.held === 0; n += 1) await w.clock.advance(1_000)
    expect(w.slow.git.held).toBe(1)
    const from = w.git.commands.length
    await newWay($, w)
    expect([...w.git.branches.keys()].some(b => b.startsWith('crew/prd-prd-'))).toBe(false)
    expect(w.git.commands.slice(from).filter(c => c.includes(`${ROOT}/.crew/work/prd`) && c.includes('checkout'))).toEqual([])
    await w.clock.advance(900_000)
    await asking
    const asker = askedOf(w, '用了什麼框架')
    expect(asker).not.toBe('')
    await done($, asker)
    await look($, w)
    expect(w.git.branches.has('crew/prd-prd-001')).toBe(true)
  })

  test('a feature a full-stack’s run keeps from its tests as it moves says so, and not that an app is up', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    // The move's first pick takes a while: the person asks the full-stack meanwhile, which goes to work in crew's worktree.
    w.slow.git = { has: 'crew: 搬來', ms: 60_000, held: 0 }
    w.env.delete('CREW_SPLIT')
    const said = w.toasts.length
    await w.clock.advance(HEARTBEAT_MS)
    for (let n = 0; n < 30 && w.slow.git.held === 0; n += 1) await w.clock.advance(1_000)
    expect(w.slow.git.held).toBe(1)
    await $.command.run(command('ask fullstack 用了什麼框架？'))
    expect(askedOf(w, '用了什麼框架')).not.toBe('')
    await w.clock.advance(60_000)
    await drain($)
    const told = w.toasts.slice(said).filter(t => t.includes('每個功能一條分支'))
    expect(told.some(t => t.includes('PRD-001 等全端在 crew 的工作目錄做完這一輪，下次再搬'))).toBe(true)
    expect(told.some(t => t.includes('app 關掉'))).toBe(false)
  })

  test('a feature’s branch a later move made from the shared tasks’ and did not keep is made again in its place', async ($, on) => {
    const w = world($, on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await planned($, [
      THREE[0],
      { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-002'] },
      { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '共用 API', detail: '', size: 'S', touches: ['src/api.ts'], station: 'base', after: ['TASK-003'] },
    ])
    w.commit('TASK-001: 方案頁')
    await done($, builderOf(w, 'TASK-001'))
    await approve($, 'TASK-001')
    await drain($)
    // The shared task at work in crew's worktree itself, the old way: nothing moves while it is.
    await newWay($, w)
    w.commit('TASK-002: 共用版面')
    await done($, builderOf(w, 'TASK-002'))
    await approve($, 'TASK-002')
    await drain($)
    // PRD-002's task, on a branch of its own from the PRD's: the shared tasks and PRD-001 move, PRD-002 waits.
    await look($, w)
    expect(kept(w).features?.base?.branch).toBe('crew/prd-base')
    expect(kept(w).split?.pending).toEqual(['PRD-002'])
    w.commit('TASK-003: 取消流程', 'crew/prd-task-003')
    await done($, builderOf(w, 'TASK-003'))
    // Merged, its worktree kept for what is left in it: PRD-002 still waits.
    w.git.dirtyIn.set(`${ROOT}/.crew/work/prd-t003`, ' M src/scratch.ts')
    await approve($, 'TASK-003')
    await drain($)
    expect(kept(w).tasks?.['TASK-003']).toBeDefined()
    // A shared task of PRD-002's merges into the shared tasks' branch, and crew takes it into the PRD's, where PRD-002 is.
    w.commit('TASK-004: 共用 API', 'crew/prd-task-004')
    await done($, builderOf(w, 'TASK-004'))
    await approve($, 'TASK-004')
    await drain($)
    expect(subjects(w, 'crew/prd')[0]).toBe('crew: 帶進共用基礎')
    // A move of PRD-002's before this one made its branch from the shared tasks' and was cut short by a reload.
    const shared = w.git.branches.get('crew/prd-base') ?? []
    w.git.branches.set('crew/prd-prd-002', [{ sha: '7c'.padEnd(40, 'c'), subject: 'crew: 搬來 0000000（TASK-003: 取消流程）' }, ...shared])
    w.git.dirtyIn.delete(`${ROOT}/.crew/work/prd-t003`)
    await look($, w)
    expect(kept(w).features?.['PRD-002']?.branch).toBe('crew/prd-prd-002')
    expect(w.git.branches.get('crew/prd-prd-002')?.[0]?.sha).not.toBe('7c'.padEnd(40, 'c'))
    expect([...w.git.branches.keys()].filter(b => b.startsWith('crew/prd-prd-002-'))).toEqual([])
  })
})

describe('a PRD moved to a branch per feature, with merges that went in untested', () => {
  test('each feature’s branch keeps the marks of its own tasks only', async ($, on) => {
    const w = world($, on)
    // A command the brain set that cannot run here: each merge goes in with it untested.
    const set = 'uv run --with pytest python -m pytest -v'
    w.store.set(`brain:${ROOT}`, { list: [{ argv: set.split(' '), from: '.github/workflows/test.yml', at: 1 }], instead: [], told: {}, sets: 1 })
    w.tests.failsFor = set
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
    await builtOldWay($, w)
    // As two merges left the PRD's branch: one task of each feature went in with that command untested.
    const key = `work:${ROOT}:docs/PRD.md`
    const work = w.store.get(key) as { ran: Record<string, unknown> }
    w.store.set(key, { ...work, ran: { ...work.ran, untested: [{ task: 'TASK-001', cmds: [set] }, { task: 'TASK-002', cmds: [set] }] } })
    const marks = (b: string) => (kept(w).features?.[b] as { ran?: { untested?: unknown } } | undefined)?.ran?.untested
    await newWay($, w)
    expect(kept(w).features?.['PRD-001']?.branch).toBe('crew/prd-prd-001')
    expect(marks('PRD-001')).toEqual([{ task: 'TASK-001', cmds: [set] }])
    expect(marks('PRD-002')).toEqual([{ task: 'TASK-002', cmds: [set] }])
  })
})
