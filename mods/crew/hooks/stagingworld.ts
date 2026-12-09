import { expect, test as kitTest } from 'claude-code/testing'
import type { Engine, TestRest } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { APP_CMD, APP_URL, approve, checked, command, designed, done, paneText, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * What the tests of each feature accepted on staging share (staging.flow,
 * staginglost.flow and stagingread.flow): the fake repo with a staging branch,
 * the person's presses on crew's web page and the clock moving on with the
 * page open, in the background or closed. Not a test file itself, so the kit
 * does not run it; each test file that imports it gets its own copy, counters
 * and all.
 */

/**
 * Every test of staging runs crew's whole flow up to a push, the page open,
 * many heartbeats long: the kit's 5 s ends them on a busy machine before any
 * check fails, hiding a real failure among the timeouts. A test given its own
 * options keeps them, its own time over this one.
 */
export const test = (name: string, ...rest: TestRest) =>
  rest.length === 1 ? kitTest(name, { timeoutMs: 60_000 }, rest[0]) : kitTest(name, { timeoutMs: 60_000, ...rest[0] }, rest[1])

export type W = ReturnType<typeof world>

export const ONE_EACH = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
]

export const planned = async ($: Engine, plan: readonly unknown[] = ONE_EACH) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [
    { op: 'add_test_case', criteria: ['AC-001'], title: '選方案', steps: ['s'], expected: 'e' },
    { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
  ])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', [...plan])
  await done($, 'a-techlead-4')
}

export const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

/** A merge's end all the way through, on crew's web page (whose pane has no tabs). */
export const drain = async ($: Engine) => {
  await settle()
  await paneText($, undefined)
  await settle()
}

/** The builder crew started on a task: agents are named in the order they were started. */
export const builderOf = (w: W, task: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(`請實作 ${task}`))
  return i === -1 ? (w.sent.filter(x => x.text.includes(`請實作 ${task}`)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

export type Stage = {
  env: string
  why?: string
  remote?: string
  branch?: string
  url?: string
  state?: string
  merge?: string
  files?: string[]
  cmds?: string[]
  deploy?: { state: string; names?: string[]; url?: string; why?: string }
  base?: string[]
  behind?: true
  baseHad?: string[]
  found?: Record<string, unknown>
  looking?: true
  failed?: true
  paused?: true
  gaveUp?: number
}

/** A feature's card on crew's decide page, as last written. */
export const cardOf = (w: W, feature: string) => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: { feature: string; open?: unknown; stage?: Stage }[] }
  return data.accept?.find(a => a.feature === feature)
}
export const stageOf = (w: W, feature: string): Stage | undefined => cardOf(w, feature)?.stage

/** Lets crew go on, a second of the clock at a time, until `cond` (or the most it waits). */
export const until = async (w: W, cond: () => boolean, most = 90) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

let sent = 0
/** The person presses on crew's web page, on this computer or from another device on the tailnet. */
export const press = async (w: W, text: string, via: 'local' | 'tailnet' = 'local') => {
  sent += 1
  const id = `s-${sent}`
  const client = via === 'local' ? 'c-local-0001' : 'c-phone-0001'
  w.web.say({ t: 'hello', client, tab: 'decide', via })
  w.web.say({ t: 'decide', client, id, text, via })
  await until(w, () => w.web.answers().some(a => a.id === id), 30)
  return w.web.answers().find(a => a.id === id)
}

/**
 * crew's clock moves on by `ms`, a heartbeat at a time, the page left open: its
 * server says hello at each (its wait for the next line, as any hook's, has ten seconds).
 */
export const passing = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += HEARTBEAT_MS) {
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
  }
}

/**
 * crew's clock moves on by `ms`, a heartbeat at a time, with no page of crew's
 * open: its server says the tab is gone at each (its wait for the next line,
 * as any hook's, has ten seconds).
 */
export const quiet = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += HEARTBEAT_MS) {
    w.web.say({ t: 'bye', client: 'c-local-0001' })
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
  }
}

/** A page of crew's open again: its server says hello, taken in before the clock moves on. */
export const opened = async (w: W) => {
  w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
  await settle()
}

