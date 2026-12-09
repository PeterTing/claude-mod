import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { answers, frame, fullstackOnClaude, planned, settle, signedIn } from './cursorworld'
import { agentOf, approve, command, designed, done, paneText, paneUi, PLAN, ROOT, SPLIT, tested, world, write } from './world'

/**
 * A climb past the routing table, which crew asks the person about first (the
 * default): a task sent back twice. The question measures the climb from the
 * task's own cell of the table, whatever its slot ran last (another task's
 * turn on Cursor, a harder task's model), and 照舊 keeps the task on that
 * cell. The answer stands for the task: what comes of it after (a reminder to
 * commit, another send-back) is not asked about again. Cursor is on, as crew
 * ships: each task's first try is Composer's, and what the tech lead sends
 * back goes to Claude by the table.
 */

type World = ReturnType<typeof world>

/** Cursor builds whatever task it is given, leaving a commit for it on the branch of the worktree it ran in; none for the tasks in `fails`, whose run ends with nothing crew can read. */
const cursorBuilds = (w: World, fails: readonly string[] = []) => {
  w.cursorCli.answer = (argv, cwd) => {
    const id = /請實作 (TASK-\d+)/.exec(argv.at(-1) ?? '')?.[1] ?? ''
    if (fails.includes(id)) return undefined
    w.commit(`${id}: 做好了`, w.git.worktrees.get(cwd ?? '') ?? 'crew/prd')
    return { lines: answers({ report: '做好了' }) }
  }
}

/** The tasks Cursor ran, in order. */
const onCursor = (w: World): string[] => w.cursorCli.runs.map(r => /請實作 (TASK-\d+)/.exec(r.argv.at(-1) ?? '')?.[1] ?? '')

/** What crew started lets go to its end, the roles on Claude that wait for a frame of the engine's started. */
const go = async ($: Engine, w: World) => {
  for (let i = 0; i < 3; i += 1) {
    await settle(w)
    await frame($)
  }
  await settle(w)
}

/** The person answers a question on a role's model in the pane. */
const answer = async ($: Engine, w: World, id: string, yes: boolean) => {
  const ui = await paneUi($)
  await ui.press({ key: `model-${yes ? 'yes' : 'no'}-${id}` })
  await ui.unmount()
  await go($, w)
}

/** The questions on a climb crew asked so far, as its toasts said them. */
const climbsAsked = (w: World): string[] => w.toasts.filter(t => /升到/.test(t))

/** The overview's row of the first full-stack slot: its state and what it does. */
const firstSlot = async ($: Engine): Promise<string> => {
  const rows = (await paneText($, 'overview')).split('\n')
  const at = rows.indexOf('全端')
  return rows.slice(at + 1, at + 3).join(' ')
}

/**
 * Five tasks on files of their own, two builders at once (the tech lead's
 * review counted). TASK-001 and TASK-002 start side by side, TASK-001 in the
 * first slot (TASK-004 waits for it, so it goes first); TASK-003 waits for
 * TASK-002, and TASK-005 for TASK-003. `first` and `third` are the titles and
 * details of TASK-001 and TASK-003: 登入 and 密碼 make a task hard.
 */
const tasks = (first: { title: string; detail: string }, third: { title: string; detail: string }) => [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], ...first, size: 'S', touches: ['src/a.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/b.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], ...third, size: 'S', touches: ['src/c.ts'], after: ['TASK-002'] },
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案說明', detail: '', size: 'S', touches: ['src/d.ts'], after: ['TASK-001'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '續訂通知', detail: '', size: 'S', touches: ['src/e.ts'], after: ['TASK-003'] },
]
const HARD = { title: '登入頁', detail: '忘記密碼時寄重設信' }
const PLAIN = { title: '方案頁', detail: '' }
const OTHER = { title: '到期提醒', detail: '' }

/**
 * TASK-001 is sent back twice, and between its second and third tries its
 * slot, the first, takes TASK-003: TASK-002 passes and merges back while
 * TASK-001 waits for its second review, so TASK-003 starts in the slot
 * TASK-001 left. `between` runs once TASK-003 has started, before the tech
 * lead sends TASK-001 back the second time.
 */
