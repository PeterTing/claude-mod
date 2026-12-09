import { describe, expect, test } from 'claude-code/testing'

import { answers, INIT, frame, fullstackOnClaude, planned, said, settle, signedIn } from './cursorworld'
import { RUN_END_WAIT_MS, RUN_QUIET_LOOK_MS, RUN_QUIET_MS } from './runread'
import { command, done, paneText, ROOT, SPLIT, start, world, write } from './world'

/**
 * A run on Cursor or Codex that neither writes nor ends (the network gone, an
 * update or a sign-in it waits on) is ended by crew once it has been quiet
 * for RUN_QUIET_MS: before, its role stayed at work till a reload. Cursor's
 * work then goes to Claude, the routing table's next step; a Codex run ends
 * as one that failed.
 */

/** These tests move the clock by half an hour and more, many heartbeats long: the kit's 5 s would end them on a busy machine before any check fails. */
const LONG = { timeoutMs: 60_000 }

describe('an external run that goes quiet', () => {
  test('the limit is half an hour, looked at every five minutes', () => {
    expect(RUN_QUIET_MS).toBe(30 * 60_000)
    expect(RUN_QUIET_LOOK_MS).toBe(5 * 60_000)
    expect(RUN_END_WAIT_MS).toBeLessThanOrEqual(60_000)
  })

  test('Cursor: short of the limit the run is left alone; past it crew ends the run and the task goes to Claude', LONG, async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = () => ({ lines: [INIT, said('先看一下現有的程式')], hangs: true })
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.cursorCli.hanging).toBe(1)
    // The run is in the record of runs under way, which a reload sweeps by.
    expect(Object.keys((w.store.get(`codexRuns:${ROOT}`) as Record<string, unknown> | undefined) ?? {})).toHaveLength(1)
    // Twenty-nine minutes of nothing: a long build writes nothing either.
    await w.clock.advance(RUN_QUIET_MS - 60_000)
    await frame($)
    await settle(w)
    expect(w.cursorCli.hanging).toBe(1)
    expect(fullstackOnClaude(w)).toEqual([])
    // Past the limit, by the next look.
    await w.clock.advance(RUN_QUIET_LOOK_MS + 60_000)
    await w.clock.advance(RUN_END_WAIT_MS)
    await frame($)
    await settle(w)
    // crew closed the run's stream, which ends cursor-agent and its process group.
    expect(w.cursorCli.hanging).toBe(0)
    const claude = fullstackOnClaude(w)
    expect(claude).toHaveLength(1)
    expect(claude[0]?.prompt).toMatch(/這件原本在 Cursor 上做，沒有完成[^\n]*Cursor 沒有做完：超過 30 分鐘沒有任何輸出，crew 結束了這一輪/)
    expect(claude[0]?.prompt).toMatch(/TASK-001/)
    expect(w.toasts.join('\n')).toMatch(/全端 Cursor 沒有做完：超過 30 分鐘沒有任何輸出，crew 結束了這一輪，改用 Claude Sonnet 5\.5・high 做/)
    // Nothing is left of the run: no second try on Cursor, and its record of a run under way is let go.
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.store.get(`codexRuns:${ROOT}`)).toBeUndefined()
    // One stuck run is that run's alone: Cursor still takes the next task.
    expect(await paneText($, 'models')).toMatch(/✓ 已登入/)
  })

  test('Cursor: a run that writes now and then is never ended, however long it takes', LONG, async ($, on) => {
    const w = world($, on)
    signedIn(w)
    // Two hours in all, a line every twenty minutes (a long build between them), then its answer.
    w.cursorCli.answer = (_argv, cwd) => {
      if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
      return { lines: [INIT, said('裝套件'), said('跑測試'), ...answers({ report: '方案頁做好了', commit: 'TASK-001: 方案頁' }).slice(1), said('收尾')], gap: 20 * 60_000 }
    }
    await planned($, w)
    for (let i = 0; i < 6; i += 1) {
      await w.clock.advance(20 * 60_000)
      await settle(w)
    }
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toEqual([])
    expect(w.toasts.join('\n')).not.toMatch(/沒有任何輸出/)
    // Its answer was taken: crew committed its work with its message.
    expect(w.git.commands.some(c => c.includes('commit') && c.includes('TASK-001: 方案頁'))).toBe(true)
  })

  test('Codex: past the limit crew ends the run, and the role’s turn ends as a failed run’s does', LONG, async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { uiux: { engine: 'codex' } } })
    Object.assign(w.codexCli, { version: '0.162.1', models: JSON.stringify({ models: [{ slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list' }] }) })
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await settle(w)
    // The world's codex writes a line and then neither writes nor ends.
    const execs = () => w.app.starts.filter(s => s.argv[0] === 'codex' && s.argv.includes('exec'))
    expect(execs()).toHaveLength(1)
    const before = w.toasts.length
    await w.clock.advance(RUN_QUIET_MS - 60_000)
    await settle(w)
    expect(w.toasts.slice(before).join('\n')).not.toMatch(/沒有任何輸出/)
    await w.clock.advance(RUN_QUIET_LOOK_MS + 60_000)
    await w.clock.advance(RUN_END_WAIT_MS)
    await frame($)
    await settle(w)
    const told = [...w.toasts.slice(before), await paneText($)].join('\n')
    expect(told).toMatch(/Codex 失敗：超過 30 分鐘沒有任何輸出，crew 結束了這一輪/)
  })

  test('Codex full-stack: a background program its ended run left in the worktree is ended too, and said of Codex as before', LONG, async ($, on) => {
    const w = world($, on)
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { fullstack: { engine: 'codex' } } })
    Object.assign(w.codexCli, { version: '0.162.1', models: JSON.stringify({ models: [{ slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list' }] }) })
    // The PRD's worktree as git makes one (its entry under the repo's .git/worktrees names it back), so crew can mark it before Codex writes there.
    w.git.common = `${ROOT}/.git`
    w.disk.set(`${ROOT}/.git/worktrees/x/gitdir`, `${ROOT}/.crew/work/prd/.git\n`)
    await planned($, w)
    const execs = w.app.starts.filter(s => s.argv.includes('exec') && s.argv.some(a => a.includes('codex')))
    expect(execs).toHaveLength(1)
    // A dev server it started and did not stop, out of its process group.
    w.cursorCli.left.dir = `${ROOT}/.crew/work/prd`
    w.cursorCli.left.pids = ['7002']
    const before = w.toasts.length
    await w.clock.advance(RUN_QUIET_MS + RUN_QUIET_LOOK_MS + 60_000)
    await w.clock.advance(RUN_END_WAIT_MS)
    await frame($)
    await settle(w)
    expect(w.cursorCli.left.killed).toEqual(['7002'])
    const told = w.toasts.slice(before).join('\n')
    expect(told).toMatch(/全端 在 Codex 上留下 1 個還在工作目錄裡跑的背景程式，crew 結束了它們/)
    expect(told).not.toMatch(/在 Cursor 上留下/)
  })
})
