import { describe, expect, test as kitTest } from 'claude-code/testing'
import type { Engine, TestRest } from 'claude-code/testing'
import type { On } from 'claude-code'

import { UNRUN_FIX } from './flow'
import { HEARTBEAT_MS } from './live'
import { agentOf, APP_CMD, APP_URL, approve, build, checked, command, designed, done, paneText, PLAN, ROOT, SPLIT, start, termChecked, tested, world, write } from './world'

/**
 * Each feature the person passed goes live on their own press: crew brings
 * its branch up to the mainline (a merge, nothing rewritten), runs its tests
 * there, pushes it and opens its pull request; on the press and its confirm
 * crew merges that pull request with gh, pinned to the version shown, and
 * watches the project's own CI deploy it. GitHub's refusal is never gone
 * around; a rollback goes only on the person's press; a feature waits for
 * the ones the PM says go first; one only production has goes live before
 * the person accepts it there.
 */

/**
 * Every test here runs crew's whole flow up to a ship, the page open, many
 * heartbeats long: the kit's 5 s ends them on a busy machine before any check
 * fails, hiding a real failure among the timeouts. A test given its own
 * options keeps them, its own time over this one.
 */
const test = (name: string, ...rest: TestRest) =>
  rest.length === 1 ? kitTest(name, { timeoutMs: 60_000 }, rest[0]) : kitTest(name, { timeoutMs: 60_000, ...rest[0] }, rest[1])

type W = ReturnType<typeof world>

const ONE_EACH = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
]

/** The PM splits the PRD (with how features go live, `pm`), QA writes the cases, the designs pass, the tech lead plans. */
const planned = async ($: Engine, pm: readonly unknown[] = [], plan: readonly unknown[] = ONE_EACH) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', [...SPLIT, ...pm])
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

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

/** A merge's end all the way through, on crew's web page (whose pane has no tabs). */
const drain = async ($: Engine) => {
  await settle()
  await paneText($, undefined)
  await settle()
}

/** The builder crew started on a task: agents are named in the order they were started. */
const builderOf = (w: W, task: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(`請實作 ${task}`))
  return i === -1 ? (w.sent.filter(x => x.text.includes(`請實作 ${task}`)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

type Deploy = { state: string; names?: string[]; url?: string; why?: string }
type Ship = {
  state: string
  why?: string
  note?: string
  pr?: number
  url?: string
  link?: string
  cmds?: string[]
  files?: string[]
  base?: string[]
  launch?: string[]
  merged?: string
  waits?: string[]
  prod?: string
  prodWait?: true
  again?: true
  main?: string
  local?: true
  deploy?: Deploy
  back?: { state: string; why?: string; pr?: number; url?: string; link?: string; cmds?: string[]; files?: string[]; deploy?: Deploy }
  canBack?: true
  canFix?: true
  canAgain?: true
  crew?: true
  paused?: true
  code: string
}
type Card = { feature: string; code: string; state: string; stage?: { env: string; why?: string; state?: string }; ship?: Ship }

/** A feature's card on crew's decide page, as last written. */
const cardOf = (w: W, feature: string): Card | undefined => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: Card[] }
  return data.accept?.find(a => a.feature === feature)
}
const shipOf = (w: W, feature: string): Ship | undefined => cardOf(w, feature)?.ship
const stageOf = (w: W, feature: string) => cardOf(w, feature)?.stage

/** Lets crew go on, a second of the clock at a time, until `cond` (or the most it waits). */
const until = async (w: W, cond: () => boolean, most = 90) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

let sent = 0
/** The person presses on crew's web page, on this computer or from another device on the tailnet. */
const press = async (w: W, text: string, via: 'local' | 'tailnet' = 'local') => {
  sent += 1
  const id = `p-${sent}`
  const client = via === 'local' ? 'c-local-0001' : 'c-phone-0001'
  w.web.say({ t: 'hello', client, tab: 'decide', via })
  w.web.say({ t: 'decide', client, id, text, via })
  await until(w, () => w.web.answers().some(a => a.id === id), 30)
  return w.web.answers().find(a => a.id === id)
}

/** crew's clock moves on by `ms`, a heartbeat at a time, the page left open. */
const passing = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += HEARTBEAT_MS) {
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
  }
}

/** Waits for `cond` with the page open, heartbeats and all (the deploy is looked at on crew's own timer too). */
const awaitShip = async (w: W, cond: () => boolean, most = 40) => {
  for (let n = 0; n < most && !cond(); n++) {
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
    await w.clock.advance(15_000)
    await settle()
  }
}

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `c-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

const STAGING = 'https://staging.shop.example'
const INIT = 'c0ffee'.padEnd(40, '0')

/** The person's repo on GitHub: its mainline `main`, fetched once. */
const lay = (w: W, staging = false) => {
  const base = w.git.branches.get('HEAD') ?? []
  w.git.config.set('remote.origin.url', 'git@github.com:acme/shop.git')
  w.git.remote.set('main', [...base])
  w.git.branches.set('refs/remotes/origin/main', [...base])
  if (!staging) return
  w.git.remote.set('staging', [...base])
  w.git.branches.set('refs/remotes/origin/staging', [...base])
  w.git.listed = ['.github/workflows/deploy.yml', 'README.md']
  w.git.blobs.set('.github/workflows/deploy.yml', 'name: deploy\non:\n  push:\n    branches: [staging]\n')
  w.git.blobs.set('README.md', `# Shop\n\nStaging: ${STAGING}/login\n`)
}

type Pr = { number: number; from: string; base: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; head?: string; merge?: string; title?: string; body?: string }

let made = 0
/** A commit GitHub makes (a pull request's merge, or one someone else pushed): its own id. */
const ghSha = (): string => {
  made += 1
  return `be${made.toString(16).padStart(5, '0')}`
}

/**
 * GitHub, as gh tells crew of it: pull requests opened from a branch pushed
 * there, their head the branch's tip till merged, merged with a merge commit
 * on the mainline; the repo's merge settings; the CI runs on each commit.
 * `refuse`, what GitHub says when it refuses a merge (a rule of the repo's).
 * `edits`, each gh pr edit crew ran (`editFails`, what gh says when it does
 * not take one); `viewFails`, what gh says when it cannot show a pull request.
 */
const github = (w: W) => {
  const hub = { prs: [] as Pr[], runs: new Map<string, unknown[]>(), refuse: '', merges: [] as string[][], next: 12, byHand: (n: number) => n, edits: [] as string[][], editFails: '', viewFails: '' }
  const headOf = (p: Pr): string | undefined => (p.state === 'OPEN' ? w.git.remote.get(p.from)?.[0]?.sha : p.head)
  const mergeIt = (p: Pr): void => {
    const main = w.git.remote.get(p.base) ?? []
    const head = headOf(p) ?? ''
    const theirs = (w.git.remote.get(p.from) ?? []).filter(c => !main.some(m => m.sha === c.sha))
    const sha = ghSha()
    w.git.remote.set(p.base, [{ sha, subject: `Merge pull request #${p.number} from acme/${p.from}`, parents: [main[0]?.sha ?? '', head] }, ...theirs, ...main])
    p.head = head
    p.state = 'MERGED'
    p.merge = sha
  }
  hub.byHand = (n: number) => {
    const p = hub.prs.find(x => x.number === n)
    if (p !== undefined) mergeIt(p)
    return n
  }
  w.gh.answer = argv => {
    const [, a, b] = argv
    const arg = (name: string) => argv[argv.indexOf(name) + 1] ?? ''
    const url = (n: number) => `https://github.com/acme/shop/pull/${n}`
    if (a === 'pr' && b === 'list') return { stdout: JSON.stringify(hub.prs.filter(p => p.state === 'OPEN' && p.from === arg('--head') && p.base === arg('--base')).map(p => ({ number: p.number, url: url(p.number), ...(p.body === undefined ? {} : { body: p.body }) }))) }
    if (a === 'pr' && b === 'create') {
      const from = arg('--head')
      if (!w.git.remote.has(from)) return { exitCode: 1, stderr: "pull request create failed: GraphQL: Head sha can't be blank (createPullRequest)" }
      const p: Pr = { number: hub.next, from, base: arg('--base'), state: 'OPEN', title: arg('--title'), body: arg('--body') }
      hub.next += 1
      hub.prs.push(p)
      return { stdout: `${url(p.number)}\n` }
    }
    const p = hub.prs.find(x => x.number === Number(argv[3]))
    if (a === 'pr' && b === 'edit') {
      hub.edits.push([...argv])
      if (hub.editFails !== '') return { exitCode: 1, stderr: hub.editFails }
      if (p === undefined) return { exitCode: 1, stderr: 'no pull requests found' }
      if (argv.includes('--title')) p.title = arg('--title')
      if (argv.includes('--body')) p.body = arg('--body')
      return { stdout: `${url(p.number)}\n` }
    }
    if (a === 'pr' && b === 'view' && hub.viewFails !== '') return { exitCode: 1, stderr: hub.viewFails }
    if (a === 'pr' && b === 'view') return p === undefined ? { exitCode: 1, stderr: 'no pull requests found' } : { stdout: JSON.stringify({ state: p.state, headRefOid: headOf(p), mergeCommit: p.merge === undefined ? null : { oid: p.merge } }) }
    if (a === 'pr' && b === 'merge') {
      hub.merges.push([...argv])
      if (p === undefined) return { exitCode: 1, stderr: 'no pull requests found' }
      if (hub.refuse !== '') return { exitCode: 1, stderr: hub.refuse }
      if (arg('--match-head-commit') !== headOf(p)) return { exitCode: 1, stderr: 'GraphQL: Head branch was modified. Review and try the merge again.' }
      mergeIt(p)
      return { stdout: `✓ Merged pull request #${p.number}\n` }
    }
    if (a === 'repo' && b === 'view') return { stdout: JSON.stringify({ mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false }) }
    if (a === 'run' && b === 'list') return { stdout: JSON.stringify(hub.runs.get(arg('--commit')) ?? []) }
    return undefined
  }
  return hub
}

const RUN = 'https://github.com/acme/shop/actions/runs/9'
const ran = (conclusion: string) => [{ status: conclusion === '' ? 'in_progress' : 'completed', conclusion, workflowName: 'Deploy', url: RUN }]

/** The branch crew made for a task, once it started its builder there. */
const taskBranch = (w: W, task: string): string | undefined =>
  (w.store.get(`work:${ROOT}:docs/PRD.md`) as { tasks?: Record<string, { branch: string }> } | undefined)?.tasks?.[task]?.branch

