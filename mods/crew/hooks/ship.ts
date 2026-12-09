/**
 * 上線: a feature the person passed (or crew passed itself) goes to the
 * project's mainline by a pull request on GitHub, which crew merges only once
 * the person presses ［上線］ on its card on crew's web page and confirms it,
 * each time; the project's own CI deploys it from there, and crew watches it.
 *
 * Before the press crew prepares it, on the clock: the mainline as the remote
 * has it is merged into the feature's own branch (a merge, nothing rewritten),
 * the person's tests run on that version, and the branch goes up to the remote
 * with a pull request opened for it. A merge GitHub refuses is left to the
 * person with the line to run: crew never forces a push, never merges as an
 * admin, never deletes a branch and never turns on auto-merge. A feature only
 * production has (the PM marks it on the board) is shipped first and accepted
 * there after. Once it went live, the person's 要改 opens a fix of that
 * feature alone, accepted again and shipped again (one only production has:
 * shipped, then accepted there); their ［回滾到上一版］, offered while its
 * deploy failed or cannot be seen, reverts it by a pull request of its own,
 * merged the same way.
 *
 * This module loads amid staging's and register's (each imports it, and it
 * them): nothing they export is used before a function of it runs.
 */
import { read } from 'claude-code'
import { archiveSoon } from './archive'
import type { TestCase, Tracker } from './board'
import { liveCasesOf, QUIET_CAUSES, shipPlanOf, tasksOf, methodOf as verifiedBy } from './board'
import { BASE, BASE_IN, featureOf, MERGE_BACK, NEED_IN_OF, ranOn } from './feature'
import type { Accept, FlowState, Verdict } from './flow'
import { acceptsOf, acceptStand, normalizeFlow } from './flow'
import type { Ran } from './git'
import { SUBJECT } from './git'
import { mayAct } from './helmflag'
import { emptyLive } from './live'
import { redact } from './memory'
import { allNeedsOf } from './needs'
import { cut, fingerprint } from './prd'
import type { PageShip } from './review'
import { acceptFeature, acceptShaOf, atRoot, cardBranchOf, files, gitIn, handedNoApp, laterTests, loadBoard, pageSeen, progressMoved, relativeOf, serial, squeeze, tellBrain, testsBusy } from './register'
import { commitsIn, landingIn, undoingIn } from './reverts'
import { testMark } from './runs'
import { doneOnMainline, mainlineOf, prdsOf } from './livefeat'
import type { Deploy } from './staging'
import { baseTasksIn, BRANCH_NAME, carriedTasksIn, clashFiles, deployNow, GH_ENV, GH_SLOW, ghFailed, githubRepoOf, mainNameOf, MAX_TRIES, ownSsh, pushArgv, pushRaced, readArgv, REMOTE_ENV, remoteOf, RETRY_MS, RUN_URL, shellWord, STOPPED_WATCHING, tipOf, WATCH_MAX, WATCH_MS } from './staging'
import { syslog } from './syslog'
import { takenOut } from './takenout'
import { mergedTasksIn } from './untested'
import type { Work } from './workgit'
import { branchTip, loadWork, SHA } from './workgit'

/**
 * crew's state, read by its plain reference: an atom here would call emptyLive as the module loads, and
 * './live' may not be ready then (this module loads inside the import cycle through register).
 */
async function liveNow($: any) {
  return (await read($, { plugin: 'crew', key: 'live' } as const)) ?? emptyLive()
}

function git($: any, args: readonly string[]) {
  return gitIn($, files.root, args)
}

/** Whether commit `a` is in `b`'s history; false too when git cannot say (a commit this machine lacks). */
async function isIn($: any, a: string, b: string): Promise<boolean> {
  return (await git($, ['merge-base', '--is-ancestor', a, b])).exitCode === 0
}

/**
 * Whether all of commit `a`'s work is in `b`: its commits, or its changes
 * (merged by a squash or a rebase), so merging `a` into `b` changes nothing.
 * False too when git cannot say, or the two clash (`b` changed it since).
 */
async function workIn($: any, a: string, b: string): Promise<boolean> {
  if (await isIn($, a, b)) return true
  const tree = await git($, ['merge-tree', '--write-tree', b, a])
  const t = tree.stdout.split('\n')[0]?.trim() ?? ''
  if (tree.exitCode !== 0 || !SHA.test(t)) return false
  const now = await git($, ['rev-parse', '--verify', '--quiet', `${b}^{tree}`])
  return now.exitCode === 0 && now.stdout.trim() === t
}

/** A commit by any name, in full; none when there is no such commit here. */
async function commitOf($: any, ref: string): Promise<string | undefined> {
  const r = await git($, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  const sha = r.stdout.trim()
  return r.exitCode === 0 && SHA.test(sha) ? sha : undefined
}

type Method = 'merge' | 'squash' | 'rebase'

/**
 * A rollback of a feature that went live: crew's revert of its merge (`sha`)
 * on a branch of its own (`branch`), its pull request, and that request's
 * merge on the mainline (`merged`), which the next ship of the feature undoes
 * first; `deploy`, the CI on that merge.
 */
export type Back = {
  state: 'held' | 'refused' | 'merging' | 'merged'
  at: number
  sha?: string
  branch?: string
  pr?: number
  url?: string
  method?: Method
  merged?: string
  why?: string
  cmds?: string[]
  files?: string[]
  link?: string
  deploy?: Deploy
  checked?: number
}

/**
 * How a feature goes live, for one hand-over of it to the person (`seq`):
 * preparing (the mainline merged into its branch `from`), testing (the tests
 * asked for on that version `sha`), held (crew stopped, and why), ready (on
 * the remote, its pull request `pr` open: the person's press), merging,
 * refused (GitHub said no: the person's line to run), merged (`merged`, the
 * commit on the mainline; `deploy`, the CI on it). `trunk`, the mainline's
 * commit it was brought up to; `before`, the mainline before the merge, for a
 * rollback; `last` and `undo`, what the next ship brings in first: the last
 * version shipped and its merge, and a rollback's merge (`undoPr`, its pull
 * request, which GitHub's Revert of it names); `down`, rolled back
 * (so not live) till it goes live again; `queued`, gh took the merge and
 * GitHub has not merged it yet. A hold crew is working through itself (tests
 * of the feature failed or left without a result there, a task merged after
 * the person's pass) is `crew`: the person has nothing to press for it; `run`,
 * the log of the test run that held it or that it went up on, so a later run on
 * the same version is read again (the person's answer on test cases without a
 * result may release a hold, or hold one that went up); `onTests`, held so and
 * its branch moved on since (a fix merged): no run is read for it any more, but
 * a merge of its pull request on GitHub still tells the brain it was held on
 * its tests. `tell`, what the brain
 * hears of it once it is written (a write that lost to another says nothing):
 * never kept.
 */
export type Shipped = {
  seq: number
  from: string
  at: number
  state: 'preparing' | 'held' | 'testing' | 'ready' | 'merging' | 'refused' | 'merged'
  sha?: string
  remote?: string
  main?: string
  repo?: string
  trunk?: string
  pr?: number
  url?: string
  link?: string
  why?: string
  note?: string
  cmds?: string[]
  files?: string[]
  base?: string[]
  launch?: string[]
  method?: Method
  merged?: string
  before?: string
  deploy?: Deploy
  askedAt?: number
  checked?: number
  back?: Back
  undo?: string
  undoPr?: number
  last?: { sha: string; merged: string }
  tries?: number
  down?: true
  queued?: true
  crew?: true
  run?: string
  onTests?: true
  tell?: string
}

/** How long a preparation may take (a fetch, the merge, a push): one older was cut short (a reload), and a pass does it again. */
const PREP_MS = 10 * 60_000
/** How long a version waits for a test run that has not started, and for one at all: past that, it goes up saying none ran on it. */
const TEST_WAIT = 2 * 60_000
const TEST_MAX = 60 * 60_000
/** How long a merge may take: one older was cut short (a reload), and its pull request is looked at again. */
const MERGE_MS = 10 * 60_000
/** How long crew keeps looking at a merge gh took but GitHub has not made (a merge queue, checks still running): past it, the person's. */
const QUEUE_MS = 2 * 60 * 60_000

const SHIP_STATES = ['preparing', 'held', 'testing', 'ready', 'merging', 'refused', 'merged'] as const
const BACK_STATES = ['held', 'refused', 'merging', 'merged'] as const
const METHODS = ['merge', 'squash', 'rebase'] as const
const DEPLOY_STATES = ['waiting', 'running', 'success', 'failure', 'none', 'unknown'] as const
const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/\d{1,10}$/
const GH_LINK = /^https:\/\/github\.com\/[\x21-\x7e]{1,600}$/
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
const LOGIN = /auth|log ?in|token/i

const words = (v: unknown, most: number, len: number): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, most).map(x => cut(x, len)) : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const shaOf = (v: unknown): string | undefined => (typeof v === 'string' && SHA.test(v) ? v : undefined)
const prOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 1e10 ? v : undefined)

function deployFrom(v: unknown): Deploy | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const d = v as Record<string, unknown>
  const state = DEPLOY_STATES.find(s => s === d.state)
  if (state === undefined) return undefined
  const names = words(d.names, 5, 60)
  return {
    state,
    checked: num(d.checked) ?? 0,
    since: num(d.since) ?? 0,
    ...(names === undefined ? {} : { names }),
    ...(typeof d.url === 'string' && RUN_URL.test(d.url) ? { url: d.url } : {}),
    ...(typeof d.why === 'string' ? { why: cut(d.why, 300) } : {}),
  }
}

/** What a record says for the person to read and run, checked again as read back. */
function helpFrom(r: Record<string, unknown>): Pick<Shipped, 'why' | 'note' | 'cmds' | 'files' | 'link' | 'url'> {
  const cmds = words(r.cmds, 3, 600)
  const files = words(r.files, 20, 200)
  return {
    ...(typeof r.why === 'string' ? { why: cut(r.why, 500) } : {}),
    ...(typeof r.note === 'string' ? { note: cut(r.note, 600) } : {}),
    ...(cmds === undefined ? {} : { cmds }),
    ...(files === undefined ? {} : { files }),
    ...(typeof r.link === 'string' && GH_LINK.test(r.link) ? { link: r.link } : {}),
    ...(typeof r.url === 'string' && PR_URL.test(r.url) ? { url: r.url } : {}),
  }
}

function backFrom(v: unknown): Back | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const b = v as Record<string, unknown>
  const state = BACK_STATES.find(s => s === b.state)
  if (state === undefined) return undefined
  const sha = shaOf(b.sha)
  const merged = shaOf(b.merged)
  const pr = prOf(b.pr)
  const method = METHODS.find(m => m === b.method)
  const deploy = deployFrom(b.deploy)
  const { note: _n, ...help } = helpFrom(b)
  return {
    state,
    at: num(b.at) ?? 0,
    ...(sha === undefined ? {} : { sha }),
    ...(typeof b.branch === 'string' && BRANCH_NAME.test(b.branch) ? { branch: b.branch } : {}),
    ...(pr === undefined ? {} : { pr }),
    ...(method === undefined ? {} : { method }),
    ...(merged === undefined ? {} : { merged }),
    ...help,
    ...(deploy === undefined ? {} : { deploy }),
    ...(num(b.checked) === undefined ? {} : { checked: num(b.checked) }),
  }
}

function shippedFrom(v: unknown): Shipped | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const r = v as Record<string, unknown>
  const state = SHIP_STATES.find(s => s === r.state)
  const seq = num(r.seq)
  if (state === undefined || seq === undefined || typeof r.from !== 'string' || !BRANCH_NAME.test(r.from)) return undefined
  const method = METHODS.find(m => m === r.method)
  const deploy = deployFrom(r.deploy)
  const back = backFrom(r.back)
  const base = words(r.base, 20, 40)
  const launch = words(r.launch, 20, 40)
  const l = r.last as Record<string, unknown> | undefined
  const last = typeof l === 'object' && l !== null && shaOf(l.sha) !== undefined && shaOf(l.merged) !== undefined ? { sha: l.sha as string, merged: l.merged as string } : undefined
  const pick = (k: 'sha' | 'trunk' | 'merged' | 'before' | 'undo') => (shaOf(r[k]) === undefined ? {} : { [k]: r[k] as string })
  const pr = prOf(r.pr)
  const undoPr = prOf(r.undoPr)
  return {
    seq,
    from: r.from,
    at: num(r.at) ?? 0,
    state,
    ...pick('sha'),
    ...(typeof r.remote === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(r.remote) ? { remote: r.remote } : {}),
    ...(typeof r.main === 'string' && BRANCH_NAME.test(r.main) ? { main: r.main } : {}),
    ...(typeof r.repo === 'string' && REPO.test(r.repo) ? { repo: r.repo } : {}),
    ...pick('trunk'),
    ...(pr === undefined ? {} : { pr }),
    ...helpFrom(r),
    ...(base === undefined ? {} : { base }),
    ...(launch === undefined ? {} : { launch }),
    ...(method === undefined ? {} : { method }),
    ...pick('merged'),
    ...pick('before'),
    ...(deploy === undefined ? {} : { deploy }),
    ...(num(r.askedAt) === undefined ? {} : { askedAt: num(r.askedAt) }),
    ...(num(r.checked) === undefined ? {} : { checked: num(r.checked) }),
    ...(back === undefined ? {} : { back }),
    ...pick('undo'),
    ...(undoPr === undefined ? {} : { undoPr }),
    ...(last === undefined ? {} : { last }),
    ...(typeof r.tries === 'number' && Number.isInteger(r.tries) && r.tries >= 0 ? { tries: Math.min(r.tries, 99) } : {}),
    ...(r.down === true ? { down: true as const } : {}),
    ...(r.queued === true ? { queued: true as const } : {}),
    ...(r.crew === true ? { crew: true as const } : {}),
    ...(typeof r.run === 'string' && r.run.length > 0 && r.run.length <= 500 ? { run: r.run } : {}),
    ...(r.onTests === true ? { onTests: true as const } : {}),
  }
}

/** Where how each feature of a PRD goes live is kept, on this machine. */
const shippedKey = (path: string): string => `shipped:${files.root}:${path}`
/** The features of a PRD the person said to accept on staging after all, though the PM marked them as only production has them. */
const whereKey = (path: string): string => `shipWhere:${files.root}:${path}`

/** How each feature of a PRD goes live, checked again as read back. */
export async function loadShipped($: any, path: string): Promise<Record<string, Shipped>> {
  const v = (await $.store.get(shippedKey(path))) as Record<string, unknown> | undefined
  const out: Record<string, Shipped> = {}
  if (typeof v !== 'object' || v === null) return out
  for (const [feature, raw] of Object.entries(v)) {
    const rec = shippedFrom(raw)
    if (rec !== undefined) out[feature] = rec
  }
  return out
}

/** Whether a feature's record is still the one read: no other pass or press wrote it meanwhile (a deploy look may have, and that does not count). */
const same = (a: Shipped | undefined, b: Shipped | undefined): boolean =>
  a === undefined || b === undefined ? a === b : a.seq === b.seq && a.state === b.state && a.at === b.at && a.sha === b.sha && a.back?.state === b.back?.state && a.back?.at === b.back?.at

/** One change to the records of a PRD, in turn with any other: the pass, the presses and the deploy watch all write them. */
function editShipped($: any, path: string, edit: (all: Record<string, Shipped>) => Record<string, Shipped> | undefined): Promise<boolean> {
  return serial(`ship:${path}`, async () => {
    const next = edit(await loadShipped($, path))
    if (next === undefined) return false
    // What a record has for the brain is said once it is written, and never kept.
    const tells: string[] = []
    const kept: Record<string, Shipped> = {}
    for (const [feature, rec] of Object.entries(next)) {
      const { tell, ...rest } = rec
      if (tell !== undefined) tells.push(tell)
      kept[feature] = rest
    }
    await $.store.set(shippedKey(path), kept)
    for (const t of tells) tellBrain(t)
    return true
  })
}

async function loadWhere($: any, path: string): Promise<Record<string, 'staging'>> {
  const v = (await $.store.get(whereKey(path))) as Record<string, unknown> | undefined
  if (typeof v !== 'object' || v === null) return {}
  return Object.fromEntries(Object.entries(v).filter(([, w]) => w === 'staging')) as Record<string, 'staging'>
}

/**
 * A record with nothing of its last state's for the person (why, lines to run, files, a link, a note, a merge GitHub
 * was still to make, a hold crew was working through and the run that held it, or that its tests held it): the next
 * state says its own.
 */
const plain = (r: Shipped): Shipped => {
  const { why: _w, cmds: _c, files: _f, link: _l, note: _n, queued: _q, crew: _cr, run: _ru, onTests: _o, tell: _t, ...rest } = r
  return rest
}

/** A record with nothing of its last state's (plain), and, its pull request closed on GitHub, none of that either: the next preparation opens one of its own (openPr). */
const reopened = (r: Shipped, closed: boolean): Shipped => {
  const { pr: _n, url: _u, ...rest } = plain(r)
  return closed ? rest : plain(r)
}

/** A note with one more thing said, once: what an earlier step noted stays (joined by 「；」). */
const addNote = (was: string | undefined, add: string): string => (was === undefined || was === '' ? add : was.split('；').includes(add) ? was : `${was}；${add}`)

/** Why a feature only production has (the PM's words) goes live before the person accepts it there; none when it is accepted on staging. */
export async function prodFirst($: any, path: string, board: Tracker | undefined, feature: string): Promise<string | undefined> {
  const item = board?.prd_items.find(i => i.id === feature)
  const why = item === undefined ? undefined : shipPlanOf(item).prod
  if (why === undefined) return undefined
  return (await loadWhere($, path))[feature] === 'staging' ? undefined : why
}