const sentBackTwiceBesideOthers = async ($: Engine, w: World, plan: unknown[], between?: () => Promise<void>) => {
  w.store.set(`settings:${ROOT}`, { agents: 2 })
  w.git.entries = true
  await planned($, w, plan)
  await go($, w)
  expect(onCursor(w)).toEqual(['TASK-001', 'TASK-002'])
  await approve($, 'TASK-001', agentOf('techlead'), 'changes', '缺錯誤處理')
  await go($, w)
  const first = agentOf('fullstack')
  await approve($, 'TASK-002', agentOf('techlead'), 'changes', '缺錯誤處理')
  await go($, w)
  const second = agentOf('fullstack')
  expect(fullstackOnClaude(w).map(s => s.cwd)).toEqual([`${ROOT}/.crew/work/prd-t001`, `${ROOT}/.crew/work/prd-t002`])
  w.commit('TASK-002: 補上錯誤處理', 'crew/prd-task-002')
  await done($, second)
  await go($, w)
  w.commit('TASK-001: 補上錯誤處理', 'crew/prd-task-001')
  await done($, first)
  await go($, w)
  await approve($, 'TASK-002', agentOf('techlead'))
  for (let i = 0; i < 5; i += 1) await tested()
  await go($, w)
  // TASK-003 went to Cursor in the first slot, TASK-001's, while TASK-001 waits for its review.
  expect(onCursor(w)).toEqual(['TASK-001', 'TASK-002', 'TASK-003'])
  await between?.()
  await approve($, 'TASK-001', agentOf('techlead'), 'changes', '錯誤訊息還是空的')
  await go($, w)
}

/**
 * One builder, the plan's first task: Cursor builds it, the tech lead sends
 * it back, a full-stack on Claude (the table's Sonnet 5.5) fixes it and is
 * sent back again. The full-stack's agent.
 */
const sentBackTwiceAlone = async ($: Engine, w: World): Promise<string> => {
  await planned($, w)
  await go($, w)
  expect(onCursor(w)).toEqual(['TASK-001'])
  await approve($, 'TASK-001', agentOf('techlead'), 'changes', '缺錯誤處理')
  await go($, w)
  const builder = agentOf('fullstack')
  expect(fullstackOnClaude(w).map(s => s.model)).toEqual(['sonnet'])
  w.commit('TASK-001: 補上錯誤處理')
  await done($, builder)
  await go($, w)
  await approve($, 'TASK-001', agentOf('techlead'), 'changes', '錯誤訊息還是空的')
  await go($, w)
  return builder
}

