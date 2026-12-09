import { AGY_HOME_REL, AGY_GUARD_REL } from './agy'
import { AGY_HOME_CONFIG, AGY_MODELS_OUT, AGY_USAGE_OUT } from './agysamples'
import { HOME, signedIn } from './cursorworld'
import { ROOT, world, type AgyStep } from './world'

/**
 * What the tests of Antigravity (agy) share: crew's agy signed in on this
 * machine beside crew's Cursor (as crew ships: Codex off, Cursor on), the
 * roles the person set to 先用 Antigravity, and agy's stream-json lines as
 * its 1.5.23 writes them. Not a test file itself: new tests of agy import
 * from here. No path in here is anyone's own.
 */

type W = ReturnType<typeof world>

/** Where the agy command is found: on PATH, in the person's own bin. */
export const AGY_BIN = `${HOME}/.local/bin/agy`
/** crew's own home for agy, where it runs signed in. */
export const AGY_HOME_AT = `${HOME}/${AGY_HOME_REL}`
/** crew's guard, beside that home, and the hooks.json in crew's home that runs it. */
export const GUARD_AT = `${HOME}/${AGY_GUARD_REL}`
export const HOOKS_AT = `${AGY_HOME_AT}/.gemini/config/hooks.json`
/** The host's PATH and TMPDIR in these tests. */
export const PATH = `${HOME}/.local/bin:/usr/bin:/bin`
export const TMPDIR = '/tmp/crew-test'

/**
 * crew's agy on this machine, signed in, its usage not used up, crew's home
 * for it as agy left it (its own swarm plugin), python3 where the system
 * keeps it; `engines`, the roles' settings (the full-stack on 先用
 * Antigravity unless a test says otherwise).
 */
export const signedInAgy = (w: W, engines: Record<string, unknown> = { fullstack: { engine: 'agy' } }) => {
  signedIn(w)
  w.env.set('PATH', PATH)
  w.env.set('TMPDIR', TMPDIR)
  w.disk.set(AGY_BIN, '')
  w.disk.set('/usr/bin/python3', '')
  w.agyCli.models = AGY_MODELS_OUT
  w.agyCli.usage = AGY_USAGE_OUT
  w.disk.set(`${AGY_HOME_AT}/.gemini/config/config.json`, AGY_HOME_CONFIG)
  w.store.set(`settings:${ROOT}`, { agents: 1, engines })
}

/** The conversation agy's lines name. */
export const CONVERSATION = 'conv-1'

const step = (s: Record<string, unknown>): string => JSON.stringify({ event: 'step_update', step_update: { conversation_id: CONVERSATION, ...s } })

/** agy's first line of a run. */
export const AGY_INIT = JSON.stringify({ event: 'init', conversation_id: CONVERSATION, init: { model: 'gemini', cwd: '/w', tools: [], permission_mode: 'accept-edits' } })
/** A line where the model says `text`. */
export const agySays = (text: string, index = 1): string => step({ step_index: index, state: 'ACTIVE', step_type: 'agent_response', text_delta: text })
/** A tool step ending (`DONE`), or starting (`ACTIVE`). */
export const agyTool = (name: string, state: 'ACTIVE' | 'DONE' = 'DONE', index = 2): string => step({ step_index: index, state, step_type: 'tool', tool_name: name, tool_info: { name, parameters: {} } })
/** agy's last line: the run's result, its answer `response`. */
export const agyResult = (response: string, more: Record<string, unknown> = {}): string =>
  JSON.stringify({ event: 'result', result: { conversation_id: CONVERSATION, status: 'SUCCESS', response, usage: { input_tokens: 1000, output_tokens: 400, thinking_tokens: 100, cache_read_tokens: 3000, total_tokens: 1400 }, ...more } })
/** A run that answers crew's JSON. */
export const agyAnswers = (out: { report: string; actions?: { tool: string; input: string }[]; commit?: string }): string[] => [AGY_INIT, agySays('做完了'), agyResult(`做完了：\n\`\`\`json\n${JSON.stringify({ actions: [], ...out })}\n\`\`\``)]

/** A run that answers by its task: the full-stack's work committed with the task's number. */
export const builds = (w: W) => (argv: readonly string[], cwd: string | undefined) => {
  const task = /請實作 (TASK-\d+)/.exec(argv[2] ?? '')?.[1] ?? 'TASK-001'
  if (cwd !== undefined) w.git.dirtyIn.set(cwd, ' M src/plan.ts')
  return { lines: agyAnswers({ report: `${task} 做好了`, commit: `${task}: 做好了` }) }
}

/** The `--settings` a run had, read back. */
export const settingsOf = (argv: readonly string[] | undefined): unknown => JSON.parse(argv?.[(argv?.indexOf('--settings') ?? -2) + 1] ?? 'null')

/** agy's stderr line once its model is done and only `n` background commands are left, cut in two as a pipe may hand it over. */
export const idleSaid = (n = 1, left = '3h59m50s'): string[] => [`root agent idle; waiting up to ${left} `, `for ${n} background task(s)\n`]

/** The pid the test world's agy has, as crew's group script says it. */
export const AGY_PID = '4100'

/**
 * agy's processes in the evaluation's run: the command its model left
 * waiting on input (a child of agy leading a group of its own), with a
 * helper of agy's own in agy's group and another process in some other
 * group, neither of them crew's to end.
 */
export const AGY_KIDS = [
  { pid: '4150', pgid: AGY_PID },
  { pid: '4151', pgid: '4151' },
  { pid: '4152', pgid: '777' },
]

/** The model said it was done and ran a command that never ends: no more on stdout till that command ends, then agy's answer. */
export const stuckThenAnswers = (out: { report: string; actions?: { tool: string; input: string }[]; commit?: string }): { steps: AgyStep[] } => ({
  steps: [{ out: [AGY_INIT, agyTool('run_command', 'ACTIVE', 2)] }, { err: idleSaid() }, { untilKilled: true }, { out: [agyTool('run_command', 'DONE', 2), ...agyAnswers(out).slice(1)] }],
})