/** What crew does with a feature now: ship it (passed, by the person or by crew), or ship it to accept it there ('prod'); none otherwise. */
async function kindOf($: any, path: string, flow: FlowState, board: Tracker, feature: string, a: Accept): Promise<'ship' | 'prod' | undefined> {
  const stand = acceptStand(flow, board, feature, a)
  if (stand === 'passed' || stand === 'auto') return 'ship'
  if ((stand === 'waiting' || stand === 'again') && (await prodFirst($, path, board, feature)) !== undefined) return 'prod'
  return undefined
}

/** Whether a feature is live (any hand-over of it went live): one the PM says ships after it waits for that. A rollback makes it not live till it goes live again. */
export const wentLive = (r: Shipped | undefined): boolean => r !== undefined && r.down !== true && r.back?.state !== 'merged' && (r.state === 'merged' || r.last !== undefined)

/**
 * The features a feature needs (needs.ts: the PM's word that it ships after
 * them, or the tech lead's that a task of it comes after one of theirs), and
 * the ones they need, that are not live: their work is on its branch, and goes
 * live with theirs, not with it. Only this PRD's are waited for (one dropped,
 * or an earlier PRD's, is waited for no more), and not one on the old way: it
 * never goes live through crew, and crew takes none of its work in.
 */
const waitsOf = (board: Tracker, feature: string, all: Record<string, Shipped>, work: Work | undefined): string[] =>
  allNeedsOf(board, feature).filter(id => !wentLive(all[id]) && work?.features?.[id]?.legacy === undefined)

/** The version of a feature that is live: the last one shipped; none while it is not live. */
export const liveSha = (r: Shipped | undefined): string | undefined => (r === undefined || !wentLive(r) ? undefined : r.state === 'merged' ? r.sha : r.last?.sha)

/** A card's code for the ship of a feature as the person saw it: a press on what has changed since is refused. */
const shipCode = (feature: string, r: Shipped | undefined): string =>
  fingerprint(`${feature}:${r?.seq ?? -1}:${r?.sha ?? ''}:${r?.state ?? ''}:${r?.pr ?? 0}:${r?.at ?? 0}:${r?.back?.state ?? ''}:${r?.back?.at ?? 0}`)

type GhRun = { exitCode: number; stdout: string; stderr: string; missing?: true; slow?: true }

/** GitHub's CLI, never asking anything: missing when this machine has none, slow when it was stopped past its time (ghFailed). */
async function gh($: any, args: readonly string[], timeoutMs = 60_000): Promise<GhRun> {
  return $.process.run(['gh', ...args], { ...atRoot(), timeoutMs, env: GH_ENV }).then(
    (r: { exitCode: number; stdout: string; stderr: string }): GhRun => (r.exitCode === 127 ? { ...r, missing: true } : r),
    (err: unknown): GhRun => ghFailed(err),
  )
}

/** Why gh did not do it, in the person's words. */
const ghWhy = (r: GhRun): string =>
  r.missing === true
    ? '這台電腦沒有 gh（GitHub CLI）'
    : r.slow === true
      ? GH_SLOW
      : LOGIN.test(r.stderr)
        ? 'gh（GitHub CLI）還沒登入'
        : `gh 說：${cut(squeeze(redact(r.stderr || r.stdout)), 200) || '原因不明'}`

/** What crew cannot do without gh, with what the person can do: log in, wait for the network or GitHub, or the page on GitHub. */
const noGh = (r: GhRun, what: string, link: { link?: string }): { held: string; cmds?: string[]; link?: string } =>
  r.missing === true
    ? { held: `這台電腦沒有 gh（GitHub CLI），crew 沒辦法${what}：裝好 gh、登入之後按［重試］，或用下面的連結自己在 GitHub 上開`, ...link }
    : r.slow === true
      ? { held: `${GH_SLOW}，crew 沒辦法${what}：過一下再按［重試］，或用下面的連結自己在 GitHub 上開`, ...link }
      : LOGIN.test(r.stderr)
      ? { held: `gh（GitHub CLI）還沒登入，crew 沒辦法${what}：在終端機跑下面這一行登入，再按［重試］`, cmds: ['gh auth login'], ...link }
      : { held: `crew 沒辦法${what}：${ghWhy(r)}`, ...link }

/** A git before 2.29, which knows no --no-write-fetch-head: crew's reads there write FETCH_HEAD, as the person's own fetch does. */
const old = { git: false }

/** crew's read of a branch from the remote into its tracking ref alone (readArgv): no hooks, tags or prompts. */
async function fetchBranch($: any, remote: string, branch: string): Promise<{ ok: boolean; why: string }> {
  const own = await ownSsh($)
  const run = (head: boolean): Promise<{ exitCode: number; stderr: string }> =>
    $.process.run(readArgv(files.root, remote, branch, own, head), { ...atRoot(), timeoutMs: 60_000, env: REMOTE_ENV }).then(
      (x: { exitCode: number; stderr: string }) => x,
      (err: unknown) => ({ exitCode: -1, stderr: String(err) }),
    )
  let r = await run(old.git)
  if (r.exitCode !== 0 && !old.git && /no-write-fetch-head/.test(r.stderr)) {
    old.git = true
    r = await run(true)
  }
  return { ok: r.exitCode === 0, why: cut(squeeze(redact(r.stderr)), 200) }
}

/** crew's push of a commit to a branch on the remote (pushArgv: no hooks, tags or prompts), never forced. */
async function pushTo($: any, remote: string, sha: string, branch: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return $.process.run(pushArgv(files.root, remote, sha, branch, await ownSsh($)), { ...atRoot(), timeoutMs: 120_000, env: REMOTE_ENV }).then(
    (r: { exitCode: number; stdout: string; stderr: string }) => r,
    (err: unknown) => ({ exitCode: -1, stdout: '', stderr: String(err) }),
  )
}

/** Where a feature goes live: the checkout's remote (staging's may be another, which production is not on), its repo on GitHub, and its mainline. */
async function targetOf($: any): Promise<{ remote: string; repo: string; main: string } | { why: string; cmds?: string[] }> {
  const remote = await remoteOf($)
  // With no remote there is no mainline to read (mainlineOf), so mergedByHand never takes it as live: the words say so.
  if (remote === undefined) return { why: '這個 repo 沒有遠端（remote）：crew 只會用 GitHub 的 PR 上線，請照你們平常的方式上線。crew 要從遠端的主幹才看得出功能有沒有上線，所以沒有遠端時，你們上線之後這張卡片也不會改成已上線' }
  const url = await git($, ['config', '--get', `remote.${remote}.url`])
  const repo = url.exitCode === 0 ? githubRepoOf(url.stdout.trim()) : undefined
  // The heartbeat never fetches (mainlineOf reads the mainline as fetched last): a merge made on the remote's own page is seen once this machine fetches.
  if (repo === undefined) return { why: `遠端 ${remote} 不在 GitHub：crew 只會用 GitHub 的 PR 上線，這個功能請照你們平常的方式上線。合進主幹之後，請在這台電腦更新主幹（git fetch 或 git pull），crew 下一次例行檢查就會把它記成已上線` }
  const main = await mainNameOf($, remote)
  if (main === undefined || !BRANCH_NAME.test(main))
    return { why: `crew 不知道遠端 ${remote} 的主幹是哪一條分支：在終端機跑下面這一行，讓 git 記下遠端的預設分支，再按［重試］`, cmds: [`git -C ${shellWord(files.root)} remote set-head ${remote} --auto`] }
  return { remote, repo, main }
}

/** A merge of `theirs` into `ours` made without a worktree (from `base`, else their merge base); the files that clash, or why git could not. */
async function mergeTwo($: any, ours: string, theirs: string, base: string | undefined, message: string): Promise<{ sha: string } | { clash: string[] } | { error: string }> {
  const r = await git($, ['merge-tree', '--write-tree', '--name-only', '--no-messages', ...(base === undefined ? [] : ['--merge-base', base]), ours, theirs])
  const tree = r.stdout.split('\n')[0]?.trim() ?? ''
  if (r.exitCode === 1) return { clash: clashFiles(r.stdout) }
  if (r.exitCode !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return { error: `git 合不起來：${cut(squeeze(redact(r.stderr)), 200) || '原因不明'}` }
  const made = await git($, ['commit-tree', tree, '-p', ours, '-p', theirs, '-m', message])
  const sha = made.stdout.trim()
  if (made.exitCode !== 0 || !SHA.test(sha)) return { error: `crew 做不出 merge commit：${cut(squeeze(redact(made.stderr)), 200) || '原因不明'}` }
  return { sha }
}

/** The changes from `from` to `to` put on `onto`, as one commit on it (a revert, or a revert undone); the files that clash, or why git could not. */
async function applyOnto($: any, onto: string, from: string, to: string, message: string): Promise<{ sha: string } | { clash: string[] } | { error: string }> {
  const r = await git($, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '--merge-base', from, onto, to])
  const tree = r.stdout.split('\n')[0]?.trim() ?? ''
  if (r.exitCode === 1) return { clash: clashFiles(r.stdout) }
  if (r.exitCode !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return { error: `git 做不出來：${cut(squeeze(redact(r.stderr)), 200) || '原因不明'}` }
  const made = await git($, ['commit-tree', tree, '-p', onto, '-m', message])
  const sha = made.stdout.trim()
  if (made.exitCode !== 0 || !SHA.test(sha)) return { error: `crew 做不出 commit：${cut(squeeze(redact(made.stderr)), 200) || '原因不明'}` }
  return { sha }
}

const where = (clash: readonly string[]): string => (clash.length === 0 ? '' : `（${clash.slice(0, 3).join('、')}${clash.length > 3 ? ` 等 ${clash.length} 個檔案` : ''}）`)

/** The lines the person can run to merge the mainline into the feature's branch themselves, when crew's merge clashes. */
const mergeByHand = (remote: string, main: string, from: string): string[] => {
  const r = shellWord(files.root)
  const dir = '.crew/ship-merge'
  return [
    `git -C ${r} fetch ${remote} ${main} && git -C ${r} worktree add ${dir} ${from} && git -C ${r}/${dir} merge ${remote}/${main}`,
    `解完衝突之後：git -C ${r}/${dir} commit --no-edit && git -C ${r} worktree remove ${dir}`,
  ]
}

/** What bringing a branch up came to; a hold crew works through itself (a task merged after the person's pass) is `crew`. */
type Up = { sha: string } | { merged: string } | { held: string; files?: string[]; cmds?: string[]; stay?: true; crew?: true } | 'raced'

/** The subject of crew's undo of a feature's rollback, made on the mainline before the feature goes live again. */
const UNDO_SUBJECT = (feature: string): string => `crew: 撤銷回滾 ${feature}（重新上線前）`

/** The subjects of crew's own merges onto a feature's branch for going live: the mainline merged in, the last ship's merge merged back. */
const OWN_MERGE = /^crew: (?:主幹 \S+ 併進 \S+（上線前）|上次上線的合併併回 \S+)$/

/** A commit's tree, in full; none when git cannot say. */
async function treeOf($: any, sha: string): Promise<string | undefined> {
  const r = await git($, ['rev-parse', '--verify', '--quiet', `${sha}^{tree}`])
  const tree = r.stdout.trim()
  return r.exitCode === 0 && /^[0-9a-f]{40,64}$/.test(tree) ? tree : undefined
}

/** Whether `onto` holds the changes from `from` to `to` already: putting them on it changes nothing. */
async function holdsAlready($: any, onto: string, from: string, to: string): Promise<boolean> {
  const tree = await treeOf($, onto)
  if (tree === undefined) return false
  const r = await git($, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '--merge-base', from, onto, to])
  return r.exitCode === 0 && (r.stdout.split('\n')[0]?.trim() ?? '') === tree
}

/**
 * The reverts of a rollback (`undo`, its merge; `before`, the mainline before
 * it) on the mainline `trunk` since it that stand, newest first: the person's,
 * by GitHub's Revert of its pull request (`pr` on `repo`, merged or squashed)
 * or `git revert`, whatever its conflicts came to. A revert of that revert
 * since puts the rollback back (reverts.ts). With the log they were read
 * from. None when git cannot say.
 */
async function revertsOn($: any, undo: string, before: string, trunk: string, repo: string, pr: number | undefined): Promise<{ reverts: string[]; log: string }> {
  const log = await git($, ['log', '-z', '--format=%H%x01%P%x01%B', '-n', '2000', trunk, '--not', undo, '--'])
  if (log.exitCode !== 0) return { reverts: [], log: '' }
  // The rollback's own commits (its merge, and the revert its pull request brought): a revert may name any of them.
  const own = await git($, ['rev-list', '-n', '100', undo, '--not', before, '--'])
  const mine = own.exitCode === 0 ? own.stdout.split('\n').map(l => l.trim()).filter(l => SHA.test(l)) : []
  return { reverts: undoingIn(log.stdout, new Set([undo, ...mine]), repo, pr), log: log.stdout }
}

/**
 * How a revert `r` of a rollback brought back what the rollback took out, as
 * it was made: `exact`, putting the change from `undo` to `before` on it
 * changes nothing; `resolved`, that clashes and so does a plain revert on the
 * commit it went onto (the person resolved a clash with later changes to the
 * same lines their own way). None where that plain revert goes on cleanly, or
 * putting the change on `r` changes something: what `r` holds of the feature
 * is not what the rollback took out (a part left out, or lines changed in the
 * same commit). None too when git cannot say.
 */
async function revertWhole($: any, r: string, undo: string, before: string): Promise<'exact' | 'resolved' | undefined> {
  const m = await git($, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '--merge-base', undo, r, before])
  if (m.exitCode === 0) return (m.stdout.split('\n')[0]?.trim() ?? '') === (await treeOf($, r)) ? 'exact' : undefined
  if (m.exitCode !== 1) return undefined
  const onto = await commitOf($, `${r}^1`)
  if (onto === undefined) return undefined
  const bare = await git($, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '--merge-base', undo, onto, before])
  return bare.exitCode === 1 ? 'resolved' : undefined
}

/**
 * Whether a revert `r` came in under one of the merges `exact` (each brought
 * back all the rollback took out, exactly): in that merge's second parent's
 * history and not in its first's. GitHub's Revert merged as a merge commit
 * brings its own revert in under it; the merge stands for what its pull
 * request came to, a fix made in it after that revert included.
 */
async function underExact($: any, r: string, exact: readonly string[]): Promise<boolean> {
  for (const m of exact) {
    if (m === r) continue
    const theirs = await commitOf($, `${m}^2`)
    const ours = theirs === undefined ? undefined : await commitOf($, `${m}^1`)
    if (theirs === undefined || ours === undefined) continue
    if ((await git($, ['merge-base', '--is-ancestor', r, theirs])).exitCode !== 0) continue
    if ((await git($, ['merge-base', '--is-ancestor', r, ours])).exitCode === 1) return true
  }
  return false
}

/**
 * Whether a revert `r` came onto the mainline under a merge that brought back
 * all the rollback took out, exactly, whatever that merge's message says: the
 * commit of the mainline's first-parent line from `trunk` that brought it
 * there (landingIn, read from the `log` it was found in). GitHub's Revert
 * merged with GitHub's own message (its title alone) names no revert: its
 * merge stands all the same for what its pull request came to.
 */
async function landedWhole($: any, log: string, trunk: string, r: string, undo: string, before: string): Promise<boolean> {
  const by = landingIn(log, trunk, r)
  return by !== undefined && (await revertWhole($, by, undo, before)) === 'exact'
}

/**
 * Whether a rollback on the mainline `trunk` is still to be undone: not when
 * the mainline holds all it took out (read from the files, whatever a commit's
 * message says), nor when each revert of it that stands there brought all of
 * it back (what the mainline changed after that is kept), unless the mainline
 * took the whole of it out again since (takenout.ts: read file by file where a
 * change the mainline made beside the feature's lines keeps git's merge from
 * saying it for the whole). A revert that came in under a merge
 * that brought all of it back exactly is read by that merge (underExact, or
 * landedWhole where that merge names no revert).
 * Otherwise crew undoes it, or what is left of it: a revert crew cannot read
 * counts as none, and one whose content differs from what the rollback took
 * out (`part`, the newest such) is made whole. Undefined when nothing is to be
 * undone.
 */
async function undoPending($: any, trunk: string, undo: string, before: string, repo: string, pr: number | undefined): Promise<{ part?: string } | undefined> {
  if (await holdsAlready($, trunk, undo, before)) return undefined
  const { reverts, log } = await revertsOn($, undo, before, trunk, repo, pr)
  if (reverts.length === 0) return {}
  const how = new Map<string, 'exact' | 'resolved' | undefined>()
  for (const r of reverts) how.set(r, await revertWhole($, r, undo, before))
  const exact = reverts.filter(r => how.get(r) === 'exact')
  for (const r of reverts) if (how.get(r) === undefined && !(await underExact($, r, exact)) && !(await landedWhole($, log, trunk, r, undo, before))) return { part: r }
  return (await takenOut(args => git($, args), trunk, before, undo)) ? {} : undefined
}

/** Whether crew's undo of the feature's rollback (`undo`, the rollback's merge) is in `head`'s history since that rollback. */
async function undoneOn($: any, feature: string, undo: string, head: string): Promise<boolean> {
  const r = await git($, ['log', '--format=%H%x09%s', '-n', '2000', head, '--not', undo, '--'])
  return r.exitCode === 0 && r.stdout.split('\n').some(l => l.slice(l.indexOf('\t') + 1) === UNDO_SUBJECT(feature))
}