describe('a climb past the routing table, asked about: where it climbs from', () => {
  test('a hard task sent back twice, its slot on Cursor for another task meanwhile: asked from Fable 5.2, its cell of the table, to Opus 5.5; 照舊 builds it on Fable', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    cursorBuilds(w)
    await sentBackTwiceBesideOthers($, w, tasks(HARD, OTHER))
    // By the table: the hard task's fix on Fable 5.2, TASK-002's on Sonnet 5.5.
    expect(fullstackOnClaude(w).map(s => s.model)).toEqual(['fable', 'sonnet'])
    expect(climbsAsked(w)).toHaveLength(1)
    expect(await paneText($, 'models')).toMatch(/M-01 全端的 TASK-001 被退回不只一次還沒過，要從 Fable 5\.2・high 升到 Opus 5\.5・xhigh 嗎？不想每件都問，到「模型」分頁把「大腦換模型前」改成「不用問」。/)
    expect(await firstSlot($)).toMatch(/卡住 等你在「模型的事」決定（M-01）/)
    await answer($, w, 'M-01', false)
    // 照舊 is the table's model for a hard task, not what the slot ran last: never below the table.
    expect(w.toasts.at(-1)).toMatch(/全端這件用 Fable 5\.2・high 做。/)
    const builders = fullstackOnClaude(w)
    expect(builders.map(s => s.model)).toEqual(['fable', 'sonnet', 'fable'])
    expect(builders.at(-1)?.cwd).toBe(`${ROOT}/.crew/work/prd-t001`)
    expect(builders.at(-1)?.prompt).toMatch(/TASK-001[\s\S]*錯誤訊息還是空的/)
  })

  test('an ordinary task sent back twice, its slot on Fable 5.2 for a hard task meanwhile: asked all the same, from Sonnet 5.5 to Fable 5.2; 升級 builds it on Fable', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    // Cursor does not get through the hard TASK-003: it goes to the table's next step in the same slot, Fable 5.2 on Claude.
    cursorBuilds(w, ['TASK-003'])
    await sentBackTwiceBesideOthers($, w, tasks(PLAIN, HARD), async () => {
      const hard = agentOf('fullstack')
      expect(fullstackOnClaude(w).map(s => [s.model, s.cwd])).toEqual([
        ['sonnet', `${ROOT}/.crew/work/prd-t001`],
        ['sonnet', `${ROOT}/.crew/work/prd-t002`],
        ['fable', `${ROOT}/.crew/work/prd-t003`],
      ])
      w.commit('TASK-003: 登入頁', 'crew/prd-task-003')
      await done($, hard)
      await go($, w)
    })
    // The slot's last run was on the model the climb goes to: the climb is the task's all the same, and waits for the person.
    expect(climbsAsked(w)).toHaveLength(1)
    expect(await paneText($, 'models')).toMatch(/M-01 全端的 TASK-001 被退回不只一次還沒過，要從 Sonnet 5\.5・high 升到 Fable 5\.2・high 嗎？/)
    expect(await firstSlot($)).toMatch(/卡住 等你在「模型的事」決定（M-01）/)
    expect(fullstackOnClaude(w)).toHaveLength(3)
    await answer($, w, 'M-01', true)
    expect(w.toasts.at(-1)).toMatch(/全端這件用 Fable 5\.2・high 做。/)
    const last = fullstackOnClaude(w).at(-1)
    expect([last?.model, last?.cwd]).toEqual(['fable', `${ROOT}/.crew/work/prd-t001`])
  })
})

