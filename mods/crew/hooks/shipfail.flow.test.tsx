import { describe, expect, test as kitTest } from 'claude-code/testing'
import type { Engine, TestRest } from 'claude-code/testing'

import { APP_CMD, APP_URL, approve, checked, command, designed, done, paneText, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * Going live when what crew runs does not run to an end: gh stopped past its
 * time is said as such (never as a machine without gh), a merge gh was stopped
 * on is said as one crew cannot tell went through, a merge that broke off
 * gives the line in the repo's own way of merging, a branch crew cannot move
 * is held and counted (not prepared again every minute), and the fetch of the
 * mainline as work starts gives up on a host that does not answer.
 */

/** Every test here runs crew's whole flow up to a ship, the page open: the kit's 5 s ends them on a busy machine. */
const test = (name: string, ...rest: TestRest) =>
  rest.length === 1 ? kitTest(name, { timeoutMs: 60_000 }, rest[0]) : kitTest(name, { timeoutMs: 60_000, ...rest[0] }, rest[1])

type W = ReturnType<typeof world>

const ONE_EACH = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
]

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', [...SPLIT])
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [
    { op: 'add_test_case', criteria: ['AC-001'], title: '選方案', steps: ['s'], expected: 'e' },
    { op: 'add_test_case', criteria: ['AC-002'], title: '取消', steps: ['s'], expected: 'e' },
  ])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', ONE_EACH)
  await done($, 'a-techlead-4')
}

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await tested()
}

const drain = async ($: Engine) => {
  await settle()
  await paneText($, undefined)
  await settle()
}

const builderOf = (w: W, task: string): string => {
  const i = w.spawned.findIndex(x => x.subagentType === 'crew:fullstack' && x.prompt.includes(`請實作 ${task}`))
  return i === -1 ? (w.sent.filter(x => x.text.includes(`請實作 ${task}`)).at(-1)?.to ?? '') : `a-fullstack-${i + 1}`
}

type Ship = { state: string; why?: string; cmds?: string[]; pr?: number; deploy?: { state: string; why?: string }; code: string }
type Card = { feature: string; code: string; ship?: Ship }

const cardOf = (w: W, feature: string): Card | undefined => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: Card[] }
  return data.accept?.find(a => a.feature === feature)
}
const shipOf = (w: W, feature: string): Ship | undefined => cardOf(w, feature)?.ship

/** A feature's ship record as crew stored it. */
const recOf = (w: W, feature: string) =>
  (w.store.get(`shipped:${ROOT}:docs/PRD.md`) as Record<string, { state: string; why?: string; tries?: number; sha?: string; method?: string; cmds?: string[] }> | undefined)?.[feature]

const until = async (w: W, cond: () => boolean, most = 90) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

let sent = 0
const press = async (w: W, text: string) => {
  sent += 1
  const id = `f-${sent}`
  w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
  w.web.say({ t: 'decide', client: 'c-local-0001', id, text, via: 'local' })
  await until(w, () => w.web.answers().some(a => a.id === id), 30)
  return w.web.answers().find(a => a.id === id)
}

/** Waits for `cond` with the page open, fifteen seconds of the clock at a time. */
const awaitShip = async (w: W, cond: () => boolean, most = 40) => {
  for (let n = 0; n < most && !cond(); n++) {
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
    await w.clock.advance(15_000)
    await settle()
  }
}

const INIT = 'c0ffee'.padEnd(40, '0')

/** The person's repo on GitHub: its mainline `main`, fetched once. */
const lay = (w: W) => {
  const base = w.git.branches.get('HEAD') ?? []
  w.git.config.set('remote.origin.url', 'git@github.com:acme/shop.git')
  w.git.remote.set('main', [...base])
  w.git.branches.set('refs/remotes/origin/main', [...base])
}

type Pr = { number: number; from: string; base: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; head?: string; merge?: string }

let made = 0
const ghSha = (): string => {
  made += 1
  return `bf${made.toString(16).padStart(5, '0')}`
}

/**
 * GitHub as gh tells crew of it (as in ship.flow.test.tsx): `refuse`, what it
 * says when it refuses a merge; `squashOnly`, a repo that allows squash alone;
 * `stuck`, the gh runs (by their first two words) stopped past their time.
 */
