import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { AGENT_SPECS } from './roles'
import { linkedNow } from './workhint'
import { approve, command, designed, done, PLAN, ROOT, SPLIT, tested, world, write } from './world'

/**
 * A session the desktop app opened in a git worktree of the project
 * (`.claude/worktrees/<name>`): its guard refuses Write and Edit on a file of
 * the repo's own checkout, crew's task worktrees with it. The full-stack is
 * told so with its worktree, before it tries; nobody else is.
 */

const HINT = /is in the base repo checkout/g
const LINKED = `${ROOT}/.claude/worktrees/x`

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

/** How often the line is in a text. */
const times = (text: string): number => text.match(HINT)?.length ?? 0

describe('a session opened in a git worktree of the project', () => {
  test('the full-stack is told, once in each piece of work, to write by Bash when Write or Edit is refused; the other roles are not', async ($, on) => {
    const w = world($, on)
    // The repo's own `.git` is a folder; the session's worktree has a `.git` file naming it.
    w.disk.set(`${ROOT}/.git/HEAD`, 'ref: refs/heads/main\n')
    w.disk.set(`${LINKED}/.git`, `gitdir: ${ROOT}/.git/worktrees/x\n`)
    await $.session.start({ cwd: LINKED, surface: 'desktop', isInteractive: true } as never)
    await planned($)
    const builder = w.spawned.filter(s => s.subagentType === 'crew:fullstack').at(-1)
    expect(builder?.prompt).toMatch(/請實作 TASK-001[\s\S]*工作目錄：\/repo\/\.crew\/work\/prd/)
    expect(times(builder?.prompt ?? '')).toBe(1)
    // What to do, and that it is allowed: not to try again, not to ask.
    expect(builder?.prompt).toMatch(/不要重試、也不要發問，改用 Bash[^。]*heredoc[^。]*sed[^。]*只限這個工作目錄[^。]*。這是使用者允許的做法。Bash 也被拒絕才回報/)
    // PM, QA, UI/UX and the tech lead got none of it.
    for (const s of w.spawned.filter(s => s.subagentType !== 'crew:fullstack')) expect(times(s.prompt)).toBe(0)
    // The work that comes after (a review asking for changes) carries it once too, and the tech lead's review does not.
    w.commit('TASK-001: 方案頁')
    await done($, 'a-fullstack-5')
    await approve($, 'TASK-001', 'a-techlead-4', 'changes', '少了取消後的提示')
    for (let i = 0; i < 5; i += 1) await tested()
    const later = [...w.sent.map(m => m.text), ...w.spawned.map(s => s.prompt)].filter(t => /少了取消後的提示/.test(t) && /工作目錄：/.test(t))
    expect(later.length).toBeGreaterThan(0)
    for (const t of later) expect(times(t)).toBe(1)
    for (const m of w.sent.filter(m => m.to.startsWith('a-techlead'))) expect(times(m.text)).toBe(0)
  })

  test('a session opened in the project’s own folder says nothing of it', async ($, on) => {
    const w = world($, on)
    w.disk.set(`${ROOT}/.git/HEAD`, 'ref: refs/heads/main\n')
    await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true } as never)
    await planned($)
    const builder = w.spawned.filter(s => s.subagentType === 'crew:fullstack').at(-1)
    expect(builder?.prompt).toMatch(/請實作 TASK-001[\s\S]*工作目錄：\/repo\/\.crew\/work\/prd/)
    for (const t of [...w.sent.map(m => m.text), ...w.spawned.map(s => s.prompt)]) expect(times(t)).toBe(0)
  })

  test('the same conversation stays one after a reload that finds its shell in the project’s own folder', async ($, on) => {
    const w = world($, on)
    w.disk.set(`${ROOT}/.git/HEAD`, 'ref: refs/heads/main\n')
    w.disk.set(`${LINKED}/.git`, `gitdir: ${ROOT}/.git/worktrees/x\n`)
    await $.session.start({ cwd: LINKED, surface: 'desktop', isInteractive: true } as never)
    // crew is loaded again in the same conversation; the shell went to the repo meanwhile. The guard is the session's still.
    await $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true } as never)
    await planned($)
    expect(times(w.spawned.filter(s => s.subagentType === 'crew:fullstack').at(-1)?.prompt ?? '')).toBe(1)
  })

  test('whether a session is one: its folder is not the project’s own, or the same conversation was one before', () => {
    const none = { session: '', linked: false }
    expect(linkedNow(none, 's1', '/repo/.claude/worktrees/x', '/repo')).toBe(true)
    expect(linkedNow(none, 's1', '/repo', '/repo')).toBe(false)
    // The same conversation, started again from the repo's own folder: still one.
    expect(linkedNow({ session: 's1', linked: true }, 's1', '/repo', '/repo')).toBe(true)
    // Another conversation, or one crew cannot tell apart, is judged by its own folder.
    expect(linkedNow({ session: 's1', linked: true }, 's2', '/repo', '/repo')).toBe(false)
    expect(linkedNow({ session: '', linked: true }, '', '/repo', '/repo')).toBe(false)
  })

  test('the tech lead’s card says writing by Bash there is allowed, so a review does not send it back', () => {
    expect(AGENT_SPECS.techlead.prompt).toMatch(/全端用 Bash 寫檔：[^\n]*只限它自己的工作目錄。這是使用者允許的做法：不要因為這樣寫檔就要它改/)
    for (const role of ['pm', 'qa', 'uiux'] as const) expect(AGENT_SPECS[role].prompt).not.toMatch(/全端用 Bash 寫檔/)
  })
})