/** Whether `sha` is crew's undo of the feature's rollback, made on a mainline `trunk` has. */
async function undoCommit($: any, feature: string, sha: string, trunk: string): Promise<boolean> {
  const r = await git($, ['log', '--format=%H%x09%s', '-n', '1', sha, '--'])
  const line = r.stdout.split('\n')[0] ?? ''
  const tab = line.indexOf('\t')
  if (r.exitCode !== 0 || tab === -1 || line.slice(0, tab) !== sha || line.slice(tab + 1) !== UNDO_SUBJECT(feature)) return false
  const parent = await commitOf($, `${sha}^1`)
  return parent !== undefined && (await isIn($, parent, trunk))
}

/** Whether two commits hold the same files (a merge that took in nothing); false too when git cannot say. */
async function sameTree($: any, a: string, b: string): Promise<boolean> {
  const [x, y] = [await git($, ['rev-parse', '--verify', '--quiet', `${a}^{tree}`]), await git($, ['rev-parse', '--verify', '--quiet', `${b}^{tree}`])]
  return x.exitCode === 0 && y.exitCode === 0 && SHA.test(x.stdout.trim()) && x.stdout.trim() === y.stdout.trim()
}

/**
 * Work of a feature it needs that crew took into the feature's branch
 * (`crew: 帶進 <feature>`, needs.ts) and that is not live, though that feature
 * is (a fix of it not live yet): it goes live with that feature, never with
 * this one, whether it came in before QA's check (`qa`) or after. A feature it
 * waits for, not live, is its press's to wait for (waitsOf). None when each such merge took in nothing, or what it took
 * in is on the mainline already, or in that feature's version that went live.
 * One of a feature it needs no more (the order changed, or that one was moved
 * out) holds it till the merge is taken off or the order put back. Read at
 * each preparation, on the branch, and once more just before the merge, on
 * the version to merge (`head`), with the board and the records as they are
 * then: either may have changed since with the mainline where it was.
 */
async function broughtUnlive($: any, board: Tracker, feature: string, from: string, trunk: string, qa: string | undefined, all: Record<string, Shipped>, head?: string): Promise<{ held: string } | undefined> {
  const r = await git($, ['log', '-z', '--format=%H%x01%P%x01%B', '-n', '2000', head ?? `refs/heads/${from}`, '--not', trunk, '--'])
  if (r.exitCode !== 0) return { held: `crew 讀不到 ${from} 帶進的其他功能的改動（${cut(squeeze(redact(r.stderr)), 160) || '原因不明'}）：按［重試］再準備一次` }
  const needs = allNeedsOf(board, feature)
  for (const c of commitsIn(r.stdout)) {
    const subject = c.body.split('\n')[0]?.trim() ?? ''
    const need = NEED_IN_OF.exec(subject)?.[1]
    const [p1, p2] = c.parents
    if (need === undefined || p1 === undefined || p2 === undefined) continue
    // One it still waits for (not live): its press waits for that one, and its preparation is done again once that one is live.
    if (needs.includes(need) && !wentLive(all[need])) continue
    if (await sameTree($, c.sha, p1)) continue
    if (await workIn($, p2, trunk)) continue
    const live = liveSha(all[need])
    if (live !== undefined && (await isIn($, p2, live))) continue
    const when = qa !== undefined && SHA.test(qa) && !(await isIn($, c.sha, qa)) ? '在你通過之後' : ''
    const at = `${c.sha.slice(0, 7)}「${cut(squeeze(redact(subject)), 60)}」`
    if (!needs.includes(need))
      return { held: `${from} ${when}帶進了 ${need} 還沒上線的改動（${at}），但 ${feature} 現在已經不需要 ${need}（看板上的上線順序或任務順序改了，或 ${need} 移出了這份 PRD）：crew 不會讓 ${need} 沒上線的程式跟著 ${feature} 上線。請把這個合併從 ${from} 移掉，或把順序改回來，再按［重試］` }
    return { held: `${from} ${when}帶進了 ${need} 還沒上線的改動（${at}）：crew 不會讓 ${need} 沒上線的程式跟著 ${feature} 上線。等 ${need} 這個版本上線之後按［重試］` }
  }
  return undefined
}

/**
 * What came onto the feature's branch after QA's check (`qa`) that the person
 * did not accept: it holds the feature for good (crew never ships it), a task
 * merged since till QA checks it and the person accepts it again. None when all
 * of it is the mainline's, the shared base tasks', the work of features it
 * needs that went live, or crew's own merges for going live.
 */
async function unseen($: any, board: Tracker, feature: string, from: string, qa: string, trunk: string): Promise<Up | undefined> {
  const r = await git($, ['log', '--first-parent', '--reverse', '--format=%H%x09%P%x09%s', `refs/heads/${from}`, '--not', qa, trunk, '--'])
  if (r.exitCode !== 0) return { held: `crew 讀不到 ${from} 在 QA 看過之後的改動（${cut(squeeze(redact(r.stderr)), 160) || '原因不明'}）：按［重試］再準備一次` }
  const tasks: string[] = []
  for (const line of r.stdout.split('\n')) {
    if (line.trim() === '') continue
    const [sha = '', parents = '', ...rest] = line.split('\t')
    const subject = rest.join('\t')
    const ps = parents.split(' ').filter(p => p !== '')
    if (ps.length >= 2) {
      const p2 = ps[1] ?? ''
      // The shared base tasks brought in or merged back, the mainline merged in (by crew or the person), crew's undo of a rollback.
      if (subject === BASE_IN) continue
      const back = MERGE_BACK.exec(subject)
      const of = back === null ? undefined : featureOf(board, back[1] ?? '')
      if (of === BASE) continue
      if (await isIn($, p2, trunk)) continue
      if (await undoCommit($, feature, p2, trunk)) continue
      // The work of a feature it needs taken in (needs.ts): no change of its own. Not live, it held the feature already (broughtUnlive).
      if (NEED_IN_OF.test(subject)) continue
      // crew's own merge for going live whose mainline commits the mainline no longer has: the mainline was rewritten
      // (a force push). Shipping the branch would put those commits back on it.
      if (OWN_MERGE.test(subject))
        return {
          held: `${from} 上有 crew 之前為了上線做的合併（${sha.slice(0, 7)}「${cut(squeeze(redact(subject)), 60)}」），它帶進來的主幹 commit 現在已經不在遠端的主幹上（主幹被改寫過，例如 force push）：crew 不會把那些 commit 帶回主幹。請照你們平常的方式上線`,
          stay: true,
        }
      // A task of its own merged back since: it goes to QA and to the person again.
      if (back !== null && of === feature) {
        tasks.push(back[1] ?? '')
        continue
      }
    } else {
      // A commit of the shared base tasks alone.
      const ids = SUBJECT.exec(subject)?.[1]?.split(/\s*[,，、]\s*/) ?? []
      if (ids.length > 0 && ids.every(id => featureOf(board, id) === BASE)) continue
    }
    return { held: `${from} 上有一個你通過之後才進來的 commit（${sha.slice(0, 7)}「${cut(squeeze(redact(subject)), 60)}」）：crew 不會把你沒驗收過的版本上線。請把它移掉之後按［重試］，或照你們平常的方式上線`, stay: true }
  }
  if (tasks.length > 0) return { held: `${from} 上有你通過之後才合進來的任務（${tasks.join('、')}）：crew 不會把你沒驗收過的版本上線。QA 再看過、你再驗收一次之後才會上線`, stay: true, crew: true }
  return undefined
}

/**
 * The feature's branch brought up to the mainline `trunk` (in crew's
 * worktree's turn: merges into it wait for it, as it does for theirs): the
 * merge of its last ship first, if a squash or a rebase left the mainline
 * without its commits; a rollback of it on the mainline undone; then the
 * mainline merged in. Each a merge commit on the branch, nothing rewritten;
 * the branch moved only from where it was. A change on it QA did not see
 * holds it (`unseen`); a branch the mainline has already is live, unless a
 * rollback of it there is not undone on it yet.
 */
async function bringUp($: any, board: Tracker, feature: string, rec: Shipped, trunk: string, remote: string, repo: string, main: string, qa: string | undefined, all: Record<string, Shipped>): Promise<Up> {
  const from = rec.from
  const tip = await branchTip($, from)
  if (tip === undefined) return { held: `找不到這個功能的分支 ${from}` }
  const unlive = await broughtUnlive($, board, feature, from, trunk, qa, all)
  if (unlive !== undefined) return unlive
  if (qa !== undefined && SHA.test(qa)) {
    if (!(await isIn($, qa, tip))) return { held: `QA 看過的版本（${qa.slice(0, 7)}）已經不在 ${from} 上（這條分支被改寫過）：crew 不會把沒看過的版本上線` }
    const after = await unseen($, board, feature, from, qa, trunk)
    if (after !== undefined) return after
  }
  // A rollback of it on the mainline not undone on the branch yet: the branch's version is not live, whatever the mainline
  // holds of it. crew undoes it on the mainline first, unless the mainline has it undone already (the person reverted
  // the rollback by hand): undoing it again would clash with their own resolution, or add an empty commit.
  const undo = rec.undo
  let pending = undo !== undefined && (await isIn($, undo, trunk)) && !(await undoneOn($, feature, undo, tip))
  let undone: string | undefined
  if (pending && undo !== undefined) {
    const before = await commitOf($, `${undo}^1`)
    if (before === undefined) return { held: `找不到上次回滾（${undo.slice(0, 7)}）之前的版本` }
    // Undone already (undoPending): the mainline holds all the rollback took out, or the person's revert of it brought all
    // of it back. Otherwise crew undoes it, or what is left of it: the whole feature goes back up.
    const left = await undoPending($, trunk, undo, before, repo, rec.undoPr)
    if (left === undefined) pending = false
    else {
      const u = await applyOnto($, trunk, undo, before, UNDO_SUBJECT(feature))
      if ('clash' in u)
        return {
          held:
            left.part === undefined
              ? `crew 撤銷上次的回滾時，和主幹 ${main} 後來的改動衝突${where(u.clash)}：crew 不會自己解衝突。還沒撤銷的話，請到 GitHub 上那次回滾的 PR 按 Revert，解完衝突、合併到主幹之後按［重試］；已經撤銷過（例如用 Revert 或 git revert）的話，請照你們平常的方式上線`
              : `主幹上撤銷上次回滾的 commit（${left.part.slice(0, 7)}）放回來的內容和回滾前不一樣：可能少放了一部分，也可能撤銷時順手改了。crew 把回滾前的內容補上的時候，和主幹 ${main} 後來的改動衝突${where(u.clash)}：crew 不會自己解衝突。少放的部分也要上線的話，請在主幹上補回來、解完衝突之後按［重試］；補回來之後按［重試］還是停在這裡（主幹後來的改動就在這幾行旁邊，crew 分不出來），或不一樣的地方是刻意改的，請照你們平常的方式上線`,
          files: u.clash,
        }
      if ('error' in u) return { held: u.error }
      undone = u.sha
    }
  }
  if (!pending && (await isIn($, tip, trunk))) return { merged: tip }
  const byHand = mergeByHand(remote, main, from)
  let head = tip
  const last = rec.last
  if (last !== undefined && !(await isIn($, last.merged, head)) && (await isIn($, last.sha, head)) && (await isIn($, last.merged, trunk)) && !(await isIn($, last.sha, last.merged))) {
    const m = await mergeTwo($, head, last.merged, last.sha, `crew: 上次上線的合併併回 ${from}`)
    if ('clash' in m) return { held: `crew 把上次上線的合併（${last.merged.slice(0, 7)}）併回 ${from} 時衝突${where(m.clash)}：crew 不會自己解衝突`, files: m.clash, cmds: byHand }
    if ('error' in m) return { held: m.error }
    head = m.sha
  }
  const target = undone ?? trunk
  if (!(await isIn($, target, head))) {
    const m = await mergeTwo($, head, target, undefined, `crew: 主幹 ${main} 併進 ${from}（上線前）`)
    if ('clash' in m) return { held: `主幹 ${main} 和 ${from} 衝突${where(m.clash)}：crew 不會自己解衝突。照下面的指令把主幹併進這個功能的分支、解完衝突之後，按［重試］`, files: m.clash, cmds: byHand }
    if ('error' in m) return { held: m.error }
    head = m.sha
  }
  if (head === tip) return { sha: tip }
  const moved = await git($, ['update-ref', `refs/heads/${from}`, head, tip])
  if (moved.exitCode !== 0) {
    // Raced only if the branch did move meanwhile: prepared again on it shortly. One standing where it was (a .lock a git
    // killed past its time left, permissions, a full disk) would fail the same every minute: held, its tries counted.
    const now = await branchTip($, from)
    if (now !== undefined && now !== tip) return 'raced'
    return { held: stuckRefSaid(from, moved.stderr) }
  }
  return { sha: head }
}

/** A feature's branch crew could not move, git's words with it; a lock git left is the person's to take away, once no git runs there. */
const stuckRefSaid = (from: string, stderr: string): string => {
  const said = cut(squeeze(redact(stderr)), 200) || '原因不明'
  const lock = /\.lock\b/.test(stderr) ? '。多半是 git 之前被中斷時留下的 .lock 檔：確認沒有 git 在跑之後，刪掉 git 說的那個 .lock 檔，再按［重試］' : '：處理好之後按［重試］'
  return `crew 動不了這條分支 ${from}（git 說：${said}）${lock}`
}

/** The tasks a log of commits holds the work of, merged or carried over, that the feature has only for going live (station launch). */
const launchIn = (log: string, board: Tracker, feature: string): string[] => {
  const item = board.prd_items.find(i => i.id === feature)
  if (item === undefined) return []
  const named = new Set([...mergedTasksIn(log), ...carriedTasksIn(log)])
  return tasksOf(item)
    .filter(t => t.crew_station === 'launch' && named.has(t.id))
    .map(t => t.id)
}

/** The open pull requests gh listed from this repo's own branch (never a fork's of the same name), each by its number and address (and its words, listed). */
const prsIn = (stdout: string): { number: number; url: string; body?: string }[] => {
  let v: unknown
  try {
    v = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(v)) return []
  return v.flatMap(x => {
    const r = x as Record<string, unknown>
    const n = prOf(r?.number)
    return n !== undefined && r.isCrossRepository !== true && typeof r.url === 'string' && PR_URL.test(r.url) ? [{ number: n, url: r.url, ...(typeof r.body === 'string' ? { body: r.body } : {}) }] : []
  })
}

/** Words for GitHub with no one mentioned in them: an @ is written ＠. */
const noMention = (s: string): string => s.replace(/@/g, '＠')

/** How crew's own pull request's words begin (bodyOf): one whose words do not is the person's, left as they are. */
const OWN_PR = 'crew 準備的上線 PR：'

/**
 * The feature's pull request into the mainline: the open one from its branch
 * (crew's own from an earlier preparation has its words brought up to this
 * one, its title left as it is, which the person may have changed; `stale`, gh
 * did not take them), else one crew opens.
 */
async function openPr($: any, repo: string, main: string, from: string, title: string, body: string): Promise<{ number: number; url: string; stale?: true } | { held: string; cmds?: string[]; link?: string }> {
  const compare = `https://github.com/${repo}/compare/${main}...${from}?expand=1`
  const link = GH_LINK.test(compare) ? { link: compare } : {}
  const list = await gh($, ['pr', 'list', '-R', repo, '--head', from, '--base', main, '--state', 'open', '--json', 'number,url,isCrossRepository,body', '--limit', '5'])
  if (list.exitCode !== 0) return noGh(list, '開 PR', link)
  const open = prsIn(list.stdout)[0]
  if (open !== undefined) {
    const { body: was, ...pr } = open
    const words = noMention(body)
    if (was === undefined || !was.startsWith(OWN_PR) || was.trim() === words.trim()) return pr
    const edited = await gh($, ['pr', 'edit', String(pr.number), '-R', repo, '--body', words])
    return edited.exitCode === 0 ? pr : { ...pr, stale: true as const }
  }
  const made = await gh($, ['pr', 'create', '-R', repo, '--base', main, '--head', from, '--title', noMention(title), '--body', noMention(body)])
  // A pull request opened meanwhile (gh says it exists, with its address) is the one.
  const found = /https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/(\d{1,10})/.exec(`${made.stdout}\n${made.stderr}`)
  const n = Number(found?.[1])
  if (found !== null && Number.isInteger(n) && n > 0) return { number: n, url: found[0] }
  return noGh(made, '開 PR', link)
}

/** A pull request as GitHub has it now: OPEN, MERGED or CLOSED, the commit at its head, and its merge on the mainline. */
async function prView($: any, repo: string, pr: number): Promise<{ state: string; head?: string; merge?: string } | { fail: string }> {
  const r = await gh($, ['pr', 'view', String(pr), '-R', repo, '--json', 'state,headRefOid,mergeCommit'])
  if (r.exitCode !== 0) return { fail: ghWhy(r) }
  try {
    const v = JSON.parse(r.stdout) as Record<string, unknown>
    const mc = v.mergeCommit as Record<string, unknown> | null | undefined
    const head = shaOf(v.headRefOid)
    const merge = typeof mc === 'object' && mc !== null ? shaOf(mc.oid) : undefined
    return { state: typeof v.state === 'string' ? v.state : '', ...(head === undefined ? {} : { head }), ...(merge === undefined ? {} : { merge }) }
  } catch {
    return { fail: 'gh 回的內容讀不懂' }
  }
}

