/**
 * Where the person accepts a feature: on the project's staging, when it has
 * one. crew finds how the project goes up to staging in the repo (a staging
 * branch on the remote, the CI that runs on it, a staging address in the
 * README), and the person confirms it once, or says there is none; either is
 * kept, in crew's settings on this machine and in the team's memory. Once QA
 * has checked a feature on a branch of its own, crew merges that version into
 * the staging branch and pushes it: a merge and a push alone, nothing is
 * rewritten, and a staging branch that wants rebuilding (reset) is only said.
 * The feature's card says where to accept it and why, links its page there,
 * names the shared tasks the push took along, and how the deploy goes when
 * GitHub's CLI can see it. A merge that clashes or a push the remote refuses
 * keeps that feature alone on this machine, with why and lines the person can
 * run themselves; the other features go on. The merge is made without a
 * worktree (git merge-tree), as crew's other merges are. Moved out of
 * register.tsx, which is near the size a hooks file may have.
 */

import { atom, read, update } from 'claude-code'

import type { Tracker } from './board'
import type { BranchCard } from './feature'
import { BASE, featureOf } from './feature'
import { SUBJECT } from './git'
import { acceptsOf, acceptStand, normalizeFlow } from './flow'
import { mayAct } from './helmflag'
import { emptyLive } from './live'
import { prodFirst } from './ship'
import { redact } from './memory'
import { cut } from './prd'
import type { PageStage } from './review'
import { acceptShaOf, atRoot, cardBranchOf, files, gitIn, loadBoard, pageSeen, progressMoved, relativeOf, remember, serial, squeeze } from './register'
import { syslog } from './syslog'
import { mergedTasksIn } from './untested'
import type { Work } from './workgit'
import { branchTip, loadWork, SHA } from './workgit'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** crew's git in the person's checkout. */
function git($: any, args: readonly string[]) {
  return gitIn($, files.root, args)
}

/** How the person said the project goes up to staging: a branch of a remote crew pushes each feature to (and where it is seen), or none. */
export type StagingSet = { none: true; at: number; memory?: string } | { remote: string; branch: string; url?: string; at: number; memory?: string }

/** What crew found in the repo of how the project goes up to staging; `ci`, the branch is named by CI alone (not fetched here). */
export type Found = { remote?: string; branch?: string; url?: string; deploy?: 'actions' | 'ci'; ci?: true; where: string[] }

/**
 * How a feature's push to staging went: by the version (`sha`) QA checked, and
 * the staging branch it went to. `base`, the shared tasks the push took along;
 * `baseHad`, those of the feature's that staging had already; `tries`, how
 * many of crew's pushes of this version failed (a try crew could not read
 * staging for counts none; crew stops trying by itself after MAX_TRIES; on a
 * push under way, those before it); `removed`, how many times staging lost
 * this version after it was up (rebuilt or rewritten), crew putting it back by
 * itself until the MAX_TRIES-th, and forgotten once a version put back stays
 * there KEPT_MS; `lost`, a clash of putting back a version staging lost (it
 * may hold the feature rebased or changed since): no loss counted, and crew's
 * own tries again say why so; on a push under way, that it puts such a version
 * back, so a try again of one a reload cut short says its clash as such too.
 */
export type Staged = {
  sha: string
  at: number
  state: 'pushing' | 'pushed' | 'in' | 'conflict' | 'refused'
  remote: string
  branch: string
  merge?: string
  files?: string[]
  why?: string
  cmds?: string[]
  base?: string[]
  baseHad?: string[]
  behind?: true
  tries?: number
  removed?: number
  lost?: true
  deploy?: Deploy
}

/** The CI run on the merge crew pushed, as GitHub's CLI says it. */
export type Deploy = { state: 'waiting' | 'running' | 'success' | 'failure' | 'none' | 'unknown'; names?: string[]; url?: string; why?: string; checked: number; since: number }

/** What the settings tab shows of staging: `remote`, where a branch typed there is pushed; `failed`, crew's look in the repo went wrong. */
export type StagingView = {
  set?: { remote: string; branch: string; url?: string } | { none: true }
  found?: Found
  remote?: string
  looking?: true
  looked?: true
  failed?: true
}

/** The names a staging branch goes by, in the order crew looks for them. */
export const STAGING_NAMES = ['staging', 'stage', 'stg'] as const

/** A remote's name crew puts in a git command. */
export const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

export const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/

/** Branches that are a mainline or production by their names: crew never pushes a feature there (shipping is another step). */
/** Lower case: a name is matched by any case (HEAD, Main, PRODUCTION). */
const NOT_STAGING = ['main', 'master', 'trunk', 'head', 'production', 'prod']

/** Why a branch cannot be the staging branch crew pushes to; none when it can. `main`, the remote's default branch. */
export const branchProblem = (name: string, main?: string): string | undefined => {
  if (!BRANCH_NAME.test(name) || name.includes('..') || name.includes('//') || name.includes('/.') || name.endsWith('/') || name.endsWith('.') || name.endsWith('.lock')) return '分支名稱只能用英文字母、數字和 . _ / -，不能以 / 或 .lock 結尾'
  // By any case: Main or PRODUCTION is no staging branch either.
  if (NOT_STAGING.includes(name.toLowerCase()) || name.toLowerCase() === main?.toLowerCase()) return `${name} 是主幹或正式環境的分支：crew 只把功能推到 staging，上線是另一步`
  if (name.startsWith('crew/')) return 'crew/ 開頭的是 crew 自己的分支'
  return undefined
}

