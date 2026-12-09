import { describe, expect, test } from 'claude-code/testing'

import { answers, fullstackOnClaude, planned, settle, signedIn } from './cursorworld'
import { command, done, ROOT, SPLIT, start, world, write } from './world'

/**
 * What a role on Cursor or Codex reads in place of crew's tools: the board
 * and the test cases, written under .crew/codex before each run, and the
 * threads where crew keeps them (.crew/threads, a file an item). crew wrote
 * the threads of every PRD into one file before each run: past the 4 MiB the
 * host writes, the write failed and every task went to Claude instead.
 */

const CODEX_DIR = `${ROOT}/.crew/codex`

describe('what a role on Cursor reads', () => {
  test('the threads are read where crew keeps them: crew writes no copy of them, so one too large to write stops no run', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    // What the host does with a file past 4 MiB: the write fails.
    w.broken.writes = `${CODEX_DIR}/threads.md`
    w.cursorCli.answer = (_argv, cwd) => {
      if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
      return { lines: answers({ report: '方案頁做好了', commit: 'TASK-001: 方案頁' }) }
    }
    await planned($, w)
    // The run started on Cursor, and nothing went to Claude.
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toEqual([])
    expect(w.toasts.join('\n')).not.toMatch(/改用 Claude/)
    expect(w.disk.has(`${CODEX_DIR}/threads.md`)).toBe(false)
    // The card names the folder, and how a thread's file is named and read.
    const card = w.cursorCli.runs[0]?.argv.at(-1) ?? ''
    expect(card).toContain(`討論串在 ${ROOT}/.crew/threads 資料夾`)
    expect(card).toContain(`${ROOT}/.crew/threads/AC-003.jsonl`)
    expect(card).not.toContain('threads.md')
    // The board and the test cases are still written for it.
    expect(w.disk.has(`${CODEX_DIR}/board.md`)).toBe(true)
    expect(w.disk.has(`${CODEX_DIR}/cases.md`)).toBe(true)
    expect(card).not.toMatch(/沒有寫出來/)
  })

  test('a board file crew cannot write (a full disk) stops no run: the card says which file is missing', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.broken.writes = `${CODEX_DIR}/board.md`
    w.cursorCli.answer = (_argv, cwd) => {
      if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
      return { lines: answers({ report: '方案頁做好了', commit: 'TASK-001: 方案頁' }) }
    }
    await planned($, w)
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(fullstackOnClaude(w)).toEqual([])
    const card = w.cursorCli.runs[0]?.argv.at(-1) ?? ''
    expect(card).toMatch(/crew 這一輪沒有寫出來的檔案：board\.md/)
    expect(card).not.toMatch(/沒有寫出來的檔案：[^\n]*cases\.md/)
    expect(w.disk.has(`${CODEX_DIR}/cases.md`)).toBe(true)
  })

  test('a run that goes on with the same session reads the board as it is now: crew writes the files again before it', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.store.set(`settings:${ROOT}`, { agents: 1, engines: { qa: { engine: 'cursor' } } })
    const add = (criteria: string[], title: string) => ({ tool: 'board_write', input: JSON.stringify({ ops: [{ op: 'add_test_case', criteria, title, steps: ['s'], expected: 'e' }] }) })
    // What the files said as each run began.
    const seen: { board: string; cases: string }[] = []
    w.cursorCli.answer = () => {
      seen.push({ board: w.disk.get(`${CODEX_DIR}/board.md`) ?? '', cases: w.disk.get(`${CODEX_DIR}/cases.md`) ?? '' })
      // The first run's second action names a criterion the board does not have: crew refuses it and asks again on the same session.
      return seen.length === 1 ? { lines: answers({ report: '寫了兩個 test case', actions: [add(['AC-001'], '選月繳'), add(['AC-999'], '沒有這條')] }) } : { lines: answers({ report: '補上了', actions: [add(['AC-002'], '取消後仍可用')] }) }
    }
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await settle(w)
    expect(w.cursorCli.runs).toHaveLength(2)
    expect(w.cursorCli.runs[1]?.argv).toEqual(expect.arrayContaining(['--resume', 'sess-1']))
    // The first run saw no test case; the second sees the one crew applied for it meanwhile.
    expect(seen[0]?.cases).not.toMatch(/選月繳/)
    expect(seen[1]?.cases).toMatch(/TC-001 選月繳/)
    expect(seen[1]?.board).toMatch(/TC-001/)
  })
})