const github = (w: W) => {
  const hub = { prs: [] as Pr[], runs: new Map<string, unknown[]>(), refuse: '', merges: [] as string[][], next: 12, squashOnly: false, stuck: new Set<string>() }
  const headOf = (p: Pr): string | undefined => (p.state === 'OPEN' ? w.git.remote.get(p.from)?.[0]?.sha : p.head)
  w.gh.answer = argv => {
    const [, a, b] = argv
    if (hub.stuck.has(`${a} ${b}`)) return { deny: `Command timed out after 60000ms: gh ${a} ${b}` }
    const arg = (name: string) => argv[argv.indexOf(name) + 1] ?? ''
    const url = (n: number) => `https://github.com/acme/shop/pull/${n}`
    if (a === 'pr' && b === 'list') return { stdout: JSON.stringify(hub.prs.filter(p => p.state === 'OPEN' && p.from === arg('--head') && p.base === arg('--base')).map(p => ({ number: p.number, url: url(p.number) }))) }
    if (a === 'pr' && b === 'create') {
      const p: Pr = { number: hub.next, from: arg('--head'), base: arg('--base'), state: 'OPEN' }
      hub.next += 1
      hub.prs.push(p)
      return { stdout: `${url(p.number)}\n` }
    }
    const p = hub.prs.find(x => x.number === Number(argv[3]))
    if (a === 'pr' && b === 'view') return p === undefined ? { exitCode: 1, stderr: 'no pull requests found' } : { stdout: JSON.stringify({ state: p.state, headRefOid: headOf(p), mergeCommit: p.merge === undefined ? null : { oid: p.merge } }) }
    if (a === 'pr' && b === 'merge') {
      hub.merges.push([...argv])
      if (p === undefined) return { exitCode: 1, stderr: 'no pull requests found' }
      if (hub.refuse !== '') return { exitCode: 1, stderr: hub.refuse }
      const main = w.git.remote.get(p.base) ?? []
      const head = headOf(p) ?? ''
      const sha = ghSha()
      w.git.remote.set(p.base, [{ sha, subject: `Merge pull request #${p.number} from acme/${p.from}`, parents: [main[0]?.sha ?? '', head] }, ...main])
      p.head = head
      p.state = 'MERGED'
      p.merge = sha
      return { stdout: `✓ Merged pull request #${p.number}\n` }
    }
    if (a === 'repo' && b === 'view') return { stdout: JSON.stringify({ mergeCommitAllowed: !hub.squashOnly, squashMergeAllowed: true, rebaseMergeAllowed: false }) }
    if (a === 'run' && b === 'list') return { stdout: JSON.stringify(hub.runs.get(arg('--commit')) ?? []) }
    return undefined
  }
  return hub
}

const taskBranch = (w: W, task: string): string | undefined =>
  (w.store.get(`work:${ROOT}:docs/PRD.md`) as { tasks?: Record<string, { branch: string }> } | undefined)?.tasks?.[task]?.branch