/** How crew merges a pull request on the repo: a merge commit where GitHub allows one, else a squash, else a rebase. */
async function methodOf($: any, repo: string): Promise<{ method: Method } | { fail: string }> {
  const r = await gh($, ['repo', 'view', repo, '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed'])
  if (r.exitCode !== 0) return { fail: ghWhy(r) }
  try {
    const v = JSON.parse(r.stdout) as Record<string, unknown>
    const method: Method | undefined = v.mergeCommitAllowed === true ? 'merge' : v.squashMergeAllowed === true ? 'squash' : v.rebaseMergeAllowed === true ? 'rebase' : undefined
    return method === undefined ? { fail: 'GitHub 上這個 repo 沒有開放任何合併方式' } : { method }
  } catch {
    return { fail: 'gh 回的內容讀不懂' }
  }
}

/** The pull request's words: what it ships and how crew prepared it. */
const bodyOf = (feature: string, title: string, main: string, from: string, base: readonly string[], launch: readonly string[], note: string | undefined): string =>
  cut(
    redact(
      [
        `${OWN_PR}${feature} ${title}`,
        '',
        `- crew 把 ${main} 併進 ${from}（merge，沒有改寫歷史），${note === undefined ? '在這個版本上跑過專案的測試' : note}。`,
        ...(base.length === 0 ? [] : [`- 一起上線的共用基礎任務：${base.join('、')}`]),
        ...(launch.length === 0 ? [] : [`- 上線前才需要的任務：${launch.join('、')}`]),
        '- 使用者在 crew 網頁按［上線］並確認之後，crew 才會合併這個 PR；部署交給專案原本的 CI。',
      ].join('\n'),
    ),
    4000,
  )

/** On the card of a version going up when crew cannot tell which version QA checked (none reported, or the check was skipped). */
const QA_UNKNOWN = 'crew 找不到 QA 看過的是哪個版本：沒辦法確認這個版本裡沒有你沒驗收過的改動，請先看 PR 的變更再按［上線］'
/** The same, for a feature handed over as the project has no app: there was no QA look to speak of. */
const QA_NO_APP = '這個專案沒有 app，QA 沒有在 app 裡看過哪個版本：沒辦法確認這個版本裡沒有你沒驗收過的改動，請先看 PR 的變更再按［上線］'
/** The card's word for a version whose tests passed with nothing to note, kept in front of a note added to it (the page joins it to the line it ends). */
const PASSED = '測試通過'
/** The card's word for a version that went up with no test run on it. */
const NONE_RAN = '在這個版本上沒有跑到測試（沒有測試指令，或測試沒有跑起來）'

/** The version on the remote and its pull request open: the person's press next. */
async function pushAndOpen($: any, board: Tracker, feature: string, rec: Shipped, note?: string): Promise<Shipped> {
  const { remote, repo, main, sha, trunk, from } = rec
  const held = (why: string, more: Partial<Shipped> = {}): Shipped => ({ ...plain(rec), state: 'held', why, ...more })
  if (remote === undefined || repo === undefined || main === undefined || sha === undefined || trunk === undefined) return held('crew 的上線紀錄不完整：按［重試］重新準備')
  const root = shellWord(files.root)
  const pushed = await pushTo($, remote, sha, from)
  if (pushed.exitCode !== 0) {
    if (pushRaced(`${pushed.stdout}\n${pushed.stderr}`))
      return held(`遠端的 ${from} 上有 crew 沒有的 commit：crew 不會蓋掉，也不會自己併進來。看過之後把它們併進這個功能的分支（或刪掉遠端那條分支），再按［重試］`, {
        cmds: [`git -C ${root} fetch ${remote} ${from} && git -C ${root} log --oneline ${sha.slice(0, 12)}..${remote}/${from}`],
      })
    return held(`推不上 ${remote}/${from}：${cut(squeeze(redact(pushed.stderr || pushed.stdout)), 240) || '原因不明'}`, { cmds: [`git -C ${root} push ${remote} ${sha}:refs/heads/${from}`] })
  }
  const item = board.prd_items.find(i => i.id === feature)
  const title = cut(squeeze(redact(item?.title ?? '')), 100)
  const log = await git($, ['log', '--format=%H%x09%s', '-n', '2000', sha, '--not', trunk, '--'])
  const base = log.exitCode === 0 ? baseTasksIn(log.stdout, board) : []
  const launch = log.exitCode === 0 ? launchIn(log.stdout, board, feature) : []
  const pr = await openPr($, repo, main, from, cut(`${feature} ${title}`.trim(), 120), bodyOf(feature, title, main, from, base, launch, note))
  if ('held' in pr) return held(pr.held, { ...(pr.cmds === undefined ? {} : { cmds: pr.cmds }), ...(pr.link === undefined ? {} : { link: pr.link }) })
  const now: number = await $.clock.now()
  // Where crew cannot tell which version QA checked, it could not hold back what came after it: the person looks first (their card says so).
  const qaNote = (await acceptShaOf($, feature)) === undefined ? addNote(note ?? PASSED, (await handedNoApp($, feature)) ? QA_NO_APP : QA_UNKNOWN) : note
  // Its pull request's words from an earlier preparation, which gh did not bring up to this one: the card says so.
  const card = pr.stale === true ? addNote(qaNote ?? PASSED, `crew 沒能更新 PR #${pr.number} 的說明（上面寫的是上一次準備時的內容）`) : qaNote
  // Up with its pull request: the tries in a row start over.
  const { tries: _t, ...kept } = plain(rec)
  return {
    ...kept,
    state: 'ready',
    at: now,
    pr: pr.number,
    url: pr.url,
    ...(base.length === 0 ? {} : { base }),
    ...(launch.length === 0 ? {} : { launch }),
    ...(card === undefined ? {} : { note: card }),
  }
}

/** A run's result for a test case as the case reads now: one marked for an older form of it says nothing. */
const resultIn = (ran: Ran, c: TestCase): 'passed' | 'failed' | undefined => {
  const r = ran.results[c.id]
  return r !== undefined && r.mark === testMark(c) ? r.result : undefined
}

/** The ids of test cases for the person, a few of them and how many in all. */
const idsSaid = (ids: readonly string[]): string => `${ids.slice(0, 5).join('、')}${ids.length > 5 ? ` 等 ${ids.length} 個` : ''}`

/** What the person answered on test cases with no result (the flow's record of it): go on without (`ok`), the full-stack to deal with them (`fix`), and with the command's own fix (`mend`). */
type Answered = { ok: readonly string[]; fix?: readonly string[]; mend?: readonly string[] }

/**
 * What a test run on the version to ship says of the feature's own test cases,
 * taken as the flow takes the same run (flow.ts: testGaps, cutShort): `failed`,
 * those that failed there; `gone`, those its command checks that got no result
 * there; `holding`, of those, the ones that keep it from going up as the flow
 * goes on with them, not the person: those the person asked the full-stack to
 * deal with and did not say to go on without; those a run that stopped short
 * (an exit code not 0, nothing failed, no totals or no result at all) did not
 * reach, unless answered on or no command runs them for a reason the person is
 * not asked about; those gone on without whose command's fix the person asked
 * for, after a run that did not end cleanly. `others`, whether a test case of
 * another feature failed there; `ok`, whether the person said to go on without
 * each of `gone`; `okOrQuiet`, the same, or no command runs it (off, none).
 */
const testSaid = (board: Tracker, feature: string, ran: Ran, answered: Answered | undefined) => {
  const item = board.prd_items.find(i => i.id === feature)
  const own = new Set((item?.test_cases ?? []).map(c => c.id))
  const live = liveCasesOf(board)
  const failedAll = live.filter(c => resultIn(ran, c) === 'failed')
  // A run where none of crew's found commands could run has no exit code of its own, as the flow is told of it.
  const none = (ran.parts ?? []).length === 0 && (ran.stopped ?? []).length > 0
  const exit = none ? undefined : ran.exit
  const clean = exit === undefined || exit === 0
  const short = !clean && failedAll.length === 0 && (ran.counted !== true || !live.some(c => resultIn(ran, c) !== undefined))
  const gone = live.filter(c => own.has(c.id) && verifiedBy(c) === 'command' && resultIn(ran, c) === undefined).map(c => c.id)
  const ok = new Set(answered?.ok ?? [])
  // Past a run that ended cleanly, one whose tests no command runs is not the full-stack's to fix: asked anew, not held.
  const fix = new Set((answered?.fix ?? []).filter(id => !clean || ran.none?.[id]?.why !== 'unreached'))
  const mend = new Set(clean ? [] : (answered?.mend ?? []))
  const quiet = (id: string): boolean => {
    const cause = ran.none?.[id]?.cause
    return cause !== undefined && QUIET_CAUSES.includes(cause)
  }
  const holding = gone.filter(id => (fix.has(id) && !ok.has(id)) || (short && !ok.has(id) && !fix.has(id) && !quiet(id)) || (ok.has(id) && mend.has(id)))
  return {
    failed: failedAll.filter(c => own.has(c.id)).map(c => c.id),
    others: failedAll.some(c => !own.has(c.id)),
    gone,
    holding,
    short,
    clean,
    exit,
    ok: gone.length > 0 && gone.every(id => ok.has(id)),
    okOrQuiet: gone.length > 0 && gone.every(id => ok.has(id) || quiet(id)),
  }
}

/** What goes up with a version a run did not hold: what the run left the person to know (a note on the card and in the pull request). */
const testNote = (s: ReturnType<typeof testSaid>): string | undefined => {
  const notes = [
    ...(s.others ? ['這個版本上有測試沒過，但不是這個功能的 test case'] : !s.clean ? [`測試沒有正常結束（exit ${s.exit ?? ''}）`] : []),
    ...(s.gone.length === 0
      ? []
      : [`這個功能的 test case ${idsSaid(s.gone)} 在這個版本上沒有結果${s.ok ? '（你說過不用等它們的結果）' : s.okOrQuiet ? '（你說過不用等它們的結果，或沒有測試指令跑它們）' : ''}`]),
  ]
  return notes.length === 0 ? undefined : notes.join('；')
}

/** How the card's notes from a test run begin (testNote, PASSED, NONE_RAN): a later run on the same version says its own. */
const RUN_NOTES = [PASSED, NONE_RAN, '這個版本上有測試沒過', '測試沒有正常結束', '這個功能的 test case ']

/**
 * A card's notes with what a later run on the same version says of its tests
 * (`tests`) in place of the earlier run's; the rest (crew cannot tell which
 * version QA checked, the pull request's words not brought up, a press's)
 * stays. With nothing of the run's to say, PASSED stands in front of the rest
 * where the earlier run's say stood, never in front of a press's note alone.
 */
const renote = (was: string | undefined, tests: string | undefined): string | undefined => {
  const parts = (was ?? '').split('；').filter(p => p !== '')
  const ran = (p: string): boolean => RUN_NOTES.some(n => p.startsWith(n))
  const rest = parts.filter(p => !ran(p))
  const head = tests ?? (rest.length > 0 && parts.some(ran) ? PASSED : undefined)
  return rest.reduce<string | undefined>((n, p) => addNote(n, p), head)
}

/**
 * What a test run on the version to ship holds it on: a test case of the
 * feature's own failed there, or got no result there while the flow goes on
 * with it (testSaid). Held as crew's own to work through, with the run that
 * held it, so a later run on the same version (or the person's answer on those
 * cases) is read again; none when nothing holds it. The brain hears of a hold
 * once it is written (`tell`), and once only (`told`, the hold it was told of
 * before).
 */
function holdOf(feature: string, rec: Shipped, ran: Ran, said: ReturnType<typeof testSaid>, told?: string): Shipped | undefined {
  const main = rec.main ?? ''
  const at = rec.sha?.slice(0, 7) ?? ''
  // One up already (its ［上線］ taken back) keeps its pull request open, unmerged; one closed on GitHub is none where it is read (holdNow, prepareOne).
  const left = rec.pr === undefined ? '' : `（PR #${rec.pr} 先不合併）`
  const stays = rec.pr === undefined ? '沒有開著的 PR，crew 也不會上線' : `PR #${rec.pr} 先不合併，crew 也不會上線`
  const hold = (why: string, brain: string): Shipped => ({ ...plain(rec), state: 'held', why, tries: MAX_TRIES, crew: true, run: ran.run, ...(why === told ? {} : { tell: brain }) })
  if (said.failed.length > 0) {
    const ids = idsSaid(said.failed)
    return hold(
      `在要上線的版本上（已跟上主幹 ${main}），這個功能的測試沒有過（${ids}）：crew 不會把壞掉的版本上線${left}。crew 會照測試沒過的流程請全端修（要你決定的會在「待你決定」問你）；修好、QA 再看過之後，會再交給你驗收，通過了再上線`,
      `${feature} 要上線的版本（${rec.from} 的 ${at}，已跟上主幹 ${main}）上，這個功能的 test case ${ids} 沒有過，${stays}。請看測試紀錄找原因（可能是主幹的改動和這個功能衝突）。crew 會照測試沒過的流程請全端修（要使用者決定的，會在待你決定頁問使用者）；修好、QA 再看過之後，會再交給使用者驗收，通過了再上線。`,
    )
  }
  if (said.holding.length > 0) {
    const ids = idsSaid(said.holding)
    const why = said.short ? `測試沒有跑完，exit ${said.exit ?? ''}` : '你請全端處理的還沒處理好'
    return hold(
      `在要上線的版本上（已跟上主幹 ${main}），這個功能的 test case ${ids} 沒有結果（${why}）：crew 不會把沒測過的版本上線${left}。crew 會照測試的流程請全端處理（要你決定的會在「待你決定」問你）；處理好、QA 再看過之後，會再交給你驗收，通過了再上線`,
      `${feature} 要上線的版本（${rec.from} 的 ${at}，已跟上主幹 ${main}）上，這個功能的 test case ${ids} 沒有結果（${why}），${stays}。crew 會照測試的流程請全端處理（要使用者決定的，會在待你決定頁問使用者）；處理好、QA 再看過之後，會再交給使用者驗收，通過了再上線。`,
    )
  }
  return undefined
}

/** A version's pull request found merged on GitHub (the person's own merge) where crew would hold it: live, by that merge, with what the brain hears beside. */
type Live = { live: string; also: string }

/**
 * holdOf, the pull request it would name read on GitHub first: one closed
 * there is none (nothing says it is left unmerged, the card links none, and
 * the next preparation opens one of its own, as openPr takes open ones only);
 * one merged there went live by the person's own hand, whatever the run says
 * (Live: no hold, its test cases go the way of any failing test). Named as
 * before when gh cannot tell. Read where a hold takes a version's ［上線］ back
 * (a later run on it, the person's press), once; crew's own holds, read again
 * on every pass, are not (prepareOne reads the one they carry on, and the
 * heartbeat looks for one merged since: heldPr).
 */
async function holdNow($: any, feature: string, rec: Shipped, ran: Ran, said: ReturnType<typeof testSaid>, told?: string): Promise<Shipped | Live | undefined> {
  const held = holdOf(feature, rec, ran, said, told)
  if (held === undefined || rec.pr === undefined || rec.repo === undefined) return held
  const v = await prView($, rec.repo, rec.pr)
  if ('fail' in v) return held
  if (v.state === 'MERGED' && v.merge !== undefined) return { live: v.merge, also: mergedBy(feature, rec.pr, said) }
  return v.state === 'CLOSED' ? holdOf(feature, reopened(rec, true), ran, said, told) : held
}

/**
 * What the brain hears beside a merge on GitHub of a feature's pull request,
 * not crew's, where crew would hold its version or held it on its tests: the
 * test cases a run on it holds it on (`said`), or that crew had held it.
 */
const mergedBy = (feature: string, pr: number, said?: ReturnType<typeof testSaid>): string => {
  const why =
    said === undefined
      ? 'crew 之前因為這個版本的測試先不合併它'
      : `在這個版本上跑的測試，這個功能的 test case ${said.failed.length > 0 ? `${idsSaid(said.failed)} 沒有過` : `${idsSaid(said.holding)} 沒有結果`}`
  return `${feature} 的 PR #${pr} 是在 GitHub 上合併的，不是 crew 合併的；${why}。crew 把它當作已經上線，接著看部署；測試的問題照原本的流程請全端處理，處理好、QA 再看過、使用者再驗收之後，要再上線一次。`
}

/**
 * What a test run on the version to ship says: up it goes, unless it holds it
 * (holdOf). One that goes up keeps its run the same way: a later run or answer
 * that would hold it takes its ［上線］ back (shipPass, and the press itself).
 */
async function fromRun($: any, board: Tracker, feature: string, rec: Shipped, ran: Ran, told?: string): Promise<Shipped> {
  const said = testSaid(board, feature, ran, normalizeFlow((await liveNow($)).flow).unrun)
  // Not read on GitHub here: crew's own holds come back here on every pass (the pull request a preparation carries on is read there).
  const held = holdOf(feature, rec, ran, said, told)
  if (held !== undefined) return held
  const up = await pushAndOpen($, board, feature, rec, testNote(said))
  // Up on this run: a later run on the same version, or the person's answer on its test cases, is read again (shipPass).
  return up.state === 'ready' ? { ...up, run: ran.run } : up
}

/**
 * At the person's press, and again just before the merge: the latest run on
 * the version to ship read once more, so one that came in since the card was
 * drawn (a test case of its own failing there, or the person's answer that
 * the full-stack is to deal with one with no result) takes its ［上線］ back
 * instead of merging it. None when nothing holds it, or the latest run is on
 * another version (its pull request keeps the one that went up on its run);
 * Live where its pull request is merged on GitHub already (read at the press).
 */