const URL_FORM = /^(https?):\/\/([A-Za-z0-9.-]{1,253})(:\d{1,5})?(\/[^\s"'<>\\`?#]*)?$/

/**
 * Why an address cannot be where staging is seen; none when it can. No
 * credentials, nothing after ? or # (a bypass key there would be kept, shown on
 * the cards and said in the team's memory), and not this machine.
 */
export const urlProblem = (url: string): string | undefined => {
  if (/^https?:\/\/[^\s]*[?#]/i.test(url)) return 'staging 網址不能帶 ? 或 # 後面的參數（那裡可能是金鑰，會被記下、顯示在卡片上）：只填網站和路徑，例如 https://staging.example.com/app'
  const m = URL_FORM.exec(url)
  if (url.length > 300 || m === null) return 'staging 網址要是 http 或 https 的網址，例如 https://staging.example.com（不能帶帳號密碼）'
  const host = (m[2] ?? '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.startsWith('127.') || host === '0.0.0.0') return 'staging 網址不能是這台電腦（localhost）：這台電腦上的是本機驗收，用卡片上的［開 app］'
  return undefined
}

/**
 * Whether a CI file names the branch as one it runs on, outside comments: in a
 * `branches:` or `only:` list or mapping (inline, or the lines beneath it), or
 * in a condition on the branch (refs/heads/<name>, github.ref, $CI_COMMIT_BRANCH
 * and the like). A step or job that merely has the word (`- name: Deploy to
 * staging`), `branches-ignore`, `except` and `!=` do not count.
 */
export const ciMentions = (text: string, branch: string): boolean => {
  const name = branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // The name by itself, or as a ref (refs/heads/<name>): not part of another branch's name (pre/staging, staging-old).
  const word = new RegExp(`(^|[^A-Za-z0-9._/-]|refs/heads/)${name}($|[^A-Za-z0-9._/-])`)
  const quoted = `['"]?${name}['"]?`
  // Beneath a list's key: an item that is the name (`- staging`), or a mapping's key (Bitbucket's `staging:`).
  const item = new RegExp(`^-\\s+${quoted}\\s*(#.*)?$`)
  const key = new RegExp(`^${quoted}:\\s*(#.*)?$`)
  // The key itself: with the list inline (`branches: [main, staging]`) or one name (`only: staging`), or the lines beneath.
  const listKey = /^(-\s+)?(branches|only):\s*(.*)$/
  // The branches CI does not run on: whatever is beneath (or after) these does not count.
  const notKey = /^(-\s+)?(branches-ignore|ignore|except):\s*(.*)$/
  let under: number | undefined
  let not: number | undefined
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (t === '' || t.startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    // A list's items may sit at its key's own indent (`branches:` with `- staging` beneath it, as YAML allows): still beneath it.
    const dash = /^-(\s|$)/.test(t)
    const ends = (at: number) => indent < at || (indent === at && !dash)
    if (under !== undefined && ends(under)) under = undefined
    if (not !== undefined && ends(not)) not = undefined
    const n = notKey.exec(t)
    if (n !== null) {
      if ((n[3] ?? '').replace(/\s#.*$/, '').trim() === '') not = indent + (n[1]?.length ?? 0)
      continue
    }
    if (not !== undefined) continue
    const k = listKey.exec(t)
    if (k !== null) {
      const rest = (k[3] ?? '').replace(/\s#.*$/, '').trim()
      if (rest === '') under = indent + (k[1]?.length ?? 0)
      else if (rest.replace(/^\[|\]$/g, '').split(',').some(x => x.trim().replace(/^['"]|['"]$/g, '') === branch)) return true
      continue
    }
    if (under !== undefined && (item.test(t) || key.test(t))) return true
    if (word.test(t) && /refs\/heads\/|_BRANCH|REF_NAME|github\.(ref|head_ref)/.test(t) && !/!=|!~/.test(t)) return true
  }
  return false
}

/** The staging addresses a text names, as their origins: a host with staging, stage or stg as a part of its name. */
export const stagingUrlsIn = (text: string): string[] => {
  const out: string[] = []
  for (const m of text.matchAll(/https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?/g)) {
    const origin = m[0]
    const host = origin.replace(/^https?:\/\//, '').replace(/:\d+$/, '').toLowerCase()
    if (!/(^|[.-])(staging|stage|stg)([.-]|$)/.test(host) || urlProblem(origin) !== undefined || out.includes(origin)) continue
    out.push(origin)
    if (out.length >= 5) break
  }
  return out
}

/** `owner/repo` of a GitHub remote, as gh takes it; none for another host. The remote's address itself is never shown. */
export const githubRepoOf = (url: string): string | undefined => {
  const m = /^(?:git@github\.com:|ssh:\/\/git@github\.com(?::\d+)?\/|https:\/\/(?:[^@/\s]+@)?github\.com\/)([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?\/?$/.exec(url.trim())
  return m === null ? undefined : `${m[1] ?? ''}/${m[2] ?? ''}`
}

/** crew's push of a merge to the staging branch: no hooks of the repo's, no submodules, no tags, never a prompt for a password (nor a login window of a credential helper's), and ssh that gives up on a host that does not answer. */
export const pushArgv = (root: string, remote: string, src: string, branch: string, ownSsh: boolean): string[] => [
  'git',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'gc.auto=0',
  '-c',
  'maintenance.auto=false',
  '-c',
  'push.recurseSubmodules=no',
  '-c',
  'credential.interactive=false',
  ...(ownSsh ? [] : ['-c', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15']),
  '-C',
  root,
  'push',
  '--quiet',
  '--porcelain',
  '--no-follow-tags',
  remote,
  `${src}:refs/heads/${branch}`,
]

/**
 * crew's read of the staging branch from the remote, into its tracking ref
 * alone (whatever the remote's own fetch refspecs say): no hooks, tags or
 * submodules, never a prompt or a login window, ssh in batch mode that gives
 * up on a host that does not answer, and nothing written to FETCH_HEAD (the
 * person's own fetch may be under way) unless `head` says the git is older
 * than 2.29, which knows no --no-write-fetch-head.
 */
export const readArgv = (root: string, remote: string, branch: string, ownSsh: boolean, head = false): string[] => [
  'git',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'gc.auto=0',
  '-c',
  'maintenance.auto=false',
  '-c',
  'credential.interactive=false',
  ...(ownSsh ? [] : ['-c', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15']),
  '-C',
  root,
  'fetch',
  '--quiet',
  '--no-tags',
  '--no-recurse-submodules',
  ...(head ? [] : ['--no-write-fetch-head']),
  '--refmap=',
  remote,
  `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`,
]

/** A push the remote turned down as the branch moved on meanwhile: fetched again and tried once more. */
export const pushRaced = (out: string): boolean => /\[rejected\]|fetch first|non-fast-forward|stale info/.test(out)

export const RUN_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/actions\/runs\/\d{1,20}(\/[A-Za-z0-9/]{0,60})?$/

/**
 * How the CI runs on a commit stand, from `gh run list --json
 * status,conclusion,url,workflowName`; `ageMs`, since crew pushed it. Under
 * way, it links the first run not done; failed, it names the runs that failed
 * alone (a lint that failed is not the deploy) and links the first.
 */
export const runsState = (stdout: string, ageMs: number): Omit<Deploy, 'checked' | 'since'> => {
  let runs: unknown
  try {
    runs = JSON.parse(stdout)
  } catch {
    runs = undefined
  }
  const list = (Array.isArray(runs) ? runs : []).filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null).slice(0, 20)
  const namesOf = (rs: Record<string, unknown>[]) => {
    const names = [...new Set(rs.map(r => (typeof r.workflowName === 'string' ? cut(squeeze(r.workflowName), 60) : '')).filter(x => x !== ''))].slice(0, 5)
    return names.length === 0 ? {} : { names }
  }
  const linked = (r: Record<string, unknown> | undefined) => (typeof r?.url === 'string' && RUN_URL.test(r.url) ? { url: r.url } : {})
  if (list.length === 0) return ageMs < 5 * 60_000 ? { state: 'waiting' } : { state: 'none' }
  const going = list.filter(r => r.status !== 'completed')
  if (going.length > 0) return { state: 'running', ...namesOf(list), ...linked(going[0]) }
  const bad = list.filter(r => typeof r.conclusion === 'string' && !['success', 'skipped', 'neutral'].includes(r.conclusion))
  if (bad.length === 0) return { state: 'success', ...namesOf(list) }
  return { state: 'failure', ...namesOf(bad), ...linked(bad[0]) }
}

/** A word in a command line the person can paste into a shell as it is. */
export const shellWord = (s: string): string => (/^[A-Za-z0-9_./:@%+=-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

/** The files a clashing `git merge-tree --write-tree --name-only --no-messages` names, after its tree. */
export const clashFiles = (stdout: string): string[] =>
  [
    ...new Set(
      stdout
        .split('\n')
        .slice(1)
        .map(l => l.trim())
        .filter(l => l !== ''),
    ),
  ]
    .slice(0, 20)
    .map(f => cut(f, 200))

/** The lines the person can run to merge a feature's `version` (the commit crew would put up, not its branch's tip) into staging themselves, when crew's merge cannot be made or pushed. */
export const mergeByHand = (root: string, remote: string, branch: string, version: string): string[] => {
  const r = shellWord(root)
  const dir = '.crew/staging-merge'
  return [
    `git -C ${r} fetch ${remote} ${branch} && git -C ${r} worktree add --detach ${dir} ${remote}/${branch} && git -C ${r}/${dir} merge ${version}`,
    `解完衝突之後：git -C ${r}/${dir} commit --no-edit && git -C ${r}/${dir} push ${remote} HEAD:refs/heads/${branch} && git -C ${r} worktree remove ${dir}`,
  ]
}

/**
 * The tasks a log names as carried over when a running PRD split into a branch
 * per feature (featuremove.ts, `crew: 搬來 <sha>（<the subject it had>）`): a
 * task's merge (`crew: 合回 TASK-n`), or a commit of the full-stack's own that
 * did tasks (`TASK-n: …`, git.ts SUBJECT), as one full-stack makes them on
 * crew's branch before the split.
 */
export const carriedTasksIn = (log: string): string[] => [
  ...new Set(
    log.split('\n').flatMap(line => {
      const was = /^crew: 搬來 [0-9a-f]{7,64}（(.+)）$/.exec(line.split('\t').slice(1).join('\t').trim())?.[1]
      if (was === undefined) return []
      const back = /^crew: 合回 ([A-Za-z0-9_-]{1,40})$/.exec(was)
      if (back !== null) return [back[1] ?? '']
      const own = SUBJECT.exec(was)
      return own === null ? [] : (own[1] ?? '').split(/\s*[,，、]\s*/).filter(id => id !== '')
    }),
  ),
]

/** The shared tasks (station base) a log of commits holds the work of, merged or carried over. */
export const baseTasksIn = (log: string, board: Tracker): string[] => [...new Set([...mergedTasksIn(log), ...carriedTasksIn(log)])].filter(id => featureOf(board, id) === BASE)

/** How many of crew's pushes of a version may fail (a try it could not read staging for counts none) before crew stops trying it by itself; the person's ［重試］ always tries. Also how many times staging may lose it before crew stops putting it back. */
export const MAX_TRIES = 3

const NONE_SAID = '你說過這個專案沒有 staging：在這台電腦開 app 驗收'

/** Where the person's word on staging is kept, on this machine. */
const setKey = (): string => `staging:${files.root}`

/** Where how each feature of a PRD went up to staging is kept. */
const stagedKey = (path: string): string => `staged:${files.root}:${path}`

const MEMORY_ID = /^[A-Z]{2,5}-\d{1,6}$/

/** The team's memory that says the person's last word on staging, kept with it (a cleared setting keeps it too, so the next word replaces it). */
async function memoryOfSetting($: any): Promise<string | undefined> {
  const v = (await $.store.get(setKey())) as Record<string, unknown> | undefined
  return typeof v === 'object' && v !== null && typeof v.memory === 'string' && MEMORY_ID.test(v.memory) ? v.memory : undefined
}

/** How the person said the project goes up to staging, checked again as read back; none when not said yet, or cleared. */
export async function loadStaging($: any): Promise<StagingSet | undefined> {
  const v = (await $.store.get(setKey())) as Record<string, unknown> | undefined
  if (typeof v !== 'object' || v === null) return undefined
  const at = typeof v.at === 'number' ? v.at : 0
  const memory = typeof v.memory === 'string' && MEMORY_ID.test(v.memory) ? { memory: v.memory } : {}
  if (v.none === true) return { none: true, at, ...memory }
  if (typeof v.remote !== 'string' || !REMOTE_NAME.test(v.remote) || typeof v.branch !== 'string' || branchProblem(v.branch) !== undefined) return undefined
  const url = typeof v.url === 'string' && urlProblem(v.url) === undefined ? { url: v.url } : {}
  return { remote: v.remote, branch: v.branch, ...url, at, ...memory }
}

const STAGED_STATES = ['pushing', 'pushed', 'in', 'conflict', 'refused'] as const
const DEPLOY_STATES = ['waiting', 'running', 'success', 'failure', 'none', 'unknown'] as const
const words = (v: unknown, most: number, len: number): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, most).map(x => cut(x, len)) : undefined)

/** How each feature of a PRD went up to staging, checked again as read back. */
export async function loadStaged($: any, path: string): Promise<Record<string, Staged>> {
  const v = (await $.store.get(stagedKey(path))) as Record<string, unknown> | undefined
  const out: Record<string, Staged> = {}
  if (typeof v !== 'object' || v === null) return out
  for (const [feature, raw] of Object.entries(v)) {
    const r = raw as Record<string, unknown>
    const state = STAGED_STATES.find(s => s === r?.state)
    if (typeof r !== 'object' || r === null || state === undefined || typeof r.sha !== 'string' || !SHA.test(r.sha) || typeof r.remote !== 'string' || typeof r.branch !== 'string') continue
    const d = r.deploy as Record<string, unknown> | undefined
    const ds = DEPLOY_STATES.find(s => s === d?.state)
    const deploy: Deploy | undefined =
      d === undefined || ds === undefined
        ? undefined
        : {
            state: ds,
            checked: typeof d.checked === 'number' ? d.checked : 0,
            since: typeof d.since === 'number' ? d.since : 0,
            ...(words(d.names, 5, 60) === undefined ? {} : { names: words(d.names, 5, 60) }),
            ...(typeof d.url === 'string' && RUN_URL.test(d.url) ? { url: d.url } : {}),
            ...(typeof d.why === 'string' ? { why: cut(d.why, 300) } : {}),
          }
    out[feature] = {
      sha: r.sha,
      at: typeof r.at === 'number' ? r.at : 0,
      state,
      remote: r.remote,
      branch: r.branch,
      ...(typeof r.merge === 'string' && SHA.test(r.merge) ? { merge: r.merge } : {}),
      ...(words(r.files, 20, 200) === undefined ? {} : { files: words(r.files, 20, 200) }),
      ...(typeof r.why === 'string' ? { why: cut(r.why, 400) } : {}),
      ...(words(r.cmds, 3, 600) === undefined ? {} : { cmds: words(r.cmds, 3, 600) }),
      ...(words(r.base, 20, 40) === undefined ? {} : { base: words(r.base, 20, 40) }),
      ...(words(r.baseHad, 20, 40) === undefined ? {} : { baseHad: words(r.baseHad, 20, 40) }),
      ...(r.behind === true ? { behind: true as const } : {}),
      // None failed yet is kept too (a first try crew could not read staging for): it counts none.
      ...(typeof r.tries === 'number' && Number.isInteger(r.tries) && r.tries >= 0 ? { tries: Math.min(r.tries, 99) } : {}),
      ...(typeof r.removed === 'number' && Number.isInteger(r.removed) && r.removed > 0 ? { removed: Math.min(r.removed, 99) } : {}),
      ...(r.lost === true && (state === 'conflict' || state === 'pushing') ? { lost: true as const } : {}),
      ...(deploy === undefined ? {} : { deploy }),
    }
  }
  return out
}

/**
 * Whether a feature's record is still the one a pass read: no other pass (one
 * a reload cut short, or a second session's) wrote it meanwhile. A deploy look
 * may have, and that does not count.
 */
const sameRecord = (a: Staged | undefined, b: Staged | undefined): boolean =>
  a === undefined || b === undefined ? a === b : a.state === b.state && a.sha === b.sha && a.at === b.at && a.merge === b.merge && a.remote === b.remote && a.branch === b.branch

/** One change to the records of a PRD, in turn with any other: the pass and the deploy watch both write them. */
function editStaged($: any, path: string, edit: (all: Record<string, Staged>) => Record<string, Staged> | undefined): Promise<boolean> {
  return serial(`staged:${path}`, async () => {
    const next = edit(await loadStaged($, path))
    if (next === undefined) return false
    await $.store.set(stagedKey(path), next)
    return true
  })
}

/**
 * crew's look in the repo for how it goes up to staging: once a load, again on
 * the person's ［找找看］. `shown`, a card was drawn while it was under way: it
 * is drawn again once the look is over, whatever it found. `failed`, the look
 * went wrong: not tried again on each drawing, only on ［找找看］.
 */
const look: { root?: string; found?: Found; running?: Promise<Found | undefined>; token?: object; shown?: boolean; failed?: boolean } = {}

const CANDIDATE_PATHS = ['.github/workflows', '.gitlab-ci.yml', '.gitlab-ci.yaml', 'bitbucket-pipelines.yml', '.circleci/config.yml', 'README.md', 'README', 'README.rst', 'README.txt', 'readme.md', 'docs/README.md', 'DEPLOY.md', 'DEPLOYMENT.md', 'docs/deploy.md', 'docs/deployment.md']
const CANDIDATE = /^(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|bitbucket-pipelines\.ya?ml|\.circleci\/config\.ya?ml|README(\.[A-Za-z]{1,8})?|readme\.md|docs\/README\.md|DEPLOY(MENT)?\.md|docs\/deploy(ment)?\.md)$/
const CI_FILE = /^(\.github\/workflows\/|\.gitlab-ci\.|bitbucket-pipelines\.|\.circleci\/)/

/** The remote the person's checkout tracks, else origin, if the repo has it; none when it has no such remote. */
export async function remoteOf($: any): Promise<string | undefined> {
  const ref = (await git($, ['symbolic-ref', '--quiet', 'HEAD'])).stdout.trim()
  let remote = 'origin'
  if (/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/.test(ref)) {
    const up = await git($, ['for-each-ref', '--format=%(upstream:remotename)', ref])
    const name = up.exitCode === 0 ? up.stdout.trim() : ''
    if (REMOTE_NAME.test(name)) remote = name
  }
  const url = await git($, ['config', '--get', `remote.${remote}.url`])
  return url.exitCode === 0 && url.stdout.trim() !== '' ? remote : undefined
}

/** What the repo says of staging: the remote's staging branch, CI that runs on it, and a staging address. Reads what is committed, nothing over the network. */
async function discover($: any): Promise<Found> {
  const remote = await remoteOf($)
  if (remote === undefined) return { where: [] }
  const found: Found = { remote, where: [] }
  for (const name of STAGING_NAMES) {
    if ((await git($, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${name}^{commit}`])).exitCode !== 0) continue
    found.branch = name
    found.where.push(`${remote}/${name}`)
    break
  }
  const listed = await git($, ['ls-files', '-z', '--', ...CANDIDATE_PATHS])
  const paths = listed.exitCode === 0 && listed.isStdoutTruncated !== true ? [...new Set(listed.stdout.split('\0').filter(p => CANDIDATE.test(p)))].slice(0, 40) : []
  let read = 0
  for (const p of paths) {
    if (read > 200_000) break
    const shown = await git($, ['show', `HEAD:${p}`])
    if (shown.exitCode !== 0 || shown.isStdoutTruncated === true) continue
    read += shown.stdout.length
    if (CI_FILE.test(p) && found.deploy === undefined) {
      const hit = (found.branch === undefined ? [...STAGING_NAMES] : [found.branch]).find(n => ciMentions(shown.stdout, n))
      if (hit !== undefined) {
        found.deploy = p.startsWith('.github/') ? 'actions' : 'ci'
        if (found.branch === undefined) {
          found.branch = hit
          found.ci = true
        }
        found.where.push(p)
      }
    }
    if (found.url === undefined) {
      const url = stagingUrlsIn(shown.stdout)[0]
      if (url !== undefined) {
        found.url = url
        if (!found.where.includes(p)) found.where.push(p)
      }
    }
  }
  return found
}

/**
 * crew's look for how the project goes up to staging, once a load (`again`,
 * the person's ［找找看］ looks again): what it finds shows on the cards and
 * in the settings tab, which are drawn again once it has.
 */
export function lookSoon($: any, again = false): Promise<Found | undefined> {
  if (!again && look.root === files.root && (look.running !== undefined || look.found !== undefined || look.failed === true)) return look.running ?? Promise.resolve(look.found)
  look.root = files.root
  look.failed = false
  // This look's own: a look begun after it (［找找看］) is the one kept.
  const token = {}
  look.token = token
  const run: Promise<Found | undefined> = (async () => {
    try {
      const found = await discover($)
      if (look.token === token) look.found = found
      return found
    } catch (err) {
      syslog($, `crew: the look for how the project goes up to staging failed: ${redact(String(err))}`)
      if (look.token === token) {
        look.found = undefined
        look.failed = true
      }
      return undefined
    } finally {
      if (look.token === token) look.running = undefined
    }
  })()
  look.running = run
  void run.then(async found => {
    if (look.token !== token) return
    const shown = look.shown === true
    look.shown = false
    // Drawn again when a card or the person waits on it, or it found something; a look that found nothing changes nothing drawn.
    if (!again && !shown && (found === undefined || (found.branch === undefined && found.url === undefined))) return
    try {
      await update($, live, l => ({ ...l }))
      await progressMoved($)
    } catch (err) {
      syslog($, `crew: showing what the look for staging found failed: ${redact(String(err))}`)
    }
  })
  return run
}

/** What the settings tab shows of staging: the person's word, and what crew found while it is not said. */
export async function stagingView($: any): Promise<{ staging?: StagingView }> {
  const set = await loadStaging($)
  const mine = look.root === files.root
  const found = mine ? look.found : undefined
  const looking = mine && look.running !== undefined
  const failed = mine && !looking && look.failed === true
  // Where a branch typed in the tab is pushed: the remote said, else the one crew found (no git run while drawing).
  const remote = set !== undefined && !('none' in set) ? set.remote : found?.remote
  return {
    staging: {
      ...(set === undefined ? {} : { set: 'none' in set ? { none: true } : { remote: set.remote, branch: set.branch, ...(set.url === undefined ? {} : { url: set.url }) } }),
      ...(found === undefined ? {} : { found }),
      ...(remote === undefined ? {} : { remote }),
      ...(looking ? { looking: true } : {}),
      ...(found !== undefined || failed ? { looked: true } : {}),
      ...(failed ? { failed: true } : {}),
    },
  }
}

/** The version of a feature crew puts on staging: the commit QA checked, else its branch's tip; none unless it is on a branch of its own. */
async function versionOf($: any, branch: BranchCard | undefined, qaSha: string | undefined): Promise<string | undefined> {
  if (branch === undefined || !branch.own) return undefined
  const sha = qaSha ?? (await branchTip($, branch.name))
  return sha !== undefined && SHA.test(sha) ? sha : undefined
}

/** The record of a feature as it stands for this version and staging branch; none when it is another's, or none yet. */
const recordFor = (rec: Staged | undefined, set: { remote: string; branch: string }, sha: string): Staged | undefined =>
  rec !== undefined && rec.remote === set.remote && rec.branch === set.branch && rec.sha === sha ? rec : undefined

const deployOf = (d: Deploy | undefined): PageStage['deploy'] | undefined =>
  d === undefined ? undefined : { state: d.state, ...(d.names === undefined ? {} : { names: d.names }), ...(d.url === undefined ? {} : { url: d.url }), ...(d.why === undefined ? {} : { why: d.why }) }

/** Why a feature on the PRD's one branch (with the others, the way before a branch per feature) is accepted on this machine. */
const ONE_BRANCH = '它和其他功能一起在 PRD 的分支上，推上 staging 會連其他功能一起帶上去：在這台電腦開 app 驗收'

/** What a card says of a version staging no longer holds, after crew put it there or found it there. */
const GONE = '這台電腦上次抓到的 staging 上沒有這個版本（staging 可能被重建或改寫過）'

/** Why crew no longer puts back a version staging lost this many times: whoever takes it off may mean it. */
const goneStop = (n: number): string => `staging 上的這個版本已經被拿掉 ${n} 次（staging 被重建或改寫），crew 不再自己推回去：要再推上去請按［重試推上 staging］`

/**
 * A feature's card's branch (cardBranchOf) and where it is accepted: on
 * staging as crew put it there, or on this machine and why. While the person
 * has not said how the project goes up to staging, crew looks in the repo and
 * the card of a feature crew could put there asks them; the card never waits
 * on the look, and is drawn again once it is over.
 */
export async function stageCardOf($: any, path: string, work: Work | undefined, feature: string, qaSha: string | undefined, stand: string): Promise<{ branch?: BranchCard; stage?: PageStage }> {
  const b = await cardBranchOf($, work, feature, qaSha)
  // Passed, or being fixed on the person's word: no acceptance waits on it now, and crew puts nothing on staging for it.
  // Any other stand goes up: 'proving' (the person may look while its evidence is gathered) and 'auto' (crew passed it,
  // and the person may still press ［我要自己驗］ and accept it there).
  if (stand === 'passed' || stand === 'fixing') return b
  try {
    // Only production has it (the PM's word): it goes live first and is accepted there (ship.ts), so nothing of it goes to staging.
    const prod = await prodFirst($, path, (await loadBoard($)) ?? undefined, feature)
    if (prod !== undefined) return { ...b, stage: { env: 'prod', why: prod } }
    const set = await loadStaging($)
    if (set !== undefined && 'none' in set) return { ...b, stage: { env: 'local', why: NONE_SAID } }
    const at = set === undefined ? {} : { remote: set.remote, branch: set.branch, ...(set.url === undefined ? {} : { url: set.url }) }
    // With the others on the PRD's one branch: nothing is pushed for it, so nothing is asked on its card either.
    if (b.branch === undefined || !b.branch.own) return { ...b, stage: { env: 'local', ...at, why: ONE_BRANCH } }
    if (set === undefined) {
      void lookSoon($)
      const mine = look.root === files.root
      const looking = mine && look.running !== undefined
      if (looking) look.shown = true
      return {
        ...b,
        stage: {
          env: 'ask',
          why: '還沒確認這個專案上 staging 的做法：確認之前在這台電腦開 app 驗收',
          ...(mine && look.found !== undefined ? { found: look.found } : {}),
          ...(looking ? { looking: true as const } : {}),
          ...(mine && !looking && look.failed === true ? { failed: true as const } : {}),
        },
      }
    }
    const sha = await versionOf($, b.branch, qaSha)
    if (sha === undefined) return { ...b, stage: { env: 'local', ...at, why: '找不到要推上 staging 的版本（QA 看過的 commit，或它分支最新的 commit）：在這台電腦開 app 驗收' } }
    // The version crew puts up: the commit QA checked, or its branch's newest when QA kept none (a check that read the code only).
    const qa = qaSha !== undefined
    const version = qa ? ' QA 看過的版本' : '它分支最新的版本（QA 沒有記下看的是哪個 commit）'
    const rec = recordFor((await loadStaged($, path))[feature], set, sha)
    const now: number = await $.clock.now()
    const paused = (await read($, live)).paused !== undefined
    // A push under way, here or in another session; one older than a push can take was cut short (a reload), and the next pass does it again.
    const stale = rec?.state === 'pushing' && now - rec.at >= PUSH_MS
    const up = rec?.state === 'pushed' || rec?.state === 'in'
    const lastRead = await lastReadOf($, set)
    // The remote said it has no such branch when crew read it last (deleted or renamed): there is nothing to accept on there.
    if (up && lastRead?.missing === true)
      return { ...b, stage: { env: 'local', ...at, why: `遠端 ${set.remote} 上已經沒有 ${set.branch} 這條分支了（被刪掉或改名）：在這台電腦開 app 驗收；staging 換了分支的話，到「設定」改` } }
    // Up there once, and staging as fetched last (crew's read, or the person's own fetch) holds it no more, by its commit nor by its
    // content (rebuilt or rewritten since): crew reads staging again to be sure, then puts it back, up to MAX_TRIES losses.
    const seen = up ? await tipOf($, `refs/remotes/${set.remote}/${set.branch}`) : undefined
    const gone = rec !== undefined && seen !== undefined && (await holds($, sha, seen)) === 'no'
    // Asked once for this record and staging as fetched: the pass that finds it there after all draws the card anew, and is not asked again by that drawing.
    if (gone && !paused) askPass($, path, feature, `${rec?.at ?? 0}|${seen ?? ''}`)
    // What crew does once its own read confirms the loss: puts the version back, or past MAX_TRIES losses stops (the pass then writes so,
    // and the card says it). Until then the card says crew confirms first: staging as fetched may be the person's own fetch, or stale.
    const lost = (rec?.removed ?? 0) + 1
    const sure = lost >= MAX_TRIES ? `這是第 ${lost} 次，確認了 crew 就不再自己推回去` : `確認了就把${version}重新推上 ${set.remote}/${set.branch}`
    // crew's reads of staging fail now (network, a login): it confirms once it can read staging again.
    const unread = lastRead !== undefined && lastRead.fails > 0
    if (rec === undefined || stale || gone) {
      // Not up yet, or no more: crew's pass puts it there, once crew goes on.
      if (paused)
        return { ...b, stage: { env: 'staging', ...at, state: 'waiting', paused: true, why: gone ? `${GONE}：crew 暫停中，按［接續］之後先確認；${sure}` : `crew 暫停中：按［接續］之後，crew 才會把${version}推上 ${set.remote}/${set.branch}` } }
      if (!gone) stageSoon($, { force: true })
      return {
        ...b,
        stage: {
          env: 'staging',
          ...at,
          state: 'waiting',
          why: !gone
            ? `這個專案有 staging（${set.remote}/${set.branch}）：crew 正在把${version}推上去`
            : unread
              ? `${GONE}：crew 現在讀不到 ${set.remote}/${set.branch}（網路或權限），讀得到之後先確認；${sure}`
              : `${GONE}：crew 正在確認；${sure}`,
        },
      }
    }
    if (rec.state === 'pushing') return { ...b, stage: { env: 'staging', ...at, state: 'pushing', why: `crew 正在把${version}併進 ${set.remote}/${set.branch} 並推上去` } }
    if (rec.state === 'conflict' || rec.state === 'refused')
      return {
        ...b,
        stage: {
          env: 'local',
          ...at,
          state: rec.state,
          why: rec.why ?? '推不上 staging',
          ...(rec.files === undefined ? {} : { files: rec.files }),
          ...(rec.cmds === undefined ? {} : { cmds: rec.cmds }),
          // Stopped putting back a version staging kept losing: its why says so, not that pushes failed.
          ...((rec.tries ?? 1) >= MAX_TRIES && (rec.removed ?? 0) < MAX_TRIES ? { gaveUp: rec.tries ?? MAX_TRIES } : {}),
        },
      }
    return {
      ...b,
      stage: {
        env: 'staging',
        ...at,
        state: rec.state,
        why:
          rec.state === 'in'
            ? `staging（${set.remote}/${set.branch}）上已經有${qa ? ' QA 看過的這個版本' : version}`
            : rec.removed !== undefined
              ? `staging 被重建或改寫過，這個版本一度不在上面：crew 把${version}重新併進 ${set.remote}/${set.branch} 推上去了`
              : qa
                ? `QA 看過，crew 把它併進 ${set.remote}/${set.branch} 推上去了`
                : `crew 把它分支最新的版本併進 ${set.remote}/${set.branch} 推上去了（QA 沒有記下看的是哪個 commit）`,
        ...(rec.merge === undefined ? {} : { merge: rec.merge.slice(0, 7) }),
        ...(deployOf(rec.deploy) === undefined ? {} : { deploy: deployOf(rec.deploy) }),
        ...(rec.base === undefined || rec.base.length === 0 ? {} : { base: rec.base }),
        ...(rec.baseHad === undefined || rec.baseHad.length === 0 ? {} : { baseHad: rec.baseHad }),
        ...(rec.behind === true ? { behind: true as const } : {}),
      },
    }
  } catch (err) {
    syslog($, `crew: ${feature}'s staging on its card: ${redact(String(err))}`)
    return b
  }
}

/** crew's pass over the features to put on staging: one at a time, again after one under way if asked meanwhile. */
const pass: { running: boolean; again: { tick: boolean; force: boolean; retry: Set<string> } | undefined } = { running: false, again: undefined }

/** What the last pass saw: a pass with nothing new to see does nothing. */
const last: { sig?: string } = {}

/**
 * Puts on staging each feature handed to the person that QA checked on a
 * branch of its own and is not there yet, if the person said how. `tick`, the
 * heartbeat's: a clash or a refused push is tried again after ten minutes, and
 * the deploys are watched again; `force`, a card waits on it; `retry`, the
 * person's ［重試］ on that feature.
 */
export function stageSoon($: any, o: { tick?: boolean; force?: boolean; retry?: string } = {}): void {
  const want = { tick: o.tick === true, force: o.force === true, retry: new Set(o.retry === undefined ? [] : [o.retry]) }
  if (pass.running) {
    const was = pass.again
    pass.again = { tick: want.tick || was?.tick === true, force: want.force || was?.force === true, retry: new Set([...(was?.retry ?? []), ...want.retry]) }
    return
  }
  pass.running = true
  void (async () => {
    let next: typeof want | undefined = want
    try {
      while (next !== undefined) {
        pass.again = undefined
        // One pass that fails (a fetch that timed out) leaves those asked meanwhile to the next, the person's ［重試］ among them.
        try {
          await stagePass($, next)
        } catch (err) {
          syslog($, `crew: putting features on staging failed: ${redact(String(err))}`)
        }
        next = pass.again
      }
    } finally {
      pass.running = false
    }
  })()
}

/**
 * The heartbeat's turn: what failed is tried again, and the deploys crew still
 * watches are looked at again (a reload drops the timers), paused or not: a
 * look at a deploy changes nothing anywhere.
 */
export function stageTick($: any): void {
  stageSoon($, { tick: true })
  void watchTick($).catch((err: unknown) => syslog($, `crew: watching the deploys on staging failed: ${redact(String(err))}`))
}

/**
 * A page of crew's came into sight where none was (`was`, whether one was
 * before): opened, or its tab shown again. crew's own read of staging, due as
 * lookDue says, is made now rather than at the heartbeat's next turn, so its
 * cards do not show staging as it was when a page was last seen. Once a
 * SEEN_MS at most: a tab shown and hidden over and over makes no pass each time.
 */
export function stageSeen($: any, was: boolean): void {
  if (was || !pageSeen()) return
  void Promise.resolve($.clock.now())
    .then((now: number) => {
      // A clock set back since asks anew.
      if (now >= seen.at && now - seen.at < SEEN_MS) return
      seen.at = now
      stageSoon($, { tick: true })
    })
    .catch((err: unknown) => syslog($, `crew: reading staging as a page of crew's came into sight failed: ${redact(String(err))}`))
}

/** When a page coming into sight last asked for crew's read of staging; such asks go SEEN_MS apart at least. */
const seen = { at: -Infinity }
const SEEN_MS = 60_000

/** How long a clash or a refused push waits before the heartbeat tries it again. */
export const RETRY_MS = 10 * 60_000

/**
 * How long a push under way may take (a fetch, the merge, a push, and once
 * more if staging moved meanwhile): one older was cut short (a reload, a
 * session gone), and a pass does it again. A younger one is left to the pass
 * doing it, here or in a second session.
 */
const PUSH_MS = 10 * 60_000

/**
 * How often crew reads staging of its own (the heartbeat's turn, while a page
 * of crew's is shown): whether staging still holds what crew put there, and
 * whether it lacks the mainline. After a read that failed, twice as far apart
 * each time up to LOOK_MAX: a login gone stale is not asked for every few
 * minutes.
 */
export const LOOK_MS = 30 * 60_000
const LOOK_MAX = 60 * 60_000

/** How long a version crew put back has to stay on staging before the times staging lost it are forgotten. */
export const KEPT_MS = 60 * 60_000

/** crew's last read of a staging branch: when, how many in a row failed, and whether the remote said it has no such branch. */
type LastRead = { at: number; fails: number; missing?: true }

/**
 * crew's last read of each staging branch, kept in the store as well: a
 * reload of crew starts this module anew, and its cards still say what that
 * read found (a branch the remote lacks), its own reads still wait.
 */
const reads = new Map<string, LastRead>()
const readKey = (set: { remote: string; branch: string }): string => `${files.root}|${set.remote}|${set.branch}`
const readsKey = (): string => `stagingRead:${files.root}`

/**
 * crew's last read of a staging branch: the newer of this load's and the one
 * the store kept (an earlier load's, or another session's on this repo, whose
 * reads crew's own wait on as well).
 */
async function lastReadOf($: any, set: { remote: string; branch: string }): Promise<LastRead | undefined> {
  const key = readKey(set)
  const all = (await $.store.get(readsKey())) as Record<string, unknown> | undefined
  const r = typeof all === 'object' && all !== null ? (all[`${set.remote}|${set.branch}`] as Record<string, unknown> | undefined) : undefined
  const kept: LastRead | undefined =
    typeof r !== 'object' || r === null || typeof r.at !== 'number' || !Number.isFinite(r.at) || typeof r.fails !== 'number' || !Number.isInteger(r.fails) || r.fails < 0
      ? undefined
      : { at: r.at, fails: Math.min(r.fails, 20), ...(r.missing === true ? { missing: true as const } : {}) }
  const now: number = await $.clock.now()
  // This load's as it is now: a read made meanwhile is in.
  const got = lastOf(reads.get(key), kept, now)
  if (got === undefined) reads.delete(key)
  else reads.set(key, got)
  return got
}

/** How far past now a read may be dated and still count: the clock set back that little (as on waking from sleep) made it no less. */
const SKEW_MS = 5 * 60_000

/**
 * The newer of two reads of a staging branch (this load's, the store's); one
 * dated more than SKEW_MS past now, the clock set back since, counts as none,
 * so crew's reads do not wait on it. One dated less past now counts: crew's
 * next read waits that much longer.
 */
export function lastOf<T extends { at: number }>(mine: T | undefined, kept: T | undefined, now: number): T | undefined {
  const a = mine !== undefined && mine.at <= now + SKEW_MS ? mine : undefined
  const b = kept !== undefined && kept.at <= now + SKEW_MS ? kept : undefined
  return b !== undefined && (a === undefined || b.at > a.at) ? b : a
}

/** Whether crew's reads wait no more: none yet, or LOOK_MS since the last (twice as long after each that failed, up to LOOK_MAX). */
const lookDue = (r: { at: number; fails: number } | undefined, now: number): boolean => r === undefined || now - r.at >= Math.min(LOOK_MS * 2 ** Math.max(r.fails - 1, 0), LOOK_MAX)

/**
 * How crew's git runs that reach the remote run (its reads of staging, its
 * pushes): never a prompt on a terminal nobody reads, a credential helper's
 * window, nor an askpass program's (an IDE's terminal sets its own, which a
 * git before 2.46 still runs past credential.interactive); git's words in
 * English, so a branch the remote lacks and a push staging moved on from are told.
 */
export const REMOTE_ENV = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', LC_ALL: 'C' }

/** A git before 2.29, which knows no --no-write-fetch-head: crew's reads there write FETCH_HEAD, as the person's own fetch does. */
const old = { git: false }

/**
 * crew's read of the staging branch from the remote (readArgv): 'missing',
 * the remote has no such branch (deleted or renamed); 'failed', it could not
 * be read (network, a login). Kept for the cards, and for how long crew waits
 * before a read of its own.
 */
async function readStaging($: any, set: { remote: string; branch: string }): Promise<'ok' | 'missing' | 'failed'> {
  const own = await ownSsh($)
  const run = (head: boolean): Promise<{ exitCode: number; stderr: string }> =>
    $.process.run(readArgv(files.root, set.remote, set.branch, own, head), { ...atRoot(), timeoutMs: 60_000, env: REMOTE_ENV }).then(
      (x: { exitCode: number; stderr: string }) => x,
      (err: unknown) => ({ exitCode: -1, stderr: String(err) }),
    )
  let r = await run(old.git)
  if (r.exitCode !== 0 && !old.git && /no-write-fetch-head/.test(r.stderr)) {
    old.git = true
    r = await run(true)
  }
  const got = r.exitCode === 0 ? 'ok' : /couldn't find remote ref/i.test(r.stderr) ? 'missing' : 'failed'
  const was = await lastReadOf($, set)
  const now: number = await $.clock.now()
  const next: LastRead = got === 'ok' ? { at: now, fails: 0 } : { at: now, fails: Math.min((was?.fails ?? 0) + 1, 20), ...(got === 'missing' ? { missing: true as const } : {}) }
  reads.set(readKey(set), next)
  // Kept for the next load (one not kept reads again sooner, no more).
  await serial(readsKey(), async () => {
    const all = (await $.store.get(readsKey())) as Record<string, unknown> | undefined
    await $.store.set(readsKey(), { ...(typeof all === 'object' && all !== null ? all : {}), [`${set.remote}|${set.branch}`]: next })
  }).catch((err: unknown) => syslog($, `crew: keeping crew's read of staging failed: ${redact(String(err))}`))
  return got
}

/**
 * Whether staging's tip holds a version: its commit, else all of its changes
 * by content (staging rebuilt or rebased with it merged anew, squashed or
 * picked in), as crew's merge finds a version there already (stageOne);
 * 'unknown' when git cannot say. Kept by repo, version and tip: commits do not
 * change, nor does the answer, so a card drawn again asks git no more.
 */
async function holds($: any, sha: string, tip: string): Promise<'yes' | 'no' | 'unknown'> {
  const key = `${files.root}|${sha}|${tip}`
  const had = holding.get(key)
  if (had !== undefined) return had
  const got = await holdsNow($, sha, tip)
  if (got === 'unknown') return got
  // The oldest goes once there are HOLDING: those of staging's earlier tips are asked no more.
  if (holding.size >= HOLDING) holding.delete(holding.keys().next().value ?? '')
  holding.set(key, got)
  return got
}

const holding = new Map<string, 'yes' | 'no'>()
const HOLDING = 200

async function holdsNow($: any, sha: string, tip: string): Promise<'yes' | 'no' | 'unknown'> {
  const by = (await git($, ['merge-base', '--is-ancestor', sha, tip])).exitCode
  if (by === 0) return 'yes'
  if (by !== 1) return 'unknown'
  const merged = await git($, ['merge-tree', '--write-tree', '--name-only', '--no-messages', tip, sha])
  if (merged.exitCode === 1) return 'no'
  const tree = merged.stdout.split('\n')[0]?.trim() ?? ''
  if (merged.exitCode !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return 'unknown'
  const at = await git($, ['rev-parse', '--verify', '--quiet', `${tip}^{tree}`])
  if (at.exitCode !== 0) return 'unknown'
  return at.stdout.trim() === tree ? 'yes' : 'no'
}

/** The cards that asked a pass to read staging again for a version it seemed to lose: by the record and staging as fetched then. */
const asked = new Map<string, string>()

/** A card's ask of a pass for a version staging seems to have lost: once for the same record and staging as fetched, so the drawing a pass causes asks it no more. */
function askPass($: any, path: string, feature: string, mark: string): void {
  const key = `${files.root}|${path}|${feature}`
  if (asked.get(key) === mark) return
  asked.set(key, mark)
  stageSoon($, { force: true })
}

/** A feature a pass puts on staging: `before`, its record as the pass read it; `auto`, crew's own (not the person's ［重試］); `removed`, staging lost it this many times. */
type Todo = { feature: string; sha: string; from: string; before?: Staged; auto: boolean; removed?: number }

/** Whether the person's word still sends crew's pushes to the staging branch a pass began with: one they took back or changed stops it. */
async function stillSet($: any, set: { remote: string; branch: string }): Promise<boolean> {
  const now = await loadStaging($)
  return now !== undefined && !('none' in now) && now.remote === set.remote && now.branch === set.branch
}

async function stagePass($: any, o: { tick: boolean; force: boolean; retry: Set<string> }): Promise<void> {
  const set = await loadStaging($)
  if (set === undefined || 'none' in set) return
  const l = await read($, live)
  // Paused, crew pushes nothing (its deploys are still watched: watchTick).
  if (l.prdPath === null || l.paused !== undefined) return
  const sig = JSON.stringify([files.root, l.prdPath, set.remote, set.branch, Object.entries(l.flow.accepts ?? {}).map(([id, a]) => [id, a.state, a.round, a.seq])])
  if (!o.tick && !o.force && o.retry.size === 0 && sig === last.sig) return
  last.sig = sig
  const board = await loadBoard($)
  if (board === null) return
  const path = relativeOf(l.prdPath)
  const flow = normalizeFlow(l.flow)
  const accepts = acceptsOf(flow, board)
  const work = await loadWork($, path)
  const staged = await loadStaged($, path)
  const now: number = await $.clock.now()
  const key = readKey(set)
  const before = await lastReadOf($, set)
  // crew's own reads (the heartbeat's) wait as lookDue says; a read that went through lets the next go at once.
  const waited = lookDue(before, now)
  const free = before === undefined || before.fails === 0 || waited
  // Someone looks: a page of crew's is shown, here or on the tailnet (not a tab in the background: an ssh agent may ask the person at each read).
  const watched = pageSeen()
  const todo: Todo[] = []
  // Those up there already: staging may have lost them since (rebuilt or rewritten), and whether it lacks the mainline may have changed.
  const up: { feature: string; sha: string; from: string; before: Staged }[] = []
  for (const [id, a] of Object.entries(accepts)) {
    const stand = acceptStand(flow, board, id, a)
    // As on its card (stageCardOf): 'proving' and 'auto' go up too; one only production has goes live first instead (ship.ts).
    if (stand === 'fixing' || stand === 'passed') continue
    if ((await prodFirst($, path, board, id)) !== undefined) continue
    const qa = await acceptShaOf($, id)
    const { branch } = await cardBranchOf($, work, id, qa)
    const sha = await versionOf($, branch, qa)
    if (sha === undefined || branch === undefined) continue
    const rec = recordFor(staged[id], set, sha)
    if (rec !== undefined && !o.retry.has(id)) {
      if (rec.state === 'pushed' || rec.state === 'in') {
        up.push({ feature: id, sha, from: branch.name, before: rec })
        continue
      }
      // A push under way in another pass (a second session's, or one a reload has not ended): left to it while a push can take that long.
      if (rec.state === 'pushing' && now - rec.at < PUSH_MS) continue
      // A clash or a refused push is tried again by itself after ten minutes while a page of crew's is shown, MAX_TRIES failed pushes at most;
      // while crew cannot read staging, as far apart as its reads.
      const due = (rec.state === 'conflict' || rec.state === 'refused') && o.tick && watched && free && now - rec.at >= RETRY_MS && (rec.tries ?? 1) < MAX_TRIES
      if (rec.state !== 'pushing' && !due) continue
    }
    todo.push({ feature: id, sha, from: branch.name, ...(staged[id] === undefined ? {} : { before: staged[id] }), auto: !o.retry.has(id) })
  }
  if (todo.length === 0 && up.length === 0) return
  const track = `refs/remotes/${set.remote}/${set.branch}`
  const was = await tipOf($, track)
  // Staging as fetched last (crew's read, or the person's own fetch) lacks a version crew put or found there: crew reads it to be sure.
  let lacks = false
  if (todo.length === 0 && was !== undefined)
    for (const u of up)
      if ((await holds($, u.sha, was)) === 'no') {
        lacks = true
        break
      }
  // crew reads staging from the remote (writing nothing there) when it has a feature to push; when staging seems to have lost one; and on
  // the heartbeat's turn every LOOK_MS while a page of crew's is shown, unless the person set their own ssh (it may ask them each time).
  const readNow = todo.length > 0 || (lacks && free) || (o.tick && watched && waited && !(await ownSsh($)))
  if (!readNow) return
  const got = await readStaging($, set)
  let tip = got === 'ok' ? await tipOf($, track) : undefined
  // What the cards of those up there say changed with this read (staging moved, its branch went or came back, reads began or stopped failing): drawn anew.
  const said = (r: { fails: number; missing?: true } | undefined): string => `${r?.missing === true}|${(r?.fails ?? 0) > 0}`
  let moved = up.length > 0 && (said(before) !== said(reads.get(key)) || (tip !== undefined && tip !== was))
  if (tip !== undefined)
    for (const u of up) {
      const there = await holds($, u.sha, tip)
      if (there === 'unknown') continue
      // Lost (staging rebuilt or rewritten without it): crew puts it back, as the person's word says, up to MAX_TRIES losses.
      if (there === 'no') {
        todo.push({ feature: u.feature, sha: u.sha, from: u.from, before: u.before, auto: true, removed: (u.before.removed ?? 0) + 1 })
        continue
      }
      // Still there. Whether staging lacks the mainline is said anew; a version put back that stayed KEPT_MS has the times staging lost it
      // forgotten; and one crew pushed whose merge staging lost while it holds the version all the same (rebuilt with it merged anew,
      // squashed or picked) is said to be there, its deploy no more crew's to watch.
      const behind = (await behindOf($, set.remote, tip)).behind === true
      const forget = u.before.removed !== undefined && now - u.before.at >= KEPT_MS
      const rebuilt = u.before.state === 'pushed' && u.before.merge !== undefined && (await git($, ['merge-base', '--is-ancestor', u.before.merge, tip])).exitCode === 1
      if (behind === (u.before.behind === true) && !forget && !rebuilt) continue
      const wrote = await editStaged($, path, all => {
        const cur = all[u.feature]
        if (cur === undefined || !sameRecord(cur, u.before)) return undefined
        const { behind: _b, removed, ...rest } = cur
        const kept: Staged = rebuilt ? { sha: cur.sha, at: cur.at, state: 'in', remote: cur.remote, branch: cur.branch } : rest
        return { ...all, [u.feature]: { ...kept, ...(behind ? { behind: true as const } : {}), ...(forget || removed === undefined ? {} : { removed }) } }
      })
      if (wrote) moved = true
    }
  for (const t of todo) {
    // The person took back or changed where crew pushes since the pass began: nothing more goes there.
    if (!(await stillSet($, set))) break
    // crew's own tries of this version count on (a push cut short counts as those before it); the person's ［重試］ starts anew.
    const same = t.auto && t.before !== undefined && recordFor(t.before, set, t.sha) !== undefined
    const again = same && (t.before?.state === 'conflict' || t.before?.state === 'refused' || (t.before?.state === 'pushing' && t.before.tries !== undefined))
    const failedSoFar = again ? (t.before?.tries ?? 1) : 0
    // A staging crew could not read says nothing of a push: that try does not count, the first one either.
    const tries = failedSoFar + (tip === undefined ? 0 : 1)
    const removed = t.removed ?? (same ? t.before?.removed : undefined)
    // Putting back a version staging lost, or a try again of one whose putting back clashed or a reload cut short (crew's own, or the person's
    // ［重試］): its clash is said as such.
    const back = t.removed !== undefined || ((t.before?.state === 'conflict' || t.before?.state === 'pushing') && t.before.lost === true && recordFor(t.before, set, t.sha) !== undefined)
    // Lost MAX_TRIES times: whoever takes it off may mean it. crew stops putting it back; the person's ［重試］ still does.
    if (t.removed !== undefined && t.removed >= MAX_TRIES) {
      const stop: Staged = { sha: t.sha, at: now, state: 'refused', remote: set.remote, branch: set.branch, why: goneStop(t.removed), tries: MAX_TRIES, removed: t.removed }
      if (await editStaged($, path, all => (sameRecord(all[t.feature], t.before) ? { ...all, [t.feature]: stop } : undefined))) moved = true
      continue
    }
    const pushing: Staged = { sha: t.sha, at: now, state: 'pushing', remote: set.remote, branch: set.branch, ...(again ? { tries: failedSoFar } : {}), ...(removed === undefined ? {} : { removed }), ...(back ? { lost: true as const } : {}) }
    try {
      // Written meanwhile by another pass (a second session's, or one a reload cut short that went on): left to it.
      if (!(await editStaged($, path, all => (sameRecord(all[t.feature], t.before) ? { ...all, [t.feature]: pushing } : undefined)))) continue
      const r = await stageOne($, path, set, { ...t, last: tries >= MAX_TRIES, back }, tip, board)
      if ('stopped' in r) {
        // Taken back right before the push: the feature's record is as it was before the pass, unless another pass wrote it since.
        await editStaged($, path, all => {
          if (!sameRecord(all[t.feature], pushing)) return undefined
          const { [t.feature]: _, ...rest } = all
          return t.before === undefined ? rest : { ...rest, [t.feature]: t.before }
        })
        moved = true
        break
      }
      if (r.tip !== undefined) tip = r.tip
      // What said it went up already is kept as it is (stillUp, mineUp); a record this pass made counts the tries and staging's losses on.
      const kept = r.record.state === 'pushed' && r.tip === undefined
      const failed = r.record.state === 'conflict' || r.record.state === 'refused'
      // Nothing went out, staging holding the version already (by its commit or its content): a put back that found it there counts no loss.
      const held = r.tip === undefined && (r.record.state === 'pushed' || r.record.state === 'in')
      // A put back that clashed counts no loss either: staging may hold the feature rebased or changed since, or other changes touch its lines.
      const clash = back && r.record.state === 'conflict'
      const count = held || clash ? (same ? t.before?.removed : undefined) : removed
      const record: Staged = kept ? r.record : { ...r.record, ...(failed ? { tries } : {}), ...(count === undefined ? {} : { removed: count }), ...(clash ? { lost: true as const } : {}) }
      await editStaged($, path, all => ({ ...all, [t.feature]: record }))
      moved = true
      // A push just made is watched, and one kept from before while its deploy is (its timer may have stopped on the push under way).
      if (record.state === 'pushed' && (r.tip !== undefined || watchable(record, now))) watchSoon($, path, t.feature)
    } catch (err) {
      syslog($, `crew: ${t.feature} could not go up to staging: ${redact(String(err))}`)
      const why = `crew 推的時候出錯：${cut(squeeze(redact(String(err))), 200)}`
      await editStaged($, path, all => ({ ...all, [t.feature]: { sha: t.sha, at: now, state: 'refused', remote: set.remote, branch: set.branch, why, tries, ...(removed === undefined ? {} : { removed }) } })).catch(() => false)
      moved = true
    }
  }
  if (moved) await progressMoved($)
}

/** A ref's commit, in full; none when it is not there. */
export async function tipOf($: any, ref: string): Promise<string | undefined> {
  const r = await git($, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  const sha = r.stdout.trim()
  return r.exitCode === 0 && SHA.test(sha) ? sha : undefined
}

/** The remote's default branch as fetched last, by its ref; none when the remote keeps no HEAD and has no main or master. */
export async function remoteMainOf($: any, remote: string): Promise<string | undefined> {
  const at = `refs/remotes/${remote}/`
  const head = (await git($, ['symbolic-ref', '--quiet', `${at}HEAD`])).stdout.trim()
  if (head.startsWith(at) && BRANCH_NAME.test(head.slice(at.length))) return head
  for (const b of ['main', 'master']) if ((await tipOf($, `${at}${b}`)) !== undefined) return `${at}${b}`
  return undefined
}

/**
 * Whether the person's own ssh is set for git (core.sshCommand, or
 * GIT_SSH_COMMAND or GIT_SSH in the environment): crew then keeps it, as its
 * fetch does (GIT_SSH_COMMAND wins over crew's own anyway), and makes no read
 * of staging on the heartbeat's turn (it may ask the person each time).
 */
export async function ownSsh($: any): Promise<boolean> {
  if ((await git($, ['config', '--get', 'core.sshCommand'])).exitCode === 0) return true
  for (const name of ['GIT_SSH_COMMAND', 'GIT_SSH'])
    if (await $.process.run(['printenv', name], { ...atRoot(), timeoutMs: 5_000 }).then((r: { exitCode: number }) => r.exitCode === 0, () => false)) return true
  return false
}

/**
 * The record that says a feature's version went up already (a pass before
 * this one, here or in another session), while staging's tip still holds its
 * merge: kept as it is in place of 'in', so its deploy and shared tasks stay.
 */
async function stillUp($: any, path: string, t: { feature: string; sha: string; before?: Staged }, set: { remote: string; branch: string }, tip: string): Promise<Staged | undefined> {
  for (const p of [t.before, (await loadStaged($, path))[t.feature]]) {
    if (p?.state !== 'pushed' || p.merge === undefined || recordFor(p, set, t.sha) === undefined) continue
    if ((await git($, ['merge-base', '--is-ancestor', p.merge, tip])).exitCode === 0) return p
  }
  return undefined
}

/**
 * The merge crew made for this version in a push a reload cut short once it
 * had gone out (its record still says pushing): kept by crew's ref of it,
 * holding the version, and on staging's tip. Said as crew's push, its deploy
 * watched from the push on, in place of 'in'. The shared tasks it took along
 * are not named (that push is gone, and with it what it took).
 */
async function mineUp($: any, t: { feature: string; sha: string; before?: Staged }, set: { remote: string; branch: string }, tip: string, behind: { behind?: true }): Promise<Staged | undefined> {
  const was = t.before
  if (was?.state !== 'pushing') return undefined
  const mine = (await git($, ['rev-parse', '--verify', '--quiet', `refs/crew/staging/${t.feature}`])).stdout.trim()
  if (!SHA.test(mine) || (await git($, ['merge-base', '--is-ancestor', t.sha, mine])).exitCode !== 0 || (await git($, ['merge-base', '--is-ancestor', mine, tip])).exitCode !== 0) return undefined
  return {
    sha: t.sha,
    at: was.at,
    state: 'pushed',
    remote: set.remote,
    branch: set.branch,
    merge: mine,
    ...behind,
    ...(was.removed === undefined ? {} : { removed: was.removed }),
    deploy: { state: 'waiting', checked: was.at, since: was.at },
  }
}

/**
 * One feature onto the staging branch whose tip is `tip` (as just fetched):
 * already there, merged and pushed, or why not; a push the branch moved on
 * from meanwhile is tried once more on its new tip. `stopped`, the person took
 * back or changed where crew pushes before the push: nothing went out. `last`,
 * should this push fail, crew tries it no more by itself. `back`, it puts back
 * a version staging lost: a clash says so.
 */
async function stageOne(
  $: any,
  path: string,
  set: { remote: string; branch: string },
  t: { feature: string; sha: string; from: string; before?: Staged; last?: boolean; back?: boolean },
  tip: string | undefined,
  board: Tracker,
  retried = false,
): Promise<{ record: Staged; tip?: string } | { stopped: true }> {
  const now: number = await $.clock.now()
  const was = { sha: t.sha, at: now, remote: set.remote, branch: set.branch }
  const root = shellWord(files.root)
  const byHand = mergeByHand(files.root, set.remote, set.branch, t.sha)
  if (tip === undefined) {
    // The remote said it has no such branch, or could not be read: crew opens no branch there itself, and reads again later.
    const missing = (await lastReadOf($, set))?.missing === true
    const why = missing
      ? `遠端 ${set.remote} 上沒有 ${set.branch} 這條分支（被刪掉或改名了）：crew 不會自己在遠端開分支；staging 換了分支的話，到「設定」改`
      : `抓不到遠端 ${set.remote} 上的 ${set.branch}：連不上遠端（網路或權限）。crew 讀得到之後會再推上去`
    // The person's own line: the remote's branches as they are now (to find staging's new name by), or the read itself (to see git's words).
    const cmd = missing ? `git -C ${root} ls-remote --heads ${set.remote}` : `git -C ${root} fetch ${set.remote} ${set.branch}`
    return { record: { ...was, state: 'refused', why, cmds: [cmd] } }
  }
  const behind = await behindOf($, set.remote, tip)
  const there = async (): Promise<{ record: Staged }> => ({ record: (await stillUp($, path, t, set, tip)) ?? (await mineUp($, t, set, tip, behind)) ?? { ...was, state: 'in', ...behind } })
  if ((await git($, ['merge-base', '--is-ancestor', t.sha, tip])).exitCode === 0) return there()
  // The shared tasks this push takes along: those on the way to the feature's version that staging does not have yet, merged
  // or carried over (a PRD split into a branch per feature); and those of the feature's that staging had already. Those the
  // mainline has (an earlier PRD's, shipped) are not the feature's to name.
  const main = await remoteMainOf($, set.remote)
  const mainSha = main === undefined ? undefined : await tipOf($, main)
  const log = await git($, ['log', '--format=%H%x09%s', '-n', '2000', t.sha, '--not', tip, ...(mainSha === undefined ? [] : [mainSha]), '--'])
  const base = log.exitCode === 0 ? baseTasksIn(log.stdout, board) : []
  const all = await git($, ['log', '--format=%H%x09%s', '-n', '2000', t.sha, ...(mainSha === undefined ? [] : ['--not', mainSha]), '--'])
  const baseHad = all.exitCode === 0 ? baseTasksIn(all.stdout, board).filter(id => !base.includes(id)) : []
  const merged = await git($, ['merge-tree', '--write-tree', '--name-only', '--no-messages', tip, t.sha])
  const tree = merged.stdout.split('\n')[0]?.trim() ?? ''
  if (merged.exitCode === 1) {
    const clash = clashFiles(merged.stdout)
    const where = clash.length === 0 ? '' : `（${clash.slice(0, 3).join('、')}${clash.length > 3 ? ` 等 ${clash.length} 個檔案` : ''}）`
    // Putting back a version staging lost: staging may hold the feature rebased or changed since, which its own lines clash with.
    const why =
      t.back === true
        ? `staging 上已經沒有這個版本，crew 放回去時和 staging 上的改動衝突${where}。staging 上可能是這個功能 rebase 過或改過的版本，也可能是別的改動碰到同幾行：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收`
        : `${t.from} 和 staging 上的改動衝突${where}：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收`
    return { record: { ...was, state: 'conflict', why, files: clash, cmds: byHand } }
  }
  if (merged.exitCode !== 0 || !/^[0-9a-f]{40,64}$/.test(tree)) return { record: { ...was, state: 'refused', why: `git 合不起來：${cut(squeeze(redact(merged.stderr)), 200) || '原因不明'}`, cmds: byHand } }
  // Nothing of the feature's that staging lacks, by content: there already.
  if ((await git($, ['rev-parse', '--verify', '--quiet', `${tip}^{tree}`])).stdout.trim() === tree) return there()
  const made = await git($, ['commit-tree', tree, '-p', tip, '-p', t.sha, '-m', `crew: 上 staging ${t.feature}（${t.from}）`])
  const merge = made.stdout.trim()
  if (made.exitCode !== 0 || !SHA.test(merge)) return { record: { ...was, state: 'refused', why: `crew 做不出 merge commit：${cut(squeeze(redact(made.stderr)), 200) || '原因不明'}`, cmds: byHand } }
  // Kept by a ref of crew's own, so the person's own push of it below still finds it.
  await git($, ['update-ref', `refs/crew/staging/${t.feature}`, merge])
  // Right before it goes out: still where the person said.
  if (!(await stillSet($, set))) return { stopped: true }
  const pushed = await $.process
    .run(pushArgv(files.root, set.remote, merge, set.branch, await ownSsh($)), { ...atRoot(), timeoutMs: 120_000, env: REMOTE_ENV })
    .then(
      (r: { exitCode: number; stdout: string; stderr: string }) => r,
      (err: unknown) => ({ exitCode: -1, stdout: '', stderr: String(err) }),
    )
  if (pushed.exitCode === 0) {
    // The tracking ref moves with the push, as git's own push moves it only where the remote's fetch refspecs name the branch (a clone of
    // one branch, a shallow one, or refspecs narrowed by hand do not): crew's cards read staging there. Only from where crew fetched it.
    await git($, ['update-ref', `refs/remotes/${set.remote}/${set.branch}`, merge, tip])
    return { record: { ...was, state: 'pushed', merge, ...(base.length === 0 ? {} : { base }), ...(baseHad.length === 0 ? {} : { baseHad }), ...behind, deploy: { state: 'waiting', checked: now, since: now } }, tip: merge }
  }
  const said = `${pushed.stdout}\n${pushed.stderr}`
  const raced = pushRaced(said)
  if (raced && !retried && (await readStaging($, set)) === 'ok') {
    const moved = await tipOf($, `refs/remotes/${set.remote}/${set.branch}`)
    if (moved !== undefined && moved !== tip) return stageOne($, path, set, t, moved, board, true)
  }
  return {
    record: {
      ...was,
      state: 'refused',
      merge,
      // crew tries again by itself unless this was its last try (the card then says it stopped).
      why: `推不上 ${set.remote}/${set.branch}${raced ? `：staging 在 crew 推的時候被別人更新了${t.last === true ? '' : '，crew 過十分鐘會在新的 staging 上重做'}` : ''}：${cut(squeeze(redact(pushed.stderr || pushed.stdout)), 240) || '原因不明'}`,
      // The merge was made on the tip staging moved on from: pushing it again is refused all the same, so the lines merge anew.
      cmds: raced ? byHand : [`git -C ${root} push ${set.remote} ${merge}:refs/heads/${set.branch}`],
    },
  }
}

/** Whether staging lacks the remote's mainline as last fetched: it then wants rebuilding (reset), which crew leaves to the person. */
async function behindOf($: any, remote: string, tip: string): Promise<{ behind?: true }> {
  const main = await remoteMainOf($, remote)
  if (main === undefined) return {}
  return (await git($, ['merge-base', '--is-ancestor', main, tip])).exitCode === 1 ? { behind: true } : {}
}

/** The deploys being watched, by repo, PRD and feature: one timer each. */
const watching = new Map<string, { cancel: () => void }>()

/** How often a deploy under way is looked at, and for how long after the push. */
export const WATCH_MS = 30_000
export const WATCH_MAX = 40 * 60_000

/** What a deploy still under way says once crew stops watching it. */
export const STOPPED_WATCHING = `crew 看了 ${WATCH_MAX / 60_000} 分鐘部署還沒結束，已經不再追蹤：請到 CI 看部署的結果`

/**
 * A deploy the heartbeat looks at again: under way, not seen yet (gh missing
 * or logged out a while ago may be there now) or none yet (a CI that starts
 * late), while crew still watches it; past that, one still under way once
 * more, which then says crew stopped watching. One that ended is left as it is.
 */
export const watchable = (rec: Staged, now: number): boolean => {
  if (rec.state !== 'pushed' || rec.merge === undefined) return false
  const state = rec.deploy?.state
  if (state === 'success' || state === 'failure') return false
  if (now - (rec.deploy?.since ?? rec.at) < WATCH_MAX) return true
  return state === 'waiting' || state === 'running'
}

export const GH_ENV = { GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1' }

/** gh stopped past its time, in the person's words: the network or GitHub, never this machine lacking gh. */
export const GH_SLOW = 'gh（GitHub CLI）超過時間沒有回應（網路或 GitHub）'

/** A gh run that did not end on its own, as the rest of crew reads a run of gh: its exit code, what it printed, and what stopped it. */
export type GhFailed = { exitCode: number; stdout: string; stderr: string; missing?: true; slow?: true }

/**
 * Why a run of gh did not run to an end, by what Claude Code said: gh not on
 * this machine (it could not start), stopped past its time (the network or
 * GitHub: a merge may have gone through all the same), or another error, kept
 * as said. Only the first is "no gh": the person is told to install it then.
 */
export function ghFailed(err: unknown): GhFailed {
  const said = String(err)
  if (/ENOENT|not found/i.test(said)) return { exitCode: -1, stdout: '', stderr: '', missing: true }
  if (/timed? ?out|killed/i.test(said)) return { exitCode: -1, stdout: '', stderr: GH_SLOW, slow: true }
  return { exitCode: -1, stdout: '', stderr: said }
}

const watchKey = (path: string, feature: string): string => `${files.root}|${path}|${feature}`

/** Looks at a feature's deploy now and, while it is under way, again every half minute. */
function watchSoon($: any, path: string, feature: string): void {
  const key = watchKey(path, feature)
  watching.get(key)?.cancel()
  watching.delete(key)
  void watchDeploy($, path, feature, key).catch((err: unknown) => syslog($, `crew: watching ${feature}'s deploy on staging failed: ${redact(String(err))}`))
}

async function watchDeploy($: any, path: string, feature: string, key: string): Promise<void> {
  if (!(await mayAct($))) return
  const rec = (await loadStaged($, path))[feature]
  if (rec?.state !== 'pushed' || rec.merge === undefined) return
  const now: number = await $.clock.now()
  const since = rec.deploy?.since ?? rec.at
  const looked = await deployNow($, rec.remote, rec.merge, now - since)
  const over = now - since >= WATCH_MAX
  // Past the watch, one still under way is left to the person: the card says crew stopped looking, and where to look.
  const seen: Omit<Deploy, 'checked' | 'since'> =
    over && (looked.state === 'running' || looked.state === 'waiting')
      ? { state: 'unknown', why: STOPPED_WATCHING, ...(looked.names === undefined ? {} : { names: looked.names }), ...(looked.url === undefined ? {} : { url: looked.url }) }
      : looked
  const merge = rec.merge
  let moved = false
  await editStaged($, path, all => {
    const cur = all[feature]
    if (cur?.merge !== merge) return undefined
    moved = cur.deploy?.state !== seen.state || cur.deploy?.url !== seen.url || cur.deploy?.why !== seen.why || JSON.stringify(cur.deploy?.names) !== JSON.stringify(seen.names)
    return { ...all, [feature]: { ...cur, deploy: { ...seen, checked: now, since } } }
  })
  if (moved) await progressMoved($)
  if ((seen.state === 'running' || seen.state === 'waiting') && !over && !watching.has(key))
    watching.set(
      key,
      $.clock.after(WATCH_MS, () => {
        watching.delete(key)
        void watchDeploy($, path, feature, key).catch((err: unknown) => syslog($, `crew: watching ${feature}'s deploy on staging failed: ${redact(String(err))}`))
      }),
    )
}

/**
 * The heartbeat's look at the deploys of the PRD's features crew pushed to
 * where the person says now and still watches (a reload drops the timers, a CI
 * may start late), paused or not; one on a timer of its own is left to it.
 */
async function watchTick($: any): Promise<void> {
  const set = await loadStaging($)
  if (set === undefined || 'none' in set) return
  const l = await read($, live)
  if (l.prdPath === null) return
  const path = relativeOf(l.prdPath)
  const now: number = await $.clock.now()
  for (const [feature, rec] of Object.entries(await loadStaged($, path))) {
    if (rec.remote !== set.remote || rec.branch !== set.branch || !watchable(rec, now) || watching.has(watchKey(path, feature))) continue
    watchSoon($, path, feature)
  }
}

/** How the CI runs on the merge crew pushed stand, as GitHub's CLI says it: unknown (and why) when the remote is not GitHub's or gh cannot say. */
export async function deployNow($: any, remote: string, merge: string, ageMs: number): Promise<Omit<Deploy, 'checked' | 'since'>> {
  const url = await git($, ['config', '--get', `remote.${remote}.url`])
  const repo = url.exitCode === 0 ? githubRepoOf(url.stdout.trim()) : undefined
  if (repo === undefined) return { state: 'unknown', why: '遠端不在 GitHub：crew 看不到部署的狀態，請到你們的部署工具看' }
  const r: GhFailed & { isStdoutTruncated?: boolean } = await $.process.run(['gh', 'run', 'list', '-R', repo, '--commit', merge, '--json', 'status,conclusion,url,workflowName', '--limit', '20'], { ...atRoot(), timeoutMs: 30_000, env: GH_ENV }).then(
    (x: { exitCode: number; stdout: string; stderr: string; isStdoutTruncated?: boolean }) => x,
    (err: unknown) => ghFailed(err),
  )
  if (r.missing === true || r.exitCode === 127) return { state: 'unknown', why: '這台電腦沒有 gh（GitHub CLI）：crew 看不到部署的狀態' }
  // Looked at again while crew still watches it (watchable): the network or GitHub may answer then.
  if (r.slow === true) return { state: 'unknown', why: `${GH_SLOW}：crew 這次看不到部署的狀態，等一下會再看` }
  if (r.exitCode !== 0) return { state: 'unknown', why: /auth|log ?in|token/i.test(r.stderr) ? 'gh（GitHub CLI）還沒登入：在終端機跑 gh auth login，crew 才看得到部署的狀態' : `gh 查不到部署的狀態：${cut(squeeze(redact(r.stderr)), 160) || '原因不明'}` }
  if (r.isStdoutTruncated === true) return { state: 'unknown', why: 'gh 回的內容太長，crew 沒有讀' }
  return runsState(r.stdout, ageMs)
}

/** How the person's word on staging reads in the team's memory. */
const memoryText = (set: { none: true } | { remote: string; branch: string; url?: string } | undefined): string =>
  set === undefined
    ? '使用者清掉了 staging 的設定：crew 會再問一次這個專案上 staging 的做法，在那之前功能在本機驗收。'
    : 'none' in set
      ? '這個專案沒有 staging（使用者確認）：功能在這台電腦開 app 驗收，crew 不推任何分支。'
      : `這個專案上 staging 的做法（使用者確認）：功能 QA 看過，crew 把功能分支的那個版本 merge 進 ${set.remote}/${set.branch} 並推上去（只 merge＋push，不改寫歷史）${set.url === undefined ? '' : `；staging 網址 ${set.url}`}。`

/**
 * Keeps the person's word on staging (none: cleared), and says it in the
 * team's memory, in place of what it said before. The memory that says it is
 * kept with it, a cleared word's too, so the next word replaces it; one that
 * could not be said keeps the one before, for the same.
 */
async function keep($: any, set: { none: true } | { remote: string; branch: string; url?: string } | undefined): Promise<void> {
  const was = await memoryOfSetting($)
  const t: number = await $.clock.now()
  const text = cut(redact(memoryText(set)), 300)
  const input = { type: 'MEM' as const, text, refs: [], source: 'person' }
  let r = await remember($, { ...input, ...(was === undefined ? {} : { supersedes: was }) })
  // What it said before may be gone or replaced by hand: said anew all the same.
  if (!r.ok && was !== undefined) r = await remember($, input)
  const id = r.ok ? r.entry.id : was
  const memory = id === undefined ? {} : { memory: id }
  await $.store.set(setKey(), set === undefined ? { cleared: true, at: t, ...memory } : { ...set, at: t, ...memory })
  last.sig = undefined
  await update($, live, l => ({ ...l }))
  await progressMoved($)
  if (set !== undefined && !('none' in set)) stageSoon($, { force: true })
}

/** The remote crew pushes to: the one the person's word names, else what crew found, else the checkout's. */
export async function remoteFor($: any): Promise<string | undefined> {
  const set = await loadStaging($)
  if (set !== undefined && !('none' in set)) return set.remote
  const found = (await lookSoon($)) ?? undefined
  return found?.remote ?? (await remoteOf($))
}

/** The remote's default branch by name, as last fetched: no staging branch may be it. */
export async function mainNameOf($: any, remote: string): Promise<string | undefined> {
  const main = await remoteMainOf($, remote)
  return main?.slice(`refs/remotes/${remote}/`.length)
}

/**
 * Where crew would push, as the person's press names it (what they saw crew
 * find): kept as it is, once the repo has that remote and the branch may be
 * staging. Typed bare at the prompt, what crew finds now, said back in full.
 */
async function useFound($: any, arg: string): Promise<string> {
  const said = arg.split(/\s+/).filter(x => x !== '')
  let pick: { remote: string; branch: string; url?: string }
  if (said.length === 0) {
    const found = await lookSoon($)
    if (found?.branch === undefined || found.remote === undefined) return 'crew 在 repo 裡沒有找到 staging 分支：在「設定」填分支名稱，或選「這個專案沒有 staging」。'
    pick = { remote: found.remote, branch: found.branch, ...(found.url === undefined ? {} : { url: found.url }) }
  } else if (said.length === 2 || said.length === 3) pick = { remote: said[0] ?? '', branch: said[1] ?? '', ...(said[2] === undefined ? {} : { url: said[2] }) }
  else return '用法：/crew staging use [<遠端> <分支> [網址]]'
  if (!REMOTE_NAME.test(pick.remote) || (await git($, ['config', '--get', `remote.${pick.remote}.url`])).exitCode !== 0)
    return '沒有設定：這個 repo 沒有按鈕上說的那個遠端，重新整理之後再看一次 crew 找到的做法。'
  const problem = branchProblem(pick.branch, await mainNameOf($, pick.remote))
  if (problem !== undefined) return `沒有設定：${problem}`
  if (pick.url !== undefined && urlProblem(pick.url) !== undefined) return `沒有設定：${urlProblem(pick.url) ?? ''}`
  await keep($, pick)
  return `記下了：QA 看過的功能，crew 會自動 merge 進 ${pick.remote}/${pick.branch} 並推上去${pick.url === undefined ? '' : `，到 ${pick.url} 驗收`}。`
}

/** The person's word on staging, from the settings tab or a card: `branch`, `url`, `use` (what crew found), `none`, `off`, `retry`, `find`. */
async function setStaging($: any, verb: string, arg: string): Promise<string> {
  const set = await loadStaging($)
  if (verb === 'none') {
    await keep($, { none: true })
    return '記下了：這個專案沒有 staging，功能在這台電腦開 app 驗收。之後不會再問；有 staging 了，到「設定」改。'
  }
  if (verb === 'off') {
    if (set === undefined) return '還沒有設定 staging。'
    await keep($, undefined)
    return '已清掉 staging 的設定：crew 會再問一次這個專案上 staging 的做法。'
  }
  if (verb === 'use') return useFound($, arg)
  const remote = await remoteFor($)
  if (remote === undefined) return '這個 repo 沒有遠端（git remote）：沒辦法推上 staging。沒有 staging 的話，選「這個專案沒有 staging」。'
  const main = await mainNameOf($, remote)
  const had = set !== undefined && !('none' in set) ? set : undefined
  if (verb === 'branch') {
    const [name = '', url] = arg.split(/\s+/).filter(x => x !== '')
    const problem = branchProblem(name, main)
    if (problem !== undefined) return `沒有設定：${problem}`
    const at = url ?? had?.url
    if (at !== undefined && urlProblem(at) !== undefined) return `沒有設定：${urlProblem(at) ?? ''}`
    await keep($, { remote, branch: name, ...(at === undefined ? {} : { url: at }) })
    return `記下了：QA 看過的功能，crew 會自動 merge 進 ${remote}/${name} 並推上去${at === undefined ? '。還可以填 staging 網址，卡片就有直接打開那一頁的連結' : `，到 ${at} 驗收`}。`
  }
  if (verb === 'url') {
    if (had === undefined) return '先設定 staging 分支，再填網址。'
    if (arg === 'off') {
      await keep($, { remote: had.remote, branch: had.branch })
      return '已清掉 staging 網址：卡片不放 staging 那一頁的連結。'
    }
    const problem = urlProblem(arg)
    if (problem !== undefined) return `沒有設定：${problem}`
    await keep($, { remote: had.remote, branch: had.branch, url: arg })
    return `記下了：staging 網址 ${arg}。`
  }
  return '看不懂這個 staging 設定。'
}

/** The words of the staging command as the person or the brain uses it; `typed`, the person's own (a press, or typed at the prompt). */
export async function stagingVerb($: any, rest: readonly string[], typed: boolean): Promise<string> {
  const [verb = '', ...more] = rest
  const arg = more.join(' ').trim()
  if (verb === '') {
    const set = await loadStaging($)
    if (set === undefined) {
      const found = await lookSoon($)
      return found?.branch === undefined ? '還沒有設定 staging，crew 在 repo 裡也沒找到：功能在本機驗收。' : `還沒有設定 staging。crew 在 repo 裡找到：推到 ${found.remote ?? 'origin'}/${found.branch}${found.url === undefined ? '' : `，網址 ${found.url}`}（從 ${found.where.join('、')}）。使用者在「設定」確認之後才會用。`
    }
    return 'none' in set ? NONE_SAID : `staging：QA 看過的功能 crew 會 merge 進 ${set.remote}/${set.branch} 並推上去${set.url === undefined ? '' : `，網址 ${set.url}`}。`
  }
  if (verb === 'find') {
    const found = await lookSoon($, true)
    return found?.branch === undefined && found?.url === undefined ? 'crew 在 repo 裡沒有找到 staging 的做法。' : `crew 在 repo 裡找到：${found?.branch === undefined ? '' : `推到 ${found.remote ?? 'origin'}/${found.branch}`}${found?.url === undefined ? '' : `，網址 ${found.url}`}。`
  }
  if (verb === 'retry') {
    const feature = more[0] ?? ''
    if (!/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(feature)) return '要重試哪一個功能？例如 /crew staging retry PRD-001。'
    // Paused, crew pushes nothing: the press is not kept for later.
    if ((await read($, live)).paused !== undefined) return `crew 暫停中，沒有推 ${feature}：按［接續］之後再按一次重試。`
    stageSoon($, { retry: feature })
    return `crew 再把 ${feature} 推上 staging 一次。`
  }
  // Where crew pushes is the person's to say: an outward push is theirs alone.
  // 右側面板 reads 「crew 網頁」 while crew's web page is the place (onWebWords).
  if (!typed) return 'staging 的做法要使用者自己在右側面板的「設定」確認（crew 會把功能推到那條分支）。'
  if (!['use', 'branch', 'url', 'none', 'off'].includes(verb)) return '用法：/crew staging [use [<遠端> <分支> [網址]]|branch <分支> [網址]|url <網址|off>|none|off|retry <功能>|find]'
  return setStaging($, verb, arg)
}

/** The person's press on a card about staging: `用 <遠端> <分支> [網址]` (what crew found, as the card showed it), `沒有`, `重試 <功能>`, `找`. */
export async function stageWord($: any, text: string, via: string | undefined): Promise<{ ok: boolean; text: string }> {
  if (via !== 'local' && via !== 'tailnet') return { ok: false, text: 'staging 的設定只能由使用者在 crew 網頁上自己按。' }
  const m = /^crew staging：(用 (\S{1,100}) (\S{1,100})(?: (\S{1,300}))?|沒有|重試 ([A-Za-z][A-Za-z0-9_]*-\d+)|找)\s*$/.exec(text.trim())
  if (m === null) return { ok: false, text: 'crew 沒有記下：看不懂這個 staging 的按鈕，重新整理之後再按。' }
  if (m[1] === '沒有') return { ok: true, text: await stagingVerb($, ['none'], true) }
  if (m[1] === '找') return { ok: true, text: await stagingVerb($, ['find'], true) }
  if (m[5] !== undefined) return { ok: true, text: await stagingVerb($, ['retry', m[5]], true) }
  const said = await stagingVerb($, ['use', m[2] ?? '', m[3] ?? '', ...(m[4] === undefined ? [] : [m[4]])], true)
  return { ok: said.startsWith('記下了'), text: said }
}