let turns = 0
const frame = async ($: Engine) => {
  turns += 1
  await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-shipfail-${turns}`, reason: 'answer' } as never)
  await settle()
}

/** Both tasks built and merged into their features' branches, QA's checks done, the features waiting for the person; no staging. */
const handed = async ($: Engine, w: W) => {
  await start($)
  await $.command.run(command(`start-command ${APP_CMD}`))
  await $.command.run(command(`app-url ${APP_URL}`))
  await planned($)
  for (const task of ['TASK-001', 'TASK-002']) {
    for (let n = 0; n < 10 && (taskBranch(w, task) === undefined || builderOf(w, task) === ''); n++) await frame($)
    w.commit(`${task}: 做好了`, taskBranch(w, task) ?? '')
    await done($, builderOf(w, task))
    await approve($, task)
    await drain($)
  }
  await checked($)
  await until(w, () => cardOf(w, 'PRD-001') !== undefined && cardOf(w, 'PRD-002') !== undefined, 30)
  expect((await press(w, 'crew staging：沒有'))?.ok).toBe(true)
}

const pass = async (w: W, feature: string) => (await press(w, `crew 驗收：通過 ${feature}\n代碼 ${cardOf(w, feature)?.code ?? ''}`))?.text ?? ''

const confirm = async (w: W, feature: string) => (await press(w, `crew 上線：確定 ${feature} ${shipOf(w, feature)?.code ?? ''}`))?.ok

/** crew's reads of the mainline for going live (readArgv: nothing written to FETCH_HEAD). */
const mainReads = (w: W): number => w.git.fetches.filter(f => f.argv.includes('--no-write-fetch-head') && f.argv.includes('+refs/heads/main:refs/remotes/origin/main')).length

/** The mainline moved on GitHub since the features were built: going live merges it into the feature's branch first. */
const mainMoved = (w: W) => {
  w.git.remote.set('main', [{ sha: ghSha(), subject: '別人的改動', parents: [INIT] }, ...(w.git.remote.get('main') ?? [])])
}

/**
 * The person confirms PRD-001 ready, and crew's merge breaks off before gh is
 * asked to merge: crew is held at its first look at whether the mainline is in
 * the version to merge, and the work record cannot be read once it goes on.
 */
const mergeBreaksOff = async (w: W) => {
  const trunk = w.git.remote.get('main')?.[0]?.sha ?? ''
  const sha = recOf(w, 'PRD-001')?.sha ?? ''
  w.slow.git = { has: `merge-base --is-ancestor ${trunk} ${sha}`, ms: 2_000, held: 0 }
  expect(await confirm(w, 'PRD-001')).toBe(true)
  await until(w, () => w.slow.git.held === 1, 30)
  expect(w.slow.git.held).toBe(1)
  w.broken.storeReads = `work:${ROOT}:`
  await w.clock.advance(2_000)
  await settle()
  await until(w, () => recOf(w, 'PRD-001')?.state === 'refused', 10)
  w.broken.storeReads = ''
  await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'refused')
}

describe('gh that does not run to an end', () => {
  test('gh stopped past its time as crew opens the pull request: the card says gh did not answer in time, not that this machine has no gh', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    hub.stuck.add('pr list')
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held')
    expect(shipOf(w, 'PRD-001')?.state).toBe('held')
    expect(shipOf(w, 'PRD-001')?.why).toContain('gh（GitHub CLI）超過時間沒有回應（網路或 GitHub）')
    expect(shipOf(w, 'PRD-001')?.why).not.toContain('沒有 gh')
  })

  test('no gh on this machine as crew opens the pull request: the card says so, as before', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    await handed($, w)
    w.gh.missing = true
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held')
    expect(shipOf(w, 'PRD-001')?.why).toContain('這台電腦沒有 gh（GitHub CLI），crew 沒辦法開 PR')
  })

  test('gh stopped past its time on the merge: the card says crew cannot tell whether the merge went through, and to look at the pull request; never that GitHub refused it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    hub.stuck.add('pr merge')
    expect(await confirm(w, 'PRD-001')).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'refused')
    expect(shipOf(w, 'PRD-001')?.why).toContain('crew 不確定合併有沒有送出')
    expect(shipOf(w, 'PRD-001')?.why).toContain('請到 GitHub 看這個 PR')
    expect(shipOf(w, 'PRD-001')?.why).not.toContain('GitHub 拒絕')
    expect(shipOf(w, 'PRD-001')?.why).not.toContain('沒有 gh')
  })

  test('gh stopped past its time as crew looks at the deploy: the deploy is unknown because gh did not answer in time; with no gh it says so, as before', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    hub.stuck.add('run list')
    expect(await confirm(w, 'PRD-001')).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.deploy?.state === 'unknown')
    expect(shipOf(w, 'PRD-001')?.deploy?.why).toContain('gh（GitHub CLI）超過時間沒有回應（網路或 GitHub）')
    expect(shipOf(w, 'PRD-001')?.deploy?.why).not.toContain('沒有 gh')
    hub.stuck.delete('run list')
    w.gh.missing = true
    await awaitShip(w, () => (shipOf(w, 'PRD-001')?.deploy?.why ?? '').includes('沒有 gh'), 60)
    expect(shipOf(w, 'PRD-001')?.deploy).toMatchObject({ state: 'unknown', why: '這台電腦沒有 gh（GitHub CLI）：crew 看不到部署的狀態' })
  })
})

describe('a merge that breaks off', () => {
  test('before crew knows how the repo merges: the line for the person names no way of merging (gh asks), never --merge on a repo that allows squash alone', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    hub.squashOnly = true
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    await mergeBreaksOff(w)
    expect(shipOf(w, 'PRD-001')?.why).toContain('crew 合併時出錯')
    expect(shipOf(w, 'PRD-001')?.cmds).toEqual(['gh pr merge 12 -R acme/shop'])
    expect(hub.merges).toEqual([])
  })

  test('once crew knows how the repo merges (a merge GitHub refused before): the line for the person merges that way', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    const hub = github(w)
    hub.squashOnly = true
    await handed($, w)
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'ready')
    hub.refuse = 'X Pull request acme/shop#12 is not mergeable: the base branch policy prohibits the merge.'
    expect(await confirm(w, 'PRD-001')).toBe(true)
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'refused')
    expect(shipOf(w, 'PRD-001')?.cmds).toEqual(['gh pr merge 12 -R acme/shop --squash'])
    expect(recOf(w, 'PRD-001')?.method).toBe('squash')
    hub.refuse = ''
    await mergeBreaksOff(w)
    expect(shipOf(w, 'PRD-001')?.why).toContain('crew 合併時出錯')
    expect(shipOf(w, 'PRD-001')?.cmds).toEqual(['gh pr merge 12 -R acme/shop --squash'])
    expect(hub.merges).toHaveLength(1)
  })
})

describe('a branch crew cannot move as it brings it up to the mainline', () => {
  test('the branch standing where it was (a .lock left behind): held with what git says and what to do, counted as a try, not prepared again every minute', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    await handed($, w)
    mainMoved(w)
    w.git.refFails.set('crew/prd-prd-001', "fatal: cannot lock ref 'refs/heads/crew/prd-prd-001': Unable to create '/repo/.git/refs/heads/crew/prd-prd-001.lock': File exists.")
    await pass(w, 'PRD-001')
    await awaitShip(w, () => shipOf(w, 'PRD-001')?.state === 'held')
    const why = shipOf(w, 'PRD-001')?.why ?? ''
    expect(why).toContain('crew 動不了這條分支 crew/prd-prd-001')
    expect(why).toContain('File exists')
    expect(why).toContain('.lock')
    expect(why).not.toContain('又有新的改動')
    expect(recOf(w, 'PRD-001')?.tries).toBe(1)
    // Minutes on, the page open: crew does not read the mainline and prepare it again by itself.
    const reads = mainReads(w)
    for (let n = 0; n < 12; n++) {
      w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
      await w.clock.advance(15_000)
      await settle()
    }
    expect(mainReads(w)).toBe(reads)
    expect(recOf(w, 'PRD-001')?.tries).toBe(1)
  })

  test('the branch moved meanwhile (a commit came onto it): prepared again a minute later, no try counted, as before', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    await handed($, w)
    mainMoved(w)
    w.slow.git = { has: 'update-ref refs/heads/crew/prd-prd-001', ms: 30_000, held: 0 }
    await pass(w, 'PRD-001')
    await until(w, () => w.slow.git.held === 1, 60)
    expect(w.slow.git.held).toBe(1)
    w.commit('別人推上來的改動', 'crew/prd-prd-001')
    await until(w, () => recOf(w, 'PRD-001')?.state === 'held', 40)
    expect(recOf(w, 'PRD-001')?.why).toBe('這個功能的分支在 crew 準備的時候又有新的改動：crew 一分鐘後再準備一次')
    expect(recOf(w, 'PRD-001')?.tries).toBeUndefined()
    const reads = mainReads(w)
    await until(w, () => mainReads(w) > reads, 90)
    expect(mainReads(w)).toBeGreaterThan(reads)
  })
})

describe('the fetch of the mainline as work starts', () => {
  test('gives up on an ssh host that does not answer, and never asks for a password', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    github(w)
    await start($)
    await planned($)
    await settle()
    const first = w.git.fetches.find(f => f.argv.includes('+refs/heads/main:refs/remotes/origin/main') && !f.argv.includes('--no-write-fetch-head'))
    expect(first?.argv).toContain('core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15')
    expect(first?.env).toEqual(expect.objectContaining({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never' }))
  })
})