async function heldAtPress($: any, path: string, board: Tracker, feature: string, rec: Shipped, read: boolean): Promise<Shipped | Live | undefined> {
  if (rec.sha === undefined) return undefined
  const work = await loadWork($, path)
  const ran = work === undefined ? undefined : ranOn(work, rec.from)
  if (ran === undefined || ran.sha !== rec.sha) return undefined
  const said = testSaid(board, feature, ran, normalizeFlow((await liveNow($)).flow).unrun)
  // Its pull request read on GitHub at the press (`read`); just before the merge it was read open a moment ago.
  return read ? holdNow($, feature, rec, ran, said) : holdOf(feature, rec, ran, said)
}

/** A version waiting for its tests: on once they ran on it, or once none came. */
async function afterTests($: any, path: string, board: Tracker, feature: string, rec: Shipped, now: number): Promise<Shipped | undefined> {
  const work = await loadWork($, path)
  const ran = work === undefined ? undefined : ranOn(work, rec.from)
  if (ran !== undefined && ran.sha === rec.sha) return fromRun($, board, feature, rec, ran)
  // Asked for in an earlier load of crew (a reload forgets what it asked): asked again, its wait from now.
  if (rec.sha !== undefined && !asked.has(askKey(path, feature, rec.sha))) {
    asked.add(askKey(path, feature, rec.sha))
    laterTests($, true)
    return { ...rec, askedAt: now }
  }
  const waited = now - (rec.askedAt ?? rec.at)
  if ((waited >= TEST_WAIT && !testsBusy()) || waited >= TEST_MAX) return pushAndOpen($, board, feature, rec, NONE_RAN)
  return undefined
}

/**
 * Prepares a feature to go live: the mainline merged into its branch, then its
 * tests asked for on that version (or their run there taken as it is), then
 * up to the remote with its pull request (one open already kept). `told`, the
 * hold the brain was told of before: the same again is not told twice.
 */
async function prepare($: any, path: string, board: Tracker, feature: string, rec: Shipped, qa: string | undefined, told?: string): Promise<Shipped | 'raced'> {
  const held = (why: string, more: Partial<Shipped> = {}): Shipped => ({ ...plain(rec), state: 'held', why, ...more })
  const from = rec.from
  const target = await targetOf($)
  if ('why' in target) return held(target.why, target.cmds === undefined ? {} : { cmds: target.cmds })
  const { remote, repo, main } = target
  const at = { remote, repo, main }
  if (from === main) return held(`這個功能就在主幹 ${main} 上：沒有要上線的分支`, at)
  const root = shellWord(files.root)
  const got = await fetchBranch($, remote, main)
  if (!got.ok) return held(`抓不到遠端 ${remote} 上的 ${main}（網路或權限）：crew 讀得到之後再準備${got.why === '' ? '' : `。git 說：${got.why}`}`, { ...at, cmds: [`git -C ${root} fetch ${remote} ${main}`] })
  const trunk = await tipOf($, `refs/remotes/${remote}/${main}`)
  if (trunk === undefined) return held(`這台電腦上找不到 ${remote}/${main}`, { ...at, cmds: [`git -C ${root} fetch ${remote} ${main}`] })
  const all = await loadShipped($, path)
  const up = await serial('integrate', () => bringUp($, board, feature, rec, trunk, remote, repo, main, qa, all))
  if (up === 'raced') return 'raced'
  if ('held' in up)
    return held(up.held, {
      ...at,
      ...(up.files === undefined ? {} : { files: up.files }),
      ...(up.cmds === undefined ? {} : { cmds: up.cmds }),
      ...(up.stay === true ? { tries: MAX_TRIES } : {}),
      ...(up.crew === true ? { crew: true as const } : {}),
    })
  const now: number = await $.clock.now()
  if ('merged' in up) {
    // On the mainline as it is: live again, if it was rolled back (its rollback undone there: nothing left to undo). Not
    // by its pull request: one an earlier preparation opened is left as GitHub has it.
    const { down: _d, undo: _u, undoPr: _p, pr: _n, url: _l, ...kept } = plain(rec)
    const why = rec.pr === undefined ? `主幹 ${main} 上已經有這個版本：crew 沒有開 PR，部署的狀態請到 CI 看` : `主幹 ${main} 上已經有這個版本：crew 沒有合併 PR #${rec.pr}，部署的狀態請到 CI 看`
    return { ...kept, ...at, state: 'merged', at: now, sha: up.merged, trunk, deploy: { state: 'unknown', why, checked: now, since: now } }
  }
  const ready = { ...plain(rec), ...at, trunk, sha: up.sha }
  const work = await loadWork($, path)
  const ran = work === undefined ? undefined : ranOn(work, from)
  if (ran !== undefined && ran.sha === up.sha) return fromRun($, board, feature, ready, ran, told)
  return { ...ready, state: 'testing', at: now, askedAt: now, ...(rec.why === undefined ? {} : { why: rec.why }) }
}

/** What the next ship of a feature needs from the one before: its version and merge, a rollback's merge to undo first (and its pull request), and whether it is rolled back (not live). */
const carried = (was: Shipped): Pick<Shipped, 'last' | 'undo' | 'undoPr' | 'down'> => {
  const last = was.state === 'merged' && was.sha !== undefined && was.merged !== undefined ? { sha: was.sha, merged: was.merged } : was.last
  const rolled = was.back?.state === 'merged' && was.back.merged !== undefined
  const undo = rolled ? was.back?.merged : was.undo
  const undoPr = rolled ? was.back?.pr : was.undoPr
  const down = was.down === true || was.back?.state === 'merged'
  return { ...(last === undefined ? {} : { last }), ...(undo === undefined ? {} : { undo }), ...(undoPr === undefined ? {} : { undoPr }), ...(down ? { down: true as const } : {}) }
}