describe('a climb past the routing table, asked about: the answer stands for the task', () => {
  test('升級: it stands though the task’s slot takes another task on Cursor before the next send-back, which goes to a builder on Opus 5.5 with no second question', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    cursorBuilds(w)
    await sentBackTwiceBesideOthers($, w, tasks(HARD, OTHER))
    expect(await paneText($, 'models')).toMatch(/M-01 全端的 TASK-001 [^\n]*升到 Opus 5\.5・xhigh 嗎？/)
    await answer($, w, 'M-01', true)
    expect(w.toasts.at(-1)).toMatch(/全端這件用 Opus 5\.5・xhigh 做。/)
    expect(fullstackOnClaude(w).map(s => s.model)).toEqual(['fable', 'sonnet', 'opus'])
    // TASK-001's third try ends; TASK-003 passes, and TASK-005, which waited for it, goes to Cursor in the first slot.
    w.commit('TASK-001: 補上錯誤訊息', 'crew/prd-task-001')
    await done($, agentOf('fullstack'))
    await go($, w)
    await approve($, 'TASK-003', agentOf('techlead'))
    for (let i = 0; i < 5; i += 1) await tested()
    await go($, w)
    expect(onCursor(w)).toEqual(['TASK-001', 'TASK-002', 'TASK-003', 'TASK-005'])
    // Sent back a third time, its slot last on Cursor: the person's 升級 holds, and nothing is asked.
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', '錯誤訊息的字不對')
    await go($, w)
    expect(climbsAsked(w)).toHaveLength(1)
    expect(await paneText($, 'models')).not.toMatch(/升到/)
    const builders = fullstackOnClaude(w)
    expect(builders.map(s => s.model)).toEqual(['fable', 'sonnet', 'opus', 'opus'])
    expect(builders.at(-1)?.cwd).toBe(`${ROOT}/.crew/work/prd-t001`)
    expect(builders.at(-1)?.prompt).toMatch(/TASK-001[\s\S]*錯誤訊息的字不對/)
  })

  test('照舊: a reminder to commit and a third send-back go to its builder on Sonnet 5.5 with no second question; another task sent back twice is asked about itself', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    cursorBuilds(w)
    const builder = await sentBackTwiceAlone($, w)
    expect(await paneText($, 'models')).toMatch(/M-01 全端的 TASK-001 被退回不只一次還沒過，要從 Sonnet 5\.5・high 升到 Fable 5\.2・high 嗎？/)
    await answer($, w, 'M-01', false)
    expect(w.toasts.at(-1)).toMatch(/全端這件用 Sonnet 5\.5・high 做。/)
    expect(w.sent.at(-1)).toMatchObject({ to: builder, text: expect.stringMatching(/TASK-001[\s\S]*錯誤訊息還是空的/) })
    // Its run ends with no commit: crew reminds it, and the person is not asked again.
    const told = w.sent.length
    await done($, builder)
    await go($, w)
    expect(w.sent.length).toBeGreaterThan(told)
    expect(w.sent.at(-1)).toMatchObject({ to: builder, text: expect.stringMatching(/TASK-001[\s\S]*commit/) })
    expect(climbsAsked(w)).toHaveLength(1)
    expect(await paneText($, 'models')).not.toMatch(/升到/)
    expect(await firstSlot($)).toMatch(/進行中/)
    // Sent back a third time: the same builder, the same model, no question.
    w.commit('TASK-001: 補上錯誤訊息')
    await done($, builder)
    await go($, w)
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', '錯誤訊息的字不對')
    await go($, w)
    expect(w.sent.at(-1)).toMatchObject({ to: builder, text: expect.stringMatching(/TASK-001[\s\S]*錯誤訊息的字不對/) })
    expect(climbsAsked(w)).toHaveLength(1)
    expect(fullstackOnClaude(w).map(s => s.model)).toEqual(['sonnet'])
    // TASK-001 passes. TASK-002 is another piece of work: sent back twice, it is asked about on its own.
    w.commit('TASK-001: 改好錯誤訊息的字')
    await done($, builder)
    await go($, w)
    await approve($, 'TASK-001', agentOf('techlead'))
    for (let i = 0; i < 5; i += 1) await tested()
    await go($, w)
    expect(onCursor(w)).toEqual(['TASK-001', 'TASK-002'])
    await approve($, 'TASK-002', agentOf('techlead'), 'changes', '缺錯誤處理')
    await go($, w)
    w.commit('TASK-002: 補上錯誤處理')
    await done($, agentOf('fullstack'))
    await go($, w)
    await approve($, 'TASK-002', agentOf('techlead'), 'changes', '錯誤訊息還是空的')
    await go($, w)
    expect(climbsAsked(w)).toHaveLength(2)
    expect(await paneText($, 'models')).toMatch(/M-02 全端的 TASK-002 被退回不只一次還沒過，要從 Sonnet 5\.5・high 升到 Fable 5\.2・high 嗎？/)
  })

  test('升級: a reminder to commit and a third send-back go to its builder on Fable 5.2 with no second question', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    cursorBuilds(w)
    await sentBackTwiceAlone($, w)
    expect(await paneText($, 'models')).toMatch(/M-01 全端的 TASK-001 被退回不只一次還沒過，要從 Sonnet 5\.5・high 升到 Fable 5\.2・high 嗎？/)
    await answer($, w, 'M-01', true)
    expect(w.toasts.at(-1)).toMatch(/全端這件用 Fable 5\.2・high 做。/)
    expect(fullstackOnClaude(w).map(s => s.model)).toEqual(['sonnet', 'fable'])
    const builder = agentOf('fullstack')
    // Its run ends with no commit: crew reminds it, and the person is not asked again.
    const told = w.sent.length
    await done($, builder)
    await go($, w)
    expect(w.sent.length).toBeGreaterThan(told)
    expect(w.sent.at(-1)).toMatchObject({ to: builder, text: expect.stringMatching(/TASK-001[\s\S]*commit/) })
    expect(climbsAsked(w)).toHaveLength(1)
    expect(await firstSlot($)).toMatch(/進行中/)
    // Sent back a third time: the builder on Fable goes on, with no question.
    w.commit('TASK-001: 補上錯誤訊息')
    await done($, builder)
    await go($, w)
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', '錯誤訊息的字不對')
    await go($, w)
    expect(w.sent.at(-1)).toMatchObject({ to: builder, text: expect.stringMatching(/TASK-001[\s\S]*錯誤訊息的字不對/) })
    expect(climbsAsked(w)).toHaveLength(1)
    expect(await paneText($, 'models')).not.toMatch(/升到/)
    expect(fullstackOnClaude(w).map(s => s.model)).toEqual(['sonnet', 'fable'])
  })

  test('a review left with no verdict: 照舊 stands for the task’s reviews, and a later review of it left with none is asked for again on Sonnet 5.5 with no second question', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    cursorBuilds(w)
    await planned($, w)
    await go($, w)
    const lead = agentOf('techlead')
    expect(w.sent.at(-1)).toMatchObject({ to: lead, text: expect.stringMatching(/^請 review TASK-001/) })
    // The tech lead's run ends with no verdict: asking it again climbs a step, and the person is asked first.
    await done($, lead)
    await go($, w)
    expect(await paneText($, 'models')).toMatch(/M-01 Tech lead 的 TASK-001 上一輪審查沒有送出結論，要從 Sonnet 5\.5・high 升到 Fable 5\.2・high 嗎？/)
    await answer($, w, 'M-01', false)
    expect(w.sent.at(-1)).toMatchObject({ to: lead, text: expect.stringMatching(/^你還沒有用 review_submit 送出 TASK-001 的結論/) })
    // It sends the task back; the fix is reviewed, and that run too ends with no verdict.
    await approve($, 'TASK-001', lead, 'changes', '缺錯誤處理')
    await go($, w)
    w.commit('TASK-001: 補上錯誤處理')
    await done($, agentOf('fullstack'))
    await go($, w)
    expect(w.sent.at(-1)).toMatchObject({ to: lead, text: expect.stringMatching(/^請 review TASK-001/) })
    await done($, lead)
    await go($, w)
    expect(w.sent.at(-1)).toMatchObject({ to: lead, text: expect.stringMatching(/^你還沒有用 review_submit 送出 TASK-001 的結論/) })
    expect(climbsAsked(w)).toHaveLength(1)
    expect(await paneText($, 'models')).not.toMatch(/升到/)
    expect(w.spawned.filter(s => s.subagentType === 'crew:techlead').map(s => s.model)).toEqual(['sonnet'])
  })
})

