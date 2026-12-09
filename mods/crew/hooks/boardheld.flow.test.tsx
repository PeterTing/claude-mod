import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { command, designed, done, paneUi, PLAN, ROOT, SPLIT, start, textOf, world, write } from './world'

/**
 * A board too large to write is crew's own stop, and crew knows why: the
 * flow stays where it is and says the board's size, on the pane and to the
 * person (the brain, when it leads), till the file is cut down. It never
 * goes on as if the role had not done its work: a full-stack whose commit
 * crew could not mark on the board is not told it has no commit, and the
 * tech lead is not asked why it never finishes.
 */

const BOARD = `${ROOT}/.crew/prd-tracker.json`
const MIB = 1024 * 1024
const bytes = (text: string): number => new TextEncoder().encode(text).length

type Board = { prd_items?: { tasks?: { id: string; crew_commits?: string[] }[] }[]; migration_maps?: unknown; [field: string]: unknown }
const boardOf = (w: { disk: Map<string, string> }): Board => JSON.parse(w.disk.get(BOARD) ?? '{}') as Board

/** Planned: the full-stack is at work on TASK-001. */
const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
}

/** The board grown to about `size` bytes at an indent of 1, by a field crew keeps through its writes without reading it. */
const grown = (w: { disk: Map<string, string> }, size: number): string => {
  const { migration_maps: _before, ...b } = boardOf(w)
  const line = '看板上的一行'
  const each = 3 + bytes(line) + 4
  const text = `${JSON.stringify({ ...b, migration_maps: { pad: Array.from({ length: Math.floor((size - bytes(JSON.stringify(b, null, 1))) / each) }, () => line) } }, null, 1)}\n`
  w.disk.set(BOARD, text)
  return text
}

/** The board cut down again: what was moved out of it is gone, the rest as it was. */
const cutDown = (w: { disk: Map<string, string> }): void => {
  const { migration_maps: _moved, ...b } = boardOf(w)
  w.disk.set(BOARD, `${JSON.stringify(b, null, 2)}\n`)
}

const status = async ($: Engine): Promise<string> => (await $.command.run(command('status'))).text ?? ''
const TOO_BIG = /看板檔 \.crew\/prd-tracker\.json 太大了/

describe('a board too large to write', () => {
  test('stops the flow where it is, with the size as the board’s standing problem: the full-stack is not told it has no commit', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    // 3.95 MiB: still read (under the 4 MiB one read takes), and past what crew writes.
    const held = grown(w, 3.95 * MIB)
    expect(bytes(held)).toBeGreaterThan(3.9 * MIB)
    expect(bytes(held)).toBeLessThan(4 * MIB)
    const before = w.sent.length
    w.commit('TASK-001: 方案頁')
    await done($, 'a-fullstack-5')
    // crew could not mark the commit: the file is as it was.
    expect(w.disk.get(BOARD)).toBe(held)
    // The cause is the board, and crew says so: nobody is told the full-stack made no commit.
    expect(w.sent.slice(before).filter(m => /還沒有 commit/.test(m.text))).toEqual([])
    const stops = () => w.toasts.filter(t => /流程停在這裡/.test(t))
    expect(stops()).toHaveLength(1)
    expect(stops()[0]).toMatch(/^crew：流程停在這裡。看板檔 \.crew\/prd-tracker\.json 太大了，crew 寫不進去：.*3\.9\d MiB.*一次最多讀寫 4 MiB.*縮小.*按［接續］/)
    // The board's problem stays on the pane, the status and the line above the prompt till it is written again.
    expect(await status($)).toMatch(/⚠ 看板寫不進去/)
    const band = await $.ui.mount({ plugin: 'crew', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 2, bodyColumns: 140 } } as never)
    expect(await textOf(band)).toMatch(/^crew │ ⚠ 看板寫不進去 │/)
    await band.unmount()
    const ui = await paneUi($)
    const pane = await textOf(ui)
    await ui.unmount()
    expect(pane).toMatch(/⚠ crew 停在 docs\/PRD\.md：看板檔 \.crew\/prd-tracker\.json 太大了，crew 寫不進去/)
    // Another end of the same run changes nothing: the stop is said once, and the tech lead is not asked why the full-stack never finishes.
    await done($, 'a-fullstack-5')
    expect(stops()).toHaveLength(1)
    expect(w.sent.slice(before).filter(m => /還沒有 commit|都沒有交出工作/.test(m.text))).toEqual([])
    expect(await status($)).not.toMatch(/為什麼一直做不完/)
    // Taking the flow up again while the file is as large changes nothing either, and says why.
    expect((await $.command.run(command('resume'))).text).toMatch(/^沒有接續：看板檔 \.crew\/prd-tracker\.json 太大了，crew 寫不進去/)
    expect(w.sent.slice(before).filter(m => /還沒有 commit|都沒有交出工作/.test(m.text))).toEqual([])
    expect(w.disk.get(BOARD)).toBe(held)
  })

  test('goes on from where it stopped once the file is cut down: the commit is marked and reviewed, and the problem is gone', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    grown(w, 3.95 * MIB)
    const before = w.sent.length
    w.commit('TASK-001: 方案頁')
    await done($, 'a-fullstack-5')
    expect(await status($)).toMatch(/⚠ 看板寫不進去/)
    // The person moved the old records out of the board.
    cutDown(w)
    expect((await $.command.run(command('resume'))).text).toMatch(/^接續 docs\/PRD\.md/)
    // The commit crew saw is on the board now, and the tech lead reviews it: the full-stack's work was never lost.
    expect((boardOf(w).prd_items ?? []).flatMap(i => i.tasks ?? []).find(t => t.id === 'TASK-001')?.crew_commits).toEqual(['abc0001'])
    // (The person's 接續 starts each role afresh: the review goes to a tech lead started for it.)
    expect(w.spawned.at(-1)).toMatchObject({ subagentType: 'crew:techlead' })
    expect(w.spawned.at(-1)?.prompt).toMatch(/請 review TASK-001 方案頁（commit abc0001）/)
    expect(w.sent.slice(before).filter(m => /還沒有 commit|都沒有交出工作/.test(m.text))).toEqual([])
    expect(await status($)).not.toMatch(/⚠ 看板/)
    const ui = await paneUi($)
    const pane = await textOf(ui)
    await ui.unmount()
    expect(pane).not.toMatch(TOO_BIG)
  })

  test('with the brain leading, the stop and its cause go to the brain, once', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('lead on'))
    await planned($)
    grown(w, 3.95 * MIB)
    const before = w.sent.length
    w.commit('TASK-001: 方案頁')
    await done($, 'a-fullstack-5')
    await done($, 'a-fullstack-5')
    await w.clock.advance(65_000)
    const told = w.submitted.filter(s => /流程停在這裡。看板檔 \.crew\/prd-tracker\.json 太大了，crew 寫不進去/.test(s.text))
    expect(told).toHaveLength(1)
    expect(told[0]?.text).toMatch(/要使用者決定/)
    expect(w.sent.slice(before).filter(m => /還沒有 commit|都沒有交出工作/.test(m.text))).toEqual([])
  })

  test('a board crew writes as before stops nothing: the full-stack with no commit is sent back as it always was', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    await done($, 'a-fullstack-5', '做完了')
    expect(w.sent.at(-1)?.text).toMatch(/TASK-001 還沒有 commit/)
    expect(w.toasts.filter(t => /流程停在這裡/.test(t))).toEqual([])
    expect(await status($)).not.toMatch(/⚠ 看板/)
  })
})