/** Every page of crew's closed, here and on the tailnet: its server says goodbye for each. */
export const closed = async (w: W) => {
  for (const client of ['c-local-0001', 'c-phone-0001']) w.web.say({ t: 'bye', client })
  await settle()
}

/**
 * crew's clock moves on by `ms`, a heartbeat at a time, the page's tab in the
 * background: its server says so at each (its wait for the next line, as any
 * hook's, has ten seconds).
 */
export const inBackground = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += HEARTBEAT_MS) {
    w.web.say({ t: 'vis', client: 'c-local-0001', visible: false })
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
  }
}

/** crew's reads of the staging branch from the remote: each fetch into its tracking ref. */
export const READ_SPEC = '+refs/heads/staging:refs/remotes/origin/staging'
export const readsOf = (w: W) => w.git.fetches.filter(f => f.argv.at(-1) === READ_SPEC)
export const removedOf = (w: W): number | undefined => (staged(w)['PRD-001'] as { removed?: number } | undefined)?.removed

export const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `c-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>
export const typed = async ($: Engine, args: string, kind = 'composer'): Promise<string> => ((await $.command.run({ ...command(args), origin: { kind } } as never)) as { text: string }).text

export const STAGING = 'https://staging.shop.example'
export const INIT = 'c0ffee'.padEnd(40, '0')
/** What git says of a push staging moved on from meanwhile (as the fake keeps turning it down). */
export const RACED = "To github.com:acme/shop.git\n ! [rejected]        staging -> staging (fetch first)\nerror: failed to push some refs to 'github.com:acme/shop.git'"

/** The person's repo: a remote on GitHub with a staging branch, a workflow that deploys on a push to it, and a README naming where it is seen. */
export const lay = (w: W) => {
  const base = w.git.branches.get('HEAD') ?? []
  w.git.config.set('remote.origin.url', 'git@github.com:acme/shop.git')
  w.git.remote.set('staging', [...base])
  w.git.branches.set('refs/remotes/origin/staging', [...base])
  w.git.listed = ['.github/workflows/deploy.yml', 'README.md']
  w.git.blobs.set('.github/workflows/deploy.yml', 'name: deploy\non:\n  push:\n    branches: [staging]\n')
  w.git.blobs.set('README.md', `# Shop\n\nStaging: ${STAGING}/login\n`)
}

/** The branch crew made for a task, once it started its builder there. */
export const taskBranch = (w: W, task: string): string | undefined =>
  (w.store.get(`work:${ROOT}:docs/PRD.md`) as { tasks?: Record<string, { branch: string }> } | undefined)?.tasks?.[task]?.branch

let turns = 0
/** The brain's turn ends: the engine's next frame, where crew starts the builder a merge let start. */
export const frame = async ($: Engine) => {
  turns += 1
  await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-staging-${turns}`, reason: 'answer' } as never)
  await settle()
}

/** The tasks built (each on the branch crew made for it, merged into its feature's), then QA checks what they finish: the features wait for the person on crew's web page. */
export const handed = async ($: Engine, w: W, o: { tasks?: readonly string[]; plan?: readonly unknown[] } = {}) => {
  await start($)
  await $.command.run(command(`start-command ${APP_CMD}`))
  await $.command.run(command(`app-url ${APP_URL}`))
  await planned($, o.plan)
  for (const task of o.tasks ?? ['TASK-001']) {
    for (let n = 0; n < 10 && (taskBranch(w, task) === undefined || builderOf(w, task) === ''); n++) await frame($)
    w.commit(`${task}: 做好了`, taskBranch(w, task) ?? '')
    await done($, builderOf(w, task))
    await approve($, task)
    await drain($)
  }
  await checked($)
  await until(w, () => stageOf(w, 'PRD-001') !== undefined, 30)
  expect(stageOf(w, 'PRD-001')).toBeDefined()
}

export const kept = (w: W) => w.store.get(`staging:${ROOT}`) as Record<string, unknown> | undefined
export const staged = (w: W) => (w.store.get(`staged:${ROOT}:docs/PRD.md`) ?? {}) as Record<string, { state: string; merge?: string; sha: string }>
export const memoryHas = (w: W, text: string) => [...w.disk.values()].some(v => v.includes(text))