describe('a climb past the routing table, asked about: a board begun anew', () => {
  test('the board moved away and the PRD started again: its numbers start from TASK-001 again, and the new TASK-001 sent back twice is asked about', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    cursorBuilds(w)
    await sentBackTwiceAlone($, w)
    expect(await paneText($, 'models')).toMatch(/M-01 全端的 TASK-001 被退回不只一次還沒過/)
    await answer($, w, 'M-01', false)
    expect(climbsAsked(w)).toHaveLength(1)
    // The person starts over: the flow reset, the board moved away, the same PRD started again on a board begun anew.
    await $.command.run(command('reset'))
    w.disk.delete(`${ROOT}/.crew/prd-tracker.json`)
    w.disk.delete(`${ROOT}/prd-tracker.json`)
    await $.command.run(command('start docs/PRD.md'))
    const pm = agentOf('pm')
    await write($, pm, SPLIT)
    await done($, pm)
    const qa = agentOf('qa')
    await write($, qa, [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, qa)
    await designed($)
    const lead = agentOf('techlead')
    await write($, lead, PLAN)
    await done($, lead)
    await go($, w)
    // Another piece of work under the same number: Cursor's turn again, then sent back twice.
    expect(onCursor(w)).toEqual(['TASK-001', 'TASK-001'])
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', '缺錯誤處理')
    await go($, w)
    w.commit('TASK-001: 補上錯誤處理')
    await done($, agentOf('fullstack'))
    await go($, w)
    await approve($, 'TASK-001', agentOf('techlead'), 'changes', '錯誤訊息還是空的')
    await go($, w)
    // The answer on the old TASK-001 is not this one's: crew asks again.
    expect(climbsAsked(w)).toHaveLength(2)
    expect(await paneText($, 'models')).toMatch(/全端的 TASK-001 被退回不只一次還沒過，要從 Sonnet 5\.5・high 升到 Fable 5\.2・high 嗎？/)
  })
})
