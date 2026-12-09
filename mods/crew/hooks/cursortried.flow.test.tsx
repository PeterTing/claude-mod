import { describe, expect, test, type Engine } from 'claude-code/testing'

import { answers, frame, fullstackOnClaude, planned, settle, signedIn } from './cursorworld'
import { agentOf, approve, command, designed, done, PLAN, paneText, ROOT, SPLIT, start, world, write } from './world'

/**
 * Work tried on Cursor, kept by the PRD and the role that ran it: any later
 * work of that role on it goes to Claude, the routing table's next step. A
 * Tech lead's look at a task is not the full-stack's try at it, another
 * PRD's TASK-001 is another task, and a board started over from TASK-001
 * forgets what the old one tried.
 */

const TRIED = `cursor:tried:${ROOT}`

/** A PRD split, tested, designed and planned, as cursorworld's planned does, with `kept` as the tried list once crew started on the PRD. */
const plannedWith = async ($: Engine, w: ReturnType<typeof world>, kept: string[] | undefined) => {
  await start($)
  await $.command.run(command('start docs/PRD.md'))
  if (kept !== undefined) w.store.set(TRIED, kept)
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
  await settle(w)
}

const onCursor = (w: ReturnType<typeof world>) => {
  w.cursorCli.answer = (_argv, cwd) => {
    if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
    return { lines: answers({ report: '方案頁做好了', commit: 'TASK-001: 方案頁' }) }
  }
}

/** The model the board's pane gives a task: the third line after its id. */
const routeOf = (board: string, id: string): string | undefined => {
  const lines = board.split('\n')
  const at = lines.indexOf(id)
  return at === -1 ? undefined : lines[at + 3]
}

describe('work tried on Cursor, by PRD and role', () => {
  test('the full-stack’s try at TASK-001 of this PRD is kept: TASK-001 goes to Claude', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    onCursor(w)
    await plannedWith($, w, ['docs/PRD.md#fullstack:TASK-001'])
    expect(w.cursorCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toHaveLength(1)
  })

  test('a record from before (TASK-001 alone) is the full-stack’s: TASK-001 goes to Claude', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    onCursor(w)
    await plannedWith($, w, ['TASK-001'])
    expect(w.cursorCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toHaveLength(1)
  })

  test('the Tech lead’s look at TASK-001 on Cursor, or another PRD’s TASK-001: the full-stack still starts it on Cursor', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    onCursor(w)
    await plannedWith($, w, ['docs/PRD.md#techlead:TASK-001', 'docs/OLD.md#fullstack:TASK-001'])
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toEqual([])
    expect(w.store.get(TRIED)).toEqual(['docs/PRD.md#techlead:TASK-001', 'docs/OLD.md#fullstack:TASK-001', 'docs/PRD.md#fullstack:TASK-001'])
  })

  test('no board when crew starts (moved away or deleted): its numbers start again from TASK-001, and what the old one tried is forgotten', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    onCursor(w)
    w.store.set(TRIED, ['docs/PRD.md#fullstack:TASK-001', 'TASK-002'])
    await plannedWith($, w, undefined)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toEqual([])
    expect(w.store.get(TRIED)).toEqual(['docs/PRD.md#fullstack:TASK-001'])
  })

  test('the board gives a task not started the model cursorPick would: another role’s or another PRD’s try at its number leaves it on Composer', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    onCursor(w)
    await plannedWith($, w, ['docs/PRD.md#techlead:TASK-002', 'docs/OLD.md#fullstack:TASK-002'])
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(routeOf(await paneText($, 'board'), 'TASK-002')).toBe('易 Composer 2.5')
  })

  test('the board gives a task the full-stack tried on Cursor on this PRD the routing table’s Claude model', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    onCursor(w)
    await plannedWith($, w, ['docs/PRD.md#fullstack:TASK-002'])
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(routeOf(await paneText($, 'board'), 'TASK-002')).toBe('易 Sonnet 5.5・high')
  })
})

/** Cursor builds whatever task its run names, leaving a commit for it on the branch of the worktree it ran in. */
const builds = (w: ReturnType<typeof world>) => {
  w.cursorCli.answer = (argv, cwd) => {
    const task = /請實作 (TASK-\d+)/.exec(argv.at(-1) ?? '')?.[1] ?? ''
    w.commit(`${task}: 做好了`, w.git.worktrees.get(cwd ?? '') ?? 'crew/prd')
    return { lines: answers({ report: `${task} 做好了` }) }
  }
}

/** Everything crew gave the full-stack on Claude: the prompts it started it with, and the messages sent it after. */
const toClaudeFullstack = (w: ReturnType<typeof world>): string =>
  [...fullstackOnClaude(w).map(s => s.prompt), ...w.sent.filter(m => /^a-fullstack-/.test(m.to)).map(m => m.text)].join('\n')

describe('a piece of work goes to Cursor once', () => {
  test('a task Cursor built, sent back: the fix goes to the full-stack on Claude with the Tech lead’s reason, and Cursor runs no more', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    builds(w)
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toEqual([])
    await frame($)
    await settle(w)
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', '缺少錯誤處理的畫面')
    await frame($)
    await settle(w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toHaveLength(1)
    expect(toClaudeFullstack(w)).toMatch(/TASK-001[\s\S]*缺少錯誤處理的畫面/)
  })

  test('a task Cursor built that passes: the next task still goes to Cursor first', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    builds(w)
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    await frame($)
    await settle(w)
    await approve($, 'TASK-001', agentOf('techlead'))
    await frame($)
    await settle(w)
    expect(w.cursorCli.runs).toHaveLength(2)
    expect(w.cursorCli.runs[1]?.argv.at(-1)).toMatch(/TASK-002/)
    expect(fullstackOnClaude(w)).toEqual([])
  })

  test('work no task names that Cursor did not get through: that lane’s next such work goes to Claude, with no Cursor run', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    // The PM, set to 先用 Cursor: its split of the PRD names no task.
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { pm: { engine: 'cursor' } } })
    w.cursorCli.answer = () => ({ stderr: 'Error: something broke\n', code: 1 })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await frame($)
    await settle(w)
    expect(w.cursorCli.runs).toHaveLength(1)
    const pm = () => w.spawned.filter(s => s.subagentType === 'crew:pm')
    expect(pm()).toHaveLength(1)
    expect(w.store.get(`cursor:tried:${ROOT}`)).toBeUndefined()
    // Its run on Claude ends with an error; the person has the flow go on, and the split is given again.
    await $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 'turn-pm-cut', reason: 'error', agentId: agentOf('pm') } as never)
    await $.command.run(command('resume'))
    await frame($)
    await settle(w)
    expect(pm()).toHaveLength(2)
    expect(pm()[1]?.prompt).toMatch(/PRD/)
    expect(w.cursorCli.runs).toHaveLength(1)
  })
})
