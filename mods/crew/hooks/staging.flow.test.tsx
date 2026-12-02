import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { STOPPED_WATCHING } from './staging'
import { APP_CMD, APP_URL, approve, build, checked, command, designed, done, paneText, paneUi, PLAN, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * Each feature accepted on staging: crew looks in the repo for how the
 * project goes up to staging and the person says it once (or that there is
 * none). A feature QA checked on a branch of its own is merged into the
 * staging branch and pushed, never rewriting it; its card says where to
 * accept it and why, links the page on staging, names the shared tasks it
 * took along and how the deploy goes. A clash or a refused push leaves that
 * feature alone on this machine, with why and the lines to do it by hand.
 */

type W = ReturnType<typeof world>

const ONE_EACH = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'] },
]

const planned = async ($: Engine, plan: readonly unknown[] = ONE_EACH) => {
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

type Stage = {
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
const cardOf = (w: W, feature: string) => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  const data = JSON.parse(w.disk.get(file) ?? '{}') as { accept?: { feature: string; open?: unknown; stage?: Stage }[] }
  return data.accept?.find(a => a.feature === feature)
}
const stageOf = (w: W, feature: string): Stage | undefined => cardOf(w, feature)?.stage

/** Lets crew go on, a second of the clock at a time, until `cond` (or the most it waits). */
const until = async (w: W, cond: () => boolean, most = 90) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

let sent = 0
/** The person presses on crew's web page, on this computer or from another device on the tailnet. */
const press = async (w: W, text: string, via: 'local' | 'tailnet' = 'local') => {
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
const passing = async (w: W, ms: number) => {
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
const quiet = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += HEARTBEAT_MS) {
    w.web.say({ t: 'bye', client: 'c-local-0001' })
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
  }
}

/** A page of crew's open again: its server says hello, taken in before the clock moves on. */
const opened = async (w: W) => {
  w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
  await settle()
}

/** Every page of crew's closed, here and on the tailnet: its server says goodbye for each. */
const closed = async (w: W) => {
  for (const client of ['c-local-0001', 'c-phone-0001']) w.web.say({ t: 'bye', client })
  await settle()
}

/**
 * crew's clock moves on by `ms`, a heartbeat at a time, the page's tab in the
 * background: its server says so at each (its wait for the next line, as any
 * hook's, has ten seconds).
 */
const inBackground = async (w: W, ms: number) => {
  for (let t = 0; t < ms; t += HEARTBEAT_MS) {
    w.web.say({ t: 'vis', client: 'c-local-0001', visible: false })
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
  }
}

/** crew's reads of the staging branch from the remote: each fetch into its tracking ref. */
const READ_SPEC = '+refs/heads/staging:refs/remotes/origin/staging'
const readsOf = (w: W) => w.git.fetches.filter(f => f.argv.at(-1) === READ_SPEC)
const removedOf = (w: W): number | undefined => (staged(w)['PRD-001'] as { removed?: number } | undefined)?.removed

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `c-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>
const typed = async ($: Engine, args: string, kind = 'composer'): Promise<string> => ((await $.command.run({ ...command(args), origin: { kind } } as never)) as { text: string }).text

const STAGING = 'https://staging.shop.example'
const INIT = 'c0ffee'.padEnd(40, '0')
/** What git says of a push staging moved on from meanwhile (as the fake keeps turning it down). */
const RACED = "To github.com:acme/shop.git\n ! [rejected]        staging -> staging (fetch first)\nerror: failed to push some refs to 'github.com:acme/shop.git'"

/** The person's repo: a remote on GitHub with a staging branch, a workflow that deploys on a push to it, and a README naming where it is seen. */
const lay = (w: W) => {
  const base = w.git.branches.get('HEAD') ?? []
  w.git.config.set('remote.origin.url', 'git@github.com:acme/shop.git')
  w.git.remote.set('staging', [...base])
  w.git.branches.set('refs/remotes/origin/staging', [...base])
  w.git.listed = ['.github/workflows/deploy.yml', 'README.md']
  w.git.blobs.set('.github/workflows/deploy.yml', 'name: deploy\non:\n  push:\n    branches: [staging]\n')
  w.git.blobs.set('README.md', `# Shop\n\nStaging: ${STAGING}/login\n`)
}

/** The branch crew made for a task, once it started its builder there. */
const taskBranch = (w: W, task: string): string | undefined =>
  (w.store.get(`work:${ROOT}:docs/PRD.md`) as { tasks?: Record<string, { branch: string }> } | undefined)?.tasks?.[task]?.branch

