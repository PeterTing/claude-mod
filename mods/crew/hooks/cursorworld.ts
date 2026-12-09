import type { Engine } from 'claude-code/testing'

import { CODEX_MODULE } from './codexswitch'
import { command, designed, done, paneUi, PLAN, ROOT, SPLIT, start, world, write } from './world'

/**
 * What the tests of Cursor share: crew's Cursor signed in on this machine,
 * as crew ships (the Codex module off, Cursor on), cursor-agent's stream-json
 * lines, and a PRD planned up to the full-stack's first task. Not a test file
 * itself, so the kit does not run it; new tests of Cursor import from here
 * instead of adding to cursor.flow.test.tsx.
 */

/** The home directory crew sees in these tests. */
export const HOME = '/h'
/** crew's own home for Cursor under HOME, where cursor-agent runs signed in. */
export const CURSOR_HOME_AT = `${HOME}/.claude/crew-engines/cursor/home`
/** crew's Cursor settings, in crew's home for Cursor. */
export const SETTINGS = `${CURSOR_HOME_AT}/.cursor/cli-config.json`
/** The cursor-agent version the fake answers with. */
export const VERSION = '2026.12.02-5c6ebdc'

/** Where crew makes the PRD's worktrees. */
export const WORK = `${ROOT}/.crew/work`

/**
 * crew's Cursor on this machine, signed in; the PRD's worktree, once crew
 * makes it, as git does (its `.git` names an entry under the repo's
 * .git/worktrees, here world's `x`, which names it back), so crew can mark it
 * before the full-stack writes there.
 */
export const signedIn = (w: ReturnType<typeof world>) => {
  w.env.set('HOME', HOME)
  // As crew ships: the Codex module off (no record of the switch), Cursor on.
  w.store.delete(CODEX_MODULE)
  // Where Cursor's installer puts cursor-agent.
  w.disk.set(`${HOME}/.local/bin/cursor-agent`, '')
  w.cursorCli.version = VERSION
  w.git.common = `${ROOT}/.git`
  w.disk.set(`${ROOT}/.git/worktrees/x/gitdir`, `${WORK}/prd/.git\n`)
}

/** cursor-agent's stream-json, as 2026.12.02 writes it. */
export const ev = (e: Record<string, unknown>): string => JSON.stringify({ session_id: 'sess-1', ...e })
/** A line of cursor-agent's stream-json where the model says `text`. */
export const said = (text: string): string => ev({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })
/** A line of cursor-agent's stream-json where the model starts a tool call of `kind` with `args`. */
export const call = (kind: string, args: Record<string, unknown>): string => ev({ type: 'tool_call', subtype: 'started', call_id: 'c1', tool_call: { [kind]: { args }, toolCallId: 'c1' } })
/** cursor-agent's last line of a run that went through, its answer `result`. */
export const ended = (result: string): string => ev({ type: 'result', subtype: 'success', is_error: false, result, usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 4000, cacheWriteTokens: 0 } })
/** cursor-agent's first line of a run: signed in, on Composer 2.5. */
export const INIT = ev({ type: 'system', subtype: 'init', apiKeySource: 'login', model: 'Composer 2.5', permissionMode: 'default' })

/** A run that answers crew's JSON. */
export const answers = (out: { report: string; actions?: { tool: string; input: string }[]; commit?: string }): string[] => [INIT, said(`做完了：\n\`\`\`json\n${JSON.stringify({ actions: [], ...out })}\n\`\`\``), ended('做完了')]

/** Lets the work crew started go to its end. */
export const settle = async (w: ReturnType<typeof world>) => {
  for (let i = 0; i < 10; i += 1) await w.clock.advance(1_000)
}

/** A frame of the engine's: a press in the pane. A Claude role started outside one waits for it. */
export const frame = async ($: Engine) => {
  const ui = await paneUi($)
  await ui.press({ key: 'tab-threads' })
  await ui.unmount()
}

/** A PRD split, tested, designed and planned: the full-stack's first task, TASK-001, is next. */
export const planned = async ($: Engine, w: ReturnType<typeof world>, plan: unknown[] = PLAN) => {
  await start($)
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', plan)
  await done($, 'a-techlead-4')
  await settle(w)
}

/** The full-stacks crew started on Claude, in the order it started them. */
export const fullstackOnClaude = (w: ReturnType<typeof world>) => w.spawned.filter(s => s.subagentType === 'crew:fullstack')
