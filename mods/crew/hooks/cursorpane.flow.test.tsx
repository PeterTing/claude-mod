import { describe, expect, test, type Engine } from 'claude-code/testing'

import { CURSOR_MODULE, CURSOR_OFF } from './cursorswitch'
import { answers, frame, fullstackOnClaude, settle, signedIn } from './cursorworld'
import { agentOf, approve, command, designed, done, paneUi, PLAN, ROOT, SPLIT, start, world, write } from './world'

/**
 * The models tab's buttons for Cursor, pressed as the person does: turning
 * it off and on, checking it again (after a sign-in, or once its usage is
 * back), and setting a role to 先用 Cursor. What each press changes is what
 * the next piece of work goes by.
 */

type World = ReturnType<typeof world>

/** The person presses a button on the pane's models tab, with one role's row opened when `role` is given. */
const press = async ($: Engine, key: string, role?: string) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-models' })
  if (role !== undefined) {
    const row = (await ui.find({ key: `models-${role}` })) as { props: { variant?: string } } | undefined
    if (row?.props.variant !== 'primary') await ui.press({ key: `models-${role}` })
  }
  await ui.press({ key })
  await ui.unmount()
}

/** A PRD split, tested, designed and planned with crew started already: the full-stack's first task, TASK-001, is next. */
const plannedNow = async ($: Engine, w: World) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
  await settle(w)
}

/** Cursor builds whatever task its run names, leaving a commit for it on the branch of the worktree it ran in. */
const builds = (w: World) => {
  w.cursorCli.answer = (argv, cwd) => {
    const task = /請實作 (TASK-\d+)/.exec(argv.at(-1) ?? '')?.[1] ?? ''
    w.commit(`${task}: 做好了`, w.git.worktrees.get(cwd ?? '') ?? 'crew/prd')
    return { lines: answers({ report: `${task} 做好了` }) }
  }
}

/** The full-stack on Claude commits TASK-001 and its run ends; the Tech lead approves it; TASK-002 is given. */
const firstOnClaude = async ($: Engine, w: World) => {
  w.commit('TASK-001: 做好了')
  await done($, agentOf('fullstack'))
  await approve($, 'TASK-001', agentOf('techlead'))
  await frame($)
  await settle(w)
}

/** The tasks Cursor ran, in order. */
const onCursor = (w: World): string[] => w.cursorCli.runs.map(r => /請實作 (TASK-\d+)/.exec(r.argv.at(-1) ?? '')?.[1] ?? '')

describe('the models tab’s Cursor buttons', () => {
  test('停用 Cursor keeps the switch off and the work on Claude; 使用 Cursor turns it on, and the next task goes to Cursor', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    builds(w)
    await start($)
    await press($, 'cursor-off')
    expect(w.store.get(CURSOR_MODULE)).toEqual({ on: false })
    expect(w.toasts.join('\n')).toContain(CURSOR_OFF)
    await plannedNow($, w)
    expect(w.cursorCli.runs).toEqual([])
    expect(fullstackOnClaude(w)).toHaveLength(1)
    await press($, 'cursor-on')
    expect(w.store.get(CURSOR_MODULE)).toEqual({ on: true })
    await firstOnClaude($, w)
    expect(onCursor(w)).toEqual(['TASK-002'])
    expect(fullstackOnClaude(w)).toHaveLength(1)
  })

  test('重新檢查 sets aside the usage crew saw used up: the next task goes to Cursor', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    let first = true
    w.cursorCli.answer = (argv, cwd) => {
      if (!first) {
        const task = /請實作 (TASK-\d+)/.exec(argv.at(-1) ?? '')?.[1] ?? ''
        w.commit(`${task}: 做好了`, w.git.worktrees.get(cwd ?? '') ?? 'crew/prd')
        return { lines: answers({ report: `${task} 做好了` }) }
      }
      first = false
      return { stderr: 'ActionRequiredError: Weekly usage limit reached. It resets in 1 day.\n', code: 1 }
    }
    await start($)
    await plannedNow($, w)
    await frame($)
    await settle(w)
    expect(fullstackOnClaude(w)).toHaveLength(1)
    // The person bought more usage, or the plan reset: they check again.
    await press($, 'cursor-check')
    expect(w.toasts.at(-1)).toMatch(/crew 的 Cursor 已登入/)
    await firstOnClaude($, w)
    expect(onCursor(w)).toEqual(['TASK-001', 'TASK-002'])
    expect(fullstackOnClaude(w)).toHaveLength(1)
  })
})

describe('a role the person sets to 先用 Cursor', () => {
  test('pressed in the models tab, it is kept; with crew’s Cursor not signed in, the role runs on Claude and no Cursor runs', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.loggedIn = false
    await start($)
    await press($, 'engine-qa-cursor', 'qa')
    expect((w.store.get(`settings:${ROOT}`) as { engines?: Record<string, { engine?: string }> } | undefined)?.engines?.qa?.engine).toBe('cursor')
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await frame($)
    await settle(w)
    expect(w.spawned.filter(s => s.subagentType === 'crew:qa')).toHaveLength(1)
    expect(w.cursorCli.runs).toEqual([])
  })
})
