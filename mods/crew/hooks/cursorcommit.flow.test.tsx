import { describe, expect, test } from 'claude-code/testing'

import { answers, frame, fullstackOnClaude, planned, settle, signedIn } from './cursorworld'
import { command, ROOT, world } from './world'

type Question = { id: string; status: string; question: string; options?: string[] }
const questions = (w: ReturnType<typeof world>): Question[] => (w.store.get(`state:${ROOT}`) as { questions?: Question[] } | undefined)?.questions ?? []

/**
 * A run on Cursor that answers and gives no commit message (it says itself it
 * is not done): crew commits nothing, and the task goes on with a builder on
 * Claude, the routing table's next step. That builder is new to the task and
 * commits itself: it is told what Cursor left and where to look, not to fill
 * the commit field of a reply crew commits for.
 */

describe('a run on Cursor that gives no commit', () => {
  test('the builder on Claude that takes the task on is told it was on Cursor and to commit itself, with no word of a commit field or of Codex', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = (_argv, cwd) => {
      if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
      return { lines: answers({ report: '方案頁做到一半，測試還沒過', commit: '' }) }
    }
    await planned($, w)
    await frame($)
    await settle(w)
    // One run on Cursor, and crew committed nothing for it.
    expect(w.cursorCli.runs).toHaveLength(1)
    expect(w.git.commands.some(c => c.includes('commit') && c.includes('TASK-001'))).toBe(false)
    const claude = fullstackOnClaude(w)
    expect(claude).toHaveLength(1)
    const prompt = claude[0]?.prompt ?? ''
    // What it is to do now. (Above it, the report of the run before still says how that run's reply was, as the tech lead reads it: of the round on Cursor, not of this builder.)
    const work = prompt.split('## 這次的工作')[1] ?? ''
    expect(prompt.split('## 這次的工作')[0]).toContain('（全端在 Cursor 上的這一輪 commit 欄位是空的，crew 當成還沒做完，沒有替它 commit，修改留在工作目錄）')
    expect(prompt).not.toContain('全端這一輪的 commit 欄位')
    expect(work).toMatch(/請實作 TASK-001 /)
    expect(work).toMatch(/TASK-001 上一輪在 Cursor 上做，沒有交出 commit/)
    expect(work).toMatch(/git status[\s\S]*git diff/)
    expect(work).toMatch(/自己用 git commit/)
    expect(work).not.toContain('commit 欄位')
    expect(prompt).not.toContain('Codex')
  })
})

describe('a run on Cursor whose commit crew could not make, for what only the person can fix', () => {
  test('the question has two answers to pick, each said; the second too goes on with the builder on Claude', async ($, on) => {
    const w = world($, on)
    signedIn(w)
    w.cursorCli.answer = (argv, cwd) => {
      const task = /請實作 (TASK-\d+)/.exec(argv.at(-1) ?? '')?.[1] ?? ''
      if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
      // git cannot read crew's worktree once Cursor is done: crew's commit for it fails for what only the person can fix.
      w.git.unreadable = 'fatal: index file corrupt'
      return { lines: answers({ report: `${task} 做好了`, commit: `${task}: 做好了` }) }
    }
    await planned($, w)
    await frame($)
    await settle(w)
    // TASK-001 waits for the answer alone: TASK-002 went to Cursor meanwhile, and waits on the same question of its own.
    expect(w.cursorCli.runs.map(r => /請實作 (TASK-\d+)/.exec(r.argv.at(-1) ?? '')?.[1])).toEqual(['TASK-001', 'TASK-002'])
    const q = questions(w).find(x => x.status === 'open' && /^TASK-001 .*crew 替全端 commit 沒有成功/.test(x.question))
    // Both answers kept as the person's to pick: a question with one is shown with none.
    expect(q?.options).toEqual(['修好了，請 Claude 上的全端接著做', '還沒修好，先請 Claude 上的全端接著做'])
    expect(q?.question).toMatch(/全端這次在 Cursor 上做/)
    expect(q?.question).toMatch(/- 選「修好了，請 Claude 上的全端接著做」：TASK-001 接著由 Claude 上的全端做[\s\S]*- 選「還沒修好，先請 Claude 上的全端接著做」：TASK-001 一樣接著由 Claude 上的全端做/)
    expect(fullstackOnClaude(w)).toHaveLength(0)
    w.git.unreadable = ''
    await $.command.run(command(`answer ${q?.id ?? ''} 還沒修好，先請 Claude 上的全端接著做`))
    await frame($)
    await settle(w)
    const claude = fullstackOnClaude(w)
    expect(claude).toHaveLength(1)
    expect(claude[0]?.prompt).toMatch(/請實作 TASK-001 /)
    expect(claude[0]?.prompt).toContain('還沒修好，先請 Claude 上的全端接著做')
    expect(w.cursorCli.runs).toHaveLength(2)
  })
})
