import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { command, designed, done, paneUi, PLAN, ROOT, SPLIT, start, world, write } from './world'

/**
 * A hook has ten seconds of its own time, and waiting for crew's own work (a
 * lock another hook or a timer holds) is the hook's time. A hook still at work
 * five seconds past its budget counts toward Claude Code stopping crew as a
 * runaway plugin: twice in a row, and crew is unloaded, its tools gone from
 * every role. So a hook whose work runs long answers in time, and the work
 * goes on apart from it.
 */

type W = ReturnType<typeof world>

const sleep = (ms: number) => new Promise<void>(resolve => (globalThis as any).setTimeout(resolve, ms))

/** Real time goes by, and the test's clock with it: a hook looks at what is left of its budget on that clock. */
const meanwhile = async (w: W, settled: () => boolean, mostMs: number): Promise<number> => {
  const t0 = Date.now()
  while (!settled() && Date.now() - t0 < mostMs) {
    const t = Date.now()
    await sleep(50)
    await w.clock.advance(Date.now() - t)
  }
  return Date.now() - t0
}

/** Split, tested, designed and (unless told not to) planned: the tech lead's turn end is what starts the build. */
const toPlan = async ($: Engine, planned = true) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  if (planned) await write($, 'a-techlead-4', PLAN)
}

const fullStacks = (w: W) => w.spawned.filter(s => s.subagentType === 'crew:fullstack')

const dayLog = (w: W): string => [...w.disk.entries()].filter(([p]) => p.startsWith(`${ROOT}/.crew/log/`)).map(([, text]) => text).join('\n')

describe('a hook of crew’s waiting for crew’s own work', () => {
  test('answers before its budget runs out, and its work goes on after the work it waited for', { timeoutMs: 45_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await toPlan($)
    // The tech lead's turn end starts the full-stack; readying its worktree takes long, and crew's flow waits for it.
    w.slow.git = { has: 'worktree add', ms: 120_000, held: 0 }
    const ended = { lead: false, pm: false }
    const lead = done($, 'a-techlead-4').then(() => {
      ended.lead = true
    })
    await meanwhile(w, () => w.slow.git.held > 0, 5_000)
    expect(w.slow.git.held).toBe(1)
    // PM's run ends meanwhile: its turn end waits for the flow, on its own time.
    const pm = done($, 'a-pm-1', 'PM 補了一句').then(() => {
      ended.pm = true
    })
    const took = await meanwhile(w, () => ended.pm, 15_000)
    // It answered with time to spare in its 10-second budget, while the work it waited for is still under way.
    expect(ended.pm).toBe(true)
    expect(took).toBeLessThan(9_500)
    expect(ended.lead).toBe(false)
    expect(dayLog(w)).toMatch(/"kind":"late_frame"/)
    // The git command finishes: the tech lead's start goes on in its own frame, and the PM's end is taken in after it.
    await w.clock.advance(120_000)
    await lead
    await pm
    for (let i = 0; i < 20; i += 1) await w.clock.advance(1)
    expect(fullStacks(w)).toHaveLength(1)
    expect(dayLog(w)).toMatch(/"kind":"report","role":"pm","text":"PM 補了一句"/)
  })

  test('gone on late, starts what it needs at Claude Code’s next frame, never from the work gone on apart', { timeoutMs: 45_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await toPlan($, false)
    // The tech lead's plan goes to the board slowly: crew's board stays busy meanwhile.
    w.slow.write = { path: `${ROOT}/.crew/prd-tracker.json`, ms: 60_000 }
    const writing = write($, 'a-techlead-4', PLAN)
    await meanwhile(w, () => false, 1_000)
    // The tech lead's turn ends meanwhile: its hook waits for the board on its own time, and answers in time.
    const ended = { lead: false }
    const lead = done($, 'a-techlead-4').then(() => {
      ended.lead = true
    })
    const took = await meanwhile(w, () => ended.lead, 15_000)
    expect(ended.lead).toBe(true)
    expect(took).toBeLessThan(9_500)
    expect(dayLog(w)).toMatch(/"late_frame"[^\n]*"a turn end"/)
    w.slow.write = { path: '', ms: 0 }
    await w.clock.advance(60_000)
    await writing
    await lead
    for (let i = 0; i < 20; i += 1) await w.clock.advance(1)
    // Started from the work gone on apart, the full-stack's run would have crew's hooks skipped: it waits for a frame.
    expect(fullStacks(w)).toHaveLength(0)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-threads' })
    expect(fullStacks(w)).toHaveLength(1)
    await ui.unmount()
  })

  test('a command answered before its work was done says all it came to once done, and the starts its drain left go in the brain’s turn', { timeoutMs: 90_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await toPlan($, false)
    // As above: the full-stack's start waits for a frame.
    w.slow.write = { path: `${ROOT}/.crew/prd-tracker.json`, ms: 60_000 }
    const writing = write($, 'a-techlead-4', PLAN)
    await meanwhile(w, () => false, 1_000)
    const ended = { lead: false }
    const lead = done($, 'a-techlead-4').then(() => {
      ended.lead = true
    })
    await meanwhile(w, () => ended.lead, 15_000)
    w.slow.write = { path: '', ms: 0 }
    await w.clock.advance(60_000)
    await writing
    await lead
    for (let i = 0; i < 20; i += 1) await w.clock.advance(1)
    expect(fullStacks(w)).toHaveLength(0)
    // A role's post holds crew's day log a long while: the person's /crew status starts the full-stack after its verb, and meets it.
    const logPath = [...w.disk.keys()].find(p => p.startsWith(`${ROOT}/.crew/log/`)) ?? ''
    w.slow.write = { path: logPath, ms: 60_000 }
    const holding = $.tool.call({ tool: 'mcp__crew__thread_post', tool_use_id: 't-x', agentId: 'a-techlead-4', item: 'AC-001', to: 'pm', text: 'hi' } as never)
    await meanwhile(w, () => false, 300)
    const res: { done: boolean; text?: string } = { done: false }
    const cmd = $.command.run(command('status')).then(r => {
      res.done = true
      res.text = (r as { text?: string } | undefined)?.text
    })
    const took = await meanwhile(w, () => res.done, 15_000)
    expect(took).toBeLessThan(9_500)
    expect(res.text ?? '').toContain('還在處理 /crew status')
    expect(w.toasts.filter(t => t.startsWith('crew：/crew status'))).toEqual([])
    w.slow.write = { path: '', ms: 0 }
    await w.clock.advance(60_000)
    await holding
    await cmd
    for (let i = 0; i < 20; i += 1) await w.clock.advance(1)
    // Once done, what it came to, all of it: the status is more than one line.
    const said = w.toasts.filter(t => t.startsWith('crew：/crew status：'))
    expect(said).toHaveLength(1)
    expect((said[0] ?? '').split('\n').length).toBeGreaterThan(1)
    // No press, no new turn of the person's: the brain is woken as the drain ends, and the full-stack starts in its turn.
    const woke = w.submitted.filter(x => /叫醒排著的角色/.test(x.text))
    expect(woke).toHaveLength(1)
    expect(fullStacks(w)).toHaveLength(0)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: 'turn-woken', reason: 'answer' } as never)
    expect(fullStacks(w)).toHaveLength(1)
  })
})