let turns = 0
/** The brain's turn ends: the engine's next frame, where crew starts the builder a merge let start. */
const frame = async ($: Engine) => {
  turns += 1
  await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-staging-${turns}`, reason: 'answer' } as never)
  await settle()
}

/** The tasks built (each on the branch crew made for it, merged into its feature's), then QA checks what they finish: the features wait for the person on crew's web page. */
const handed = async ($: Engine, w: W, o: { tasks?: readonly string[]; plan?: readonly unknown[] } = {}) => {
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

const kept = (w: W) => w.store.get(`staging:${ROOT}`) as Record<string, unknown> | undefined
const staged = (w: W) => (w.store.get(`staged:${ROOT}:docs/PRD.md`) ?? {}) as Record<string, { state: string; merge?: string; sha: string }>
const memoryHas = (w: W, text: string) => [...w.disk.values()].some(v => v.includes(text))

describe('each feature accepted on staging', () => {
  test('the card asks where to accept, with what crew found in the repo; the person’s press keeps it, and the feature goes up merged, never forced', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    // The card is drawn while crew still looks in the repo, and again once it has.
    await until(w, () => stageOf(w, 'PRD-001')?.found !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'ask',
      why: '還沒確認這個專案上 staging 的做法：確認之前在這台電腦開 app 驗收',
      found: { remote: 'origin', branch: 'staging', url: STAGING, deploy: 'actions', where: ['origin/staging', '.github/workflows/deploy.yml', 'README.md'] },
    })
    // Nothing goes out before the person says so, and ［開 app］ is there meanwhile.
    expect(w.git.pushes).toEqual([])
    expect(cardOf(w, 'PRD-001')?.open).toBeDefined()

    expect((await press(w, `crew staging：用 origin staging ${STAGING}`))?.text).toBe(`記下了：QA 看過的功能，crew 會自動 merge 進 origin/staging 並推上去，到 ${STAGING} 驗收。`)
    expect(kept(w)).toEqual(expect.objectContaining({ remote: 'origin', branch: 'staging', url: STAGING, memory: expect.stringMatching(/^[A-Z]{2,5}-\d+$/) }))
    expect(memoryHas(w, '這個專案上 staging 的做法（使用者確認）：功能 QA 看過，crew 把功能分支的那個版本 merge 進 origin/staging 並推上去（只 merge＋push，不改寫歷史）')).toBe(true)

    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const line = w.git.remote.get('staging') ?? []
    const top = line[0]
    expect(top?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    // The version QA checked, on top of what staging had: nothing of staging's is gone.
    expect(top?.parents?.[0]).toBe(INIT)
    expect(w.git.branches.get('crew/prd-prd-001')?.some(c => c.sha === top?.parents?.[1])).toBe(true)
    expect(line.some(c => c.sha === INIT)).toBe(true)
    // One push of that merge: no force, no hooks of the repo's, ssh never asking for a passphrase.
    expect(w.git.pushes).toHaveLength(1)
    const push = w.git.pushes[0] ?? []
    expect(push.slice(-2)).toEqual(['origin', `${top?.sha}:refs/heads/staging`])
    expect(push.some(a => a.startsWith('--force') || a.startsWith('+'))).toBe(false)
    expect(push).toEqual(expect.arrayContaining(['core.hooksPath=/dev/null', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15', '--no-follow-tags']))
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'pushed',
      why: 'QA 看過，crew 把它併進 origin/staging 推上去了',
      merge: top?.sha.slice(0, 7),
      deploy: { state: 'waiting' },
    })

    // The deploy, as GitHub's CLI says it: under way, then done.
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/7' }])
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'running', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/7' })
    expect(w.gh.calls[0]?.argv).toEqual(['gh', 'run', 'list', '-R', 'acme/shop', '--commit', top?.sha, '--json', 'status,conclusion,url,workflowName', '--limit', '20'])
    expect(w.gh.calls[0]?.env).toEqual(expect.objectContaining({ GH_PROMPT_DISABLED: '1' }))
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/7' }])
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'success', 60)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'success', names: ['Deploy staging'] })
    // Deployed: crew looks no more, heartbeats and all; and pushes nothing again.
    const looks = w.gh.calls.length
    await w.clock.advance(HEARTBEAT_MS * 2)
    await settle()
    expect(w.gh.calls.length).toBe(looks)
    expect(w.git.pushes).toHaveLength(1)
    // The person's ［重試］ on a feature staging holds already: what said it went up stays, its deploy with it.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await settle()
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ state: 'pushed', merge: top?.sha.slice(0, 7), deploy: { state: 'success', names: ['Deploy staging'] } }))
    expect(w.git.pushes).toHaveLength(1)
    expect(w.gh.calls.length).toBe(looks)
  })

  test('a project without staging: the person says so once; the card says to accept it on this machine with ［開 app］, and nothing is pushed', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    await handed($, w)
    // A repo with no remote: crew found nothing, and asks.
    await until(w, () => stageOf(w, 'PRD-001')?.found !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'ask', why: '還沒確認這個專案上 staging 的做法：確認之前在這台電腦開 app 驗收', found: { where: [] } })
    expect((await press(w, 'crew staging：沒有'))?.text).toBe('記下了：這個專案沒有 staging，功能在這台電腦開 app 驗收。之後不會再問；有 staging 了，到「設定」改。')
    await until(w, () => stageOf(w, 'PRD-001')?.env === 'local')
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'local', why: '你說過這個專案沒有 staging：在這台電腦開 app 驗收' })
    expect(cardOf(w, 'PRD-001')?.open).toBeDefined()
    expect(kept(w)).toEqual(expect.objectContaining({ none: true }))
    expect(memoryHas(w, '這個專案沒有 staging（使用者確認）')).toBe(true)
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.git.pushes).toEqual([])
    expect(w.gh.calls).toEqual([])
  })

  test('a feature that clashes with staging is accepted on this machine with why and the lines to merge it by hand; the other goes up all the same, and a retry once it no longer clashes puts it up', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w, { tasks: ['TASK-001', 'TASK-002'] })
    const one = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    w.git.conflicts.set(one, ['src/plan.ts', 'src/shared.ts'])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'conflict' && stageOf(w, 'PRD-002')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'conflict',
      why: 'crew/prd-prd-001 和 staging 上的改動衝突（src/plan.ts、src/shared.ts）：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收',
      files: ['src/plan.ts', 'src/shared.ts'],
      cmds: [
        // The version QA checked, by its commit: the branch may have moved on since.
        `git -C /repo fetch origin staging && git -C /repo worktree add --detach .crew/staging-merge origin/staging && git -C /repo/.crew/staging-merge merge ${one}`,
        '解完衝突之後：git -C /repo/.crew/staging-merge commit --no-edit && git -C /repo/.crew/staging-merge push origin HEAD:refs/heads/staging && git -C /repo worktree remove .crew/staging-merge',
      ],
    })
    expect(cardOf(w, 'PRD-001')?.open).toBeDefined()
    const two = w.git.remote.get('staging')?.[0]
    expect(two?.subject).toBe('crew: 上 staging PRD-002（crew/prd-prd-002）')
    expect(stageOf(w, 'PRD-002')?.env).toBe('staging')

    w.git.conflicts.delete(one)
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // On top of PRD-002's: staging keeps it.
    const now = w.git.remote.get('staging') ?? []
    expect(now[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    expect(now[0]?.parents?.[0]).toBe(two?.sha)
    expect(stageOf(w, 'PRD-002')?.state).toBe('pushed')
  })

  test('a push the remote refuses leaves the feature on this machine with git’s words and the push to run by hand; the heartbeat tries it again after ten minutes', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.pushFails = "remote: Permission to acme/shop.git denied to someone.\nfatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    const merge = staged(w)['PRD-001']?.merge ?? ''
    expect(merge).toMatch(/^[0-9a-f]{7,}$/)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: "推不上 origin/staging：remote: Permission to acme/shop.git denied to someone. fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403",
      cmds: [`git -C /repo push origin ${merge}:refs/heads/staging`],
    })
    // The merge is kept by a ref of crew's own, so that push still finds it; staging is as it was.
    expect(w.git.refs.get('refs/crew/staging/PRD-001')).toBe(merge)
    expect(w.git.remote.get('staging')?.map(c => c.sha)).toEqual([INIT])

    // Not tried again before ten minutes.
    w.git.pushFails = ''
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.git.pushes).toHaveLength(1)
    for (let i = 0; i < 3 && stageOf(w, 'PRD-001')?.state !== 'pushed'; i++) {
      await w.clock.advance(HEARTBEAT_MS)
      await settle()
    }
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.remote.get('staging')?.[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
  })

  test('a push turned down because staging moved on meanwhile is merged again onto the new staging and pushed once more', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.raced = { branch: 'staging', commit: { sha: 'f00d001', subject: 'hotfix on staging' } }
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const line = w.git.remote.get('staging') ?? []
    expect(line[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    expect(line[0]?.parents?.[0]).toBe('f00d001')
    expect(line.some(c => c.sha === INIT)).toBe(true)
    expect(w.git.pushes).toHaveLength(2)
  })

  test('a feature that took a shared task along says so on its card', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    // 登入 is shared (station base), built after the feature's own task: it comes into the feature's branch before QA checks it.
    await handed($, w, {
      tasks: ['TASK-001', 'TASK-002'],
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '登入', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-002'] },
      ],
    })
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.base).toEqual(['TASK-002'])
    // What went up holds the shared task's work.
    const up = w.git.remote.get('staging') ?? []
    expect(up.some(c => c.subject === 'TASK-002: 做好了')).toBe(true)
  })

  test('only the person says where crew pushes: the brain’s word and a relayed press are refused, and nothing goes out', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    expect(await typed($, `staging branch staging ${STAGING}`, 'peer')).toBe('staging 的做法要使用者自己在 crew 網頁的「設定」確認（crew 會把功能推到那條分支）。')
    expect(String((await crew($, { action: 'decide', text: `crew staging：用 origin staging ${STAGING}`, question: '1' })).result)).toMatch(/只在 crew 網頁|不能轉給 crew/)
    // A press that does not name the remote crew found (the page before this one), or names one the repo lacks, keeps nothing.
    expect((await press(w, `crew staging：用 staging ${STAGING}`))?.text).toBe('沒有設定：這個 repo 沒有按鈕上說的那個遠端，重新整理之後再看一次 crew 找到的做法。')
    expect((await press(w, 'crew staging：用 staging'))?.text).toBe('crew 沒有記下：看不懂這個 staging 的按鈕，重新整理之後再按。')
    expect((await press(w, 'crew staging：用 upstream staging'))?.text).toBe('沒有設定：這個 repo 沒有按鈕上說的那個遠端，重新整理之後再看一次 crew 找到的做法。')
    expect(kept(w)).toBeUndefined()
    // From another device on the tailnet, it is the person's own press.
    expect((await press(w, 'crew staging：沒有', 'tailnet'))?.text).toMatch(/^記下了：這個專案沒有 staging/)
    expect(kept(w)).toEqual(expect.objectContaining({ none: true }))
    expect(w.git.pushes).toEqual([])
  })

  test('the person’s typed /crew staging sets the branch, then the address; a mainline branch or this machine’s address is refused; off clears it and crew asks again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await start($)
    expect(await typed($, 'staging')).toBe(`還沒有設定 staging。crew 在 repo 裡找到：推到 origin/staging，網址 ${STAGING}（從 origin/staging、.github/workflows/deploy.yml、README.md）。使用者在「設定」確認之後才會用。`)
    expect(await typed($, 'staging branch main')).toBe('沒有設定：main 是主幹或正式環境的分支：crew 只把功能推到 staging，上線是另一步')
    expect(await typed($, 'staging branch staging')).toBe('記下了：QA 看過的功能，crew 會自動 merge 進 origin/staging 並推上去。還可以填 staging 網址，卡片就有直接打開那一頁的連結。')
    expect(kept(w)).toEqual(expect.objectContaining({ remote: 'origin', branch: 'staging' }))
    expect(kept(w)?.url).toBeUndefined()
    expect(await typed($, 'staging url http://localhost:3000')).toBe('沒有設定：staging 網址不能是這台電腦（localhost）：這台電腦上的是本機驗收，用卡片上的［開 app］')
    expect(await typed($, `staging url ${STAGING}`)).toBe(`記下了：staging 網址 ${STAGING}。`)
    expect(kept(w)?.url).toBe(STAGING)
    expect(await typed($, 'staging')).toBe(`staging：QA 看過的功能 crew 會 merge 進 origin/staging 並推上去，網址 ${STAGING}。`)
    const said = kept(w)?.memory
    expect(await typed($, 'staging off')).toBe('已清掉 staging 的設定：crew 會再問一次這個專案上 staging 的做法。')
    // Cleared, with the memory that says so kept, so the next word replaces it.
    expect(kept(w)).toEqual({ cleared: true, at: expect.any(Number), memory: expect.stringMatching(/^[A-Z]{2,5}-\d+$/) })
    expect(kept(w)?.memory).not.toBe(said)
    expect(memoryHas(w, '使用者清掉了 staging 的設定')).toBe(true)
    expect(await typed($, 'staging')).toMatch(/^還沒有設定 staging。crew 在 repo 裡找到/)
  })

  test('a feature on the PRD’s one branch is accepted on this machine: putting it on staging would take the others along, so nothing is asked on its card either', async ($, on) => {
    const w = world($, on, { web: true })
    lay(w)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await designed($)
    await write($, 'a-techlead-4', PLAN)
    await done($, 'a-techlead-4')
    await build($)
    await checked($)
    await until(w, () => stageOf(w, 'PRD-001') !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'local', why: '它和其他功能一起在 PRD 的分支上，推上 staging 會連其他功能一起帶上去：在這台電腦開 app 驗收' })
    expect(await typed($, `staging branch staging ${STAGING}`)).toMatch(/^記下了/)
    await until(w, () => stageOf(w, 'PRD-001')?.remote !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      why: '它和其他功能一起在 PRD 的分支上，推上 staging 會連其他功能一起帶上去：在這台電腦開 app 驗收',
    })
    expect(w.git.pushes).toEqual([])
  })

  test('a deploy crew cannot see says why: no gh here, gh logged out, a failed run links to it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.gh.missing = true
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'unknown')
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'unknown', why: '這台電腦沒有 gh（GitHub CLI）：crew 看不到部署的狀態' })
    // Logged out: seen again on the heartbeat.
    w.gh.missing = false
    w.gh.exitCode = 1
    w.gh.stderr = 'To get started with GitHub CLI, please run:  gh auth login'
    await w.clock.advance(HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.why?.includes('還沒登入') === true, 30)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'unknown', why: 'gh（GitHub CLI）還沒登入：在終端機跑 gh auth login，crew 才看得到部署的狀態' })
    // Logged in: the run failed, and the card links to it.
    w.gh.exitCode = 0
    w.gh.stderr = ''
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'failure', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/9' }])
    await w.clock.advance(HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'failure', 30)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'failure', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/9' })
  })

  test('the settings tab: crew looks in the repo when asked, says what it found, and keeps it once the person presses ［用找到的做法］', async ($, on) => {
    const w = world($, on, { split: true })
    lay(w)
    await start($)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-settings' })
    const text = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(await text()).toContain('還沒設定：功能交給你驗收時 crew 會在 repo 裡找，也可以按［找找看］')
    await ui.press({ key: 'staging-find' })
    await settle()
    expect(await text()).toContain(`crew 在 repo 找到：推到 origin/staging，推上去會跑 CI，網址 ${STAGING}（從 origin/staging、.github/workflows/deploy.yml、README.md）。確認之後才會用`)
    // Nothing is kept, and nothing pushed, before the person's press.
    expect(kept(w)).toBeUndefined()
    await ui.press({ key: 'staging-use' })
    await settle()
    expect(kept(w)).toEqual(expect.objectContaining({ remote: 'origin', branch: 'staging', url: STAGING }))
    expect(await text()).toContain(`QA 看過的功能，crew 自動 merge 進 origin/staging 並推上去，到 ${STAGING} 驗收`)
    expect(w.git.pushes).toEqual([])
    await ui.unmount()
  })

  test('the person’s word taken back while crew merges: nothing goes out, and the feature is as it was', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    // crew makes the merge slowly; meanwhile the person says the project has no staging.
    w.slow.git = { has: 'crew: 上 staging', ms: 60_000, held: 0 }
    expect((await press(w, `crew staging：用 origin staging ${STAGING}`))?.text).toMatch(/^記下了/)
    await until(w, () => w.slow.git.held === 1, 30)
    expect(staged(w)['PRD-001']?.state).toBe('pushing')
    expect((await press(w, 'crew staging：沒有'))?.text).toMatch(/^記下了：這個專案沒有 staging/)
    await until(w, () => staged(w)['PRD-001'] === undefined, 90)
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.slow.git.held).toBe(1)
    expect(w.git.pushes).toEqual([])
    expect(w.git.remote.get('staging')?.map(c => c.sha)).toEqual([INIT])
    expect(staged(w)['PRD-001']).toBeUndefined()
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'local', why: '你說過這個專案沒有 staging：在這台電腦開 app 驗收' })
  })

  test('the person’s word taken back between two features: the one already on its way stays up, the next does not go', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w, { tasks: ['TASK-001', 'TASK-002'] })
    // The first push takes a while; meanwhile the person says the project has no staging.
    w.slow.git = { has: 'push --quiet', ms: 60_000, held: 0 }
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => w.slow.git.held === 1, 30)
    expect((await press(w, 'crew staging：沒有'))?.text).toMatch(/^記下了：這個專案沒有 staging/)
    await until(w, () => Object.values(staged(w)).length > 0 && Object.values(staged(w)).every(r => r.state !== 'pushing'), 90)
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.git.pushes).toHaveLength(1)
    const up = Object.entries(staged(w))
    expect(up.map(([id, r]) => [id, r.state])).toEqual([['PRD-001', 'pushed']])
    expect(w.git.remote.get('staging')?.[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    // The person's word now: both are accepted on this machine.
    expect(stageOf(w, 'PRD-001')?.env).toBe('local')
    expect(stageOf(w, 'PRD-002')).toEqual({ env: 'local', why: '你說過這個專案沒有 staging：在這台電腦開 app 驗收' })
  })

  test('a deploy that starts late is seen, paused or not; one still under way forty minutes after the push is watched no more, and the card says so', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    // The person holds the flow: each of crew's writes of its record from here keeps it held.
    const hold = { on: false, writes: 0 }
    on('state.set', (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string; value: Record<string, unknown> }
      if (!hold.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
      hold.writes += 1
      return next({ ...x, value: { ...x.value, paused: 'person' } } as never)
    })
    lay(w)
    await handed($, w)
    // No run on the merge yet: waiting for five minutes, then none.
    w.gh.stdout = '[]'
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'waiting' })
    for (let i = 0; i < 12 && stageOf(w, 'PRD-001')?.deploy?.state !== 'none'; i++) await w.clock.advance(30_000)
    await settle()
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'none' })
    // Held, crew still looks on the heartbeat: the CI started late.
    hold.on = true
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/8' }])
    await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 30)
    // crew's record was written held: crew is paused.
    expect(hold.writes).toBeGreaterThan(0)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'running', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/8' })
    // Forty minutes after the push and still under way: crew stops looking, and says where to.
    for (let i = 0; i < 10 && stageOf(w, 'PRD-001')?.deploy?.state !== 'unknown'; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'unknown', why: STOPPED_WATCHING, names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/8' })
    const looks = w.gh.calls.length
    await passing(w, HEARTBEAT_MS * 3)
    expect(w.gh.calls.length).toBe(looks)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a push refused three times in a row is tried no more by itself, and the card says so; the person’s ［重試］ tries again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.pushFails = "fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
    for (let i = 0; i < 9 && w.git.pushes.length < 3; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(3)
    await until(w, () => stageOf(w, 'PRD-001')?.gaveUp !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'refused', gaveUp: 3 }))
    // Twenty minutes on: no fourth try of crew's own.
    await passing(w, HEARTBEAT_MS * 4)
    expect(w.git.pushes).toHaveLength(3)
    w.git.pushFails = ''
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(4)
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
  })

  test('staging that lacks what the mainline has now says so on the card: rebuilding it is the person’s', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    // The mainline moved on since staging was made from it.
    w.git.branches.set('refs/remotes/origin/main', [{ sha: 'beef'.padEnd(40, '1'), subject: 'main moved on' }, ...(w.git.branches.get('HEAD') ?? [])])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.behind).toBe(true)
    // Nothing of staging's rewritten: the merge sits on what it had.
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(INIT)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a shared task staging has already is not taken along again: the second feature’s card says staging had it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    // 登入 is shared (station base), built first: both features' branches hold it.
    await handed($, w, {
      tasks: ['TASK-001', 'TASK-002', 'TASK-003'],
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '登入', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base' },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'], after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
      ],
    })
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed' && stageOf(w, 'PRD-002')?.state === 'pushed')
    const cards = [stageOf(w, 'PRD-001'), stageOf(w, 'PRD-002')]
    // Whichever went up first took it along; the other found it there.
    expect(cards.filter(c => JSON.stringify(c?.base) === JSON.stringify(['TASK-001']))).toHaveLength(1)
    expect(cards.filter(c => c?.base === undefined && JSON.stringify(c?.baseHad) === JSON.stringify(['TASK-001']))).toHaveLength(1)
    expect(w.git.pushes).toHaveLength(2)
  })

  test('staging rebuilt without a feature crew put there: crew’s own read on the heartbeat’s turn finds it gone and puts it back; lost a third time, it stops and says so, and the person’s ［重試］ puts it back', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(w.git.pushes).toHaveLength(1)
    // Someone rebuilds staging from the mainline (a tree of its own): what crew merged there is gone from it. crew reads staging
    // again on the heartbeat's turn, half an hour after its last read, while a page of crew's is open.
    const rebuild = (n: number): string => {
      const fresh = { sha: 'feed'.padEnd(40, String(n)), subject: `staging rebuilt ${n}`, tree: 'aa'.padEnd(40, String(n)) }
      w.git.remote.set('staging', [fresh, ...base])
      return fresh.sha
    }
    for (const n of [1, 2]) {
      const tip = rebuild(n)
      for (let i = 0; i < 8 && w.git.pushes.length < n + 1; i++) await passing(w, HEARTBEAT_MS)
      await until(w, () => stageOf(w, 'PRD-001')?.merge === w.git.remote.get('staging')?.[0]?.sha.slice(0, 7), 60)
      expect(w.git.pushes).toHaveLength(n + 1)
      const top = w.git.remote.get('staging')?.[0]
      expect(top?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
      // Merged onto staging as rebuilt: nothing of the rebuild is gone.
      expect(top?.parents?.[0]).toBe(tip)
      expect(stageOf(w, 'PRD-001')).toEqual(
        expect.objectContaining({ env: 'staging', state: 'pushed', why: 'staging 被重建或改寫過，這個版本一度不在上面：crew 把 QA 看過的版本重新併進 origin/staging 推上去了' }),
      )
      expect(removedOf(w)).toBe(n)
    }
    // Lost a third time: whoever takes it off may mean it. Once crew's read confirms it, crew stops, and the card says why and what to press.
    rebuild(3)
    for (let i = 0; i < 8 && stageOf(w, 'PRD-001')?.state !== 'refused'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused', 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: 'staging 上的這個版本已經被拿掉 3 次（staging 被重建或改寫），crew 不再自己推回去：要再推上去請按［重試推上 staging］',
    })
    await passing(w, HEARTBEAT_MS * 4)
    expect(w.git.pushes).toHaveLength(3)
    // The person's ［重試］ puts it back, and the count starts anew.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 60)
    expect(w.git.pushes).toHaveLength(4)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe('feed'.padEnd(40, '3'))
    expect(stageOf(w, 'PRD-001')?.why).toBe('QA 看過，crew 把它併進 origin/staging 推上去了')
    expect(removedOf(w)).toBeUndefined()
  })

  test('a push another session has under way is left to it; one older than a push can take was cut short, and crew pushes it again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    // A second session's pass wrote it a moment ago, and pushes it meanwhile.
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha, at: w.clock.now(), state: 'pushing', remote: 'origin', branch: 'staging' } })
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushing', 30)
    await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toEqual([])
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushing' }))
    // Ten minutes on and still under way: that pass was cut short (its session reloaded, or went), and crew does it.
    await passing(w, HEARTBEAT_MS * 2)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(1)
    expect(w.git.remote.get('staging')?.[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
  })

  test('a push turned down as staging moved on, and down again on the new staging, says crew redoes it in ten minutes', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.pushFails = RACED
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')?.why).toMatch(/^推不上 origin\/staging：staging 在 crew 推的時候被別人更新了，crew 過十分鐘會在新的 staging 上重做：/)
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
  })

  test('a push cut short after two refused tries counts them on: a third refused is crew’s last, its why promises no redo, and a ［重試］ while crew is paused says nothing went', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    // The person holds the flow later: each of crew's writes of its record from then keeps it held.
    const hold = { on: false, writes: 0 }
    on('state.set', (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string; value: Record<string, unknown> }
      if (!hold.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
      hold.writes += 1
      return next({ ...x, value: { ...x.value, paused: 'person' } } as never)
    })
    lay(w)
    await handed($, w)
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    // A pass that had failed twice was cut short (a reload) while it pushed a third time, eleven minutes ago.
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha, at: w.clock.now() - 11 * 60_000, state: 'pushing', remote: 'origin', branch: 'staging', tries: 2 } })
    w.git.pushFails = RACED
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(w.git.pushes).toHaveLength(1)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ state: 'refused', env: 'local', gaveUp: 3 }))
    expect(stageOf(w, 'PRD-001')?.why).toMatch(/^推不上 origin\/staging：staging 在 crew 推的時候被別人更新了：/)
    await passing(w, HEARTBEAT_MS * 4)
    expect(w.git.pushes).toHaveLength(1)
    // Paused: the person's ［重試］ says plainly that nothing went.
    hold.on = true
    await passing(w, HEARTBEAT_MS)
    expect(hold.writes).toBeGreaterThan(0)
    w.git.pushFails = ''
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 暫停中，沒有推 PRD-001：按［接續］之後再按一次重試。')
    await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a staging branch the remote no longer has does not count toward giving up: the card says so, crew reads it again half an hour on and then an hour apart, and puts the feature up once it is back', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const line = w.git.remote.get('staging') ?? []
    w.git.remote.delete('staging')
    const reads = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: '遠端 origin 上沒有 staging 這條分支（被刪掉或改名了）：crew 不會自己在遠端開分支；staging 換了分支的話，到「設定」改',
      cmds: ['git -C /repo ls-remote --heads origin'],
    })
    expect(readsOf(w)).toHaveLength(reads + 1)
    // Kept for crew's next load: what the read found, and when.
    expect((w.store.get(`stagingRead:${ROOT}`) as Record<string, unknown> | undefined)?.['origin|staging']).toEqual({ at: expect.any(Number), fails: 1, missing: true })
    // Read again half an hour on, then an hour apart while it is still not there; never given up on.
    await passing(w, HEARTBEAT_MS * 5)
    expect(readsOf(w)).toHaveLength(reads + 1)
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(reads + 2)
    await passing(w, HEARTBEAT_MS * 10)
    expect(readsOf(w)).toHaveLength(reads + 2)
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(reads + 3)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'refused' }))
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
    expect(w.git.pushes).toEqual([])
    // Back: crew's next read puts the feature up.
    w.git.remote.set('staging', line)
    for (let i = 0; i < 14 && stageOf(w, 'PRD-001')?.state !== 'pushed'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a shared task the mainline has already (an earlier PRD’s, shipped) is not the feature’s to name', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w, {
      tasks: ['TASK-001', 'TASK-002', 'TASK-003'],
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '登入', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base' },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'], after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
      ],
    })
    // The branch was cut from a mainline that holds 登入 already, merged and all; 方案頁 is the feature's own, on top.
    const line = w.git.branches.get('crew/prd-prd-001') ?? []
    const at = line.findIndex(c => c.subject.includes('TASK-001'))
    expect(at).toBeGreaterThan(0)
    expect(line.slice(0, at).some(c => c.subject.includes('TASK-002'))).toBe(true)
    w.git.branches.set('refs/remotes/origin/main', line.slice(at))
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.base).toBeUndefined()
    expect(stageOf(w, 'PRD-001')?.baseHad).toBeUndefined()
    // Staging lacks what the mainline has: that is said instead.
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ behind: true }))
  })

  test('staging rebuilt with the feature merged anew (its commit gone, its changes there): the card says staging has it, and crew pushes nothing again', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // Someone rebuilds staging from the mainline and merges the feature into it anew: crew's merge is gone, the feature's changes are there.
    w.git.remote.set('staging', [{ sha: 'feed'.padEnd(40, '9'), subject: 'staging rebuilt, the feature merged anew', tree: 'ab'.padEnd(40, '9'), has: [sha] }, ...base])
    for (let i = 0; i < 8 && staged(w)['PRD-001']?.state !== 'in'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'in', 30)
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'staging', remote: 'origin', branch: 'staging', url: STAGING, state: 'in', why: 'staging（origin/staging）上已經有 QA 看過的這個版本' })
    // Its deploy is no more crew's to watch: crew's merge is not what staging runs.
    expect(staged(w)['PRD-001']).toEqual({ sha, at: expect.any(Number), state: 'in', remote: 'origin', branch: 'staging' })
    // An hour of heartbeats on: crew reads staging on its turns, finds the feature there each time, and pushes nothing.
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS * 12)
    expect(readsOf(w)).toHaveLength(reads + 2)
    expect(w.git.pushes).toHaveLength(1)
    expect(stageOf(w, 'PRD-001')?.state).toBe('in')
  })

  test('crew reads staging of its own only every half hour while a page of crew’s is open, never asking for a password or a login, and not at all with the person’s own ssh; the person’s ［重試］ reads it at once', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const before = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // The read before the push: its tracking ref alone, no hooks, tags or submodules, ssh in batch mode that gives up on a host that
    // does not answer, nothing written to FETCH_HEAD; never a prompt on a terminal, nor a credential helper's window.
    expect(readsOf(w)).toHaveLength(before + 1)
    const first = readsOf(w)[before]
    expect(first?.argv).toEqual([
      'git',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'gc.auto=0',
      '-c',
      'maintenance.auto=false',
      '-c',
      'credential.interactive=false',
      '-c',
      'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15',
      '-C',
      '/repo',
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-recurse-submodules',
      '--no-write-fetch-head',
      '--refmap=',
      'origin',
      READ_SPEC,
    ])
    // Never a prompt on a terminal, a credential helper's window or an askpass program's; git's words in English (a branch the remote lacks is told by them).
    expect(first?.env).toEqual(expect.objectContaining({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', LC_ALL: 'C' }))
    // The push asks for no login either, and gives up on an ssh host that does not answer.
    expect(w.git.pushes[0]).toContain('credential.interactive=false')
    expect(w.git.pushes[0]).toContain('core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15')
    // Half an hour on, while the page is open: read again.
    await passing(w, HEARTBEAT_MS * 5)
    expect(readsOf(w)).toHaveLength(before + 1)
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(before + 2)
    // Every page of crew's closed: past the half hour, and no read.
    await closed(w)
    await quiet(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(before + 2)
    // A page open again: the read that is due is made at once, not at the heartbeat's next turn.
    await opened(w)
    await until(w, () => readsOf(w).length === before + 3, 30)
    expect(readsOf(w)).toHaveLength(before + 3)
    // The person set their own ssh (it may ask them for a passphrase each time): past the half hour, crew reads staging of its own no more.
    w.git.config.set('core.sshCommand', 'ssh -i ~/.ssh/work')
    await passing(w, HEARTBEAT_MS * 7)
    expect(readsOf(w)).toHaveLength(before + 3)
    // The person's ［重試］ reads it at once, with their ssh; staging still has it, so nothing goes out.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => readsOf(w).length === before + 4, 30)
    expect(readsOf(w)).toHaveLength(before + 4)
    expect(readsOf(w).at(-1)?.argv.some(a => a.startsWith('core.sshCommand='))).toBe(false)
    await settle()
    expect(w.git.pushes).toHaveLength(1)
    expect(stageOf(w, 'PRD-001')?.state).toBe('pushed')
  })

  test('staging as fetched lacks a feature crew put there while crew cannot read staging: the card says crew confirms once it can, nothing is put back meanwhile, and once crew can read it again half an hour on, it puts the feature back', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // The person's own fetch shows staging rebuilt without it; crew's reads of staging fail from here (the network, a login).
    const fresh = { sha: 'feed'.padEnd(40, '7'), subject: 'staging rebuilt', tree: 'ac'.padEnd(40, '7') }
    w.git.remote.set('staging', [fresh, ...base])
    w.git.branches.set('refs/remotes/origin/staging', [fresh, ...base])
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS)
    expect(readsOf(w)).toHaveLength(reads + 1)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'waiting', 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'waiting',
      why: '這台電腦上次抓到的 staging 上沒有這個版本（staging 可能被重建或改寫過）：crew 現在讀不到 origin/staging（網路或權限），讀得到之後先確認；確認了就把 QA 看過的版本重新推上 origin/staging',
    })
    await passing(w, HEARTBEAT_MS * 5)
    expect(readsOf(w)).toHaveLength(reads + 1)
    expect(w.git.pushes).toHaveLength(1)
    // Readable again: crew's next read, half an hour after the one that failed, finds staging as fetched, and crew puts the feature back on it.
    w.git.fetchFails = ''
    for (let i = 0; i < 4 && w.git.pushes.length < 2; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.why?.startsWith('staging 被重建') === true, 30)
    expect(readsOf(w)).toHaveLength(reads + 2)
    expect(w.git.pushes).toHaveLength(2)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(fresh.sha)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'staging 被重建或改寫過，這個版本一度不在上面：crew 把 QA 看過的版本重新併進 origin/staging 推上去了' }))
    expect(removedOf(w)).toBe(1)
  })

  test('staging as fetched lacks a feature it lost twice already: the card says crew confirms first, and crew’s read finding it there keeps it as it was', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/5' }])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    await settle()
    // Lost twice already; staging as fetched (the person's fetch of a moment it lacked it) lacks it a third time.
    const rec = staged(w)['PRD-001']
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { ...rec, removed: 2 } })
    w.git.branches.set('refs/remotes/origin/staging', [{ sha: 'feed'.padEnd(40, '5'), subject: 'staging as fetched', tree: 'ad'.padEnd(40, '5') }, ...base])
    // crew's read of staging is slow; meanwhile the card is drawn again (the deploy ended).
    w.slow.git = { has: READ_SPEC, ms: 120_000, held: 0 }
    await until(w, () => w.slow.git.held === 1, 330)
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/5' }])
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'waiting', 60)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'waiting',
      why: '這台電腦上次抓到的 staging 上沒有這個版本（staging 可能被重建或改寫過）：crew 正在確認；這是第 3 次，確認了 crew 就不再自己推回去',
    })
    // The read finds it there: nothing was lost, nothing goes out, and nothing more is counted.
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 150)
    expect(w.git.pushes).toHaveLength(1)
    expect(removedOf(w)).toBe(2)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'success', names: ['Deploy staging'] })
  })

  test('a clone whose fetch leaves the staging branch out: crew’s push moves its tracking ref all the same, so the card says the feature is up with no read of staging after the push, and nothing is pushed again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.narrow = true
    const reads = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const merge = w.git.remote.get('staging')?.[0]?.sha ?? ''
    expect(w.git.branches.get('refs/remotes/origin/staging')?.[0]?.sha).toBe(merge)
    // The read before the push is crew's only one: no card took staging as fetched to have lost the feature.
    expect(readsOf(w)).toHaveLength(reads + 1)
    await passing(w, HEARTBEAT_MS * 2)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'QA 看過，crew 把它併進 origin/staging 推上去了', merge: merge.slice(0, 7) }))
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a feature crew put back that stays on staging an hour has the times staging lost it forgotten: lost again, crew puts it back as a first time', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const rebuild = (n: number) => w.git.remote.set('staging', [{ sha: 'feed'.padEnd(40, String(n)), subject: `staging rebuilt ${n}`, tree: 'ae'.padEnd(40, String(n)) }, ...base])
    rebuild(1)
    for (let i = 0; i < 8 && w.git.pushes.length < 2; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(2)
    expect(removedOf(w)).toBe(1)
    // An hour on, still there: forgotten, and the card says it as crew's push.
    for (let i = 0; i < 16 && removedOf(w) !== undefined; i++) await passing(w, HEARTBEAT_MS)
    expect(removedOf(w)).toBeUndefined()
    await until(w, () => stageOf(w, 'PRD-001')?.why === 'QA 看過，crew 把它併進 origin/staging 推上去了', 30)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'QA 看過，crew 把它併進 origin/staging 推上去了' }))
    // Lost again: put back as a first time.
    rebuild(2)
    for (let i = 0; i < 8 && w.git.pushes.length < 3; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(3)
    expect(removedOf(w)).toBe(1)
  })

  test('a try crew made while it could not read staging does not count: once it reads staging again, a push refused three times in a row is what stops it', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: '抓不到遠端 origin 上的 staging：連不上遠端（網路或權限）。crew 讀得到之後會再推上去',
      cmds: ['git -C /repo fetch origin staging'],
    })
    expect(w.git.pushes).toEqual([])
    // Readable again, and the remote refuses crew's pushes: three of them, then crew stops.
    w.git.fetchFails = ''
    w.git.pushFails = "fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403"
    for (let i = 0; i < 16 && stageOf(w, 'PRD-001')?.gaveUp === undefined; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(3)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'refused', gaveUp: 3 }))
  })

  test('a push a reload cut short after it went out: crew’s own merge on staging says the feature went up as crew’s push, its deploy watched', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/3' }])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'success', 60)
    const merge = w.git.remote.get('staging')?.[0]?.sha ?? ''
    expect(w.git.refs.get('refs/crew/staging/PRD-001')).toBe(merge)
    // As if the push went out and the session reloaded before it wrote so, eleven minutes ago: its record still says pushing.
    const at = w.clock.now() - 11 * 60_000
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha, at, state: 'pushing', remote: 'origin', branch: 'staging' } })
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/4' }])
    const looks = w.gh.calls.length
    await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    expect(w.git.pushes).toHaveLength(1)
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'pushed', merge, at }))
    expect(stageOf(w, 'PRD-001')).toEqual(
      expect.objectContaining({
        env: 'staging',
        state: 'pushed',
        merge: merge.slice(0, 7),
        why: 'QA 看過，crew 把它併進 origin/staging 推上去了',
        deploy: { state: 'running', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/4' },
      }),
    )
    expect(w.gh.calls.slice(looks).some(c => c.argv.includes(merge))).toBe(true)
  })

  test('a feature staging had already when crew came to it, lost from staging since: crew puts it back by itself', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    // Someone merged the feature into staging before crew came to it.
    w.git.remote.set('staging', [...(w.git.branches.get('crew/prd-prd-001') ?? [])])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'in')
    expect(w.git.pushes).toEqual([])
    const fresh = { sha: 'feed'.padEnd(40, '8'), subject: 'staging rebuilt', tree: 'af'.padEnd(40, '8') }
    w.git.remote.set('staging', [fresh, ...base])
    for (let i = 0; i < 8 && w.git.pushes.length < 1; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(1)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(fresh.sha)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'staging 被重建或改寫過，這個版本一度不在上面：crew 把 QA 看過的版本重新併進 origin/staging 推上去了' }))
    expect(removedOf(w)).toBe(1)
  })

  test('staging that lacked the mainline and has it now: crew’s next read says so no more on the card', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const head = w.git.branches.get('HEAD') ?? []
    const main = { sha: 'beef'.padEnd(40, '2'), subject: 'main moved on' }
    w.git.branches.set('refs/remotes/origin/main', [main, ...head])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.behind).toBe(true)
    // Someone merges the mainline into staging.
    const up = w.git.remote.get('staging') ?? []
    w.git.remote.set('staging', [{ sha: 'cafe'.padEnd(40, '2'), subject: 'merge main into staging', parents: [up[0]?.sha ?? '', main.sha] }, main, ...up])
    for (let i = 0; i < 8 && stageOf(w, 'PRD-001')?.behind === true; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')?.behind).toBeUndefined()
    expect(stageOf(w, 'PRD-001')?.state).toBe('pushed')
    expect(w.git.pushes).toHaveLength(1)
  })

  test('staging as fetched lacks a feature crew put there while crew is paused: the card says crew confirms once it goes on, and nothing is read or pushed meanwhile', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    // The person holds the flow later: each of crew's writes of its record from then keeps it held.
    const hold = { on: false, writes: 0 }
    on('state.set', (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string; value: Record<string, unknown> }
      if (!hold.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
      hold.writes += 1
      return next({ ...x, value: { ...x.value, paused: 'person' } } as never)
    })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/6' }])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    hold.on = true
    await passing(w, HEARTBEAT_MS)
    expect(hold.writes).toBeGreaterThan(0)
    // Staging as fetched lacks it; the card is drawn again (the deploy ended).
    const fresh = { sha: 'feed'.padEnd(40, '6'), subject: 'staging rebuilt', tree: 'b0'.padEnd(40, '6') }
    w.git.remote.set('staging', [fresh, ...base])
    w.git.branches.set('refs/remotes/origin/staging', [fresh, ...base])
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/6' }])
    await until(w, () => stageOf(w, 'PRD-001')?.paused === true, 60)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'waiting',
      paused: true,
      why: '這台電腦上次抓到的 staging 上沒有這個版本（staging 可能被重建或改寫過）：crew 暫停中，按［接續］之後先確認；確認了就把 QA 看過的版本重新推上 origin/staging',
    })
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('staging’s branch deleted on the remote after crew put a feature there: crew’s next read says so on the card, nothing is pushed, and once the branch is back the card says the feature is up again', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const line = w.git.remote.get('staging') ?? []
    w.git.remote.delete('staging')
    for (let i = 0; i < 10 && stageOf(w, 'PRD-001')?.env !== 'local'; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      why: '遠端 origin 上已經沒有 staging 這條分支了（被刪掉或改名）：在這台電腦開 app 驗收；staging 換了分支的話，到「設定」改',
    })
    await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')?.env).toBe('local')
    expect(w.git.pushes).toHaveLength(1)
    // The branch is back, with what crew put there: crew's next read says the feature is up again.
    w.git.remote.set('staging', line)
    for (let i = 0; i < 10 && stageOf(w, 'PRD-001')?.env !== 'staging'; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'QA 看過，crew 把它併進 origin/staging 推上去了' }))
    expect(w.git.pushes).toHaveLength(1)
  })

  test('crew reads staging of its own only while a page of crew’s is shown: a tab in the background, or one opened in the background, makes no read; shown again, the read that is due is made at once', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const reads = readsOf(w).length
    // The page's tab goes to the background: past the half hour, and no read (an ssh agent may ask the person at each).
    await inBackground(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads)
    // Shown again: the read that is due is made at once, not at the heartbeat's next turn.
    w.web.say({ t: 'vis', client: 'c-local-0001', visible: true })
    await until(w, () => readsOf(w).length === reads + 1, 30)
    expect(readsOf(w)).toHaveLength(reads + 1)
    // Every page closed, then one opened in the background (its server says so as it comes): past the half hour, and no read.
    await closed(w)
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local', visible: false })
    await settle()
    await inBackground(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads + 1)
    // A page shown on the tailnet meanwhile: crew reads at once.
    w.web.say({ t: 'hello', client: 'c-phone-0001', tab: 'decide', via: 'tailnet' })
    await until(w, () => readsOf(w).length === reads + 2, 30)
    expect(readsOf(w)).toHaveLength(reads + 2)
  })

  test('the person’s own ssh set in the environment (GIT_SSH_COMMAND or GIT_SSH) is kept: crew’s reads and pushes carry no ssh of crew’s, and crew makes no read of its own until it is gone', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    w.git.env.set('GIT_SSH_COMMAND', 'ssh -i ~/.ssh/work')
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // The read before the push, and the push: the person's ssh as they set it, none of crew's.
    expect(readsOf(w).at(-1)?.argv.some(a => a.startsWith('core.sshCommand='))).toBe(false)
    expect(w.git.pushes[0]?.some(a => a.startsWith('core.sshCommand='))).toBe(false)
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads)
    // GIT_SSH in its place: no read of crew's own either.
    w.git.env.delete('GIT_SSH_COMMAND')
    w.git.env.set('GIT_SSH', '/usr/local/bin/work-ssh')
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(reads)
    // Neither set any more: crew reads at the heartbeat's next turn, with its own ssh.
    w.git.env.delete('GIT_SSH')
    await passing(w, HEARTBEAT_MS)
    expect(readsOf(w)).toHaveLength(reads + 1)
    expect(readsOf(w).at(-1)?.argv).toContain('core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15')
  })

  test('a version staging lost that clashes as crew puts it back counts no loss: the card says staging may hold the feature changed, crew’s own try again and the person’s ［重試］ say so too, and once it no longer clashes it goes back up', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    const one = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // staging rebuilt without crew's merge, the feature's lines changed there (rebased, or other changes on the same lines): putting it back clashes.
    const rebuilt = 'feed'.padEnd(40, '9')
    w.git.remote.set('staging', [{ sha: rebuilt, subject: 'staging rebuilt', tree: 'af'.padEnd(40, '9') }, ...base])
    w.git.conflicts.set(one, ['src/plan.ts'])
    for (let i = 0; i < 8 && stageOf(w, 'PRD-001')?.state !== 'conflict'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'conflict', 30)
    const why =
      'staging 上已經沒有這個版本，crew 放回去時和 staging 上的改動衝突（src/plan.ts）。staging 上可能是這個功能 rebase 過或改過的版本，也可能是別的改動碰到同幾行：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收'
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'conflict', why, files: ['src/plan.ts'] }))
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true, tries: 1 }))
    expect(removedOf(w)).toBeUndefined()
    expect(w.git.pushes).toHaveLength(1)
    // crew's own try again ten minutes on clashes as well: said the same way, still no loss counted.
    for (let i = 0; i < 4 && (staged(w)['PRD-001'] as { tries?: number }).tries !== 2; i++) await passing(w, HEARTBEAT_MS)
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true, tries: 2 }))
    expect(stageOf(w, 'PRD-001')?.why).toBe(why)
    expect(removedOf(w)).toBeUndefined()
    // The person's ［重試］ clashes too: said the same way, its tries counted anew.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => (staged(w)['PRD-001'] as { tries?: number }).tries === 1, 30)
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true, tries: 1 }))
    expect(stageOf(w, 'PRD-001')?.why).toBe(why)
    expect(removedOf(w)).toBeUndefined()
    expect(w.git.pushes).toHaveLength(1)
    // No longer clashing: crew's next try puts it back up, onto staging as rebuilt.
    w.git.conflicts.delete(one)
    for (let i = 0; i < 4 && stageOf(w, 'PRD-001')?.state !== 'pushed'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(2)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(rebuilt)
    expect(staged(w)['PRD-001']).not.toHaveProperty('lost')
    expect(removedOf(w)).toBeUndefined()
  })

  test('crew’s last read of staging is kept in the store: reads an earlier load could not make still space out crew’s own, and each read is kept as it is made', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    // An earlier load of crew could not read staging twice in a row, the last time just now.
    w.store.set(`stagingRead:${ROOT}`, { 'origin|staging': { at: w.clock.now(), fails: 2 } })
    await handed($, w)
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    const read = () => (w.store.get(`stagingRead:${ROOT}`) as Record<string, unknown> | undefined)?.['origin|staging']
    expect(read()).toEqual({ at: expect.any(Number), fails: 3 })
    // The third in a row: crew's next read waits an hour, not half an hour.
    const reads = readsOf(w).length
    w.git.fetchFails = ''
    await passing(w, HEARTBEAT_MS * 11)
    expect(readsOf(w)).toHaveLength(reads)
    for (let i = 0; i < 3 && readsOf(w).length === reads; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(readsOf(w)).toHaveLength(reads + 1)
    expect(read()).toEqual({ at: expect.any(Number), fails: 0 })
  })

  test('crew’s own read of staging waits on the newer of its last and the one kept in the store: another session’s read half way through puts crew’s next one off', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const reads = readsOf(w).length
    // Twenty minutes on, a second session on this repo reads staging, and keeps that in the store.
    await passing(w, HEARTBEAT_MS * 4)
    expect(readsOf(w)).toHaveLength(reads)
    const theirs = w.clock.now()
    w.store.set(`stagingRead:${ROOT}`, { 'origin|staging': { at: theirs, fails: 0 } })
    // Past crew's own half hour, short of theirs: crew reads not.
    await passing(w, HEARTBEAT_MS * 4)
    expect(readsOf(w)).toHaveLength(reads)
    // Past theirs: crew reads, and keeps its own.
    for (let i = 0; i < 4 && readsOf(w).length === reads; i++) await passing(w, HEARTBEAT_MS)
    expect(readsOf(w)).toHaveLength(reads + 1)
    const read = (w.store.get(`stagingRead:${ROOT}`) as Record<string, { at: number; fails: number }> | undefined)?.['origin|staging']
    expect(read?.fails).toBe(0)
    expect(read?.at).toBeGreaterThanOrEqual(theirs + 30 * 60_000)
  })

  test('a putting back a reload cut short, which clashes as crew tries it again, is said as a putting back: staging may hold the feature changed', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    const one = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // staging rebuilt without crew's merge, the feature's lines changed there; crew began putting it back, and a reload cut that short eleven minutes ago.
    w.git.remote.set('staging', [{ sha: 'feed'.padEnd(40, '8'), subject: 'staging rebuilt', tree: 'ae'.padEnd(40, '8') }, ...base])
    w.git.conflicts.set(one, ['src/plan.ts'])
    const at = w.clock.now() - 11 * 60_000
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha: one, at, state: 'pushing', remote: 'origin', branch: 'staging', removed: 1, lost: true } })
    for (let i = 0; i < 4 && stageOf(w, 'PRD-001')?.state !== 'conflict'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'conflict', 30)
    expect(stageOf(w, 'PRD-001')).toEqual(
      expect.objectContaining({
        env: 'local',
        state: 'conflict',
        why: 'staging 上已經沒有這個版本，crew 放回去時和 staging 上的改動衝突（src/plan.ts）。staging 上可能是這個功能 rebase 過或改過的版本，也可能是別的改動碰到同幾行：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收',
      }),
    )
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true }))
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a git before 2.29, which knows no --no-write-fetch-head: crew reads staging all the same, as the person’s own fetch does, and asks git with it no more', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    w.git.old = true
    await handed($, w)
    const reads = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // Turned down with the flag once, then read without it; the feature goes up.
    const flags = () => readsOf(w).slice(reads).map(f => f.argv.includes('--no-write-fetch-head'))
    expect(flags()).toEqual([true, false])
    expect(w.git.pushes).toHaveLength(1)
    // Half an hour on: read without it, at the first try.
    await passing(w, HEARTBEAT_MS * 7)
    expect(flags()).toEqual([true, false, false])
  })
})