/** One preparation of a feature's ship, as the pass or the person's ［重試］ asks it: written as begun first, so no other pass starts it too. */
async function prepareOne($: any, path: string, board: Tracker, feature: string, seq: number, from: string, was: Shipped | undefined, qa: string | undefined, retry: boolean): Promise<boolean> {
  const now: number = await $.clock.now()
  const mine = was !== undefined && was.seq === seq
  const carry = was === undefined ? {} : mine ? { ...(was.last === undefined ? {} : { last: was.last }), ...(was.undo === undefined ? {} : { undo: was.undo }), ...(was.undoPr === undefined ? {} : { undoPr: was.undoPr }), ...(was.down === true ? { down: true as const } : {}) } : carried(was)
  // The tries in a row of this hand-over's preparation: the person's ［重試］ starts the count over.
  const tried = retry || !mine ? 0 : (was?.tries ?? 0)
  // Its pull request open from an earlier preparation is carried on (below). One held since is read on GitHub once: merged
  // there (the person's own merge, before the heartbeat read it), it is live and nothing is prepared; closed there, it is not
  // carried (nothing names it, and this preparation opens its own).
  const onGh = mine && was.state === 'held' && was.pr !== undefined ? await heldPr($, path, feature, was) : 'open'
  if (onGh === 'live') return true
  const keptPr = mine && was.state !== 'merged' && was.pr !== undefined && onGh !== 'closed' ? was.pr : undefined
  const start: Shipped = {
    seq,
    from,
    at: now,
    state: 'preparing',
    ...carry,
    // Prepared again for a reason (the mainline moved after the press): said until it is ready.
    ...(mine && was.state === 'preparing' && was.why !== undefined ? { why: was.why } : {}),
    // Its pull request open from an earlier preparation (held after it, or the person's ［重試］): the same one, said as such.
    ...(keptPr === undefined ? {} : { pr: keptPr, ...(was?.url === undefined ? {} : { url: was.url }) }),
  }
  if (!(await editShipped($, path, all => (same(all[feature], was) ? { ...all, [feature]: start } : undefined)))) return false
  let next: Shipped | 'raced'
  try {
    next = await prepare($, path, board, feature, start, qa, mine ? was.why : undefined)
  } catch (err) {
    syslog($, `crew: preparing ${feature} to go live failed: ${redact(String(err))}`)
    next = { ...start, state: 'held', why: `crew 準備上線時出錯：${cut(squeeze(redact(String(err))), 200)}` }
  }
  if (next === 'raced') {
    // A merge into the branch came in meanwhile: prepared again on it shortly, no try counted.
    next = { ...start, state: 'held', why: '這個功能的分支在 crew 準備的時候又有新的改動：crew 一分鐘後再準備一次', ...(tried === 0 ? {} : { tries: tried }) }
    $.clock.after(60_000, () => shipSoon($, { retry: feature }))
  } else if (next.state === 'held' && next.tries === undefined) next = { ...next, tries: tried + 1 }
  // Tested next: the tries so far go with it, so a push or a pull request that fails after the tests counts one more.
  else if (next.state === 'testing' && tried > 0) next = { ...next, tries: tried }
  const done = next
  const wrote = await editShipped($, path, all => (same(all[feature], start) ? { ...all, [feature]: done } : undefined))
  if (done.state === 'testing') {
    if (done.sha !== undefined) asked.add(askKey(path, feature, done.sha))
    laterTests($, true)
  }
  // The brain hears of it once it is written (a write that lost to another says nothing); live, as landed() has it, its big fields move off the board on the next heartbeat.
  if (wrote && done.state === 'merged') archiveSoon()
  if (wrote && done.state === 'merged') tellBrain(`${feature} 要上線的版本，主幹 ${done.main ?? ''} 上已經有了：${start.pr === undefined ? 'crew 沒有開 PR' : `crew 沒有合併 PR #${start.pr}`}。`, 'digest')
  return true
}

/** The merges crew runs in this session, by repo, PRD, feature and which (the ship's, or its rollback's): a pass leaves them to it. */
const busy = new Set<string>()
const busyKey = (path: string, feature: string, which: Which): string => `${files.root}|${path}|${feature}|${which}`

/** The versions whose tests crew asked for in this load: one a record says it waits for that is not here was asked in an earlier load, and is asked again. */
const asked = new Set<string>()
const askKey = (path: string, feature: string, sha: string): string => `${files.root}|${path}|${feature}|${sha}`

type Want = { tick: boolean; force: boolean; retry: Set<string> }

/** crew's pass over the features to ship: one at a time, again after one under way if asked meanwhile. */
const pass: { running: boolean; again: Want | undefined } = { running: false, again: undefined }

/** What the last pass saw: a pass with nothing new to see does nothing, unless a version waits for its tests or is held on them. */
const last: { sig?: string } = {}

/**
 * Prepares each feature to ship that is not ready yet, and looks again at
 * merges under way or refused. `tick`, the heartbeat's: what failed is tried
 * again after ten minutes while a page of crew's is shown, and the pull
 * requests left to the person are looked at; `force`, a card waits on it;
 * `retry`, the person's ［重試］ on that feature.
 */
export function shipSoon($: any, o: { tick?: boolean; force?: boolean; retry?: string } = {}): void {
  const want: Want = { tick: o.tick === true, force: o.force === true, retry: new Set(o.retry === undefined ? [] : [o.retry]) }
  if (pass.running) {
    const was = pass.again
    pass.again = { tick: want.tick || was?.tick === true, force: want.force || was?.force === true, retry: new Set([...(was?.retry ?? []), ...want.retry]) }
    return
  }
  pass.running = true
  void (async () => {
    let next: Want | undefined = want
    try {
      while (next !== undefined) {
        pass.again = undefined
        try {
          await shipPass($, next)
        } catch (err) {
          syslog($, `crew: preparing features to go live failed: ${redact(String(err))}`)
        }
        next = pass.again
      }
    } finally {
      pass.running = false
    }
  })()
}

async function shipPass($: any, o: Want): Promise<void> {
  if (!(await mayAct($))) return
  const l = await liveNow($)
  if (l.prdPath === null) return
  const path = relativeOf(l.prdPath)
  const paused = l.paused !== undefined
  const all = await loadShipped($, path)
  // A run that left test cases not passed, and the person's answers on test cases without a result, are new to see: a version
  // up for the person's press may hold on them.
  const sig = JSON.stringify([files.root, l.prdPath, paused, Object.entries(l.flow.accepts ?? {}).map(([id, a]) => [id, a.state, a.round, a.seq]), l.flow.runs ?? 0, l.flow.unrun ?? null])
  // A version up for the person's press with a run on it that it was not read against (another run on the same version came in,
  // whatever else moved) is new to see too.
  const ups = Object.values(all).filter(r => r.state === 'ready' && r.sha !== undefined)
  const seen = ups.length === 0 ? undefined : await loadWork($, path)
  const unread =
    !paused &&
    ups.some(r => {
      const ran = seen === undefined ? undefined : ranOn(seen, r.from)
      return ran !== undefined && ran.sha === r.sha && ran.run !== r.run
    })
  // A version waiting for its tests, or held on them (the person's answer on its test cases may let it up), is looked at on every move.
  const waiting = unread || Object.values(all).some(r => r.state === 'testing' || (r.state === 'held' && r.run !== undefined))
  if (!o.tick && !o.force && o.retry.size === 0 && sig === last.sig && !waiting) return
  last.sig = sig
  const board = await loadBoard($)
  if (board === null) return
  const now: number = await $.clock.now()
  const watched = pageSeen()
  let moved = false
  // Merges under way that a reload cut short, and those GitHub refused (the person may have merged them by hand since): looked at on the
  // heartbeat's turn, while a page of crew's is shown or the merge is recent. Any hand-over's: a merge is never left behind.
  if (o.tick)
    for (const [id, rec] of Object.entries(all)) {
      if ((rec.state === 'merging' || rec.state === 'refused') && !busy.has(busyKey(path, id, 'ship')) && (watched || now - rec.at < (rec.queued === true ? QUEUE_MS : MERGE_MS)))
        if (await pollMerge($, path, id, rec, now)) moved = true
      // A version held with its pull request left open (crew's own hold on its tests, or one waiting for the person): merged
      // on GitHub since, past the hold, it is live. Looked at on the heartbeat's turn while a page of crew's is shown.
      if (rec.state === 'held' && rec.pr !== undefined && watched && !busy.has(busyKey(path, id, 'ship')))
        if (await heldMerged($, path, id, rec)) moved = true
      const b = rec.back
      if (b !== undefined && (b.state === 'merging' || b.state === 'refused') && !busy.has(busyKey(path, id, 'back')) && (watched || now - b.at < MERGE_MS))
        if (await pollBack($, path, id, rec, now)) moved = true
    }
  // Paused, crew pushes nothing and opens no pull request.
  if (!paused) {
    const flow = normalizeFlow(l.flow)
    const accepts = acceptsOf(flow, board)
    const work = await loadWork($, path)
    for (const [id, a] of Object.entries(accepts)) {
      if ((await kindOf($, path, flow, board, id, a)) === undefined) continue
      const seq = a.seq ?? 0
      const rec = (await loadShipped($, path))[id]
      // A merge or a rollback under way (the person pressed it) is not prepared over: its own run writes the record.
      if (rec?.state === 'merging' || rec?.back?.state === 'merging') continue
      const cur = rec?.seq === seq ? rec : undefined
      if (cur !== undefined) {
        // Up for the person's press: read again as another run on the same version comes in or the person answers on its
        // test cases, the run it was read against kept (one up with none, as a press that did not merge leaves it, is read
        // all the same). A test case of its own failing there now, or one without a result the full-stack is to deal with,
        // holds it as crew's to work through (its pull request left unmerged). A run on a newer version (a task merged after
        // it went up) is not its own: its pull request keeps the version prepared.
        if (cur.state === 'ready' && cur.sha !== undefined) {
          const ran = work === undefined ? undefined : ranOn(work, cur.from)
          if (ran !== undefined && ran.sha === cur.sha) {
            const said = testSaid(board, id, ran, flow.unrun)
            const held = await holdNow($, id, cur, ran, said)
            // Merged on GitHub meanwhile (the person's own merge): live, whatever this run says.
            if (held !== undefined && 'live' in held) {
              await landed($, path, id, writer($, path, id, cur), held.live, held.also)
              moved = true
              continue
            }
            // Still up on a later run: the card notes what that run says (its pull request's words wait for the next preparation).
            const { note: _n, ...rest } = cur
            const note = renote(cur.note, testNote(said))
            const next = held ?? (ran.run !== cur.run ? { ...rest, run: ran.run, ...(note === undefined ? {} : { note }) } : undefined)
            if (next !== undefined && (await editShipped($, path, x => (same(x[id], cur) ? { ...x, [id]: next } : undefined))) && (held !== undefined || next.note !== cur.note)) moved = true
          }
          continue
        }
        if (cur.state === 'merged' || cur.state === 'ready' || cur.state === 'refused') continue
        if (cur.state === 'preparing' && now - cur.at < PREP_MS) continue
        // Held on the tests of its version, crew's to work through: read again while the branch stays there, as another
        // run on it comes in or the person answers on its test cases (going on without them lets it up). A fix merged
        // moves the branch: it waits for the person's next acceptance then. Their ［重試］ prepares it anew.
        if (cur.state === 'held' && cur.run !== undefined && cur.sha !== undefined && !o.retry.has(id)) {
          const ran = work === undefined ? undefined : ranOn(work, cur.from)
          const there = (await branchTip($, cur.from)) === cur.sha
          if (there && ran !== undefined && ran.sha === cur.sha) {
            const { tries: _t, crew: _c, run: _r, ...rest } = cur
            const got = await fromRun($, board, id, { ...rest, state: 'testing' }, ran, cur.why)
            // Let up but stopped after (a push or the pull request failed): a hold like any, tried again on the clock.
            const next = got.state === 'held' && got.crew !== true ? { ...got, tries: 1 } : got
            if ((next.state !== cur.state || next.why !== cur.why) && (await editShipped($, path, x => (same(x[id], cur) ? { ...x, [id]: next } : undefined)))) moved = true
            continue
          }
          // The branch moved on (a fix merged): this version does not go up, and the hold waits for the person's next acceptance.
          // Its run is read no more; that its tests held it is kept, for a merge of its pull request on GitHub (heldPr).
          if (!there) {
            const { run: _r, ...kept } = cur
            await editShipped($, path, x => (same(x[id], cur) ? { ...x, [id]: { ...kept, onTests: true as const } } : undefined))
            continue
          }
        }
        if (cur.state === 'held' && !(o.retry.has(id) || (o.tick && watched && now - cur.at >= RETRY_MS && (cur.tries ?? 1) < MAX_TRIES))) continue
        if (cur.state === 'testing' && cur.sha !== undefined && (await branchTip($, cur.from)) === cur.sha) {
          const got = await afterTests($, path, board, id, cur, now)
          // One held after its tests (a push or the pull request failed) counts a try: the tries in a row stop at three.
          const next = got?.state === 'held' && (got.tries ?? 0) < MAX_TRIES ? { ...got, tries: (cur.tries ?? 0) + 1 } : got
          if (next !== undefined && (await editShipped($, path, x => (same(x[id], cur) ? { ...x, [id]: next } : undefined)))) moved = true
          continue
        }
      }
      const qa = await acceptShaOf($, id)
      const { branch } = await cardBranchOf($, work, id, qa)
      // On the PRD's branch with the others: shipping it would ship them too, so crew prepares nothing (its card says so).
      if (branch === undefined || !branch.own) continue
      if (await prepareOne($, path, board, id, seq, branch.name, rec, qa, o.retry.has(id))) moved = true
    }
  }
  if (moved) await progressMoved($)
}

/** A context for a press on a feature's ship: the PRD, the board, the flow and the feature's record. */
type Ctx = { path: string; board: Tracker; flow: FlowState; a: Accept; paused: boolean; all: Record<string, Shipped>; rec: Shipped | undefined }
async function ctxOf($: any, feature: string): Promise<Ctx | string> {
  const l = await liveNow($)
  if (l.prdPath === null) return '還沒有開始的 PRD。'
  const board = await loadBoard($)
  if (board === null) return '讀不到看板。'
  const flow = normalizeFlow(l.flow)
  const a = acceptsOf(flow, board)[feature]
  if (a === undefined) return `${feature} 不在待你驗收裡。`
  const path = relativeOf(l.prdPath)
  const all = await loadShipped($, path)
  return { path, board, flow, a, paused: l.paused !== undefined, all, rec: all[feature] }
}

const no = (text: string): { ok: boolean; text: string } => ({ ok: false, text })
const CHANGED = (feature: string): string => `${feature} 在你看了之後變了：請看這一頁現在的樣子再按。`

/**
 * The person's presses on a feature's ship, from crew's web page alone:
 * `確定` (merge its pull request), `回滾` (revert it), `修正` (a fix of it
 * after its deploy failed), `重試` (prepare it again), `重新上線` (the same
 * version prepared to go live again after its rollback, no fix of it),
 * `改成 staging` (accept on staging one the PM marked as only production has).
 */
export async function shipWord($: any, text: string, via: string | undefined): Promise<{ ok: boolean; text: string }> {
  if (via !== 'local' && via !== 'tailnet') return no('上線只能由使用者在 crew 網頁上自己按。')
  const m = /^crew 上線：(確定|回滾|修正|重試|重新上線|改成 staging) ([A-Za-z][A-Za-z0-9_]*-\d+)(?: ([0-9a-f]{6}))?\s*$/.exec(text.trim())
  if (m === null) return no('crew 沒有記下：看不懂這個上線的按鈕，重新整理之後再按。')
  const verb = m[1] ?? ''
  const feature = m[2] ?? ''
  const code = m[3]
  try {
    if (verb === '改成 staging') return await toStaging($, feature)
    if (verb === '重試') return await retryShip($, feature)
    if (code === undefined) return no('crew 沒有記下：少了代碼，重新整理之後再按。')
    if (verb === '確定') return await confirmShip($, feature, code)
    if (verb === '回滾') return await rollBack($, feature, code)
    if (verb === '重新上線') return await reShip($, feature, code)
    return await fixShipped($, feature, code)
  } catch (err) {
    syslog($, `crew: the press on ${feature}'s ship failed: ${redact(String(err))}`)
    return no(`crew 沒有記下：${cut(squeeze(redact(String(err))), 160)}`)
  }
}

async function retryShip($: any, feature: string): Promise<{ ok: boolean; text: string }> {
  if ((await liveNow($)).paused !== undefined) return no(`crew 暫停中，沒有重試 ${feature}：按［接續］之後再按一次重試。`)
  shipSoon($, { retry: feature })
  return { ok: true, text: `crew 再準備一次 ${feature} 的上線。` }
}

/**
 * The person's ［重新上線這個版本］ on a feature rolled back, once its rollback's deploy is not under way: the same
 * version prepared to go live again with no fix of it, its rollback undone on the mainline first (bringUp). Their
 * ［上線］ merges it, as any; till it goes live, it is not live (a feature shipped after it waits).
 */
async function reShip($: any, feature: string, code: string): Promise<{ ok: boolean; text: string }> {
  const c = await ctxOf($, feature)
  if (typeof c === 'string') return no(c)
  if (c.paused) return no(`crew 暫停中，沒有重新上線 ${feature}：按［接續］之後再按一次。`)
  const rec = c.rec
  if (rec === undefined || rec.seq !== (c.a.seq ?? 0) || shipCode(feature, rec) !== code) return no(CHANGED(feature))
  if (rec.state !== 'merged' || rec.back?.state !== 'merged') return no(`${feature} 沒有回滾過，不用重新上線。`)
  const ds = rec.back.deploy?.state
  if (ds === 'waiting' || ds === 'running') return no(`${feature} 的回滾還在部署：等 CI 的結果出來再按。`)
  if ((await kindOf($, c.path, c.flow, c.board, feature, c.a)) === undefined) return no(`${feature} 現在不能上線：要先驗收通過。`)
  const start: Shipped = {
    seq: rec.seq,
    from: rec.from,
    at: 0,
    state: 'preparing',
    why: '回滾之後重新上線同一個版本：crew 先在主幹上撤銷那次回滾，再把主幹併進來、重跑測試，準備好之後請你再按一次［上線］',
    ...carried(rec),
  }
  if (!(await editShipped($, c.path, all => (same(all[feature], rec) ? { ...all, [feature]: start } : undefined)))) return no(CHANGED(feature))
  shipSoon($, { force: true })
  await progressMoved($)
  return { ok: true, text: `crew 重新準備 ${feature} 的上線：那次回滾還在主幹上的話先撤銷它，準備好之後請你再按一次［上線］。` }
}

/** What a merge gh took and GitHub has not made says on its card. */
const QUEUED = 'gh 已經送出合併，GitHub 還沒有合併（可能在排 merge queue，或在等必要的檢查）：crew 會繼續看，合併好就接著看部署'
/**
 * What a press said on a version's note (the mainline not fetched, its pull request not seen, a merge cut short or still
 * on GitHub's way): the next press says its own, the preparation's stays.
 */
const PRESS_NOTES = ['crew 抓不到遠端的主幹', 'crew 上次合併到一半被中斷了', 'crew 看不到 PR', 'gh 已經送出合併']
const prepNote = (note: string | undefined): string | undefined => {
  const kept = (note ?? '').split('；').filter(p => p !== '' && !PRESS_NOTES.some(n => p.startsWith(n)))
  // 「測試通過」 alone is what a ready card says with no note: a merging or refused card does not say it on its own.
  return kept.length === 0 || (kept.length === 1 && kept[0] === PASSED) ? undefined : kept.join('；')
}

async function toStaging($: any, feature: string): Promise<{ ok: boolean; text: string }> {
  const c = await ctxOf($, feature)
  if (typeof c === 'string') return no(c)
  // Only production has it, as the PM marked it, and the person has not sent it to staging yet.
  if ((await prodFirst($, c.path, c.board, feature)) === undefined) return no(`${feature} 本來就在 staging 驗收。`)
  const cur = c.rec?.seq === (c.a.seq ?? 0) ? c.rec : undefined
  if (cur?.state === 'merged' || cur?.state === 'merging') return no(`${feature} 已經上線（或正在合併）：請在正式環境驗收。`)
  await serial(`shipWhere:${c.path}`, async () => {
    const was = await loadWhere($, c.path)
    await $.store.set(whereKey(c.path), { ...was, [feature]: 'staging' })
  })
  await progressMoved($)
  return { ok: true, text: `記下了：${feature} 改成在 staging 驗收，驗收通過之後再上線。` }
}

/** The person confirmed a ship: its pull request merged, in the background (the page shows it under way meanwhile). */
async function confirmShip($: any, feature: string, code: string): Promise<{ ok: boolean; text: string }> {
  const c = await ctxOf($, feature)
  if (typeof c === 'string') return no(c)
  if (c.paused) return no(`crew 暫停中，沒有上線 ${feature}：按［接續］之後再按一次［上線］。`)
  const rec = c.rec
  if (rec === undefined || rec.seq !== (c.a.seq ?? 0) || shipCode(feature, rec) !== code) return no(CHANGED(feature))
  if (rec.state !== 'ready' && rec.state !== 'refused') return no(`${feature} 現在不能上線：它還沒有準備好，或已經在合併了。`)
  if ((await kindOf($, c.path, c.flow, c.board, feature, c.a)) === undefined) return no(`${feature} 現在不能上線：要先驗收通過。`)
  const waits = waitsOf(c.board, feature, c.all, await loadWork($, c.path))
  if (waits.length > 0) return no(`${feature} 要等 ${waits.join('、')} 先上線。`)
  if (rec.pr === undefined || rec.repo === undefined || rec.sha === undefined || rec.remote === undefined || rec.main === undefined) return no(`${feature} 的上線紀錄不完整：按［重試］重新準備。`)
  // A run on the version that came in since the card was drawn, read before anything is merged: one that holds it takes its ［上線］ back.
  const hold = await heldAtPress($, c.path, c.board, feature, rec, true)
  // Merged on GitHub already (the person's own merge): live, its deploy watched; nothing for crew to merge.
  if (hold !== undefined && 'live' in hold) {
    await landed($, c.path, feature, writer($, c.path, feature, rec), hold.live, hold.also)
    return { ok: true, text: `PR #${rec.pr} 已經在 GitHub 上合併了：crew 把 ${feature} 當作已經上線，接著看部署。` }
  }
  if (hold !== undefined) {
    if (await editShipped($, c.path, all => (same(all[feature], rec) ? { ...all, [feature]: hold } : undefined))) await progressMoved($)
    return no(`${feature} 這個版本在你看了之後有新的測試結果，crew 沒有合併 PR #${rec.pr}：原因寫在卡片上。`)
  }
  const now: number = await $.clock.now()
  // What the preparation noted goes with it: a merge that does not happen puts it back on the card as it was.
  const kept = prepNote(rec.note)
  const merging: Shipped = { ...plain(rec), state: 'merging', at: now, ...(kept === undefined ? {} : { note: kept }) }
  if (!(await editShipped($, c.path, all => (same(all[feature], rec) ? { ...all, [feature]: merging } : undefined)))) return no(CHANGED(feature))
  const k = busyKey(c.path, feature, 'ship')
  busy.add(k)
  void mergeNow($, c.path, feature, merging)
    .catch((err: unknown) => syslog($, `crew: merging ${feature}'s pull request failed: ${redact(String(err))}`))
    .finally(() => busy.delete(k))
  await progressMoved($)
  return { ok: true, text: `crew 正在把 PR #${rec.pr} 合併到 ${rec.main}；合併好之後，部署交給專案原本的 CI。` }
}

/** A record's writer for one run of a merge: each write only onto the record it wrote last. */
function writer($: any, path: string, feature: string, first: Shipped): { put: (next: Shipped) => Promise<boolean>; now: () => Shipped } {
  let cur = first
  return {
    put: async (next: Shipped) => {
      const ok = await editShipped($, path, all => (same(all[feature], cur) ? { ...all, [feature]: next } : undefined))
      if (ok) {
        // What it had for the brain went with the write: none of it is said again.
        const { tell: _t, ...kept } = next
        cur = kept
      }
      return ok
    },
    now: () => cur,
  }
}

async function mergeNow($: any, path: string, feature: string, rec: Shipped): Promise<void> {
  const w = writer($, path, feature, rec)
  const { remote, repo, main, sha, pr } = rec
  if (remote === undefined || repo === undefined || main === undefined || sha === undefined || pr === undefined) return
  const refused = async (why: string, cmds?: string[]): Promise<void> => {
    const at: number = await $.clock.now()
    // What the preparation noted stays on the card (a press says its own).
    const kept = prepNote(w.now().note)
    if (!(await w.put({ ...plain(w.now()), state: 'refused', at, why, ...(cmds === undefined ? {} : { cmds }), ...(kept === undefined ? {} : { note: kept }) }))) return
    tellBrain(`${feature} 上線：${why}。crew 不會繞過；使用者可以照 crew 網頁上的那一行自己處理，合併之後 crew 會接著看部署。`)
    await progressMoved($)
  }
  try {
    // Merged on GitHub already (the person's own merge after GitHub refused crew's): live, whatever the mainline did since.
    const view = await prView($, repo, pr)
    // Not seen (gh or the network): nothing merged, and the press is the person's again.
    if ('fail' in view) {
      const at: number = await $.clock.now()
      const was = w.now()
      await w.put({ ...plain(was), state: 'ready', at, note: addNote(prepNote(was.note) ?? PASSED, `crew 看不到 PR #${pr} 的狀態（${view.fail}），沒有合併：好了之後請再按一次［上線］`) })
      await progressMoved($)
      return
    }
    if (view.state === 'MERGED' && view.merge !== undefined) return landed($, path, feature, w, view.merge)
    // The mainline moved since it was prepared: brought up to it, tested and shown again first.
    const got = await fetchBranch($, remote, main)
    const trunk = got.ok ? await tipOf($, `refs/remotes/${remote}/${main}`) : undefined
    if (trunk === undefined) {
      const at: number = await $.clock.now()
      const was = w.now()
      await w.put({ ...plain(was), state: 'ready', at, note: addNote(prepNote(was.note) ?? PASSED, `crew 抓不到遠端的主幹 ${main}（網路或權限），沒有合併：好了之後請再按一次［上線］`) })
      await progressMoved($)
      return
    }
    const closed = view.state === 'CLOSED'
    if (!(await isIn($, trunk, sha))) {
      const why = closed
        ? `主幹 ${main} 在你按之後又有新的改動，PR #${pr} 也在 GitHub 上被關掉了：crew 先把主幹併進來、重跑測試、開一個新的 PR，準備好之後請你再按一次［上線］`
        : `主幹 ${main} 在你按之後又有新的改動：crew 先把它併進來、重跑測試，準備好之後請你再按一次［上線］`
      await w.put({ ...reopened(w.now(), closed), state: 'preparing', at: 0, why })
      shipSoon($, { force: true })
      await progressMoved($)
      return
    }
    if (closed || view.head !== sha) {
      await w.put({ ...reopened(w.now(), closed), state: 'preparing', at: 0, why: closed ? `PR #${pr} 在 GitHub 上被關掉了：crew 重新準備，開一個新的 PR` : `PR #${pr} 上的版本和 crew 準備的不一樣：crew 重新準備` })
      shipSoon($, { force: true })
      await progressMoved($)
      return
    }
    // A run on the version that came in since the press, read just before the merge: one that holds it takes its ［上線］ back
    // (its pull request read open just now).
    const board = await loadBoard($)
    const hold = board === null ? undefined : await heldAtPress($, path, board, feature, w.now(), false)
    if (hold !== undefined && 'live' in hold) return landed($, path, feature, w, hold.live, hold.also)
    if (hold !== undefined) {
      await w.put(hold)
      await progressMoved($)
      return
    }
    // Work of a feature it needs brought in and not live, read again on the version to merge: the board's order, or what
    // went live, may have changed since it was prepared. It holds it as a preparation does, tried again on the clock.
    if (board !== null) {
      const unlive = await broughtUnlive($, board, feature, rec.from, trunk, await acceptShaOf($, feature), await loadShipped($, path), sha)
      if (unlive !== undefined) {
        const at: number = await $.clock.now()
        const { tries: _t, ...was } = plain(w.now())
        await w.put({ ...was, state: 'held', at, why: unlive.held })
        await progressMoved($)
        return
      }
    }
    const how = await methodOf($, repo)
    if ('fail' in how) return refused(`crew 不知道怎麼合併（${how.fail}）`)
    await w.put({ ...w.now(), method: how.method })
    const r = await gh($, ['pr', 'merge', String(pr), '-R', repo, `--${how.method}`, '--match-head-commit', sha], 120_000)
    const after = await prView($, repo, pr)
    if (!('fail' in after) && after.state === 'MERGED' && after.merge !== undefined) return landed($, path, feature, w, after.merge)
    // gh took it, and GitHub has not merged it yet (a merge queue, checks still running): crew keeps looking, the merge the person's still.
    if (r.exitCode === 0 && ('fail' in after || after.state !== 'CLOSED')) {
      const at: number = await $.clock.now()
      await w.put({ ...plain(w.now()), state: 'merging', at, queued: true, note: addNote(prepNote(w.now().note), QUEUED) })
      $.clock.after(30_000, () => shipSoon($, { tick: true }))
      await progressMoved($)
      return
    }
    // gh stopped past its time: the merge may have gone through all the same (pollMerge looks at GitHub again).
    if (r.slow === true) return refused(`${GH_SLOW}，crew 不確定合併有沒有送出：請到 GitHub 看這個 PR`, [`gh pr merge ${pr} -R ${repo} --${how.method}`])
    const said = r.missing === true ? '這台電腦沒有 gh（GitHub CLI）' : cut(squeeze(redact(r.stderr || r.stdout)), 300) || '原因不明'
    return refused(`GitHub 拒絕合併（${said}）`, [`gh pr merge ${pr} -R ${repo} --${how.method}`])
  } catch (err) {
    // The way the repo merges, as crew read it before it broke off; none read yet, gh asks the person which in their terminal.
    // methodOf is not asked again here: it may fail the same way.
    const method = w.now().method
    return refused(`crew 合併時出錯（${cut(squeeze(redact(String(err))), 200)}）`, [`gh pr merge ${pr} -R ${repo}${method === undefined ? '' : ` --${method}`}`])
  }
}

/** The mainline before a ship's merge, for a rollback: its first parent; for a rebase, the mainline it was brought up to, if the merge's commits back to it are the pull request's alone. */
async function beforeOf($: any, rec: Shipped, merge: string): Promise<string | undefined> {
  if (rec.method !== 'rebase') return commitOf($, `${merge}^1`)
  const pre = rec.trunk
  if (pre === undefined || rec.sha === undefined || !(await isIn($, pre, merge))) return undefined
  const mine = await git($, ['log', '--no-merges', '--format=%s', `${pre}..${rec.sha}`])
  const theirs = await git($, ['log', '--first-parent', '--format=%s', `${pre}..${merge}`])
  if (mine.exitCode !== 0 || theirs.exitCode !== 0) return undefined
  const a = mine.stdout.trim()
  return a !== '' && a === theirs.stdout.trim() ? pre : undefined
}

/**
 * A ship's pull request went in: its merge kept, the mainline fetched so a
 * rollback can be made from it, and its deploy watched; `also`, what the brain
 * hears beside (a merge on GitHub of a version crew held or would hold).
 */
async function landed($: any, path: string, feature: string, w: ReturnType<typeof writer>, merge: string, also?: string): Promise<void> {
  const rec = w.now()
  if (rec.remote !== undefined && rec.main !== undefined) await fetchBranch($, rec.remote, rec.main)
  const before = await beforeOf($, rec, merge)
  const now: number = await $.clock.now()
  // Live again, if it was rolled back: its rollback undone on the mainline with it, nothing left to undo.
  const { down: _d, undo: _u, undoPr: _p, ...kept } = plain(rec)
  const next: Shipped = { ...kept, state: 'merged', at: now, merged: merge, ...(before === undefined ? {} : { before }), deploy: { state: 'waiting', checked: now, since: now } }
  if (!(await w.put(next))) return
  // Live: its big fields move off the board on the next heartbeat.
  archiveSoon()
  tellBrain(`${feature} 已經合併到主幹：PR #${rec.pr ?? ''} 進了 ${rec.main ?? ''}（${merge.slice(0, 7)}），部署交給專案原本的 CI；crew 在看部署的結果，好了會再告訴你。`, 'digest')
  if (also !== undefined) tellBrain(also)
  watchSoon($, path, feature, 'ship')
  await progressMoved($)
}

/** A merge under way that a reload cut short, or one GitHub refused: whether it went in since (the person's own merge). */
async function pollMerge($: any, path: string, feature: string, rec: Shipped, now: number): Promise<boolean> {
  if (rec.repo === undefined || rec.pr === undefined) return false
  const w = writer($, path, feature, rec)
  const v = await prView($, rec.repo, rec.pr)
  if ('fail' in v) return w.put({ ...rec, checked: now }).then(() => false)
  if (v.state === 'MERGED' && v.merge !== undefined) {
    await landed($, path, feature, w, v.merge)
    return true
  }
  if (v.state === 'CLOSED') return w.put({ ...reopened(rec, true), state: 'held', at: now, why: `PR #${rec.pr} 在 GitHub 上被關掉了：要上線請按［重試］，crew 會重新準備，開一個新的 PR`, tries: MAX_TRIES })
  // Still open, and crew's merge of it was cut short: the press is the person's again.
  if (rec.state === 'merging' && rec.queued !== true && now - rec.at >= MERGE_MS)
    return w.put({ ...plain(rec), state: 'ready', at: now, note: addNote(prepNote(rec.note) ?? PASSED, 'crew 上次合併到一半被中斷了（Claude Code 重新載入）：請再按一次［上線］') })
  // gh took it and GitHub has not merged it for two hours: the person's to look at on GitHub.
  if (rec.state === 'merging' && rec.queued === true && now - rec.at >= QUEUE_MS) {
    const kept = prepNote(rec.note)
    return w.put({ ...plain(rec), state: 'refused', at: now, why: `gh 送出合併之後過了 ${QUEUE_MS / 3_600_000} 個小時，GitHub 還沒有合併 PR #${rec.pr}（可能檢查沒過，或被移出 merge queue）：請到 GitHub 看這個 PR；它合併之後 crew 會接著看部署`, ...(kept === undefined ? {} : { note: kept }) })
  }
  return w.put({ ...rec, checked: now }).then(() => false)
}

/**
 * A version held with its pull request left open, that pull request read on
 * GitHub: `live` where it was merged there since (the person's own merge, past
 * the hold), its deploy watched and the brain told beside where crew held the
 * version on its tests; `closed` where it was closed there; `open` otherwise,
 * and when gh cannot tell.
 */
async function heldPr($: any, path: string, feature: string, rec: Shipped): Promise<'live' | 'closed' | 'open'> {
  if (rec.repo === undefined || rec.pr === undefined) return 'open'
  const v = await prView($, rec.repo, rec.pr)
  if ('fail' in v) return 'open'
  if (v.state === 'MERGED' && v.merge !== undefined) {
    const onTests = rec.crew === true && (rec.run !== undefined || rec.onTests === true)
    await landed($, path, feature, writer($, path, feature, rec), v.merge, onTests ? mergedBy(feature, rec.pr) : undefined)
    return 'live'
  }
  return v.state === 'CLOSED' ? 'closed' : 'open'
}

/** A version held with its pull request left open: one merged on GitHub since is live (heldPr). */
async function heldMerged($: any, path: string, feature: string, rec: Shipped): Promise<boolean> {
  return (await heldPr($, path, feature, rec)) === 'live'
}

/** The person's rollback of a feature that went live (offered while its deploy failed or cannot be seen): a revert of its merge, by a pull request of its own merged the same way. */
async function rollBack($: any, feature: string, code: string): Promise<{ ok: boolean; text: string }> {
  const c = await ctxOf($, feature)
  if (typeof c === 'string') return no(c)
  if (c.paused) return no(`crew 暫停中，沒有回滾 ${feature}：按［接續］之後再按一次。`)
  const rec = c.rec
  if (rec === undefined || shipCode(feature, rec) !== code) return no(CHANGED(feature))
  if (rec.state !== 'merged' || rec.merged === undefined) return no(`${feature} 還沒有上線，沒有可以回滾的。`)
  if (rec.back?.state === 'merging' || rec.back?.state === 'merged') return no(`${feature} 已經在回滾，或回滾過了。`)
  const ds = rec.deploy?.state
  if (ds === 'success') return no(`${feature} 已經部署成功了：上線後有問題請按「要改」，crew 只修這個功能。`)
  if (ds === 'waiting' || ds === 'running') return no(`${feature} 還在部署：等 CI 的結果出來，部署沒有成功才能回滾。`)
  if (rec.before === undefined || rec.remote === undefined || rec.repo === undefined || rec.main === undefined) return no(`${feature} 找不到上線之前的版本：請到 GitHub 的 PR 頁面按 Revert。`)
  const now: number = await $.clock.now()
  const next: Shipped = { ...rec, back: { ...(rec.back ?? {}), state: 'merging', at: now } }
  if (!(await editShipped($, c.path, all => (same(all[feature], rec) ? { ...all, [feature]: next } : undefined)))) return no(CHANGED(feature))
  const item = c.board.prd_items.find(i => i.id === feature)
  const k = busyKey(c.path, feature, 'back')
  busy.add(k)
  void rollNow($, c.path, feature, next, cut(squeeze(redact(item?.title ?? '')), 100))
    .catch((err: unknown) => syslog($, `crew: rolling ${feature} back failed: ${redact(String(err))}`))
    .finally(() => busy.delete(k))
  await progressMoved($)
  return { ok: true, text: `crew 正在做回滾：開一個撤掉 PR #${rec.pr ?? ''} 的 PR，合併到 ${rec.main}；部署交給專案原本的 CI。` }
}

/** A rollback's writer: each write onto the rollback it wrote last, the ship's record kept as it is. */
function backWriter($: any, path: string, feature: string, first: Back): { put: (next: Back) => Promise<boolean>; now: () => Back } {
  let cur = first
  return {
    put: async (next: Back) => {
      const ok = await editShipped($, path, all => {
        const x = all[feature]
        return x?.back !== undefined && x.back.state === cur.state && x.back.at === cur.at ? { ...all, [feature]: { ...x, back: next } } : undefined
      })
      if (ok) cur = next
      return ok
    },
    now: () => cur,
  }
}

async function rollNow($: any, path: string, feature: string, rec: Shipped, title: string): Promise<void> {
  const first = rec.back
  const { remote, repo, main, merged, before, from, pr, url } = rec
  if (first === undefined || remote === undefined || repo === undefined || main === undefined || merged === undefined || before === undefined) return
  const w = backWriter($, path, feature, first)
  const revert = url === undefined ? {} : { link: url }
  const stop = async (state: 'held' | 'refused', why: string, more: Partial<Back> = {}): Promise<void> => {
    const { why: _w, cmds: _c, files: _f, link: _l, ...kept } = w.now()
    const at: number = await $.clock.now()
    if (!(await w.put({ ...kept, state, at, why, ...revert, ...more }))) return
    tellBrain(`${feature} 的回滾沒有完成：${why}。`)
    await progressMoved($)
  }
  try {
    let b = w.now()
    // A rollback's pull request open from before (GitHub refused its merge): merged as it is, not made again.
    const open = b.pr !== undefined ? await prView($, repo, b.pr) : undefined
    if (open !== undefined && !('fail' in open) && open.state === 'MERGED' && open.merge !== undefined) return backLanded($, path, feature, w, open.merge)
    if (open === undefined || 'fail' in open || open.state !== 'OPEN' || b.sha === undefined) {
      const got = await fetchBranch($, remote, main)
      const trunk = got.ok ? await tipOf($, `refs/remotes/${remote}/${main}`) : undefined
      if (trunk === undefined) return stop('held', `抓不到遠端 ${remote} 上的 ${main}（網路或權限）`)
      if (!(await isIn($, merged, trunk))) return stop('held', `主幹 ${main} 上找不到這次上線的合併（${merged.slice(0, 7)}）：請到 GitHub 的 PR 頁面按 Revert`)
      const made = await applyOnto($, trunk, merged, before, `回滾 ${feature} ${title}（撤掉 PR #${pr ?? ''}）`)
      if ('clash' in made) return stop('held', `主幹在這個功能上線之後又改了同樣的地方${where(made.clash)}：crew 不會自己解衝突，請到 GitHub 的 PR 頁面按 Revert`, { files: made.clash })
      if ('error' in made) return stop('held', made.error)
      const branch = `${from}-revert-${made.sha.slice(0, 7)}`
      if (!BRANCH_NAME.test(branch)) return stop('held', '回滾分支的名稱太長：請到 GitHub 的 PR 頁面按 Revert')
      // Kept by a ref of crew's own, so the person's own push of it below still finds it.
      await git($, ['update-ref', `refs/crew/ship/${feature}-revert`, made.sha])
      const pushed = await pushTo($, remote, made.sha, branch)
      if (pushed.exitCode !== 0) return stop('held', `推不上 ${remote}/${branch}：${cut(squeeze(redact(pushed.stderr || pushed.stdout)), 200) || '原因不明'}`, { cmds: [`git -C ${shellWord(files.root)} push ${remote} ${made.sha}:refs/heads/${branch}`] })
      const opened = await openPr($, repo, main, branch, cut(`回滾 ${feature} ${title}`.trim(), 120), cut(redact(`撤掉 PR #${pr ?? ''}（${feature} ${title}）的改動：使用者在 crew 網頁按了［回滾到上一版］。部署交給專案原本的 CI。`), 2000))
      if ('held' in opened) return stop('held', opened.held, { ...(opened.cmds === undefined ? {} : { cmds: opened.cmds }), ...(opened.link === undefined ? {} : { link: opened.link }) })
      b = { ...w.now(), sha: made.sha, branch, pr: opened.number, url: opened.url }
      if (!(await w.put(b))) return
    }
    const n = b.pr
    const sha = b.sha
    if (n === undefined || sha === undefined) return stop('held', '回滾的 PR 不見了：請再按一次［回滾到上一版］')
    const how = await methodOf($, repo)
    if ('fail' in how) return stop('refused', `crew 不知道怎麼合併回滾的 PR（${how.fail}）`)
    const r = await gh($, ['pr', 'merge', String(n), '-R', repo, `--${how.method}`, '--match-head-commit', sha], 120_000)
    const after = await prView($, repo, n)
    if (!('fail' in after) && after.state === 'MERGED' && after.merge !== undefined) return backLanded($, path, feature, w, after.merge)
    const cmds = [`gh pr merge ${n} -R ${repo} --${how.method}`]
    if (r.slow === true) return stop('refused', `${GH_SLOW}，crew 不確定回滾的 PR 合併有沒有送出：請到 GitHub 看這個 PR`, { method: how.method, cmds, ...(b.url === undefined ? {} : { link: b.url }) })
    const said = r.missing === true ? '這台電腦沒有 gh（GitHub CLI）' : cut(squeeze(redact(r.stderr || r.stdout)), 300) || '原因不明'
    return stop('refused', `GitHub 拒絕合併回滾的 PR（${said}）`, { method: how.method, cmds, ...(b.url === undefined ? {} : { link: b.url }) })
  } catch (err) {
    return stop('held', `crew 回滾時出錯（${cut(squeeze(redact(String(err))), 200)}）`)
  }
}

async function backLanded($: any, path: string, feature: string, w: ReturnType<typeof backWriter>, merge: string): Promise<void> {
  const now: number = await $.clock.now()
  const { why: _w, cmds: _c, files: _f, link: _l, ...kept } = w.now()
  if (!(await w.put({ ...kept, state: 'merged', at: now, merged: merge, deploy: { state: 'waiting', checked: now, since: now } }))) return
  tellBrain(`${feature} 已經回滾：撤掉它的 PR 合併到主幹了（${merge.slice(0, 7)}），部署交給專案原本的 CI；crew 在看部署的結果。`, 'digest')
  watchSoon($, path, feature, 'back')
  await progressMoved($)
}

/** A rollback under way that a reload cut short, or refused: whether its pull request went in since. */
async function pollBack($: any, path: string, feature: string, rec: Shipped, now: number): Promise<boolean> {
  const b = rec.back
  if (b === undefined || rec.repo === undefined) return false
  const w = backWriter($, path, feature, b)
  if (b.pr === undefined) {
    if (b.state !== 'merging' || now - b.at < MERGE_MS) return false
    return w.put({ ...b, state: 'held', at: now, why: 'crew 上次做回滾到一半被中斷了（Claude Code 重新載入）：請再按一次［回滾到上一版］' })
  }
  const v = await prView($, rec.repo, b.pr)
  if ('fail' in v) return w.put({ ...b, checked: now }).then(() => false)
  if (v.state === 'MERGED' && v.merge !== undefined) {
    await backLanded($, path, feature, w, v.merge)
    return true
  }
  if (v.state === 'CLOSED') return w.put({ ...b, state: 'held', at: now, why: `回滾的 PR #${b.pr} 在 GitHub 上被關掉了：要回滾請再按一次［回滾到上一版］` })
  if (b.state === 'merging' && now - b.at >= MERGE_MS) return w.put({ ...b, state: 'refused', at: now, why: 'crew 上次合併回滾的 PR 到一半被中斷了：請再按一次［回滾到上一版］，或到 GitHub 合併它' })
  return w.put({ ...b, checked: now }).then(() => false)
}

const namesOf = (d: Deploy | undefined): string => (d?.names === undefined || d.names.length === 0 ? '' : `（${d.names.join('、')}）`)
const runOf = (d: Deploy | undefined): string => (d?.url === undefined ? '' : `CI 的紀錄：${d.url}。`)
/** What crew's fix of a feature that went live tells the tech lead: none while there is nothing to fix by it (deploying, deployed, rolling back, or not crew's ship). */
const fixSaid = (r: Shipped): string | undefined => {
  if (r.state !== 'merged') return undefined
  const b = r.back
  if (b?.state === 'merging') return undefined
  if (b?.state === 'merged' && b.deploy?.state === 'failure') return `回滾後 CI 部署沒有成功${namesOf(b.deploy)}。${runOf(b.deploy)}請查出原因並修好，讓這個功能能重新上線。`
  const d = r.deploy
  if (d?.state === 'failure') return `上線後 CI 部署沒有成功${namesOf(d)}。${runOf(d)}請查出原因、修好這個功能。`
  if (r.pr === undefined || d === undefined || d.state === 'success' || d.state === 'waiting' || d.state === 'running') return undefined
  if (b?.state === 'merged') return '這個功能上線後回滾了（crew 看不到它上線時 CI 部署的結果）。請查出它在正式環境哪裡有問題、修好它，讓它能重新上線。'
  return `上線後 crew 看不到 CI 部署的結果${d.why === undefined ? '' : `（${d.why}）`}。請查出這個功能在正式環境有沒有部署好、能不能用；有問題就修好它。`
}

/** The person's ［請 crew 修正這個功能］ on a ship whose deploy failed or cannot be seen, or whose rollback's deploy failed: their 要改, in crew's words of it. */
async function fixShipped($: any, feature: string, code: string): Promise<{ ok: boolean; text: string }> {
  const c = await ctxOf($, feature)
  if (typeof c === 'string') return no(c)
  const rec = c.rec
  if (rec === undefined || shipCode(feature, rec) !== code) return no(CHANGED(feature))
  if (rec.state !== 'merged') return no(`${feature} 還沒有上線。`)
  const said = fixSaid(rec)
  if (said === undefined) {
    if (rec.back?.state === 'merging') return no(`${feature} 正在回滾：等回滾好了再按。`)
    if (rec.pr === undefined) return no(`${feature} 不是 crew 開 PR 上線的：有問題請按「要改」寫出要改什麼。`)
    if (rec.deploy?.state === 'waiting' || rec.deploy?.state === 'running') return no(`${feature} 還在部署：等 CI 的結果出來再按。`)
    return no(`${feature} 已經部署成功了：上線後有問題請按「要改」寫出要改什麼。`)
  }
  const text = await acceptFeature($, feature, 'changes', said, 'crew 網頁的待你決定')
  return { ok: text.startsWith('已記下'), text }
}

/**
 * Whether the person's 通過 or 要改 on a feature is taken, as its ship
 * stands: a feature passed takes no decision more, except 要改 once it went
 * live (a fix of it alone, `flag`); one only production has is passed only
 * once it went live, accepted there.
 */
export async function shipGuard($: any, path: string, board: Tracker, feature: string, verdict: Verdict, a: Accept): Promise<{ no?: string; flag?: { shipped: true; back?: true } }> {
  const rec = (await loadShipped($, path))[feature]
  const shipped = rec !== undefined && rec.seq === (a.seq ?? 0) && rec.state === 'merged'
  if (a.state === 'passed' && a.auto !== true && !(verdict === 'changes' && shipped)) return { no: `${feature} 已經通過了，不用再記。` }
  if (verdict === 'passed' && !shipped && (await prodFirst($, path, board, feature)) !== undefined) return { no: `${feature} 只有正式環境才有：要先按［上線］，上線之後在正式環境驗收，再按通過。` }
  // Rolled back since it went live: the tech lead hears production has the version before it now.
  return verdict === 'changes' && shipped ? { flag: { shipped: true, ...(rec.back?.state === 'merged' ? { back: true as const } : {}) } } : {}
}

/** Why a feature on the PRD's one branch is not shipped by crew. */
const ONE_BRANCH = '它和其他功能一起在 PRD 的分支上：上線會連其他功能一起帶上去，crew 不會為它開 PR。要上線請照你們平常的方式'

const deployOf = (d: Deploy): NonNullable<PageShip['deploy']> => ({ state: d.state, ...(d.names === undefined ? {} : { names: d.names }), ...(d.url === undefined ? {} : { url: d.url }), ...(d.why === undefined ? {} : { why: d.why }) })

/** What a record says for the person to read and run, as a card shows it. */
const helpOf = (r: { why?: string; cmds?: string[]; files?: string[]; link?: string }) => ({
  ...(r.why === undefined ? {} : { why: r.why }),
  ...(r.cmds === undefined ? {} : { cmds: r.cmds }),
  ...(r.files === undefined ? {} : { files: r.files }),
  ...(r.link === undefined ? {} : { link: r.link }),
})

/** A ship as its card shows it. */
function cardOf(r: Shipped): Omit<PageShip, 'code'> {
  const pr = { ...(r.pr === undefined ? {} : { pr: r.pr }), ...(r.url === undefined ? {} : { url: r.url }) }
  const help = helpOf(r)
  switch (r.state) {
    case 'preparing':
    case 'testing':
      return { state: r.state, ...help }
    case 'held':
    case 'refused':
      // One crew works through itself: nothing for the person to press (its ［重試］ stays, for a case crew did not foresee).
      // A merge that did not happen keeps what the preparation noted.
      return { state: r.state, ...help, ...pr, ...(r.crew === true ? { crew: true as const } : {}), ...(r.state === 'refused' && r.note !== undefined ? { note: r.note } : {}) }
    case 'ready':
      return { state: 'ready', ...pr, ...(r.base === undefined ? {} : { base: r.base }), ...(r.launch === undefined ? {} : { launch: r.launch }), ...(r.note === undefined ? {} : { note: r.note }) }
    case 'merging':
      // Its note while gh's merge waits on GitHub; the preparation's, kept for a merge that does not happen, is the ready card's.
      return { state: 'merging', ...pr, ...(r.queued === true ? { note: QUEUED } : {}) }
    case 'merged': {
      const d = r.deploy
      const state = d === undefined || d.state === 'none' || d.state === 'unknown' ? 'unknown' : d.state === 'success' ? 'live' : d.state === 'failure' ? 'failed' : 'deploying'
      const b = r.back
      return {
        state,
        ...pr,
        ...(d === undefined ? {} : { deploy: deployOf(d) }),
        ...(r.merged === undefined ? {} : { merged: r.merged.slice(0, 7) }),
        ...(r.base === undefined ? {} : { base: r.base }),
        // A rollback while its deploy failed or cannot be seen (after it succeeded, a problem is the person's 要改); crew's fix the same, or while its rollback's deploy failed.
        ...((state === 'failed' || state === 'unknown') && r.before !== undefined && r.merged !== undefined && (b === undefined || b.state === 'held' || b.state === 'refused') ? { canBack: true as const } : {}),
        ...(fixSaid(r) === undefined ? {} : { canFix: true as const }),
        // Rolled back, its rollback's deploy not under way: the same version can go up again, with no fix of it.
        ...(b?.state === 'merged' && b.deploy?.state !== 'waiting' && b.deploy?.state !== 'running' ? { canAgain: true as const } : {}),
        ...(b === undefined
          ? {}
          : {
              back: {
                state: b.state,
                ...helpOf(b),
                ...(b.pr === undefined ? {} : { pr: b.pr }),
                ...(b.url === undefined ? {} : { url: b.url }),
                ...(b.deploy === undefined ? {} : { deploy: deployOf(b.deploy) }),
              },
            }),
      }
    }
  }
}

/**
 * A feature's ship on its card: how it goes live (or went), and what the
 * person can press. None for one not passed yet, unless only production has
 * it; a card that waits on a preparation asks a pass for it.
 */
export async function shipCardOf($: any, path: string, work: Work | undefined, board: Tracker, feature: string, a: Accept, stand: string): Promise<{ ship?: PageShip }> {
  try {
    const all = await loadShipped($, path)
    const seq = a.seq ?? 0
    const rec = all[feature]
    const cur = rec?.seq === seq ? rec : undefined
    const prod = await prodFirst($, path, board, feature)
    const code = shipCode(feature, cur)
    const paused = (await liveNow($)).paused !== undefined
    // After it went live: the person's 要改 is a fix of it alone, accepted again and shipped again (one only production has: shipped,
    // then accepted there). What went live stays on its card (its merge, the CI on it, its rollback), and so does the rollback while the fix is made.
    const fixing = a.shipped === true && stand === 'fixing'
    const after = a.shipped === true && prod === undefined && cur?.state !== 'merged' && (stand === 'waiting' || stand === 'again' || stand === 'proving')
    if (fixing || after) {
      const live = rec?.state === 'merged' ? cardOf(rec) : undefined
      return {
        ship: {
          state: fixing ? 'fixing' : 'after',
          ...(live?.pr === undefined ? {} : { pr: live.pr }),
          ...(live?.url === undefined ? {} : { url: live.url }),
          ...(live?.merged === undefined ? {} : { merged: live.merged }),
          ...(live?.deploy === undefined ? {} : { deploy: live.deploy }),
          ...(live?.back === undefined ? {} : { back: live.back }),
          ...(live?.canBack === undefined ? {} : { canBack: live.canBack }),
          ...(rec?.main === undefined ? {} : { main: rec.main }),
          ...(fixing && prod !== undefined ? { prod } : {}),
          ...(paused ? { paused: true as const } : {}),
          code: shipCode(feature, rec),
        },
      }
    }
    const kind = stand === 'passed' || stand === 'auto' ? 'ship' : (stand === 'waiting' || stand === 'again') && prod !== undefined ? 'prod' : undefined
    if (kind === undefined && cur?.state !== 'merged') return {}
    const waits = waitsOf(board, feature, all, work)
    const common = {
      ...(waits.length === 0 ? {} : { waits }),
      ...(prod === undefined ? {} : { prod }),
      ...(prod !== undefined && cur?.state !== 'merged' ? { prodWait: true as const } : {}),
      ...(cur?.last !== undefined || cur?.undo !== undefined ? { again: true as const } : {}),
      ...(cur?.main === undefined ? {} : { main: cur.main }),
      ...(paused ? { paused: true as const } : {}),
      code,
    }
    if (cur === undefined) {
      const qa = await acceptShaOf($, feature)
      const { branch } = await cardBranchOf($, work, feature, qa)
      if (branch === undefined || !branch.own) return { ship: { state: 'held', why: ONE_BRANCH, local: true as const, ...common } }
      if (!paused) shipSoon($, { force: true })
      return { ship: { state: 'preparing', ...common } }
    }
    return { ship: { ...cardOf(cur), ...common } }
  } catch (err) {
    syslog($, `crew: ${feature}'s ship on its card: ${redact(String(err))}`)
    return {}
  }
}

type Which = 'ship' | 'back'

/** The deploys being watched, by repo, PRD, feature and which: one timer each. */
const watching = new Map<string, { cancel: () => void }>()
const watchKey = (path: string, feature: string, which: Which): string => `${files.root}|${path}|${feature}|${which}`

/** A record's merge on the mainline and the CI on it: the ship's, or its rollback's. */
const deployIn = (r: Shipped, which: Which): { merge: string; at: number; deploy?: Deploy } | undefined => {
  if (which === 'ship') return r.state === 'merged' && r.merged !== undefined ? { merge: r.merged, at: r.at, ...(r.deploy === undefined ? {} : { deploy: r.deploy }) } : undefined
  const b = r.back
  return b?.state === 'merged' && b.merged !== undefined ? { merge: b.merged, at: b.at, ...(b.deploy === undefined ? {} : { deploy: b.deploy }) } : undefined
}

/** A deploy the heartbeat looks at again: as staging's watch does (staging.ts watchable). */
const watchable = (d: { at: number; deploy?: Deploy }, now: number): boolean => {
  const state = d.deploy?.state
  if (state === undefined || state === 'success' || state === 'failure') return false
  if (now - (d.deploy?.since ?? d.at) < WATCH_MAX) return true
  return state === 'waiting' || state === 'running'
}

function watchSoon($: any, path: string, feature: string, which: Which): void {
  const key = watchKey(path, feature, which)
  watching.get(key)?.cancel()
  watching.delete(key)
  void watchDeploy($, path, feature, which, key).catch((err: unknown) => syslog($, `crew: watching ${feature}'s deploy failed: ${redact(String(err))}`))
}

async function watchDeploy($: any, path: string, feature: string, which: Which, key: string): Promise<void> {
  if (!(await mayAct($))) return
  const rec = (await loadShipped($, path))[feature]
  const d = rec === undefined ? undefined : deployIn(rec, which)
  if (rec === undefined || d === undefined || rec.remote === undefined) return
  const now: number = await $.clock.now()
  const since = d.deploy?.since ?? d.at
  const looked = await deployNow($, rec.remote, d.merge, now - since)
  const over = now - since >= WATCH_MAX
  const seen: Omit<Deploy, 'checked' | 'since'> =
    over && (looked.state === 'running' || looked.state === 'waiting')
      ? { state: 'unknown', why: STOPPED_WATCHING, ...(looked.names === undefined ? {} : { names: looked.names }), ...(looked.url === undefined ? {} : { url: looked.url }) }
      : looked
  let moved = false
  let ended = false
  await editShipped($, path, all => {
    const cur = all[feature]
    const c = cur === undefined ? undefined : deployIn(cur, which)
    if (cur === undefined || c?.merge !== d.merge) return undefined
    const was = c.deploy
    moved = was?.state !== seen.state || was?.url !== seen.url || was?.why !== seen.why || JSON.stringify(was?.names) !== JSON.stringify(seen.names)
    ended = (seen.state === 'success' || seen.state === 'failure') && was?.state !== seen.state
    const deploy: Deploy = { ...seen, checked: now, since }
    return { ...all, [feature]: which === 'ship' || cur.back === undefined ? { ...cur, deploy } : { ...cur, back: { ...cur.back, deploy } } }
  })
  if (ended) {
    const names = seen.names === undefined || seen.names.length === 0 ? '' : `（${seen.names.join('、')}）`
    const what = which === 'ship' ? '上線' : '回滾'
    tellBrain(
      seen.state === 'success'
        ? `${feature} ${what}後 CI 部署成功${names}。請告訴使用者${which === 'ship' ? '：上線後有問題，可以在 crew 網頁這個功能的卡片按「要改」' : ''}。`
        : `${feature} ${what}後 CI 部署沒有成功${names}${seen.url === undefined ? '' : `，紀錄：${seen.url}`}。請告訴使用者：可以在 crew 網頁這個功能的卡片按［請 crew 修正這個功能］${which === 'ship' ? '或［回滾到上一版］（回滾要他自己按）' : ''}。`,
    )
  }
  if (moved) await progressMoved($)
  if ((seen.state === 'running' || seen.state === 'waiting') && !over && !watching.has(key))
    watching.set(
      key,
      $.clock.after(WATCH_MS, () => {
        watching.delete(key)
        void watchDeploy($, path, feature, which, key).catch((err: unknown) => syslog($, `crew: watching ${feature}'s deploy failed: ${redact(String(err))}`))
      }),
    )
}

/** The heartbeat's look at the deploys crew still watches (a reload drops the timers, a CI may start late), paused or not. */
async function watchTick($: any): Promise<void> {
  const l = await liveNow($)
  if (l.prdPath === null) return
  const path = relativeOf(l.prdPath)
  const now: number = await $.clock.now()
  for (const [feature, rec] of Object.entries(await loadShipped($, path)))
    for (const which of ['ship', 'back'] as const) {
      const d = deployIn(rec, which)
      if (d === undefined || !watchable(d, now) || watching.has(watchKey(path, feature, which))) continue
      watchSoon($, path, feature, which)
    }
}

/**
 * A feature crew held before it opened a pull request (the remote not on GitHub, say, whose card asks the person to take it
 * live their own way), its every task's commit on the remote's mainline as fetched last since: the person took it live, as
 * liveFeatures reads a feature with no record. Its record is written merged, as a preparation that finds its version on
 * the mainline writes it (prepare), so its card, the counts and the archive read it as live alike. One rolled back is not
 * (its work is on the mainline beside the revert); one with a pull request is GitHub's to say (heldPr, pollMerge, which
 * watch its deploy); one crew is preparing or merging is left to that. The PRDs whose records say what is live, each.
 */
async function mergedByHand($: any): Promise<void> {
  const board = await loadBoard($)
  if (board === null) return
  const root = files.root
  let main: { ref: string; sha: string } | undefined | null = null
  for (const path of prdsOf(board, (await liveNow($)).prdPath)) {
    for (const [id, rec] of Object.entries(await loadShipped($, path))) {
      if (rec.state !== 'held' || rec.pr !== undefined || rec.down === true || rec.back?.state === 'merged' || busy.has(busyKey(path, id, 'ship'))) continue
      const item = board.prd_items.find(i => i.id === id)
      if (item === undefined || item.crew_dropped !== undefined) continue
      if (main === null) main = await mainlineOf($)
      if (main === undefined) return
      if (!(await doneOnMainline($, item, main))) continue
      if (files.root !== root) return
      // Only the session that leads crew on this repo writes the record (decision 4), asked after git's looks, which take a
      // while: a session that follows by now leaves it to the leader's own heartbeat.
      if (!(await mayAct($))) return
      const now: number = await $.clock.now()
      const at = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(main.ref)
      const name = at?.[2] ?? main.ref
      const why = `主幹 ${name} 上已經有這個功能的修改：是你們自己合進去的，crew 沒有開 PR，部署的狀態請照你們平常的方式確認`
      const next: Shipped = { ...plain(rec), ...(at?.[1] === undefined ? {} : { remote: at[1] }), main: name, state: 'merged', at: now, sha: main.sha, trunk: main.sha, deploy: { state: 'unknown', why, checked: now, since: now } }
      if (!(await editShipped($, path, all => (same(all[id], rec) ? { ...all, [id]: next } : undefined)))) continue
      // Live: its big fields move off the board on the next heartbeat, as landed() has it.
      archiveSoon()
      tellBrain(`${id} 的修改已經在主幹 ${name} 上了（使用者自己合進去的，crew 沒有開 PR）：crew 把它記成已上線。`, 'digest')
      await progressMoved($)
    }
  }
}

/** The heartbeat's turn: what failed is tried again, merges left to the person are looked at, and the deploys crew still watches. */
export function shipTick($: any): void {
  shipSoon($, { tick: true })
  void mergedByHand($).catch((err: unknown) => syslog($, `crew: looking at features taken live by hand failed: ${redact(String(err))}`))
  void watchTick($).catch((err: unknown) => syslog($, `crew: watching the deploys of what went live failed: ${redact(String(err))}`))
}
