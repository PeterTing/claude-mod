/**
 * What a full-stack is told with its worktree when the session was opened in
 * a git worktree of the project.
 *
 * The desktop app opens each session in a worktree of its own
 * (`.claude/worktrees/<name>`), and its guard refuses Write and Edit on a file
 * of the repo's own checkout: crew's task worktrees under `.crew/work` are
 * there. A full-stack on Claude was refused in the middle of a task, tried
 * again, or asked (in one project 26 times, 12 of them on 2026-11-26; in
 * another 21: Q-94 to Q-98 were one question five times, each task trying again with
 * 93K–122K of context). The person's answer was the same each time: write by
 * a shell command, in the task's own worktree alone. So the work says it
 * before the first refusal.
 *
 * Whether the session is one is seen when it starts, where crew finds the
 * project the session's folder belongs to, and kept for the conversation: a
 * reload may find its shell in the repo's own folder, and the guard is the
 * session's still. Only the full-stack's work carries the line; the tech
 * lead reviews and writes no file, and its card says the way is allowed.
 */

import { atom, read, update } from 'claude-code'

import { projectOf, sessionOf } from './register'

/** The conversation last started, and whether its folder was a worktree of the project. */
const opened = atom({ plugin: 'crew', key: 'openedIn' } as const, { session: '', linked: false })

/** What the desktop app's guard says when it refuses: the full-stack knows the refusal by it. */
export const GUARD_SAYS = 'is in the base repo checkout'

/** The line itself. */
export const WORK_HINT = `這個對話開在專案的 git worktree 裡：Write／Edit 改這個工作目錄的檔案如果被拒絕（訊息有「${GUARD_SAYS}」），不要重試、也不要發問，改用 Bash 寫（heredoc，例如 <<'EOF'，或 sed），只限這個工作目錄裡的檔案。這是使用者允許的做法。Bash 也被拒絕才回報。`

/**
 * Whether a session is one opened in a worktree of the project: its folder
 * is not the project's own (`cwd` against `project`, what projectOf made of
 * it), or the same conversation was seen to be one before. Pure.
 */
export const linkedNow = (was: { session: string; linked: boolean }, conversation: string, cwd: string, project: string): boolean => project !== cwd || (conversation !== '' && was.session === conversation && was.linked)

/** The project a session's folder belongs to, as projectOf says; and whether the session is in a worktree of it is kept. */
export async function sessionRoot($: any, cwd: string): Promise<string> {
  const project: string = await projectOf($, cwd)
  const conversation: string = await sessionOf($)
  await update($, opened, was => ({ session: conversation, linked: linkedNow(was, conversation, cwd, project) }))
  return project
}

/** The line for a full-stack's work, after its worktree: '' unless the session is in a worktree of the project. */
export async function workHint($: any): Promise<string> {
  return (await read($, opened)).linked ? WORK_HINT : ''
}