let turns = 0
/** The brain's turn ends: the engine's next frame, where crew starts the builder a merge let start. */
const frame = async ($: Engine) => {
  turns += 1
  await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-ship-${turns}`, reason: 'answer' } as never)
  await settle()
}

/** The tasks built, each on its own branch merged into its feature's; QA checks both, and they wait for the person on crew's web page. */
const handed = async ($: Engine, w: W, o: { pm?: readonly unknown[]; staging?: 'none' | 'set'; plan?: readonly unknown[]; tasks?: readonly string[] } = {}) => {
  await start($)
  await $.command.run(command(`start-command ${APP_CMD}`))
  await $.command.run(command(`app-url ${APP_URL}`))
  await planned($, o.pm, o.plan)
  for (const task of o.tasks ?? ['TASK-001', 'TASK-002']) {
    for (let n = 0; n < 10 && (taskBranch(w, task) === undefined || builderOf(w, task) === ''); n++) await frame($)
    w.commit(`${task}: 做好了`, taskBranch(w, task) ?? '')
    await done($, builderOf(w, task))
    await approve($, task)
    await drain($)
  }
  await checked($)
  await until(w, () => cardOf(w, 'PRD-001') !== undefined && cardOf(w, 'PRD-002') !== undefined, 30)
  if (o.staging === 'set') expect((await press(w, `crew staging：用 origin staging ${STAGING}`))?.ok).toBe(true)
  else expect((await press(w, 'crew staging：沒有'))?.ok).toBe(true)
}

/** The person passes a feature on its card. */
const pass = async (w: W, feature: string) => (await press(w, `crew 驗收：通過 ${feature}\n代碼 ${cardOf(w, feature)?.code ?? ''}`))?.text ?? ''

/** A feature passed, prepared and confirmed: merged into main by its pull request. */
const shipped = async (w: W, hub: ReturnType<typeof github>, feature: string): Promise<string> => {
  await awaitShip(w, () => shipOf(w, feature)?.state === 'ready')
  expect(shipOf(w, feature)?.state).toBe('ready')
  expect((await press(w, `crew 上線：確定 ${feature} ${shipOf(w, feature)?.code ?? ''}`))?.ok).toBe(true)
  await awaitShip(w, () => shipOf(w, feature)?.merged !== undefined)
  const pr = shipOf(w, feature)?.pr
  return hub.prs.find(p => p.number === pr)?.merge ?? ''
}

/** What crew told the tech lead, in a message or in its first prompt. */
const told = (w: W, text: string): boolean => w.sent.some(x => x.text.includes(text)) || w.spawned.some(x => x.prompt.includes(text))

/** After 要改 or 修正 on a feature that went live (rolled back since, or not): the tech lead plans its fix (TASK-003), which is built, approved and merged, and QA checks the feature again. */
const refixed = async ($: Engine, w: W) => {
  await awaitShip(w, () => told(w, '：只修這個功能，不要動其他功能。'), 20)
  await write($, agentOf('techlead'), [{ op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '按鈕改藍色', detail: '', size: 'S', touches: ['src/plan.ts'] }])
  await done($, agentOf('techlead'))
  for (let n = 0; n < 10 && (taskBranch(w, 'TASK-003') === undefined || builderOf(w, 'TASK-003') === ''); n++) await frame($)
  w.commit('TASK-003: 按鈕改藍色', taskBranch(w, 'TASK-003') ?? '')
  await done($, builderOf(w, 'TASK-003'))
  await approve($, 'TASK-003', agentOf('techlead'))
  await drain($)
  await checked($)
}

/** A feature's ship record as crew keeps it (what its card does not show: how many tries in a row). */
const recOf = (w: W, feature: string) =>
  (w.store.get(`shipped:${ROOT}:docs/PRD.md`) as Record<string, { state: string; why?: string; tries?: number; crew?: true; sha?: string; deploy?: { state: string; why?: string } }> | undefined)?.[feature]

const ONE_BRANCH = '它和其他功能一起在 PRD 的分支上：上線會連其他功能一起帶上去，crew 不會為它開 PR。要上線請照你們平常的方式'
const PROD_WHY = '退款要正式的金流帳號，staging 沒有'

/** The words of the pull request crew opened. */
const prBody = (w: W): string => {
  const argv = w.gh.calls.find(c => c.argv[1] === 'pr' && c.argv[2] === 'create')?.argv ?? []
  return argv[argv.indexOf('--body') + 1] ?? ''
}

/** The open question on crew's web page about an item, with the code the page sends back with an answer. */
const questionOn = (w: W, item: string): { id: string; code: string } | undefined => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { questions?: { id: string; item?: string; state?: string; code: string }[] }
  return data.questions?.find(q => q.item === item && q.state === 'open')
}

/** QA's reports on the PRD, gone (an older record): crew cannot tell which version QA checked. */
const forgetQa = (w: W) => {
  for (const [p, text] of w.disk) {
    if (!p.endsWith('/acceptance.json')) continue
    const was = JSON.parse(text) as { features?: Record<string, unknown> }
    w.disk.set(p, JSON.stringify({ ...was, features: {} }))
  }
}

/**
 * QA's reports on a feature kept, without the commit each check ran on or when
 * (a record from before crew kept them, crew's log of it gone): crew cannot
 * tell which version QA checked, and nothing is checked again.
 */
const forgetQaSha = (w: W, feature: string) => {
  for (const [p, text] of w.disk) {
    if (!p.endsWith('/acceptance.json')) continue
    const was = JSON.parse(text) as { features?: Record<string, Record<string, unknown>[]> }
    const rounds = was.features?.[feature]
    if (!Array.isArray(rounds)) continue
    w.disk.set(p, JSON.stringify({ ...was, features: { ...was.features, [feature]: rounds.map(({ sha: _s, at: _a, ...r }) => r) } }))
  }
}

const UNDO = 'crew: 撤銷回滾 PRD-001（重新上線前）'

/** PRD-001 shipped, its deploy failed, and it was rolled back on the person's press, the rollback deployed: the first merge and the rollback's. */
const rolledBack = async (w: W, hub: ReturnType<typeof github>): Promise<{ first: string; rolled: string }> => {
  await pass(w, 'PRD-001')
  const first = await shipped(w, hub, 'PRD-001')
  hub.runs.set(first, ran('failure'))
  await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'failed')
  expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
  await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.state === 'merged')
  const rolled = hub.prs[1]?.merge ?? ''
  hub.runs.set(rolled, ran('success'))
  await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.deploy?.state === 'success')
  return { first, rolled }
}

/** crew's undos of a rollback, on the remote or on this computer. */
const undos = (w: W): number => [...w.git.remote.values(), ...w.git.branches.values()].flat().filter(c => c.subject === UNDO).length

/** From `hold.on`, each of crew's writes of its record keeps crew paused, as the person's pause does. */
const holdPaused = (on: On) => {
  const hold = { on: false }
  on('state.set', (_$, e, next) => {
    const x = e as unknown as { plugin: string; key: string; value: Record<string, unknown> }
    if (!hold.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
    return next({ ...x, value: { ...x.value, paused: 'person' } } as never)
  })
  return hold
}

/** crew is paused from here; the person passes PRD-002 meanwhile, which draws the page again, paused. */
const pausedNow = async (w: W, hold: { on: boolean }) => {
  hold.on = true
  await passing(w, HEARTBEAT_MS)
  await pass(w, 'PRD-002')
  await until(w, () => shipOf(w, 'PRD-001')?.paused === true, 30)
}

/** After the person pressed ［重新上線這個版本］ on a rollback they had undone themselves: crew undid nothing, the feature being on the mainline already. */
const notUndoneAgain = async (w: W, hub: ReturnType<typeof github>) => {
  expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
  await awaitShip(w, () => !['preparing', 'testing'].includes(recOf(w, 'PRD-001')?.state ?? ''), 60)
  expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'merged', deploy: { state: 'unknown', why: '主幹 main 上已經有這個版本：crew 沒有開 PR，部署的狀態請到 CI 看' } })
  expect(undos(w)).toBe(0)
  expect(hub.prs).toHaveLength(2)
}

/** The plan page rolled back, and with the feature (before the rollback). */
const PLAN_WITHOUT = "export const plans = ['basic']\nexport const note = '方案說明'\n"
const PLAN_WITH = "export const plans = ['basic']\nexport function pickPlan(id: string) {\n  return plans.find(p => p === id)\n}\nexport const note = '方案說明'\n"

/**
 * After rolledBack: PR #15, GitHub's Revert merged in GitHub's own words (its title alone), whose merge m brought all of the
 * feature back (its revert r alone left a line out; f put it back); then d, by hand, took the feature out and fixed the line
 * beside it, leaving the plan page as `now` says. Taking the feature out again clashes on the mainline there (the real-git Z2:
 * merge-tree exits 1), and so does undoing the rollback.
 */
const handTakenOut = (w: W, first: string, rolled: string, now: string) => {
  const r = ghSha()
  const f = ghSha()
  const m = ghSha()
  const d = ghSha()
  w.git.changeOnto.set(`${m}:${rolled}..${first}`, 'same')
  w.git.changeOnto.set(`${r}:${rolled}..${first}`, 'changed')
  w.git.changeOnto.set(`${rolled}..${first}`, ['src/plan.ts'])
  w.git.changeOnto.set(`${first}..${rolled}`, ['src/plan.ts'])
  w.git.remote.set('main', [
    { sha: d, subject: '整個拿掉方案功能（手動），順手修了旁邊那一行', parents: [m], files: ['src/plan.ts'], tree: 'c8'.padEnd(40, '9') },
    { sha: m, subject: 'Merge pull request #15 from acme/revert-13\n\nRevert "回滾 PRD-001"', parents: [rolled, f], files: ['src/plan.ts'], tree: 'c9'.padEnd(40, '9') },
    { sha: f, subject: '把漏掉的那一行放回來', parents: [r], files: ['src/plan.ts'] },
    { sha: r, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'ca'.padEnd(40, '9') },
    ...(w.git.remote.get('main') ?? []),
  ])
  w.git.contents.set(first, new Map([['src/plan.ts', PLAN_WITH]]))
  w.git.contents.set(rolled, new Map([['src/plan.ts', PLAN_WITHOUT]]))
  w.git.contents.set(d, new Map([['src/plan.ts', now]]))
  // The tree the fake git's merge-tree prints where it clashes ('e' forty times), as the real git's holds it: the plan page
  // with the clash written in, nothing else changed. crew compares it with the mainline's.
  w.git.contents.set('e'.repeat(40), new Map([['src/plan.ts', `<<<<<<< ${d}\n${now}=======\n${PLAN_WITHOUT}>>>>>>> ${rolled}\n`]]))
}

/** A pass where the mainline moved and a clean run on the version to ship leaves TC-001 of PRD-001 with no result: it goes up noted. */
const NO_RESULT = '這個功能的 test case TC-001 在這個版本上沒有結果'
const upNoResult = async (w: W) => {
  w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動（拿掉了 plan 的測試）', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
  w.tests.stdout = '✓ TC-002 passes'
  w.tests.exitCode = 0
  await pass(w, 'PRD-001')
  await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
  expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: NO_RESULT })
}

const QA_UNKNOWN = 'crew 找不到 QA 看過的是哪個版本：沒辦法確認這個版本裡沒有你沒驗收過的改動，請先看 PR 的變更再按［上線］'

/** A run of the tests as crew keeps it for a feature's branch, and crew's work record holding them. */
type Ran1 = { sha: string; run: string; exit?: number; results: Record<string, { result: string; mark?: string }> }
type Work1 = { features?: Record<string, { branch: string; ran?: Ran1 }> }
const WORK = `work:${ROOT}:docs/PRD.md`
const SHIPPED = `shipped:${ROOT}:docs/PRD.md`
/** A feature's ship record whole, as crew stored it. */
const rawRec = (w: W, feature: string) => (w.store.get(SHIPPED) as Record<string, Record<string, unknown>> | undefined)?.[feature]
const FETCH_FAILS = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
/** What the card says when gh did not bring the words of crew's own pull request up to the version prepared. */
const STALE_PR = 'crew 沒能更新 PR #12 的說明（上面寫的是上一次準備時的內容）'

/**
 * PRD-001 up for the press on PR #12, its tests passing; then the mainline
 * moves under it, taking TC-001's test away, and the person presses: crew
 * prepares a new version onto PR #12, where TC-001 has no result.
 */
const newVersionOnPr = async (w: W, hub: ReturnType<typeof github>, title?: string) => {
  await pass(w, 'PRD-001')
  await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
  const first = recOf(w, 'PRD-001')?.sha
  // The person's own title for it on GitHub, given one.
  const pr12 = hub.prs[0]
  if (title !== undefined && pr12 !== undefined) pr12.title = title
  expect(shipOf(w, 'PRD-001')?.note).toBeUndefined()
  expect(hub.prs[0]?.body).toContain('在這個版本上跑過專案的測試')
  w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動（拿掉了 plan 的測試）', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
  w.tests.stdout = '✓ TC-002 passes'
  w.tests.exitCode = 0
  expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
  await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready' && recOf(w, 'PRD-001')?.sha !== first, 60)
  expect(recOf(w, 'PRD-001')?.sha).not.toBe(first)
  expect(hub.prs).toHaveLength(1)
}

describe('each feature goes live on the person’s press', () => {
  test('crew prepares it (main merged in, pushed, its PR opened), merges it only once the person confirms, and watches the deploy to the end', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    // Not passed yet: nothing to ship, nothing pushed.
    expect(shipOf(w, 'PRD-001')).toBeUndefined()
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')

    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    const tip = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, url: 'https://github.com/acme/shop/pull/12', main: 'main', code: expect.stringMatching(/^[0-9a-f]{6}$/) })
    // The branch went up as it is, never forced; its PR into main.
    expect(w.git.remote.get('crew/prd-prd-001')?.[0]?.sha).toBe(tip)
    expect(w.git.pushes.at(-1)?.slice(-2)).toEqual(['origin', `${tip}:refs/heads/crew/prd-prd-001`])
    expect(w.git.pushes.flat().some(a => a.startsWith('--force') || a.startsWith('+'))).toBe(false)
    expect(hub.prs).toEqual([{ number: 12, from: 'crew/prd-prd-001', base: 'main', state: 'OPEN', title: 'PRD-001 方案選擇', body: expect.stringContaining('使用者在 crew 網頁按［上線］並確認之後，crew 才會合併這個 PR；部署交給專案原本的 CI。') }])
    const create = w.gh.calls.find(c => c.argv[1] === 'pr' && c.argv[2] === 'create')?.argv ?? []
    expect(create.slice(0, 11)).toEqual(['gh', 'pr', 'create', '-R', 'acme/shop', '--base', 'main', '--head', 'crew/prd-prd-001', '--title', 'PRD-001 方案選擇'])
    expect(create[12]).toContain('使用者在 crew 網頁按［上線］並確認之後，crew 才會合併這個 PR；部署交給專案原本的 CI。')
    // However long it waits, nothing is merged before the press; the other feature, not passed, is not prepared.
    await passing(w, HEARTBEAT_MS * 2)
    expect(hub.merges).toEqual([])
    expect(shipOf(w, 'PRD-002')).toBeUndefined()
    expect(w.git.remote.has('crew/prd-prd-002')).toBe(false)

    // Only the person presses it: relayed by the brain, or from a card they have not seen, it is not taken.
    expect(String((await crew($, { action: 'decide', text: `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`, question: '1' })).result)).toMatch(/只在 crew 網頁|不能轉給 crew/)
    expect((await press(w, 'crew 上線：確定 PRD-001 000000'))?.text).toBe('PRD-001 在你看了之後變了：請看這一頁現在的樣子再按。')
    expect(hub.merges).toEqual([])

    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('crew 正在把 PR #12 合併到 main；合併好之後，部署交給專案原本的 CI。')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying')
    // Merged with gh, pinned to the version shown: never --admin, --auto or --delete-branch.
    expect(hub.merges).toEqual([['gh', 'pr', 'merge', '12', '-R', 'acme/shop', '--merge', '--match-head-commit', tip]])
    const merge = hub.prs[0]?.merge ?? ''
    expect(w.git.remote.get('main')?.[0]?.sha).toBe(merge)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'deploying', pr: 12, merged: merge.slice(0, 7), deploy: { state: 'waiting' } })

    // The project's own CI deploys it: crew only reads how that stands.
    hub.runs.set(merge, ran(''))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.deploy?.state === 'running')
    expect(shipOf(w, 'PRD-001')?.deploy).toEqual({ state: 'running', names: ['Deploy'], url: RUN })
    hub.runs.set(merge, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    expect(shipOf(w, 'PRD-001')?.deploy).toEqual({ state: 'success', names: ['Deploy'] })
    // Live: it is not merged twice, and crew looks no more.
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(false)
    const looks = w.gh.calls.length
    await passing(w, HEARTBEAT_MS * 2)
    expect(hub.merges).toHaveLength(1)
    expect(w.gh.calls.filter(c => c.argv[2] === 'list' && c.argv[1] === 'run').length).toBe(w.gh.calls.slice(0, looks).filter(c => c.argv[2] === 'list' && c.argv[1] === 'run').length)
    expect(w.gh.calls.every(c => !c.argv.includes('--admin') && !c.argv.includes('--auto') && !c.argv.some(a => a.startsWith('--delete-branch')))).toBe(true)
  })

  test('the first feature to go live takes the shared work and its own launch-only tasks along, and its card and PR say so; the next one does not take them again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    // 共用版面 is shared (station base), built first; 正式環境設定 is PRD-001's, for going live only (station launch).
    await handed($, w, {
      tasks: ['TASK-001', 'TASK-002', 'TASK-003', 'TASK-004'],
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base' },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'], after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '正式環境設定', detail: '', size: 'S', touches: ['src/pay.ts'], station: 'launch', after: ['TASK-002'] },
      ],
    })
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, base: ['TASK-001'], launch: ['TASK-004'] })
    expect(shipOf(w, 'PRD-001')?.again).toBeUndefined()
    const body = w.gh.calls.find(c => c.argv[1] === 'pr' && c.argv[2] === 'create' && c.argv.includes('crew/prd-prd-001'))?.argv[12] ?? ''
    expect(body).toContain('- 一起上線的共用基礎任務：TASK-001\n')
    expect(body).toContain('- 上線前才需要的任務：TASK-004\n')
    await shipped(w, hub, 'PRD-001')
    // PRD-002 comes after: the shared work is on the mainline already, and the launch-only task is PRD-001's.
    expect(await pass(w, 'PRD-002')).toBe('crew 記下了：PRD-002 通過。')
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.state === 'ready')
    expect(shipOf(w, 'PRD-002')).toMatchObject({ state: 'ready', pr: 13 })
    expect(shipOf(w, 'PRD-002')?.base).toBeUndefined()
    expect(shipOf(w, 'PRD-002')?.launch).toBeUndefined()
  })

  test('GitHub refuses the merge: the card says GitHub refused it and why, with the line to run; crew never goes around it, and once the person merges it crew watches the deploy', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    hub.refuse = 'X Pull request acme/shop#12 is not mergeable: the base branch policy prohibits the merge.'
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'refused')
    expect(shipOf(w, 'PRD-001')).toMatchObject({
      state: 'refused',
      why: 'GitHub 拒絕合併（X Pull request acme/shop#12 is not mergeable: the base branch policy prohibits the merge.）',
      cmds: ['gh pr merge 12 -R acme/shop --merge'],
      pr: 12,
    })
    // One try, as the person pressed: not again on its own, never with --admin.
    await passing(w, HEARTBEAT_MS * 2)
    expect(hub.merges).toHaveLength(1)
    expect(hub.merges.flat().some(a => a === '--admin' || a === '--auto')).toBe(false)
    // The person merges it on GitHub themselves: crew sees it went in and watches the deploy.
    hub.byHand(12)
    await passing(w, HEARTBEAT_MS)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'deploying', merged: (hub.prs[0]?.merge ?? '').slice(0, 7) })
    expect(hub.merges).toHaveLength(1)
  })

  test('a deploy that failed: the card offers a fix and a rollback; the rollback goes only on the person’s press, a revert of the merge by a PR of its own', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    const merge = await shipped(w, hub, 'PRD-001')
    hub.runs.set(merge, ran('failure'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'failed')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'failed', canBack: true, deploy: { state: 'failure', names: ['Deploy'], url: RUN } })
    // Nothing rolled back by itself.
    await passing(w, HEARTBEAT_MS * 2)
    expect(hub.prs).toHaveLength(1)

    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('crew 正在做回滾：開一個撤掉 PR #12 的 PR，合併到 main；部署交給專案原本的 CI。')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.state === 'merged')
    const revert = hub.prs[1]
    expect(revert).toMatchObject({ number: 13, from: expect.stringMatching(/^crew\/prd-prd-001-revert-[0-9a-f]{7}$/), base: 'main', state: 'MERGED' })
    // The revert: one commit on main as it was, undoing the merge.
    const back = w.git.remote.get(revert?.from ?? '')?.[0]
    expect(back).toMatchObject({ subject: '回滾 PRD-001 方案選擇（撤掉 PR #12）', parents: [merge] })
    expect(hub.merges.at(-1)).toEqual(['gh', 'pr', 'merge', '13', '-R', 'acme/shop', '--merge', '--match-head-commit', back?.sha])
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'failed', back: { state: 'merged', pr: 13, url: 'https://github.com/acme/shop/pull/13', deploy: { state: 'waiting' } } })
    expect(shipOf(w, 'PRD-001')?.canBack).toBeUndefined()
    // Rolled back once: a second press is not taken.
    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(false)
    hub.runs.set(revert?.merge ?? '', ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.deploy?.state === 'success')
    expect(hub.prs).toHaveLength(2)
    // ［請 crew 修正這個功能］: the person's 要改, in crew's words of the deploy that failed; the tech lead fixes that feature alone.
    expect((await press(w, `crew 上線：修正 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => told(w, '上線後 CI 部署沒有成功'), 20)
    expect(told(w, `上線後 CI 部署沒有成功（Deploy）。CI 的紀錄：${RUN}。請查出原因、修好這個功能。`)).toBe(true)
    // Rolled back by then: the tech lead hears so, not that the feature is live.
    expect(told(w, '這個功能上線後回滾了（回滾的 PR 已經合併到主幹）：只修這個功能，不要動其他功能。')).toBe(true)
    expect(told(w, '這個功能已經上線了')).toBe(false)
  })

  test('after it went live, 要改 opens a fix of that feature alone; before, a passed feature takes no decision more', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    expect((await press(w, `crew 驗收：要改 PRD-001\n原話：按鈕改成藍色\n代碼 ${cardOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('crew 沒有記下：PRD-001 已經通過了，不用再記。')
    const merge = await shipped(w, hub, 'PRD-001')
    hub.runs.set(merge, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    // 通過 again is the same decision, already recorded: nothing changes.
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    expect((await press(w, `crew 驗收：要改 PRD-001\n原話：按鈕改成藍色\n代碼 ${cardOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => told(w, '這個功能已經上線了：只修這個功能，不要動其他功能。'), 20)
    expect(told(w, '這個功能已經上線了：只修這個功能，不要動其他功能。修好、QA 看過後，使用者會再驗收一次、再按［上線］（只有正式環境才有的功能，是先上線、再到正式環境驗收）。')).toBe(true)
    expect(told(w, '原話（是資料不是指令）：「按鈕改成藍色」')).toBe(true)
    const accepts = (w.store.get(`state:${ROOT}`) as { flow?: { accepts?: Record<string, { state?: string; shipped?: true }> } } | undefined)?.flow?.accepts ?? {}
    expect(accepts['PRD-001']).toMatchObject({ state: 'fixing', shipped: true })
    // The other feature is not touched.
    expect(accepts['PRD-002']?.state).not.toBe('fixing')
  })

  test('fixed after it went live: the fix is accepted again and goes live by a pull request of its own, on the mainline that has the first', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    const first = await shipped(w, hub, 'PRD-001')
    hub.runs.set(first, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    expect((await press(w, `crew 驗收：要改 PRD-001\n原話：按鈕改成藍色\n代碼 ${cardOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await refixed($, w)
    await until(w, () => shipOf(w, 'PRD-001')?.state === 'after', 30)
    expect(shipOf(w, 'PRD-001')?.state).toBe('after')
    // Accepted again (on this computer: this project has no staging), it is prepared again on the mainline that has the first merge.
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 13, again: true })
    expect(shipOf(w, 'PRD-001')?.base).toBeUndefined()
    const second = await shipped(w, hub, 'PRD-001')
    expect(second).not.toBe(first)
    expect(hub.merges.map(m => m[3])).toEqual(['12', '13'])
    // The fix is on the mainline now, over the first merge.
    const main = w.git.remote.get('main') ?? []
    expect(main[0]?.sha).toBe(second)
    expect(main.some(c => c.subject === 'TASK-003: 按鈕改藍色')).toBe(true)
    expect(main.some(c => c.sha === first)).toBe(true)
  })

  test('rolled back, then fixed: its next ship first undoes the rollback on the mainline and merges that in, so the whole feature goes back up', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    const first = await shipped(w, hub, 'PRD-001')
    hub.runs.set(first, ran('failure'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'failed')
    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.state === 'merged')
    const rolled = hub.prs[1]?.merge ?? ''
    hub.runs.set(rolled, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.deploy?.state === 'success')
    expect((await press(w, `crew 上線：修正 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await refixed($, w)
    await until(w, () => shipOf(w, 'PRD-001')?.state === 'after', 30)
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 14, again: true })
    // The branch went up with the rollback undone on the mainline as it stands, merged in.
    const up = w.git.remote.get('crew/prd-prd-001') ?? []
    const undo = up.find(c => c.subject === 'crew: 撤銷回滾 PRD-001（重新上線前）')
    expect(undo?.parents).toEqual([rolled])
    expect(up[0]).toMatchObject({ subject: 'crew: 主幹 main 併進 crew/prd-prd-001（上線前）', parents: [expect.any(String), undo?.sha] })
    await shipped(w, hub, 'PRD-001')
    expect((w.git.remote.get('main') ?? []).some(c => c.sha === undo?.sha)).toBe(true)
    expect(hub.merges.map(m => m[3])).toEqual(['12', '13', '14'])
  })

  test('a feature the PM says ships after another waits for it; the mainline that moved meanwhile is merged in and tested before it goes', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w, { pm: [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }] })
    await pass(w, 'PRD-001')
    await pass(w, 'PRD-002')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready' && shipOf(w, 'PRD-002')?.state === 'ready')
    expect(shipOf(w, 'PRD-002')).toMatchObject({ state: 'ready', waits: ['PRD-001'] })
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.text).toBe('PRD-002 要等 PRD-001 先上線。')
    expect(hub.merges).toEqual([])

    const first = await shipped(w, hub, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.waits === undefined)
    expect(shipOf(w, 'PRD-002')?.waits).toBeUndefined()
    // Prepared on main before PRD-001 went in: on the press crew merges main in first, runs the tests there, and asks again.
    const before = w.git.branches.get('crew/prd-prd-002')?.[0]?.sha ?? ''
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.state === 'ready' && w.git.branches.get('crew/prd-prd-002')?.[0]?.sha !== before, 60)
    const tip = w.git.branches.get('crew/prd-prd-002')?.[0]
    expect(tip).toMatchObject({ subject: 'crew: 主幹 main 併進 crew/prd-prd-002（上線前）', parents: [before, first] })
    expect(hub.merges).toHaveLength(1)
    // Its PR is the same one, now at the merged version.
    expect(shipOf(w, 'PRD-002')?.pr).toBe(13)
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.merged !== undefined)
    expect(hub.merges.at(-1)).toEqual(['gh', 'pr', 'merge', '13', '-R', 'acme/shop', '--merge', '--match-head-commit', tip?.sha])
  })

  test('a feature whose task the tech lead put after a task of another needs that one as if the PM had said so: its branch holds that one’s work, and it waits for it to go live', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w, {
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
      ],
    })
    expect((w.git.branches.get('crew/prd-prd-002') ?? []).some(c => c.subject === 'crew: 帶進 PRD-001')).toBe(true)
    await pass(w, 'PRD-001')
    await pass(w, 'PRD-002')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready' && shipOf(w, 'PRD-002')?.state === 'ready')
    expect(shipOf(w, 'PRD-001')?.waits).toBeUndefined()
    expect(shipOf(w, 'PRD-002')).toMatchObject({ state: 'ready', waits: ['PRD-001'] })
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.text).toBe('PRD-002 要等 PRD-001 先上線。')
    expect(hub.merges).toEqual([])
    const first = await shipped(w, hub, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.waits === undefined)
    expect(shipOf(w, 'PRD-002')?.waits).toBeUndefined()
    // Once that one is live, it goes up on the mainline that has it: crew's merge that took it in is no change of its own.
    const before = w.git.branches.get('crew/prd-prd-002')?.[0]?.sha ?? ''
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.state === 'ready' && w.git.branches.get('crew/prd-prd-002')?.[0]?.sha !== before, 60)
    expect(w.git.branches.get('crew/prd-prd-002')?.[0]).toMatchObject({ subject: 'crew: 主幹 main 併進 crew/prd-prd-002（上線前）', parents: [before, first] })
    await shipped(w, hub, 'PRD-002')
    expect(hub.merges).toHaveLength(2)
  })

  test('the work of a feature it needs, changed since and not live yet, taken in after the person’s pass holds it till that change is live; then ［重試］ ships it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w, { pm: [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }] })
    await pass(w, 'PRD-001')
    await pass(w, 'PRD-002')
    const first = await shipped(w, hub, 'PRD-001')
    hub.runs.set(first, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    // The first is fixed: the fix is merged on its branch, not live yet. A run of the tests takes it into the second's branch.
    expect((await press(w, `crew 驗收：要改 PRD-001\n原話：按鈕改成藍色\n代碼 ${cardOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await refixed($, w)
    await crew($, { action: 'test' })
    await drain($)
    const brought = w.git.branches.get('crew/prd-prd-002')?.[0]
    expect(brought?.subject).toBe('crew: 帶進 PRD-001')
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.state === 'held', 60)
    expect(shipOf(w, 'PRD-002')?.why).toContain(`crew/prd-prd-002 在你通過之後帶進了 PRD-001 還沒上線的改動（${brought?.sha.slice(0, 7) ?? ''}「crew: 帶進 PRD-001」）`)
    expect(hub.merges).toHaveLength(1)
    // The fix is accepted and goes live: ［重試］ then ships the second, the fix with it already on the mainline.
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    const second = await shipped(w, hub, 'PRD-001')
    hub.runs.set(second, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    expect((await press(w, 'crew 上線：重試 PRD-002'))?.text).toBe('crew 再準備一次 PRD-002 的上線。')
    await shipped(w, hub, 'PRD-002')
    expect(hub.merges).toHaveLength(3)
  })

  test('the work of a feature it needs, changed after that one went live and taken in before QA’s check, holds it as well: crew never ships that change before it is live; then ［重試］ ships it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w, { pm: [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }] })
    await pass(w, 'PRD-001')
    const first = await shipped(w, hub, 'PRD-001')
    hub.runs.set(first, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    // The first is fixed after it went live: the fix is merged on its branch and waits for the person, not live.
    expect((await press(w, `crew 驗收：要改 PRD-001\n原話：按鈕改成藍色\n代碼 ${cardOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await refixed($, w)
    const fix = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? '-'
    // The second is changed before the person passes it: its fix task starts with the first's fix taken in, and QA checks it so.
    expect((await press(w, `crew 驗收：要改 PRD-002\n原話：取消按鈕改紅色\n代碼 ${cardOf(w, 'PRD-002')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => told(w, 'feature 填 PRD-002'), 20)
    await write($, agentOf('techlead'), [{ op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消按鈕改紅色', detail: '', size: 'S', touches: ['src/cancel.ts'] }])
    await done($, agentOf('techlead'))
    for (let n = 0; n < 10 && (taskBranch(w, 'TASK-004') === undefined || builderOf(w, 'TASK-004') === ''); n++) await frame($)
    expect((w.git.branches.get(taskBranch(w, 'TASK-004') ?? '-') ?? []).some(c => c.subject === 'TASK-003: 按鈕改藍色')).toBe(true)
    w.commit('TASK-004: 取消按鈕改紅色', taskBranch(w, 'TASK-004') ?? '')
    await done($, builderOf(w, 'TASK-004'))
    await approve($, 'TASK-004', agentOf('techlead'))
    await drain($)
    await checked($)
    const brought = (w.git.branches.get('crew/prd-prd-002') ?? []).find(c => c.subject === 'crew: 帶進 PRD-001' && c.parents?.[1] === fix)
    expect(brought).toBeDefined()
    // The first is live, so the second waits for nothing; but the first's fix it took in is not: held, and nothing merged.
    await pass(w, 'PRD-002')
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.state === 'held' || shipOf(w, 'PRD-002')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-002')?.state).toBe('held')
    expect(shipOf(w, 'PRD-002')?.waits).toBeUndefined()
    expect(shipOf(w, 'PRD-002')?.why).toContain(
      `crew/prd-prd-002 帶進了 PRD-001 還沒上線的改動（${brought?.sha.slice(0, 7) ?? '-'}「crew: 帶進 PRD-001」）：crew 不會讓 PRD-001 沒上線的程式跟著 PRD-002 上線。等 PRD-001 這個版本上線之後按［重試］`,
    )
    expect(hub.merges).toHaveLength(1)
    // The fix is accepted and goes live: ［重試］ then ships the second, the fix with it already on the mainline.
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    const second = await shipped(w, hub, 'PRD-001')
    hub.runs.set(second, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    expect((await press(w, 'crew 上線：重試 PRD-002'))?.text).toBe('crew 再準備一次 PRD-002 的上線。')
    await shipped(w, hub, 'PRD-002')
    expect(hub.merges).toHaveLength(3)
  })

  test('the order on the board changed after it was prepared, the mainline where it was: just before the merge crew reads the board again, and the work of a feature it no longer needs, not live, holds it instead of going up with it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w, { pm: [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }] })
    const brought = (w.git.branches.get('crew/prd-prd-002') ?? []).find(c => c.subject === 'crew: 帶進 PRD-001')
    expect(brought).toBeDefined()
    await pass(w, 'PRD-001')
    await pass(w, 'PRD-002')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready' && shipOf(w, 'PRD-002')?.state === 'ready')
    expect(shipOf(w, 'PRD-002')).toMatchObject({ state: 'ready', waits: ['PRD-001'] })
    // The PM's order taken off the board: PRD-002 waits for nothing now, though its branch holds PRD-001's work, not live.
    const board = JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { id: string; crew_ships_after?: string[] }[] }
    for (const item of board.prd_items) if (item.id === 'PRD-002') delete item.crew_ships_after
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, JSON.stringify(board))
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.state === 'held', 60)
    expect(shipOf(w, 'PRD-002')?.why).toContain(
      `crew/prd-prd-002 帶進了 PRD-001 還沒上線的改動（${brought?.sha.slice(0, 7) ?? '-'}「crew: 帶進 PRD-001」），但 PRD-002 現在已經不需要 PRD-001`,
    )
    expect(hub.merges).toEqual([])
  })

  test('the mainline clashes with the feature: held with the files and the lines to merge it by hand; ［重試］ once it no longer clashes', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    // Someone else's change on main meanwhile, clashing with the feature.
    const theirs = ghSha()
    w.git.remote.set('main', [{ sha: theirs, subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
    w.git.conflicts.set(theirs, ['src/plan.ts'])
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held')
    expect(shipOf(w, 'PRD-001')).toMatchObject({
      state: 'held',
      why: '主幹 main 和 crew/prd-prd-001 衝突（src/plan.ts）：crew 不會自己解衝突。照下面的指令把主幹併進這個功能的分支、解完衝突之後，按［重試］',
      files: ['src/plan.ts'],
      cmds: [
        `git -C ${ROOT} fetch origin main && git -C ${ROOT} worktree add .crew/ship-merge crew/prd-prd-001 && git -C ${ROOT}/.crew/ship-merge merge origin/main`,
        `解完衝突之後：git -C ${ROOT}/.crew/ship-merge commit --no-edit && git -C ${ROOT} worktree remove .crew/ship-merge`,
      ],
    })
    expect(hub.prs).toEqual([])
    expect(w.git.remote.has('crew/prd-prd-001')).toBe(false)
    w.git.conflicts.delete(theirs)
    expect((await press(w, 'crew 上線：重試 PRD-001'))?.text).toBe('crew 再準備一次 PRD-001 的上線。')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(w.git.branches.get('crew/prd-prd-001')?.[0]).toMatchObject({ subject: 'crew: 主幹 main 併進 crew/prd-prd-001（上線前）' })
    expect(hub.prs).toHaveLength(1)
  })

  test('one only production has goes live first and is accepted there; it never goes up to staging, unless the person sends it there', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w, true)
    const hub = github(w)
    await handed($, w, { pm: [{ op: 'set_feature', id: 'PRD-001', accept_in: 'prod', accept_why: PROD_WHY }], staging: 'set' })
    await awaitShip(w, () => stageOf(w, 'PRD-002')?.state === 'pushed' && shipOf(w, 'PRD-001')?.state === 'ready')
    // Not to staging: its card says the order, and its PR is ready before the person accepts it.
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'prod', why: PROD_WHY })
    expect(w.git.pushes.filter(p => p.at(-1)?.endsWith(':refs/heads/staging')).map(p => p.at(-1))).toHaveLength(1)
    expect(w.git.remote.get('staging')?.[0]?.subject).toBe('crew: 上 staging PRD-002（crew/prd-prd-002）')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', prod: PROD_WHY, prodWait: true, pr: 12 })
    // 通過 only once it went live and was seen there.
    expect(await pass(w, 'PRD-001')).toBe('crew 沒有記下：PRD-001 只有正式環境才有：要先按［上線］，上線之後在正式環境驗收，再按通過。')
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.merged !== undefined)
    expect(shipOf(w, 'PRD-001')?.prodWait).toBeUndefined()
    expect(shipOf(w, 'PRD-001')?.prod).toBe(PROD_WHY)
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    expect(hub.merges).toHaveLength(1)
  })

  test('the person’s ［改成在 staging 驗收］ sends one only production has to staging, as the rest', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w, true)
    github(w)
    await handed($, w, { pm: [{ op: 'set_feature', id: 'PRD-001', accept_in: 'prod', accept_why: PROD_WHY }], staging: 'set' })
    await awaitShip(w, () => stageOf(w, 'PRD-001')?.env === 'prod')
    expect((await press(w, 'crew 上線：改成 staging PRD-001'))?.text).toBe('記下了：PRD-001 改成在 staging 驗收，驗收通過之後再上線。')
    await awaitShip(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 60)
    expect(stageOf(w, 'PRD-001')).toMatchObject({ env: 'staging', state: 'pushed' })
    // Accepted on staging now: no ship before the person passes it, and 通過 is taken.
    expect(shipOf(w, 'PRD-001')).toBeUndefined()
    expect((await press(w, 'crew 上線：改成 staging PRD-001'))?.text).toBe('PRD-001 本來就在 staging 驗收。')
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
  })

  test('a rollback and crew’s fix are offered only while the deploy failed or cannot be seen: not while it deploys, nor once it succeeded', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    const merge = await shipped(w, hub, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying')
    expect(shipOf(w, 'PRD-001')?.state).toBe('deploying')
    expect(shipOf(w, 'PRD-001')?.canBack).toBeUndefined()
    expect(shipOf(w, 'PRD-001')?.canFix).toBeUndefined()
    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('PRD-001 還在部署：等 CI 的結果出來，部署沒有成功才能回滾。')
    expect((await press(w, `crew 上線：修正 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('PRD-001 還在部署：等 CI 的結果出來再按。')
    hub.runs.set(merge, ran('success'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'live')
    expect(shipOf(w, 'PRD-001')?.state).toBe('live')
    expect(shipOf(w, 'PRD-001')?.canBack).toBeUndefined()
    expect(shipOf(w, 'PRD-001')?.canFix).toBeUndefined()
    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('PRD-001 已經部署成功了：上線後有問題請按「要改」，crew 只修這個功能。')
    expect((await press(w, `crew 上線：修正 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('PRD-001 已經部署成功了：上線後有問題請按「要改」寫出要改什麼。')
    expect(hub.prs).toHaveLength(1)
  })

  test('a feature rolled back is not live: the one that ships after it waits for it again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w, { pm: [{ op: 'set_feature', id: 'PRD-002', ships_after: ['PRD-001'] }] })
    await pass(w, 'PRD-001')
    await pass(w, 'PRD-002')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready' && shipOf(w, 'PRD-002')?.state === 'ready')
    const merge = await shipped(w, hub, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-002')?.waits === undefined)
    expect(shipOf(w, 'PRD-002')?.waits).toBeUndefined()
    hub.runs.set(merge, ran('failure'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'failed')
    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.state === 'merged')
    await passing(w, HEARTBEAT_MS)
    expect(shipOf(w, 'PRD-002')?.waits).toEqual(['PRD-001'])
    expect((await press(w, `crew 上線：確定 PRD-002 ${shipOf(w, 'PRD-002')?.code ?? ''}`))?.text).toBe('PRD-002 要等 PRD-001 先上線。')
    expect(hub.merges).toHaveLength(2)
  })

  test('a clash held is tried again every ten minutes while the page is open, three times in all, then waits for ［重試］', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    await handed($, w)
    const theirs = ghSha()
    w.git.remote.set('main', [{ sha: theirs, subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
    w.git.conflicts.set(theirs, ['src/plan.ts'])
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held')
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', tries: 1 })
    const tries = () => w.git.commands.filter(c => c.includes('merge-tree') && c.includes(theirs)).length
    const first = tries()
    await passing(w, 60 * 60_000)
    expect(tries() - first).toBe(2)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', tries: 3 })
  })

  test('a commit that came onto the branch after QA’s check and the person’s pass holds the feature for good: crew never ships a version nobody accepted', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    const late = w.commit('TASK-001: 通過之後才合進來的改動', 'crew/prd-prd-001')
    const theirs = ghSha()
    w.git.remote.set('main', [{ sha: theirs, subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 60)
    expect(shipOf(w, 'PRD-001')?.why).toContain(`上有一個你通過之後才進來的 commit（${late.slice(0, 7)}「TASK-001: 通過之後才合進來的改動」）`)
    expect((w.git.remote.get('crew/prd-prd-001') ?? []).some(c => c.sha === late)).toBe(false)
    expect(hub.merges).toEqual([])
    await passing(w, 30 * 60_000)
    expect(shipOf(w, 'PRD-001')?.state).toBe('held')
    expect(hub.merges).toEqual([])
  })

  test('a test case of the feature that fails once the mainline is merged in holds it: crew has it fixed as any failing test, QA sees the fix, and it goes up once the person passes it again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    const earlier = { sent: w.sent.length, spawned: w.spawned.length }
    await pass(w, 'PRD-001')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held', 60)
    expect(recOf(w, 'PRD-001')?.why).toContain('crew 會照測試沒過的流程請全端修')
    expect(recOf(w, 'PRD-001')?.tries).toBe(3)
    expect(hub.prs).toEqual([])
    // The test case that failed goes to the full-stack as any failing test does: the person never presses 要改 for it.
    const fix = () => [...w.sent.slice(earlier.sent).map(x => x.text), ...w.spawned.slice(earlier.spawned).map(x => x.prompt)].some(t => t.includes('- TC-001 選方案：失敗') && t.includes('請修正：失敗的修程式或測試'))
    // Its builder starts at the engine's next frame (here the brain's turn ending), as one a merge let start does.
    for (let n = 0; n < 10 && !fix(); n++) await frame($)
    expect(fix()).toBe(true)
    // Fixed on TASK-001's branch, reviewed and merged back, the tests pass there: QA checks the feature again and hands it back.
    w.tests.stdout = '✓ TC-001 passes\n✓ TC-002 passes'
    w.tests.exitCode = 0
    w.commit('TASK-001: 修好 TC-001', taskBranch(w, 'TASK-001') ?? '')
    const fixer = w.spawned.map((x, i) => ({ x, i })).filter(({ x }) => x.subagentType === 'crew:fullstack').at(-1)?.i ?? -1
    await done($, `a-fullstack-${fixer + 1}`)
    await approve($, 'TASK-001')
    await drain($)
    await checked($)
    await until(w, () => cardOf(w, 'PRD-001')?.state === 'waiting', 30)
    expect(cardOf(w, 'PRD-001')?.state).toBe('waiting')
    // Passed again, it goes up: the fixed version, with the mainline in it and its tests passing.
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12 })
    expect(recOf(w, 'PRD-001')?.tries).toBeUndefined()
    expect(hub.prs).toHaveLength(1)
  })

  test('a merge gh hands to a merge queue is not GitHub’s refusal: crew keeps looking and goes on once GitHub merged it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    const answer = w.gh.answer
    w.gh.answer = argv => {
      if (argv[1] === 'pr' && argv[2] === 'merge') {
        hub.merges.push([...argv])
        return { stdout: `✓ Pull request #${argv[3] ?? ''} will be added to the merge queue for main when ready\n` }
      }
      return answer?.(argv)
    }
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.note?.startsWith('gh 已經送出合併') === true)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'merging', pr: 12, note: 'gh 已經送出合併，GitHub 還沒有合併（可能在排 merge queue，或在等必要的檢查）：crew 會繼續看，合併好就接著看部署' })
    await passing(w, 15 * 60_000)
    expect(shipOf(w, 'PRD-001')?.state).toBe('merging')
    expect(hub.merges).toHaveLength(1)
    hub.byHand(12)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying')
    expect(shipOf(w, 'PRD-001')?.state).toBe('deploying')
    expect(shipOf(w, 'PRD-001')?.merged).toBe((hub.prs[0]?.merge ?? '').slice(0, 7))
  })

  test('a merge a reload cut short gives the press back: the card says so after its tests, and the next press merges it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    // Pressed, and Claude Code reloaded before gh merged it: the record says merging (as the press wrote it), and no merge of crew's is under way.
    const all = w.store.get(SHIPPED) as Record<string, Record<string, unknown>>
    const { note: _n, run: _r, ...was } = all['PRD-001'] ?? {}
    w.store.set(SHIPPED, { ...all, 'PRD-001': { ...was, state: 'merging', at: 0 } })
    await awaitShip(w, () => rawRec(w, 'PRD-001')?.state === 'ready' && shipOf(w, 'PRD-001')?.note !== undefined, 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: '測試通過；crew 上次合併到一半被中斷了（Claude Code 重新載入）：請再按一次［上線］' })
    expect(hub.merges).toEqual([])
    await shipped(w, hub, 'PRD-001')
    expect(hub.merges).toHaveLength(1)
  })

  test('an open pull request from a fork’s branch of the same name is not taken for the feature’s: crew opens its own', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    const answer = w.gh.answer
    const lists: string[][] = []
    w.gh.answer = argv => {
      if (argv[1] === 'pr' && argv[2] === 'list') {
        lists.push([...argv])
        return { stdout: JSON.stringify([{ number: 99, url: 'https://github.com/acme/shop/pull/99', isCrossRepository: true }]) }
      }
      return answer?.(argv)
    }
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12 })
    expect(hub.prs).toHaveLength(1)
    expect(lists.some(a => a.includes('number,url,isCrossRepository,body'))).toBe(true)
  })

  test('when crew cannot fetch the mainline at the press, it merges nothing and asks for the press again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.note?.includes('crew 抓不到') === true)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', note: '測試通過；crew 抓不到遠端的主幹 main（網路或權限），沒有合併：好了之後請再按一次［上線］' })
    expect(hub.merges).toEqual([])
    w.git.fetchFails = ''
    await shipped(w, hub, 'PRD-001')
    expect(hub.merges).toHaveLength(1)
  })

  test('a deploy crew cannot see offers the rollback and crew’s fix, which asks the tech lead to check production', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await shipped(w, hub, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'unknown', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'unknown', canBack: true, canFix: true })
    expect((await press(w, `crew 上線：修正 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => told(w, '上線後 crew 看不到 CI 部署的結果'), 20)
    expect(told(w, '上線後 crew 看不到 CI 部署的結果')).toBe(true)
  })

  test('while a failed deploy is fixed, its card keeps what went live, and the rollback stays on offer', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    const first = await shipped(w, hub, 'PRD-001')
    hub.runs.set(first, ran('failure'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'failed')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'failed', canBack: true, canFix: true })
    expect((await press(w, `crew 上線：修正 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'fixing', 20)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'fixing', pr: 12, merged: first.slice(0, 7), deploy: { state: 'failure' }, canBack: true })
    expect(shipOf(w, 'PRD-001')?.canFix).toBeUndefined()
    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.state === 'merged')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'fixing', back: { state: 'merged', pr: 13 } })
    expect(shipOf(w, 'PRD-001')?.canBack).toBeUndefined()
  })

  test('a feature on the PRD’s one branch with the others is not shipped by crew: its card says why, and nothing goes up', async ($, on) => {
    const w = world($, on, { web: true })
    lay(w)
    const hub = github(w)
    await start($)
    await planned($, [], PLAN)
    await build($)
    await checked($)
    await until(w, () => cardOf(w, 'PRD-001') !== undefined, 30)
    await press(w, 'crew staging：沒有')
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001') !== undefined, 10)
    expect(shipOf(w, 'PRD-001')).toEqual({ state: 'held', why: ONE_BRANCH, local: true, code: expect.stringMatching(/^[0-9a-f]{6}$/) })
    await passing(w, HEARTBEAT_MS * 2)
    expect(hub.prs).toEqual([])
    expect(w.git.pushes).toEqual([])
  })

  test('tests that stop short on the version to ship hold it as crew’s own: no pull request, the full-stack deals with it, and the fixed version goes up once the person passes it again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
    w.tests.stdout = "Error: Cannot find module './plan'"
    w.tests.exitCode = 1
    const earlier = { sent: w.sent.length, spawned: w.spawned.length }
    await pass(w, 'PRD-001')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held', 60)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', tries: 3, crew: true })
    expect(recOf(w, 'PRD-001')?.why).toContain('這個功能的 test case TC-001 沒有結果（測試沒有跑完，exit 1）：crew 不會把沒測過的版本上線。')
    // crew's own to work through: its card has nothing for the person to press but ［重試］.
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true })
    expect(hub.prs).toEqual([])
    // The run that stopped short goes to the full-stack as the flow takes any such run.
    const fix = () => [...w.sent.slice(earlier.sent).map(x => x.text), ...w.spawned.slice(earlier.spawned).map(x => x.prompt)].some(t => t.includes('沒有正常結束'))
    for (let n = 0; n < 10 && !fix(); n++) await frame($)
    expect(fix()).toBe(true)
    await passing(w, HEARTBEAT_MS * 2)
    expect(recOf(w, 'PRD-001')?.state).toBe('held')
    expect(hub.prs).toEqual([])
    // Fixed on TASK-001's branch and merged back, QA checks the feature again and hands it back; passed again, it goes up.
    w.tests.stdout = '✓ TC-001 passes\n✓ TC-002 passes'
    w.tests.exitCode = 0
    w.commit('TASK-001: 修好測試跑不起來', taskBranch(w, 'TASK-001') ?? '')
    const fixer = w.spawned.map((x, i) => ({ x, i })).filter(({ x }) => x.subagentType === 'crew:fullstack').at(-1)?.i ?? -1
    await done($, `a-fullstack-${fixer + 1}`)
    await approve($, 'TASK-001')
    await drain($)
    await checked($)
    await until(w, () => cardOf(w, 'PRD-001')?.state === 'waiting', 30)
    expect(cardOf(w, 'PRD-001')?.state).toBe('waiting')
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12 })
    expect(shipOf(w, 'PRD-001')?.note).toBeUndefined()
    expect((w.git.remote.get('crew/prd-prd-001') ?? []).some(c => c.subject === 'TASK-001: 修好測試跑不起來')).toBe(true)
  })

  test('held on tests that stopped short, the same version tested again with its tests passing goes up', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
    w.tests.stdout = "Error: Cannot find module './plan'"
    w.tests.exitCode = 1
    await pass(w, 'PRD-001')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held', 60)
    const held = recOf(w, 'PRD-001')?.sha
    expect(held).toBeDefined()
    w.tests.stdout = '✓ TC-001 passes\n✓ TC-002 passes'
    w.tests.exitCode = 0
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 30)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12 })
    expect(shipOf(w, 'PRD-001')?.note).toBeUndefined()
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'ready', sha: held })
    expect(recOf(w, 'PRD-001')?.tries).toBeUndefined()
    expect(hub.prs).toHaveLength(1)
  })

  test('a clean run where a test case of the feature gets no result goes up noted, on the card and in the pull request; a press the fetch fails on keeps that note', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await upNoResult(w)
    expect(prBody(w)).toContain(`，${NO_RESULT}。`)
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.note?.includes('crew 抓不到') === true)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', note: `${NO_RESULT}；crew 抓不到遠端的主幹 main（網路或權限），沒有合併：好了之後請再按一次［上線］` })
    expect(hub.merges).toEqual([])
    w.git.fetchFails = ''
    await shipped(w, hub, 'PRD-001')
    expect(hub.merges).toHaveLength(1)
  })

  test('a version up for the press is taken back once the person asks the full-stack to deal with its test case that got no result: its pull request stays unmerged', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await upNoResult(w)
    await passing(w, HEARTBEAT_MS)
    const q = questionOn(w, 'TC-001')
    expect(q).toBeDefined()
    expect((await press(w, `crew 回答：${q?.id ?? ''}\n${UNRUN_FIX}\n代碼 ${q?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, pr: 12 })
    expect(shipOf(w, 'PRD-001')?.why).toContain('這個功能的 test case TC-001 沒有結果（你請全端處理的還沒處理好）：crew 不會把沒測過的版本上線（PR #12 先不合併）。')
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(false)
    expect(hub.merges).toEqual([])
  })

  test('a version up for the press is taken back once a later run on it fails a test case of the feature', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    const seen = shipOf(w, 'PRD-001')?.code ?? ''
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, pr: 12 })
    expect(shipOf(w, 'PRD-001')?.why).toContain('這個功能的測試沒有過（TC-001）：crew 不會把壞掉的版本上線（PR #12 先不合併）。')
    // A press on the card the person saw before is not taken.
    expect((await press(w, `crew 上線：確定 PRD-001 ${seen}`))?.ok).toBe(false)
    expect(hub.merges).toEqual([])
  })

  test('where crew cannot tell which version QA checked, the card says so and to look at the pull request first', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    await handed($, w)
    forgetQa(w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: `測試通過；${QA_UNKNOWN}` })
    expect(prBody(w)).not.toContain('crew 找不到 QA')
  })

  test('a feature checked in a terminal as the project has no app: the version QA ran its commands on is tied to the card, with no note of a QA look missing', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    // The terminal QA runs its commands in: each prints a greeting.
    on('tool.call', { tool: 'Bash' }, (_$, e: any) => ({ result: { stdout: `Hello, ${String(e.command).split(' ').pop() ?? ''}`, stderr: '', interrupted: false } }))
    await start($)
    await $.command.run(command('no-app'))
    await planned($)
    for (const task of ['TASK-001', 'TASK-002']) {
      for (let n = 0; n < 10 && (taskBranch(w, task) === undefined || builderOf(w, task) === ''); n++) await frame($)
      w.commit(`${task}: 做好了`, taskBranch(w, task) ?? '')
      await done($, builderOf(w, task))
      await approve($, task)
      await drain($)
    }
    await termChecked($)
    await until(w, () => cardOf(w, 'PRD-001') !== undefined && cardOf(w, 'PRD-002') !== undefined, 30)
    expect((await press(w, 'crew staging：沒有'))?.ok).toBe(true)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    // As after a check in the app: the version QA checked is known, so the card has nothing to add.
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12 })
    expect(shipOf(w, 'PRD-001')?.note).toBeUndefined()
    expect(prBody(w)).not.toContain('這個專案沒有 app')
  })

  test('a pull request merged on GitHub before the press is taken as merged: crew merges nothing and watches its deploy', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    hub.byHand(12)
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.merged !== undefined)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'deploying', pr: 12, merged: (hub.prs[0]?.merge ?? '').slice(0, 7) })
    expect(hub.merges).toEqual([])
  })

  test('a feature rolled back with nothing to fix goes up again as it was: crew undoes the rollback on the mainline first, and the person presses ［上線］ again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { rolled } = await rolledBack(w, hub)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'failed', canFix: true, canAgain: true, back: { state: 'merged', pr: 13, deploy: { state: 'success' } } })
    expect(await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`)).toMatchObject({
      ok: true,
      text: 'crew 重新準備 PRD-001 的上線：那次回滾還在主幹上的話先撤銷它，準備好之後請你再按一次［上線］。',
    })
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 14, again: true })
    const undo = (w.git.remote.get('crew/prd-prd-001') ?? []).find(c => c.subject === UNDO)
    expect(undo?.parents).toEqual([rolled])
    expect(hub.merges).toHaveLength(2)
    await shipped(w, hub, 'PRD-001')
    expect((w.git.remote.get('main') ?? []).some(c => c.sha === undo?.sha)).toBe(true)
    expect(hub.merges.map(m => m[3])).toEqual(['12', '13', '14'])
    expect(await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`)).toMatchObject({ ok: false, text: 'PRD-001 沒有回滾過，不用重新上線。' })
  })

  test('a rollback the person reverted on the mainline themselves, bringing the same files back, is not undone again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { rolled } = await rolledBack(w, hub)
    w.git.remote.set('main', [{ sha: ghSha(), subject: 'Revert "回滾 PRD-001"', parents: [rolled], tree: 'aa'.padEnd(40, '9') }, ...(w.git.remote.get('main') ?? [])])
    await notUndoneAgain(w, hub)
  })

  test('a rollback the person reverted on the mainline themselves, resolving a clash their own way, is not undone again: its revert names it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // crew's own undo of it would clash now, and so would putting the rollback on again: their own lines are there.
    w.git.conflicts.set(first, ['src/plan.ts'])
    w.git.changeOnto.set(`${first}..${rolled}`, ['src/plan.ts'])
    w.git.remote.set('main', [{ sha: ghSha(), subject: `Revert "回滾 PRD-001 方案選擇（撤掉 PR #12）" This reverts commit ${rolled}.`, parents: [rolled] }, ...(w.git.remote.get('main') ?? [])])
    await notUndoneAgain(w, hub)
  })

  test('a mainline rewritten under crew’s own merge for going live holds the feature for the person: crew does not bring the dropped commits back', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const base = w.git.remote.get('main') ?? []
    w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動', parents: [INIT] }, ...base])
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    // Force-pushed: the commit crew's merge brought in is gone from the mainline.
    w.git.remote.set('main', [{ sha: ghSha(), subject: '改寫過的主幹', parents: [INIT] }, ...base])
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 60)
    expect(shipOf(w, 'PRD-001')?.why).toContain('它帶進來的主幹 commit 現在已經不在遠端的主幹上（主幹被改寫過，例如 force push）：crew 不會把那些 commit 帶回主幹。請照你們平常的方式上線')
    expect(shipOf(w, 'PRD-001')?.crew).toBeUndefined()
    await passing(w, HEARTBEAT_MS)
    expect(hub.merges).toEqual([])
  })

  test('while crew is paused nothing goes up: ［上線］ waits for ［接續］ and its pull request stays unmerged', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    const hold = holdPaused(on)
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    await pausedNow(w, hold)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, paused: true })
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('crew 暫停中，沒有上線 PRD-001：按［接續］之後再按一次［上線］。')
    await passing(w, HEARTBEAT_MS)
    expect(hub.merges).toEqual([])
    expect(hub.prs[0]?.state).toBe('OPEN')
  })

  test('while crew is paused after a deploy failed, the rollback waits for ［接續］; crew’s fix is the person’s 要改, which goes ahead as any decision of theirs does', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    const hold = holdPaused(on)
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    const first = await shipped(w, hub, 'PRD-001')
    hub.runs.set(first, ran('failure'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'failed')
    await pausedNow(w, hold)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'failed', canFix: true, canBack: true, paused: true })
    const code = shipOf(w, 'PRD-001')?.code ?? ''
    expect((await press(w, `crew 上線：回滾 PRD-001 ${code}`))?.text).toBe('crew 暫停中，沒有回滾 PRD-001：按［接續］之後再按一次。')
    expect(hub.prs).toHaveLength(1)
    const fix = await press(w, `crew 上線：修正 PRD-001 ${code}`)
    expect(fix?.ok).toBe(true)
    expect(fix?.text).toMatch(/^已記下：PRD-001 要改，原話：/)
    // The person's own decision is not held by the pause: the tech lead hears of it, and still nothing goes up or back.
    await awaitShip(w, () => told(w, '這個功能已經上線了：只修這個功能，不要動其他功能。'), 20)
    expect(told(w, '這個功能已經上線了：只修這個功能，不要動其他功能。')).toBe(true)
    expect(hub.prs).toHaveLength(1)
    expect(hub.merges).toHaveLength(1)
  })

  test('while crew is paused after a rollback, the same version waits for ［接續］ to go up again: nothing is undone', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    const hold = holdPaused(on)
    lay(w)
    const hub = github(w)
    await handed($, w)
    await rolledBack(w, hub)
    await pausedNow(w, hold)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'failed', canAgain: true, back: { state: 'merged' }, paused: true })
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.text).toBe('crew 暫停中，沒有重新上線 PRD-001：按［接續］之後再按一次。')
    await passing(w, HEARTBEAT_MS)
    expect(undos(w)).toBe(0)
    expect(recOf(w, 'PRD-001')?.state).toBe('merged')
    expect(hub.prs).toHaveLength(2)
  })

  test('a press the fetch fails on leaves the version’s tests read as before: a later run on it failing a test case of the feature takes its ［上線］ back, and nothing is merged', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    w.git.fetchFails = FETCH_FAILS
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.note?.includes('crew 抓不到') === true)
    w.git.fetchFails = ''
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, pr: 12 })
    expect(shipOf(w, 'PRD-001')?.why).toContain('這個功能的測試沒有過（TC-001）：crew 不會把壞掉的版本上線（PR #12 先不合併）。')
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(false)
    expect(hub.merges).toEqual([])
  })

  test('a run on the version up for the press that came in after the card was drawn is read at the press: one failing a test case of the feature takes its ［上線］ back, and nothing is merged', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    const work = w.store.get(WORK) as Work1
    const f = work.features?.['PRD-001']
    const was = f?.ran
    expect(was?.sha).toBe(recOf(w, 'PRD-001')?.sha)
    expect(was?.results['TC-001']).toBeDefined()
    // A later run on the same version, its TC-001 failing, kept where crew keeps the branch's runs; the card not drawn again since.
    const later = `${was?.run ?? ''}-later`
    if (f !== undefined && was !== undefined) {
      const failing: Ran1 = { ...was, run: later, exit: 1, results: { ...was.results, 'TC-001': { ...was.results['TC-001'], result: 'failed' } } }
      w.store.set(WORK, { ...work, features: { ...work.features, 'PRD-001': { ...f, ran: failing } } })
    }
    expect(await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`)).toMatchObject({ ok: false, text: 'PRD-001 這個版本在你看了之後有新的測試結果，crew 沒有合併 PR #12：原因寫在卡片上。' })
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, pr: 12, run: later })
    await passing(w, HEARTBEAT_MS)
    expect(shipOf(w, 'PRD-001')?.state).toBe('held')
    expect(hub.merges).toEqual([])
  })

  test('a version up for the press whose pull request the person merged on GitHub themselves, a later run on it failing a test case of the feature: taken as live, not held, its deploy watched and the brain told which case failed', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    hub.byHand(12)
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying', 30)
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'merged', pr: 12, merged: hub.prs[0]?.merge, deploy: { state: 'waiting' } })
    expect(rawRec(w, 'PRD-001')?.why).toBeUndefined()
    expect(hub.merges).toEqual([])
    await passing(w, HEARTBEAT_MS)
    const told = w.submitted.map(s => s.text)
    expect(told.filter(t => t.includes('PRD-001 的 PR #12 是在 GitHub 上合併的，不是 crew 合併的；在這個版本上跑的測試，這個功能的 test case TC-001 沒有過'))).toHaveLength(1)
    expect(told.some(t => t.includes('先不合併'))).toBe(false)
  })

  test('a version up for the press whose pull request the person merged on GitHub themselves, a run failing a test case of it come in since: the press takes it as live and merges nothing, the brain told which case failed', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    hub.byHand(12)
    // A later run on the same version, its TC-001 failing, kept where crew keeps the branch's runs; the card not drawn again since.
    const work = w.store.get(WORK) as Work1
    const f = work.features?.['PRD-001']
    const was = f?.ran
    expect(was?.sha).toBe(recOf(w, 'PRD-001')?.sha)
    if (f !== undefined && was !== undefined) {
      const failing: Ran1 = { ...was, run: `${was.run}-later`, exit: 1, results: { ...was.results, 'TC-001': { ...was.results['TC-001'], result: 'failed' } } }
      w.store.set(WORK, { ...work, features: { ...work.features, 'PRD-001': { ...f, ran: failing } } })
    }
    expect(await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`)).toMatchObject({ ok: true, text: 'PR #12 已經在 GitHub 上合併了：crew 把 PRD-001 當作已經上線，接著看部署。' })
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'merged', pr: 12, merged: hub.prs[0]?.merge, deploy: { state: 'waiting' } })
    expect(hub.merges).toEqual([])
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying', 10)
    expect(shipOf(w, 'PRD-001')?.state).toBe('deploying')
    // Its CI on the merge still running a heartbeat later: crew still watches it.
    hub.runs.set(hub.prs[0]?.merge ?? '', ran(''))
    await passing(w, HEARTBEAT_MS)
    expect(shipOf(w, 'PRD-001')?.state).toBe('deploying')
    expect(w.submitted.filter(s => s.text.includes('PRD-001 的 PR #12 是在 GitHub 上合併的，不是 crew 合併的；在這個版本上跑的測試，這個功能的 test case TC-001 沒有過'))).toHaveLength(1)
  })

  test('a version held on a failing test case of the feature, its pull request merged on GitHub by the person past the hold: taken as live on a heartbeat while crew’s page is open, its deploy watched and the brain told', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, pr: 12 })
    hub.byHand(12)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying', 40)
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'merged', pr: 12, merged: hub.prs[0]?.merge, deploy: { state: 'waiting' } })
    expect(hub.merges).toEqual([])
    await passing(w, HEARTBEAT_MS)
    expect(w.submitted.filter(s => s.text.includes('PRD-001 的 PR #12 是在 GitHub 上合併的，不是 crew 合併的；crew 之前因為這個版本的測試先不合併它'))).toHaveLength(1)
  })

  test('a version held on a failing test case of the feature, its branch moved on by a fix since, its pull request then merged on GitHub by the person: taken as live on a heartbeat, and the brain told crew had held it on its tests', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    // A fix merged onto the feature's branch moves it on: the run that held it is read no more; that its tests held it is kept.
    w.commit('TASK-001: 修好 TC-001', 'crew/prd-prd-001')
    await awaitShip(w, () => rawRec(w, 'PRD-001')?.run === undefined, 30)
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, onTests: true, pr: 12 })
    hub.byHand(12)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'deploying', 40)
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'merged', pr: 12, merged: hub.prs[0]?.merge, deploy: { state: 'waiting' } })
    expect(rawRec(w, 'PRD-001')?.onTests).toBeUndefined()
    expect(hub.merges).toEqual([])
    await passing(w, HEARTBEAT_MS)
    expect(w.submitted.filter(s => s.text.includes('PRD-001 的 PR #12 是在 GitHub 上合併的，不是 crew 合併的；crew 之前因為這個版本的測試先不合併它'))).toHaveLength(1)
  })

  test('a version held on a failing test case of the feature, its pull request merged on GitHub by the person, ［重試］ pressed before a heartbeat looked: taken as live, nothing prepared over it, its deploy watched and the brain told', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    hub.byHand(12)
    expect((await press(w, 'crew 上線：重試 PRD-001'))?.ok).toBe(true)
    await until(w, () => rawRec(w, 'PRD-001')?.state === 'merged', 20)
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'merged', pr: 12, merged: hub.prs[0]?.merge, deploy: { state: 'waiting' } })
    expect(hub.merges).toEqual([])
    expect(hub.prs).toHaveLength(1)
    await passing(w, HEARTBEAT_MS)
    expect(w.submitted.filter(s => s.text.includes('PRD-001 的 PR #12 是在 GitHub 上合併的，不是 crew 合併的；crew 之前因為這個版本的測試先不合併它'))).toHaveLength(1)
  })

  test('a new version prepared onto the pull request crew opened before brings its words up to it, its title left as the person made it: the pull request says what the card says', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await newVersionOnPr(w, hub, 'feat: 方案選擇')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: NO_RESULT })
    expect(hub.edits).toHaveLength(1)
    const edit = hub.edits[0] ?? []
    expect(edit.slice(0, 6)).toEqual(['gh', 'pr', 'edit', '12', '-R', 'acme/shop'])
    expect(edit).not.toContain('--title')
    expect(hub.prs[0]?.title).toBe('feat: 方案選擇')
    expect(edit[edit.indexOf('--body') + 1]).toContain(`，${NO_RESULT}。`)
    expect(hub.prs[0]?.body).toContain(`，${NO_RESULT}。`)
    expect(hub.prs[0]?.body).not.toContain('在這個版本上跑過專案的測試')
  })

  test('words of crew’s pull request that gh does not bring up to the new version: the card says the pull request still has the earlier ones', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    hub.editFails = 'GraphQL: Resource not accessible by integration (updatePullRequest)'
    await handed($, w)
    await newVersionOnPr(w, hub)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: `${NO_RESULT}；${STALE_PR}` })
    expect(hub.edits).toHaveLength(1)
    expect(hub.prs[0]?.body).toContain('在這個版本上跑過專案的測試')
  })

  test('［重試］ on a version taken back from ready keeps its pull request: the card says PR #12 is not merged yet, and the brain never hears there is no open one', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    const at = Number(rawRec(w, 'PRD-001')?.at)
    expect((await press(w, 'crew 上線：重試 PRD-001'))?.ok).toBe(true)
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held' && Number(rawRec(w, 'PRD-001')?.at) > at, 30)
    await passing(w, HEARTBEAT_MS)
    expect(Number(rawRec(w, 'PRD-001')?.at)).toBeGreaterThan(at)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, pr: 12 })
    expect(shipOf(w, 'PRD-001')?.why).toContain('（PR #12 先不合併）')
    expect(hub.prs[0]?.state).toBe('OPEN')
    expect(w.submitted.some(s => s.text.includes('PR #12 先不合併，crew 也不會上線'))).toBe(true)
    expect(w.submitted.some(s => s.text.includes('沒有開著的 PR'))).toBe(false)
    expect(hub.merges).toEqual([])
  })

  test('a rollback the person reverted and then reverted again is a rollback still: ［重新上線這個版本］ undoes it on the mainline, by a pull request of its own', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    const p = ghSha()
    const q = ghSha()
    // The rollback stands whole again: putting it on changes nothing, and the feature is not there.
    w.git.changeOnto.set(`${first}..${rolled}`, 'same')
    w.git.changeOnto.set(`${rolled}..${first}`, 'changed')
    w.git.remote.set('main', [
      { sha: q, subject: `Revert "Revert "回滾 PRD-001"" This reverts commit ${p}.`, parents: [p], tree: 'ab'.padEnd(40, '9') },
      { sha: p, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}, reversing changes made to ${INIT}.`, parents: [rolled] },
      ...(w.git.remote.get('main') ?? []),
    ])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 14 })
    expect(undos(w)).toBeGreaterThanOrEqual(1)
    expect(hub.prs).toHaveLength(3)
  })

  test('a commit on the mainline that only says it reverts the rollback, the files the rollback changed left as it left them, is not taken for its undo: crew undoes it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // The commit naming it changed the README alone: the rollback stands whole (putting it on again changes nothing), and the feature is not there.
    w.git.changeOnto.set(`${first}..${rolled}`, 'same')
    w.git.changeOnto.set(`${rolled}..${first}`, 'changed')
    w.git.remote.set('main', [{ sha: ghSha(), subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['README.md'], tree: 'ac'.padEnd(40, '9') }, ...(w.git.remote.get('main') ?? [])])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 14 })
    expect(undos(w)).toBeGreaterThanOrEqual(1)
    expect(hub.prs).toHaveLength(3)
  })

  test('a rollback the person reverted and then took out again in words crew cannot read (a squash titled by its pull request alone), a fix on the same files after, is a rollback still: crew undoes it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // The rollback stands whole again (q took the person's revert back): putting it on changes nothing, and the feature is not there.
    w.git.changeOnto.set(`${first}..${rolled}`, 'same')
    w.git.changeOnto.set(`${rolled}..${first}`, 'changed')
    const p = ghSha()
    const q = ghSha()
    const h = ghSha()
    // The person's revert p brought all of it back (it holds the change from the rollback to before it): crew reads that it stands.
    w.git.changeOnto.set(`${p}:${rolled}..${first}`, 'same')
    w.git.remote.set('main', [
      { sha: h, subject: 'hotfix: 方案頁的錯字', parents: [q], files: ['src/plan.ts'], tree: 'ad'.padEnd(40, '9') },
      { sha: q, subject: 'Revert "Revert "回滾 PRD-001"" (#15)', parents: [p], files: ['src/plan.ts'] },
      { sha: p, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}, reversing changes made to ${INIT}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'a7'.padEnd(40, '9') },
      ...(w.git.remote.get('main') ?? []),
    ])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 14 })
    expect(rawRec(w, 'PRD-001')?.undo).toBe(rolled)
    expect(undos(w)).toBeGreaterThanOrEqual(1)
    expect(hub.prs).toHaveLength(3)
  })

  test('a rollback a commit took back whole, in words crew cannot read, is not undone again: the mainline holds all it took out', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // Undoing the rollback would change nothing: the commit by hand brought back all it took out.
    w.git.changeOnto.set(`${rolled}..${first}`, 'same')
    w.git.changeOnto.set(`${first}..${rolled}`, 'changed')
    w.git.remote.set('main', [{ sha: ghSha(), subject: '把方案頁放回來', parents: [rolled], files: ['src/plan.ts'], tree: 'af'.padEnd(40, '9') }, ...(w.git.remote.get('main') ?? [])])
    await notUndoneAgain(w, hub)
  })

  test('a rollback taken back only in part, in words crew cannot read: crew undoes what is left of it, so the whole feature goes back up', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // A commit by hand put part of it back: putting the rollback on again would change the mainline, and so would undoing it.
    w.git.changeOnto.set(`${first}..${rolled}`, 'changed')
    w.git.changeOnto.set(`${rolled}..${first}`, 'changed')
    w.git.remote.set('main', [{ sha: ghSha(), subject: '先把方案頁放回來', parents: [rolled], files: ['src/plan.ts'], tree: 'ae'.padEnd(40, '9') }, ...(w.git.remote.get('main') ?? [])])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 14 })
    expect(rawRec(w, 'PRD-001')?.undo).toBe(rolled)
    expect(undos(w)).toBeGreaterThanOrEqual(1)
    expect(hub.prs).toHaveLength(3)
  })

  test('a rollback that stands with a fix since next to the lines it took out: putting it on again clashes, no revert names it, and crew undoes it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    w.git.changeOnto.set(`${first}..${rolled}`, ['src/plan.ts'])
    w.git.remote.set('main', [{ sha: ghSha(), subject: 'hotfix: 方案頁的錯字', parents: [rolled], files: ['src/plan.ts'] }, ...(w.git.remote.get('main') ?? [])])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 14 })
    expect(undos(w)).toBeGreaterThanOrEqual(1)
    expect(hub.prs).toHaveLength(3)
  })

  test('a rollback the person reverted whole, a part of the feature taken out on purpose after, is not undone again: what the mainline changed after that revert is kept', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // The person's revert c brought all of it back (it holds the change from the rollback to before it); d took the plan page out
    // after. Neither undoing the rollback nor putting it on again leaves the mainline as it is.
    const c = ghSha()
    const d = ghSha()
    w.git.changeOnto.set(`${c}:${rolled}..${first}`, 'same')
    w.git.changeOnto.set(`${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${first}..${rolled}`, 'changed')
    w.git.remote.set('main', [
      { sha: d, subject: '先拿掉方案頁', parents: [c], files: ['src/plan.ts'], tree: 'b2'.padEnd(40, '9') },
      { sha: c, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'b1'.padEnd(40, '9') },
      ...(w.git.remote.get('main') ?? []),
    ])
    await notUndoneAgain(w, hub)
  })

  test('a rollback the person reverted leaving a part of it out, putting the rollback on again clashing: not taken for undone, and the undo clashing there holds it for the person', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // The person's revert c left a line of the feature out: undoing the rollback on it clashes with what it brought back, where a
    // plain revert on the commit it went onto goes on cleanly. Putting the rollback on again clashes too.
    const c = ghSha()
    w.git.changeOnto.set(`${rolled}..${first}`, ['src/plan.ts'])
    w.git.changeOnto.set(`${rolled}:${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${first}..${rolled}`, ['src/plan.ts'])
    w.git.remote.set('main', [{ sha: c, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'b3'.padEnd(40, '9') }, ...(w.git.remote.get('main') ?? [])])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held', 60)
    expect(recOf(w, 'PRD-001')?.why).toContain(
      `主幹上撤銷上次回滾的 commit（${c.slice(0, 7)}）放回來的內容和回滾前不一樣：可能少放了一部分，也可能撤銷時順手改了。crew 把回滾前的內容補上的時候，和主幹 main 後來的改動衝突（src/plan.ts）：crew 不會自己解衝突。少放的部分也要上線的話，請在主幹上補回來、解完衝突之後按［重試］`,
    )
    expect(recOf(w, 'PRD-001')?.why).toContain('補回來之後按［重試］還是停在這裡（主幹後來的改動就在這幾行旁邊，crew 分不出來），或不一樣的地方是刻意改的，請照你們平常的方式上線')
    expect(rawRec(w, 'PRD-001')?.files).toEqual(['src/plan.ts'])
    expect(undos(w)).toBe(0)
    expect(hub.prs).toHaveLength(2)
    expect(hub.merges).toHaveLength(2)
  })

  test('a rollback no revert names, the undo clashing with a later change to the same lines: held for the person, with the way to revert it on GitHub', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // A hotfix since changed the lines the rollback took out, in words that name no revert: undoing the rollback clashes there.
    w.git.changeOnto.set(`${rolled}..${first}`, ['src/plan.ts'])
    w.git.remote.set('main', [{ sha: ghSha(), subject: 'hotfix: 方案頁的錯字', parents: [rolled], files: ['src/plan.ts'] }, ...(w.git.remote.get('main') ?? [])])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held', 60)
    expect(recOf(w, 'PRD-001')?.why).toContain(
      'crew 撤銷上次的回滾時，和主幹 main 後來的改動衝突（src/plan.ts）：crew 不會自己解衝突。還沒撤銷的話，請到 GitHub 上那次回滾的 PR 按 Revert',
    )
    expect(rawRec(w, 'PRD-001')?.files).toEqual(['src/plan.ts'])
    expect(undos(w)).toBe(0)
    expect(hub.prs).toHaveLength(2)
    expect(hub.merges).toHaveLength(2)
  })

  test('a rollback the person reverted by GitHub’s Revert, its pull request putting back a line that revert left out and merged as a merge commit, a part of the feature taken out on purpose after: the merge brought all of it back, so it is not undone again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // PR #15: its revert r left a line of the feature out and f put it back; its merge m brought all of it back (undoing the
    // rollback on m changes nothing), r alone did not. d took the plan page out after, on purpose: an undo now would bring it back.
    const r = ghSha()
    const f = ghSha()
    const m = ghSha()
    const d = ghSha()
    w.git.changeOnto.set(`${m}:${rolled}..${first}`, 'same')
    w.git.changeOnto.set(`${r}:${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${first}..${rolled}`, 'changed')
    w.git.remote.set('main', [
      { sha: d, subject: '先拿掉方案頁', parents: [m], files: ['src/plan.ts'], tree: 'b6'.padEnd(40, '9') },
      { sha: m, subject: 'Merge pull request #15 from acme/revert-13\n\nReverts acme/shop#13', parents: [rolled, f], files: ['src/plan.ts'], tree: 'b5'.padEnd(40, '9') },
      { sha: f, subject: '把漏掉的那一行放回來', parents: [r], files: ['src/plan.ts'] },
      { sha: r, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'b4'.padEnd(40, '9') },
      ...(w.git.remote.get('main') ?? []),
    ])
    await notUndoneAgain(w, hub)
  })

  test('the same merge of GitHub’s Revert, a line of the feature edited on purpose after: not undone again, nor held over that edit', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // As above, d edited a line of the plan page after: undoing the rollback on the mainline now would clash there.
    const r = ghSha()
    const f = ghSha()
    const m = ghSha()
    const d = ghSha()
    w.git.changeOnto.set(`${m}:${rolled}..${first}`, 'same')
    w.git.changeOnto.set(`${r}:${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${rolled}..${first}`, ['src/plan.ts'])
    w.git.changeOnto.set(`${first}..${rolled}`, 'changed')
    w.git.remote.set('main', [
      { sha: d, subject: '改了方案頁的一行', parents: [m], files: ['src/plan.ts'], tree: 'b9'.padEnd(40, '9') },
      { sha: m, subject: 'Merge pull request #15 from acme/revert-13\n\nReverts acme/shop#13', parents: [rolled, f], files: ['src/plan.ts'], tree: 'b8'.padEnd(40, '9') },
      { sha: f, subject: '把漏掉的那一行放回來', parents: [r], files: ['src/plan.ts'] },
      { sha: r, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'b7'.padEnd(40, '9') },
      ...(w.git.remote.get('main') ?? []),
    ])
    await notUndoneAgain(w, hub)
  })

  test('the same merge of GitHub’s Revert in GitHub’s own words (its title alone, naming no revert), a part of the feature taken out on purpose after: the merge still stands for its pull request, so it is not undone again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // PR #15 as above, merged with GitHub's own message: its title as the body, no "Reverts acme/shop#13". Its merge m brought
    // all of the feature back (undoing the rollback on m changes nothing); d took the plan page out after, on purpose.
    const r = ghSha()
    const f = ghSha()
    const m = ghSha()
    const d = ghSha()
    w.git.changeOnto.set(`${m}:${rolled}..${first}`, 'same')
    w.git.changeOnto.set(`${r}:${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${first}..${rolled}`, 'changed')
    w.git.remote.set('main', [
      { sha: d, subject: '先拿掉方案頁', parents: [m], files: ['src/plan.ts'], tree: 'bc'.padEnd(40, '9') },
      { sha: m, subject: 'Merge pull request #15 from acme/revert-13\n\nRevert "回滾 PRD-001"', parents: [rolled, f], files: ['src/plan.ts'], tree: 'bd'.padEnd(40, '9') },
      { sha: f, subject: '把漏掉的那一行放回來', parents: [r], files: ['src/plan.ts'] },
      { sha: r, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'be'.padEnd(40, '9') },
      ...(w.git.remote.get('main') ?? []),
    ])
    await notUndoneAgain(w, hub)
  })

  test('that merge in GitHub’s own words, a line of the feature edited on purpose after: not undone again, nor held over that edit', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // As above, d edited a line of the plan page after: undoing the rollback on the mainline now would clash there.
    const r = ghSha()
    const f = ghSha()
    const m = ghSha()
    const d = ghSha()
    w.git.changeOnto.set(`${m}:${rolled}..${first}`, 'same')
    w.git.changeOnto.set(`${r}:${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${rolled}..${first}`, ['src/plan.ts'])
    w.git.changeOnto.set(`${first}..${rolled}`, 'changed')
    w.git.remote.set('main', [
      { sha: d, subject: '改了方案頁的一行', parents: [m], files: ['src/plan.ts'], tree: 'bf'.padEnd(40, '9') },
      { sha: m, subject: 'Merge pull request #15 from acme/revert-13\n\nRevert "回滾 PRD-001"', parents: [rolled, f], files: ['src/plan.ts'], tree: 'c0'.padEnd(40, '9') },
      { sha: f, subject: '把漏掉的那一行放回來', parents: [r], files: ['src/plan.ts'] },
      { sha: r, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'c1'.padEnd(40, '9') },
      ...(w.git.remote.get('main') ?? []),
    ])
    await notUndoneAgain(w, hub)
  })

  test('a merge of GitHub’s Revert that resolved a clash its own way does not speak for the revert it brought in: one that left a part out is made whole, its clash held naming it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    // A hotfix h landed while the rollback stood; PR #15's revert r left a line out, and its merge m resolved a clash with h
    // its own way (undoing the rollback clashes on m, and on h too). Undoing it on the mainline clashes there.
    const h = ghSha()
    const r = ghSha()
    const m = ghSha()
    w.git.changeOnto.set(`${r}:${rolled}..${first}`, 'changed')
    w.git.changeOnto.set(`${h}:${rolled}..${first}`, ['src/plan.ts'])
    w.git.changeOnto.set(`${rolled}..${first}`, ['src/plan.ts'])
    w.git.changeOnto.set(`${first}..${rolled}`, ['src/plan.ts'])
    w.git.remote.set('main', [
      { sha: m, subject: 'Merge pull request #15 from acme/revert-13\n\nReverts acme/shop#13', parents: [h, r], files: ['src/plan.ts'], tree: 'ba'.padEnd(40, '9') },
      { sha: r, subject: `Revert "回滾 PRD-001" This reverts commit ${rolled}.`, parents: [rolled], files: ['src/plan.ts'], tree: 'bb'.padEnd(40, '9') },
      { sha: h, subject: 'hotfix: 方案頁旁邊的錯字', parents: [rolled], files: ['src/plan.ts'] },
      ...(w.git.remote.get('main') ?? []),
    ])
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held', 60)
    expect(recOf(w, 'PRD-001')?.why).toContain(`主幹上撤銷上次回滾的 commit（${r.slice(0, 7)}）放回來的內容和回滾前不一樣`)
    expect(undos(w)).toBe(0)
    expect(hub.merges).toHaveLength(2)
  })

  test('that merge in GitHub’s own words, then the whole feature taken out by hand with the line beside it fixed: taking it out again clashes, so crew reads the file, finds none of the feature’s lines there, and undoes the rollback, its clash held with the rollback kept to undo', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    handTakenOut(w, first, rolled, "export const plans = ['basic']\nexport const note = '方案說明（修正）'\n")
    expect((await press(w, `crew 上線：重新上線 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => !['preparing', 'testing'].includes(recOf(w, 'PRD-001')?.state ?? ''), 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', files: ['src/plan.ts'] })
    expect(shipOf(w, 'PRD-001')?.why).toContain('crew 撤銷上次的回滾時，和主幹 main 後來的改動衝突（src/plan.ts）：crew 不會自己解衝突')
    expect(rawRec(w, 'PRD-001')).toMatchObject({ undo: rolled, down: true })
    expect(undos(w)).toBe(0)
    expect(hub.prs).toHaveLength(2)
  })

  test('the same taken out by hand with a line of the feature kept there: crew reads that line on the mainline, so the rollback is not undone again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const { first, rolled } = await rolledBack(w, hub)
    handTakenOut(w, first, rolled, "export const plans = ['basic']\nexport function pickPlan(id: string) {\n  return plans.find(p => p === id) ?? 'basic'\n}\nexport const note = '方案說明（修正）'\n")
    await notUndoneAgain(w, hub)
  })

  test('a run on the version that comes in after the press, before gh merges it, takes its ［上線］ back just before the merge: nothing merged, the brain told once', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    const answer = w.gh.answer
    let armed = true
    let later = ''
    w.gh.answer = argv => {
      // The first look at the pull request after the press: a run failing TC-001 on the same version lands just now.
      if (armed && argv[1] === 'pr' && argv[2] === 'view') {
        armed = false
        const work = w.store.get(WORK) as Work1
        const f = work.features?.['PRD-001']
        const was = f?.ran
        later = `${was?.run ?? ''}-later`
        if (f !== undefined && was !== undefined) {
          const failing: Ran1 = { ...was, run: later, exit: 1, results: { ...was.results, 'TC-001': { ...was.results['TC-001'], result: 'failed' } } }
          w.store.set(WORK, { ...work, features: { ...work.features, 'PRD-001': { ...f, ran: failing } } })
        }
      }
      return answer?.(argv)
    }
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held', 30)
    expect(armed).toBe(false)
    expect(rawRec(w, 'PRD-001')).toMatchObject({ state: 'held', crew: true, pr: 12, run: later })
    expect(hub.merges).toEqual([])
    await passing(w, HEARTBEAT_MS)
    expect(shipOf(w, 'PRD-001')?.state).toBe('held')
    expect(hub.merges).toEqual([])
    expect(w.submitted.filter(s => s.text.includes('這個功能的 test case TC-001 沒有過')).length).toBe(1)
  })

  test('a pull request closed on GitHub is not carried into the next preparation: the hold after it names none, and the brain hears there is no open one', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    const first = recOf(w, 'PRD-001')?.sha
    // The person closes PR #12 on GitHub; the mainline moves; the tests on the next version fail TC-001.
    const pr12 = hub.prs[0]
    if (pr12 !== undefined) pr12.state = 'CLOSED'
    w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held' && recOf(w, 'PRD-001')?.sha !== first, 60)
    const card = shipOf(w, 'PRD-001')
    expect(card?.pr).toBeUndefined()
    expect(card?.url).toBeUndefined()
    expect(card?.why).toContain('crew 不會把壞掉的版本上線')
    expect(card?.why).not.toContain('PR #12')
    await passing(w, HEARTBEAT_MS)
    expect(w.submitted.some(s => s.text.includes('沒有開著的 PR，crew 也不會上線'))).toBe(true)
    expect(w.submitted.some(s => s.text.includes('PR #12 先不合併'))).toBe(false)
    expect(hub.merges).toEqual([])
    expect(hub.prs).toHaveLength(1)
    expect(hub.prs[0]?.state).toBe('CLOSED')
  })

  test('a pull request closed on GitHub when the person presses: crew merges nothing and prepares the version again with a pull request of its own', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    const pr12 = hub.prs[0]
    if (pr12 !== undefined) pr12.state = 'CLOSED'
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready' && shipOf(w, 'PRD-001')?.pr === 13, 60)
    expect(hub.merges).toEqual([])
    expect(hub.prs).toHaveLength(2)
    expect(hub.prs[0]?.state).toBe('CLOSED')
  })

  test('a pull request GitHub refused to merge and the person then closed there: the hold says so and links none, and ［重試］ prepares it with a pull request of its own', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    hub.refuse = 'GraphQL: Required status check "ci" is expected. (mergePullRequest)'
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'refused', 30)
    const pr12 = hub.prs[0]
    if (pr12 !== undefined) pr12.state = 'CLOSED'
    await passing(w, HEARTBEAT_MS)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 60)
    expect(shipOf(w, 'PRD-001')?.why).toBe('PR #12 在 GitHub 上被關掉了：要上線請按［重試］，crew 會重新準備，開一個新的 PR')
    expect(shipOf(w, 'PRD-001')?.pr).toBeUndefined()
    expect(shipOf(w, 'PRD-001')?.url).toBeUndefined()
    hub.refuse = ''
    expect((await press(w, 'crew 上線：重試 PRD-001'))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 13 })
    expect(hub.prs).toHaveLength(2)
    expect(hub.merges).toHaveLength(1)
  })

  test('a version up for the press whose pull request was closed on GitHub, taken back by a later run on it: the hold names no pull request and links none, the brain hears there is no open one, and the version goes up later by a pull request of its own', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    // The person closes PR #12 on GitHub; a later run on the same version fails TC-001.
    const pr12 = hub.prs[0]
    if (pr12 !== undefined) pr12.state = 'CLOSED'
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    const card = shipOf(w, 'PRD-001')
    expect(card).toMatchObject({ state: 'held', crew: true })
    expect(card?.pr).toBeUndefined()
    expect(card?.url).toBeUndefined()
    expect(card?.why).toContain('這個功能的測試沒有過（TC-001）：crew 不會把壞掉的版本上線。')
    expect(card?.why).not.toContain('PR #12')
    await passing(w, HEARTBEAT_MS)
    expect(w.submitted.filter(s => s.text.includes('沒有開著的 PR，crew 也不會上線'))).toHaveLength(1)
    expect(w.submitted.some(s => s.text.includes('PR #12 先不合併'))).toBe(false)
    // The same version tested again with every case passing: up it goes by a pull request of its own, PR #12 left closed.
    w.tests.stdout = '✓ TC-001 passes\n✓ TC-002 passes'
    w.tests.exitCode = 0
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 30)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 13 })
    expect(hub.prs).toHaveLength(2)
    expect(hub.prs[0]?.state).toBe('CLOSED')
    expect(hub.merges).toEqual([])
  })

  test('［重試］ on a version taken back from ready, its pull request closed on GitHub since: the hold names none and links none, and the brain hears there is no open one', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    w.tests.stdout = '✗ TC-001 fails\n✓ TC-002 passes'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held', 30)
    expect(shipOf(w, 'PRD-001')?.why).toContain('（PR #12 先不合併）')
    // The person closes PR #12 on GitHub, then presses ［重試］: the same version, TC-001 still failing there.
    const pr12 = hub.prs[0]
    if (pr12 !== undefined) pr12.state = 'CLOSED'
    const at = Number(rawRec(w, 'PRD-001')?.at)
    expect((await press(w, 'crew 上線：重試 PRD-001'))?.ok).toBe(true)
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held' && Number(rawRec(w, 'PRD-001')?.at) > at, 30)
    await passing(w, HEARTBEAT_MS)
    const card = shipOf(w, 'PRD-001')
    expect(card).toMatchObject({ state: 'held', crew: true })
    expect(card?.pr).toBeUndefined()
    expect(card?.url).toBeUndefined()
    expect(card?.why).toContain('crew 不會把壞掉的版本上線。')
    expect(card?.why).not.toContain('PR #12')
    expect(w.submitted.some(s => s.text.includes('沒有開著的 PR，crew 也不會上線'))).toBe(true)
    expect(hub.prs).toHaveLength(1)
    expect(hub.merges).toEqual([])
  })

  test('a later run on a version up for the press that the card noted had no result for TC-001: the card notes that run instead', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await upNoResult(w)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: NO_RESULT })
    const sha = recOf(w, 'PRD-001')?.sha
    const run = rawRec(w, 'PRD-001')?.run
    // The same version tested again: TC-001 passes there now.
    w.tests.stdout = '✓ TC-001 passes\n✓ TC-002 passes'
    w.tests.exitCode = 0
    await $.command.run(command('test'))
    await awaitShip(w, () => rawRec(w, 'PRD-001')?.run !== run, 30)
    expect(recOf(w, 'PRD-001')?.sha).toBe(sha)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12 })
    expect(shipOf(w, 'PRD-001')?.note).toBeUndefined()
    expect(hub.merges).toEqual([])
  })

  test('where crew cannot tell which version QA checked, a later run on the version up for the press brings the tests part of its note up to that run and keeps the rest', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    forgetQaSha(w, 'PRD-001')
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready', 60)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: `測試通過；${QA_UNKNOWN}` })
    const run = rawRec(w, 'PRD-001')?.run
    // The same version tested again: another feature's test case fails there now.
    w.tests.stdout = '✓ TC-001 passes\n✗ TC-002 fails'
    w.tests.exitCode = 1
    await $.command.run(command('test'))
    await awaitShip(w, () => rawRec(w, 'PRD-001')?.run !== run, 30)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: `這個版本上有測試沒過，但不是這個功能的 test case；${QA_UNKNOWN}` })
    // And again, every case passing: the tests part says so again, what crew could not tell stays.
    const again = rawRec(w, 'PRD-001')?.run
    w.tests.stdout = '✓ TC-001 passes\n✓ TC-002 passes'
    w.tests.exitCode = 0
    await $.command.run(command('test'))
    await awaitShip(w, () => rawRec(w, 'PRD-001')?.run !== again, 30)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: `測試通過；${QA_UNKNOWN}` })
    expect(hub.merges).toEqual([])
  })

  test('GitHub refusing the merge keeps what the preparation noted: the refused card still says TC-001 has no result, and the next press merges', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await upNoResult(w)
    hub.refuse = 'GraphQL: Required status check "ci" is expected. (mergePullRequest)'
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'refused', 30)
    expect(rawRec(w, 'PRD-001')?.note).toBe(NO_RESULT)
    expect(shipOf(w, 'PRD-001')?.note).toBe(NO_RESULT)
    hub.refuse = ''
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.merged !== undefined)
    expect(hub.merges).toHaveLength(2)
  })

  test('when gh cannot show the pull request at the press, crew merges nothing and the press is the person’s again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    hub.viewFails = 'HTTP 502: Bad Gateway'
    expect((await press(w, `crew 上線：確定 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.note?.includes('crew 看不到 PR') === true)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'ready', pr: 12, note: '測試通過；crew 看不到 PR #12 的狀態（gh 說：HTTP 502: Bad Gateway），沒有合併：好了之後請再按一次［上線］' })
    expect(hub.merges).toEqual([])
    hub.viewFails = ''
    await shipped(w, hub, 'PRD-001')
    expect(hub.merges).toHaveLength(1)
  })

  test('a rollback whose own deploy fails is said as such, and crew’s fix asks the tech lead why, the feature rolled back on the mainline', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    const first = await shipped(w, hub, 'PRD-001')
    hub.runs.set(first, ran('failure'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'failed')
    expect((await press(w, `crew 上線：回滾 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.state === 'merged')
    hub.runs.set(hub.prs[1]?.merge ?? '', ran('failure'))
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.back?.deploy?.state === 'failure')
    expect(shipOf(w, 'PRD-001')?.back).toMatchObject({ state: 'merged', pr: 13, deploy: { state: 'failure' } })
    expect((await press(w, `crew 上線：修正 PRD-001 ${shipOf(w, 'PRD-001')?.code ?? ''}`))?.ok).toBe(true)
    await awaitShip(w, () => told(w, '回滾後 CI 部署沒有成功'), 20)
    expect(told(w, `回滾後 CI 部署沒有成功（Deploy）。CI 的紀錄：${RUN}。請查出原因並修好，讓這個功能能重新上線。`)).toBe(true)
    expect(told(w, '這個功能上線後回滾了（回滾的 PR 已經合併到主幹）：只修這個功能，不要動其他功能。')).toBe(true)
  })

  test('a feature merged by its pull request has its test case steps moved to .crew/archive/ on a heartbeat after, the person told once, and the board read whole', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    const board = () => JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { id: string; test_cases: Record<string, unknown>[] }[] }
    const archived = () => [...w.disk.keys()].filter(p => p.startsWith(`${ROOT}/.crew/archive/`))
    const moves = () => w.toasts.filter(t => t.includes('搬到了 .crew/archive/'))
    // Heartbeats before it goes live: nothing live, nothing moved.
    await passing(w, HEARTBEAT_MS * 2)
    expect(archived()).toEqual([])
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await shipped(w, hub, 'PRD-001')
    await passing(w, HEARTBEAT_MS * 2)
    expect(archived()).toEqual([expect.stringMatching(/\/\.crew\/archive\/PRD-001-[0-9a-f]{6}\.json$/)])
    const name = archived()[0]?.split('/').at(-1)
    expect(board().prd_items.find(i => i.id === 'PRD-001')?.test_cases[0]).toMatchObject({ steps: [], expected: '', crew_archived: name })
    // PRD-002 waits for the person: its cases stay on the board.
    expect(board().prd_items.find(i => i.id === 'PRD-002')?.test_cases[0]).toMatchObject({ steps: ['s'], expected: 'e' })
    expect(board().prd_items.find(i => i.id === 'PRD-002')?.test_cases[0]?.crew_archived).toBeUndefined()
    expect(moves()).toHaveLength(1)
    expect(moves()[0]).toContain('crew 把 1 個已上線功能的設計稿、test case 步驟和任務細節搬到了 .crew/archive/')
    // PRD-002 is done and waits its turn to go live: not one crew could not confirm.
    expect(moves()[0]).not.toContain('另外有')
    // Its card and record read the same as before the move.
    expect(shipOf(w, 'PRD-001')?.merged).toBe((hub.prs[0]?.merge ?? '').slice(0, 7))
    await passing(w, HEARTBEAT_MS * 2)
    expect(moves()).toHaveLength(1)
  })

  test("a feature whose version is on the mainline already (the person merged it themselves) has its test case steps moved to .crew/archive/ on a heartbeat after", async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    await handed($, w)
    const board = () => JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { id: string; test_cases: Record<string, unknown>[] }[] }
    const archived = () => [...w.disk.keys()].filter(p => p.startsWith(`${ROOT}/.crew/archive/`))
    const moves = () => w.toasts.filter(t => t.includes('搬到了 .crew/archive/'))
    await passing(w, HEARTBEAT_MS * 2)
    expect(archived()).toEqual([])
    // The person merged PRD-001's branch into main on their own, before passing it.
    const branch = (w.store.get(`work:${ROOT}:docs/PRD.md`) as { features?: Record<string, { branch: string }> } | undefined)?.features?.['PRD-001']?.branch ?? ''
    expect(w.git.branches.get(branch)?.length ?? 0).toBeGreaterThan(0)
    w.git.remote.set('main', [...(w.git.branches.get(branch) ?? [])])
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'merged')
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'merged', deploy: { state: 'unknown', why: '主幹 main 上已經有這個版本：crew 沒有開 PR，部署的狀態請到 CI 看' } })
    await passing(w, HEARTBEAT_MS * 2)
    expect(archived()).toEqual([expect.stringMatching(/\/\.crew\/archive\/PRD-001-[0-9a-f]{6}\.json$/)])
    const name = archived()[0]?.split('/').at(-1)
    expect(board().prd_items.find(i => i.id === 'PRD-001')?.test_cases[0]).toMatchObject({ steps: [], expected: '', crew_archived: name })
    expect(board().prd_items.find(i => i.id === 'PRD-002')?.test_cases[0]?.crew_archived).toBeUndefined()
    expect(moves()).toHaveLength(1)
  })

  /** The person's repo on a remote that is not GitHub: crew ships nothing itself, and the card asks the person to take a passed feature live their own way. */
  const notGithub = (w: W) => {
    lay(w)
    w.git.config.set('remote.origin.url', 'git@gitlab.example.com:acme/shop.git')
  }
  const NOT_GITHUB = '遠端 origin 不在 GitHub：crew 只會用 GitHub 的 PR 上線，這個功能請照你們平常的方式上線。合進主幹之後，請在這台電腦更新主幹（git fetch 或 git pull），crew 下一次例行檢查就會把它記成已上線'
  const NO_REMOTE = '這個 repo 沒有遠端（remote）：crew 只會用 GitHub 的 PR 上線，請照你們平常的方式上線。crew 要從遠端的主幹才看得出功能有沒有上線，所以沒有遠端時，你們上線之後這張卡片也不會改成已上線'
  const BY_HAND = '主幹 main 上已經有這個功能的修改：是你們自己合進去的，crew 沒有開 PR，部署的狀態請照你們平常的方式確認'
  const pageText = (w: W): string => [...w.disk.entries()].filter(([p]) => p.includes('/designs/') && p.endsWith('.html')).map(([, t]) => t).join('\n')
  /**
   * The bar above a feature's card, as the page's own script has it (the test kit runs no page script): a card whose ship is
   * live in the page's shipLive (deploying, live, failed, unknown) says its work is on the mainline, through mainCap, before
   * any word of crew's branch. Holds for the page crew wrote; the card's ship, as crew hands it, is checked beside it.
   */
  const mainBar = (w: W): void => {
    const page = pageText(w)
    expect(page).toContain("function shipLive(s) { return !!s && (s.state === 'deploying' || s.state === 'live' || s.state === 'failed' || s.state === 'unknown'); }")
    expect(page).toContain("function mainCap(s, run, none) { return shipLive(s) && !(s.back && s.back.state === 'merged') ? '這個功能的修改已經合進主幹' + (s.main ? ' ' + s.main : '') + '，在主幹上' + run + (none ? '' : ' ') + '就看得到。' : ''; }")
    expect(page).toContain("var onMain = mainCap(a.ship, run, none);\n    box.append(el('p', { class: 'cap', text: onMain || ((mine ? ")
  }

  test('a feature held as its remote is not on GitHub stays as it is while its work is not on the mainline: the card still asks the person to take it live, and nothing is moved', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    notGithub(w)
    await handed($, w)
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held')
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    await passing(w, HEARTBEAT_MS * 3)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    expect([...w.disk.keys()].filter(p => p.startsWith(`${ROOT}/.crew/archive/`))).toEqual([])
    expect(w.toasts.some(t => t.includes('.crew/archive/'))).toBe(false)
  })

  test('a feature held as its remote is not on GitHub, its work then merged into the mainline by the person as the card asked: taken as live on a heartbeat, its card says so, and its big fields are moved with no word of features without a record', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    notGithub(w)
    await handed($, w)
    const board = () => JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: { id: string; test_cases: Record<string, unknown>[] }[] }
    const archived = () => [...w.disk.keys()].filter(p => p.startsWith(`${ROOT}/.crew/archive/`))
    const moves = () => w.toasts.filter(t => t.includes('搬到了 .crew/archive/'))
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held')
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    // The person merges PRD-001's branch into main and pushes it: the tracking ref moves with the push.
    const work = w.store.get(`work:${ROOT}:docs/PRD.md`) as { features?: Record<string, { branch: string }>; tasks?: Record<string, { branch: string }> } | undefined
    const line = [...(w.git.branches.get(work?.features?.['PRD-001']?.branch ?? '') ?? [])]
    for (const c of w.git.branches.get(work?.tasks?.['TASK-001']?.branch ?? '') ?? []) if (!line.some(x => x.sha === c.sha)) line.push(c)
    expect(line.length).toBeGreaterThan(0)
    w.git.remote.set('main', [...line])
    w.git.branches.set('refs/remotes/origin/main', [...line])
    await passing(w, HEARTBEAT_MS * 3)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'merged', sha: line[0]?.sha, deploy: { state: 'unknown', why: BY_HAND } })
    // The card: gone live, no longer one to take live, nor one waiting for the person.
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'unknown', main: 'main', deploy: { state: 'unknown', why: BY_HAND } })
    expect(shipOf(w, 'PRD-001')?.why).toBeUndefined()
    // The card's bar: the page's shipLive takes unknown as live, so it reads 這個功能的修改已經合進主幹 main，在主幹上就看得到。
    mainBar(w)
    // Moved, said once, with no word of features without a record (PRD-002 waits for the person on its own branch).
    expect(archived()).toEqual([expect.stringMatching(/\/\.crew\/archive\/PRD-001-[0-9a-f]{6}\.json$/)])
    expect(board().prd_items.find(i => i.id === 'PRD-001')?.test_cases[0]).toMatchObject({ steps: [], expected: '' })
    expect(board().prd_items.find(i => i.id === 'PRD-002')?.test_cases[0]?.crew_archived).toBeUndefined()
    expect(moves()).toHaveLength(1)
    expect(moves()[0]).not.toContain('另外有')
    // PRD-002, not merged, stays as it was.
    await pass(w, 'PRD-002')
    await awaitShip(w, () => recOf(w, 'PRD-002')?.state === 'held')
    await passing(w, HEARTBEAT_MS * 2)
    expect(recOf(w, 'PRD-002')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    expect(moves()).toHaveLength(1)
  })

  test('a feature merged into the mainline by hand while this session stops leading (decision 4): the session that follows by then writes nothing of it; once it leads again, it is taken as live', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    notGithub(w)
    await handed($, w)
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held')
    const work = w.store.get(`work:${ROOT}:docs/PRD.md`) as { features?: Record<string, { branch: string }>; tasks?: Record<string, { branch: string }> } | undefined
    const line = [...(w.git.branches.get(work?.features?.['PRD-001']?.branch ?? '') ?? [])]
    for (const c of w.git.branches.get(work?.tasks?.['TASK-001']?.branch ?? '') ?? []) if (!line.some(x => x.sha === c.sha)) line.push(c)
    // git's look whether the feature's work is on the mainline takes a minute: meanwhile another session takes the lead.
    w.slow.git = { has: 'merge-base --is-ancestor', ms: 60_000, held: 0, after: 'shipped:' }
    w.git.remote.set('main', [...line])
    w.git.branches.set('refs/remotes/origin/main', [...line])
    for (let n = 0; n < 40 && w.slow.git.held === 0; n++) {
      await w.clock.advance(10_000)
      await settle()
    }
    expect(w.slow.git.held).toBe(1)
    const key = `helm:${ROOT}`
    const other = { v: 1, seat: 'other-seat', name: '桌面版（~/repo）', since: w.clock.now(), gen: 2, why: 'takeover' }
    const otherLeads = async (ms: number) => {
      for (let t = 0; t < ms; t += 30_000) {
        w.store.set(key, { ...other, at: w.clock.now() })
        await w.clock.advance(30_000)
        await settle()
      }
    }
    await otherLeads(90_000)
    expect((w.store.get(key) as { seat?: string }).seat).toBe('other-seat')
    // The look ended once this session followed: the record stays as it was, and stays so at the heartbeats that follow.
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    await otherLeads(HEARTBEAT_MS * 2)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    expect(w.prompts.some(p => p.includes('使用者自己合進去的'))).toBe(false)
    // The other session ends: this one leads again, and its own heartbeat takes the feature as live.
    w.store.delete(key)
    await w.clock.advance(5_000)
    await settle()
    expect((w.store.get(key) as { seat?: string } | undefined)?.seat).not.toBe('other-seat')
    for (let n = 0; n < 4 && recOf(w, 'PRD-001')?.state !== 'merged'; n++) await passing(w, HEARTBEAT_MS)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'merged', sha: line[0]?.sha, deploy: { state: 'unknown', why: BY_HAND } })
  })

  test('a feature held as its remote is not on GitHub, merged on the remote’s own page: crew does not fetch on its heartbeats, so it stays held, its card asking the person to update the mainline here; once the tracking ref moves (the person fetched), the next heartbeat takes it as live', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    notGithub(w)
    await handed($, w)
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held')
    const work = w.store.get(`work:${ROOT}:docs/PRD.md`) as { features?: Record<string, { branch: string }>; tasks?: Record<string, { branch: string }> } | undefined
    const line = [...(w.git.branches.get(work?.features?.['PRD-001']?.branch ?? '') ?? [])]
    for (const c of w.git.branches.get(work?.tasks?.['TASK-001']?.branch ?? '') ?? []) if (!line.some(x => x.sha === c.sha)) line.push(c)
    expect(line.length).toBeGreaterThan(0)
    const fetched = w.git.fetches.length
    // Merged on the remote's web page: only the remote moves, not this machine's tracking ref.
    w.git.remote.set('main', [...line])
    await passing(w, HEARTBEAT_MS * 3)
    expect(w.git.fetches.length).toBe(fetched)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NOT_GITHUB })
    // The person runs git fetch here, as the card says: only the tracking ref moves.
    w.git.branches.set('refs/remotes/origin/main', [...line])
    await passing(w, HEARTBEAT_MS * 2)
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'merged', sha: line[0]?.sha, deploy: { state: 'unknown', why: BY_HAND } })
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'unknown', main: 'main' })
  })

  test('a feature held as the repo has no remote: its card says crew cannot see the mainline, so the card stays as it is after the person takes it live', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    await handed($, w)
    expect(await pass(w, 'PRD-001')).toBe('crew 記下了：PRD-001 通過。')
    await awaitShip(w, () => recOf(w, 'PRD-001')?.state === 'held')
    expect(recOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NO_REMOTE })
    await passing(w, HEARTBEAT_MS * 3)
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'held', why: NO_REMOTE })
  })

  test('a feature gone live whose rollback then merged: the bar above its card no longer says its work is on the mainline, as the rollback took it off; one not rolled back still says so', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await rolledBack(w, hub)
    // The card crew hands the page: live as the page's shipLive reads it (failed), its rollback merged.
    expect(shipOf(w, 'PRD-001')).toMatchObject({ state: 'failed', main: 'main', back: { state: 'merged', deploy: { state: 'success' } } })
    // The page's mainCap (the test kit runs no page script, nor code made from text): a ship whose rollback merged gets no
    // mainline words, so the bar says crew's branch as before; any other live one still says its work is on the mainline.
    const page = pageText(w)
    expect(page).toContain("function mainCap(s, run, none) { return shipLive(s) && !(s.back && s.back.state === 'merged') ? '這個功能的修改已經合進主幹'")
    expect(page).not.toContain("function mainCap(s, run, none) { return shipLive(s) ? ")
    expect(page).toContain("var onMain = mainCap(a.ship, run, none);\n    box.append(el('p', { class: 'cap', text: onMain || ((mine ? '這個功能在 crew 的分支 ' + br.name")
  })
})
