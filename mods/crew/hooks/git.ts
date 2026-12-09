/**
 * Where the full-stack works and how crew sees its work: a branch and a git
 * worktree of crew's own, named after the PRD, and the commits on it whose
 * subject starts with the task ids they do. The commits are the signal; what
 * the full-stack says about its work is not. Pure.
 */

import type { NoneMark, Task, TaskReview, TestResult, Tracker } from './board'
import type { DirHint, NoResult, Outcome, PartOut, PartSum, SkipSet, Stopped } from './runs'
import { combined, MAX_TEST_COMMANDS, noResultsFrom, testMark } from './runs'
import { tasksOf, trackedCasesOf } from './board'
import { fingerprint } from './prd'

/** The name crew gives a PRD's branch and worktree: the file's name in plain letters, or a fingerprint of its path. */
const slugOf = (prdPath: string): string => {
  const base = (prdPath.split('/').pop() ?? prdPath).replace(/\.[^.]*$/, '')
  const plain = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return plain === '' ? `prd-${fingerprint(prdPath)}` : plain
}

/** The branch the full-stack commits a PRD's tasks on. */
export const branchOf = (prdPath: string): string => `crew/${slugOf(prdPath)}`

/** The worktree the full-stack works in, inside crew's folder, which is out of git. */
export const workdirOf = (root: string, prdPath: string): string => `${root}/.crew/work/${slugOf(prdPath)}`

/** A commit's subject that does tasks: it starts with their ids, as `TASK-001: …`, `TASK-001, TASK-002：…` or `[TASK-001] …`. */
export const SUBJECT = /^\[?(TASK-\d{3,}(?:\s*[,，、]\s*TASK-\d{3,})*)\]?(?=[\s:：\]])/

/** Each commit that does tasks, newest first, from `git log --format=%H%x09%s`: its sha and the task ids its subject starts with. */
export const commitsOf = (log: string): { sha: string; ids: string[] }[] =>
  log.split('\n').flatMap(line => {
    const tab = line.indexOf('\t')
    if (tab <= 0) return []
    const sha = line.slice(0, tab).trim()
    const m = SUBJECT.exec(line.slice(tab + 1).trim())
    if (m === null || !/^[0-9a-f]{7,40}$/.test(sha)) return []
    return [{ sha, ids: [...new Set((m[1] ?? '').split(/\s*[,，、]\s*/))] }]
  })

/** Task id → the commits that do it, newest first, from `git log --format=%H%x09%s`. */
export const commitsByTask = (log: string): Map<string, string[]> => {
  const out = new Map<string, string[]>()
  for (const { sha, ids } of commitsOf(log)) for (const id of ids) out.set(id, [...(out.get(id) ?? []), sha])
  return out
}

/**
 * What crew saw done on its branch: each commit, newest first, with the tasks it
 * did as they stood when crew first saw it (task id → taskMark). A commit is
 * tied once and stays tied, so a task that later takes the same id, on a board
 * made again, is not counted built by the earlier task's commits.
 */
export type Seen = Record<string, Record<string, string>>

/** Which task an id named: its title and criteria, not its size or detail, which the plan may still change. */
export const taskMark = (task: Task): string => fingerprint(`${task.title}\n${task.acceptance_criteria.join(',')}`)

/** The record with the commits crew has not seen before tied to the board's tasks; the same record when nothing is new. */
export const recordSeen = (seen: Seen, commits: readonly { sha: string; ids: readonly string[] }[], board: Tracker): Seen => {
  const tasks = new Map(board.prd_items.flatMap(item => tasksOf(item)).map(t => [t.id, t]))
  const fresh: Seen = {}
  for (const { sha, ids } of commits) {
    if (Object.hasOwn(seen, sha) || Object.hasOwn(fresh, sha)) continue
    const did: Record<string, string> = {}
    for (const id of ids) {
      const task = tasks.get(id)
      if (task !== undefined) did[id] = taskMark(task)
    }
    fresh[sha] = did
  }
  return Object.keys(fresh).length === 0 ? seen : { ...fresh, ...seen }
}

/** Task id → the commits crew saw doing that very task, newest first. */
export const marksOf = (board: Tracker, seen: Seen): Map<string, string[]> => {
  const out = new Map<string, string[]>()
  for (const task of board.prd_items.flatMap(item => tasksOf(item))) {
    const mark = taskMark(task)
    const shas = Object.entries(seen).flatMap(([sha, did]) => (did[task.id] === mark ? [sha] : []))
    if (shas.length > 0) out.set(task.id, shas)
  }
  return out
}

/** The board with each task's `field` set to its value in `values`, or taken off when it has none; null when no mark changes. */
const markTasks = (board: Tracker, field: string, values: ReadonlyMap<string, unknown>): Tracker | null => {
  let changed = false
  const items = board.prd_items.map(item => {
    if (!Array.isArray(item.tasks) || item.tasks.length === 0) return item
    const known = new Set(tasksOf(item).map(t => t.id))
    const tasks = item.tasks.map(entry => {
      const v = entry as Record<string, unknown> | null
      if (typeof v?.id !== 'string' || !known.has(v.id)) return entry
      const now = values.get(v.id)
      if (JSON.stringify(v[field] ?? null) === JSON.stringify(now ?? null)) return entry
      changed = true
      const { [field]: _, ...rest } = v
      return now === undefined ? rest : { ...rest, [field]: now }
    })
    return { ...item, tasks }
  })
  return changed ? { ...board, prd_items: items } : null
}

/** The board with each task marked with the commits that do it; null when no mark changes. */
export const withCommits = (board: Tracker, commits: ReadonlyMap<string, readonly string[]>): Tracker | null =>
  markTasks(board, 'crew_commits', new Map([...commits].map(([id, shas]) => [id, [...shas]])))

/**
 * crew's record of the tech lead's reviews: each pinned to the commit the
 * tech lead read, and tied to the task as it stood (taskMark), so a later task
 * that takes the same id is not taken for reviewed.
 */
export type Reviewed = Record<string, { sha: string; verdict: 'approve' | 'changes'; notes?: string; mark: string }>

/** Task id → crew's review of that very task, of a commit crew saw doing it. */
export const reviewsOf = (board: Tracker, reviewed: Reviewed, commits: ReadonlyMap<string, readonly string[]>): Map<string, TaskReview> => {
  const out = new Map<string, TaskReview>()
  for (const task of board.prd_items.flatMap(item => tasksOf(item))) {
    const r = reviewed[task.id]
    if (r === undefined || r.mark !== taskMark(task) || !(commits.get(task.id) ?? []).includes(r.sha)) continue
    out.set(task.id, { sha: r.sha, verdict: r.verdict, ...(r.notes === undefined ? {} : { notes: r.notes }) })
  }
  return out
}

/**
 * What crew saw done and the reviews it recorded, over its records of the PRDs
 * the board keeps: this PRD's first, then each earlier one's, newest first. An
 * earlier PRD's tasks were built and reviewed under it, on its own branch, and
 * stay built under the next: this PRD's record speaks only for this PRD's tasks
 * (`ours`) and those no earlier record knows, so what it once saw of an
 * earlier one's is not taken over that PRD's. A commit is a commit wherever crew saw it: its tasks are joined. Of a
 * task's reviews, the first of that very task (taskMark) of a commit seen doing
 * it stands. Pure.
 */
export const mergedWork = (board: Tracker, records: readonly ({ seen: Seen; reviewed: Reviewed } | undefined)[], ours: ReadonlySet<string>): { seen: Seen; reviewed: Reviewed } => {
  const marks = new Map(board.prd_items.flatMap(item => tasksOf(item)).map(t => [t.id, taskMark(t)]))
  const seen: Seen = {}
  // A task no earlier record knows was done under this PRD, whosever its feature is now: this record keeps it.
  const earlier = new Set(records.slice(1).flatMap(r => [...Object.values(r?.seen ?? {}).flatMap(did => Object.keys(did)), ...Object.keys(r?.reviewed ?? {})]))
  const kept = (i: number, id: string) => i > 0 || ours.has(id) || !earlier.has(id)
  records.forEach((r, i) => {
    for (const [sha, did] of Object.entries(r?.seen ?? {})) seen[sha] = { ...Object.fromEntries(Object.entries(did).filter(([id]) => kept(i, id))), ...seen[sha] }
  })
  const reviewed: Reviewed = {}
  records.forEach((r, i) => {
    for (const [id, x] of Object.entries(r?.reviewed ?? {})) {
      if (!kept(i, id)) continue
      const fits = (y: Reviewed[string] | undefined) => y !== undefined && y.mark === marks.get(id) && seen[y.sha]?.[id] === y.mark
      if (reviewed[id] === undefined || (!fits(reviewed[id]) && fits(x))) reviewed[id] = x
    }
  })
  return { seen, reviewed }
}

/** The board with each task marked with crew's review of it; null when no mark changes. */
export const withReviews = (board: Tracker, reviews: ReadonlyMap<string, TaskReview>): Tracker | null => markTasks(board, 'crew_review', reviews)

/** The board with each task built on its own branch marked with its newest commit while crew's branch does not hold it; null when no mark changes. */
export const withUnmerged = (board: Tracker, unmerged: ReadonlyMap<string, string>): Tracker | null => markTasks(board, 'crew_unmerged', unmerged)

/**
 * crew's latest run of the person's test command: the commit of crew's branch
 * it ran on, the run (its log's name), and each test case's result tied to the
 * case as it stood (testMark).
 */
/** A task merged while commands gave no result: all of them (no `cmds`), or those named, as they still give none since. */
export type UntestedTask = { task: string; cmds?: string[] }

export type Ran = {
  sha: string
  at: number
  exit: number
  run: string
  /** The worktree it ran in, as it was made then: crew drops it when it makes that worktree again. */
  dir?: string
  /** For each command crew found that it could not run, the commit where that command last ran to its end in the same worktree. */
  through?: Record<string, string>
  /** `by`: the place (0 the first) of the command a pass came from. */
  results: Record<string, { result: Outcome; mark: string; by?: number }>
  /** Each of the person's commands the run ran, in order: as shown, its exit code, how long it took, the runner's totals. */
  parts?: PartSum[]
  /** The commands crew found that did not run: could not start, or their runner is not installed here. */
  stopped?: Stopped[]
  /** For those, what each had in the run before (its part, the test cases it passed): only to compare the next run with, never this run's results. */
  carried?: { parts: PartSum[]; results: Record<string, { result: Outcome; mark: string; by?: number }> }
  /** The run went to its end: every command printed totals, and none may have stopped short. */
  counted?: boolean
  /** The tasks merged with commands that gave no result, each with those that have given none since, oldest first (untested.ts): named when a test one of those commands fails broke. */
  untested?: UntestedTask[]
  /** The commands the person let stand failing on a merge taken back before, since gone in untested: the next run that runs one does not take a merge back for it (untested.ts). */
  letStand?: string[]
  /** Why each test case with no result has none, the folders with tests no command ran, and what each command skipped. */
  none?: Record<string, NoResult>
  dirs?: Record<string, DirHint>
  skips?: SkipSet[]
}

/** Test case id → why crew's latest run gave it no result, for each case of the board the run kept a reason for. */
export const nonesOf = (board: Tracker, ran: Ran | undefined): Map<string, NoneMark> => {
  const out = new Map<string, NoneMark>()
  if (ran?.none === undefined) return out
  for (const tc of board.prd_items.flatMap(item => item.test_cases)) {
    const n = ran.none[tc.id]
    if (n === undefined || ran.results[tc.id] !== undefined) continue
    out.set(tc.id, { why: n.why, run: ran.run, ...(n.dir === undefined ? {} : { dir: n.dir }), ...(n.cause === undefined ? {} : { cause: n.cause }) })
  }
  return out
}

/** The board with each test case marked with why crew's latest run gave it no result; null when none changes. The status is withResults' to set. */
export const withNones = (board: Tracker, nones: ReadonlyMap<string, NoneMark>): Tracker | null => {
  let changed = false
  const items = board.prd_items.map(item => {
    const cases = item.test_cases.map(tc => {
      const now = nones.get(tc.id)
      if (JSON.stringify(tc.crew_none ?? null) === JSON.stringify(now ?? null)) return tc
      changed = true
      const { crew_none: _, ...rest } = tc
      return now === undefined ? rest : { ...rest, crew_none: now }
    })
    return { ...item, test_cases: cases }
  })
  return changed ? { ...board, prd_items: items } : null
}

/** Test case id → crew's result for that very case; out of date once crew's branch has moved past the run's commit. */
export const resultsMarkOf = (board: Tracker, ran: Ran | undefined, tip: string | undefined): Map<string, TestResult> => {
  const out = new Map<string, TestResult>()
  if (ran === undefined) return out
  const stale = tip !== undefined && tip !== ran.sha
  for (const tc of board.prd_items.flatMap(item => item.test_cases)) {
    const r = ran.results[tc.id]
    if (r === undefined || r.mark !== testMark(tc)) continue
    const by = r.result === 'passed' && r.by !== undefined ? ran.parts?.[r.by]?.cmd : undefined
    out.set(tc.id, { result: r.result, sha: ran.sha, run: ran.run, ...(stale ? { stale: true as const } : {}), ...(by === undefined ? {} : { by: by.slice(0, 80) }) })
  }
  return out
}

/**
 * The board with each test case marked with crew's result; null when none
 * changes. Where crew has a result, the case's automated_status (the
 * progress-dashboard's field) follows it, and goes back to not_run once crew
 * takes its result off; crew leaves a status it never set alone.
 */
export const withResults = (board: Tracker, results: ReadonlyMap<string, TestResult>): Tracker | null => {
  let changed = false
  const items = board.prd_items.map(item => {
    const cases = item.test_cases.map(tc => {
      const now = results.get(tc.id)
      if (JSON.stringify(tc.crew_result ?? null) === JSON.stringify(now ?? null)) return tc
      changed = true
      const { crew_result: _, ...rest } = tc
      // crew set the status from its result: with none left, the board no longer says how the case went.
      return now === undefined ? { ...rest, automated_status: 'not_run' } : { ...rest, crew_result: now, automated_status: now.stale === true ? 'not_run' : now.result }
    })
    return { ...item, test_cases: cases }
  })
  return changed ? { ...board, prd_items: items } : null
}

type GitRun = (args: readonly string[]) => Promise<{ exitCode: number; stdout: string }>

/**
 * Where a PRD's branch starts: the checkout's commit `from`, or the remote's
 * own default branch (its HEAD, as git keeps it: refs/remotes/<remote>/HEAD)
 * once fetched, when that holds `from` and more (the person merges on the
 * remote and has not pulled; no HEAD kept: main, else master), for a checkout
 * of that branch (by name, or tracking it). The remote is the checkout's
 * upstream's, else origin. A checkout ahead of or apart from it starts from
 * its own; so does a detached one, one of another branch, or one with no such
 * remote. `fetched`: whether the fetch went through. `git`
 * runs in the repo; `fetch` fetches one branch and says whether it did.
 */
export const startOf = async (git: GitRun, fetch: (remote: string, branch: string) => Promise<boolean>, from: string): Promise<{ sha: string; fetched: boolean; why?: string }> => {
  const ref = (await git(['symbolic-ref', '--quiet', 'HEAD'])).stdout.trim()
  // A detached checkout (a tag, a commit) is where the person chose to start.
  if (ref === '') return { sha: from, fetched: false, why: '你的 checkout 不在任何分支上' }
  const [up = '', upstream = ''] = (await git(['for-each-ref', '--format=%(upstream:remotename)%09%(upstream)', ref])).stdout.trim().split('\t')
  const remote = up === '' ? 'origin' : up
  const none = { sha: from, fetched: false, why: '找不到遠端的主幹' }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote)) return none
  const at = `refs/remotes/${remote}/`
  const head = (await git(['symbolic-ref', '--quiet', `${at}HEAD`])).stdout.trim()
  let branch = head.startsWith(at) ? head.slice(at.length) : ''
  // A remote added by hand keeps no HEAD: its main, else its master.
  for (const b of ['main', 'master']) if (branch === '' && (await git(['rev-parse', '--verify', '--quiet', `${at}${b}`])).exitCode === 0) branch = b
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) || branch.includes('..')) return none
  // Only the remote's default branch checked out (by its name, or tracking it) is taken as behind it: another is the person's own.
  if (ref !== `refs/heads/${branch}` && upstream !== `${at}${branch}`) return { sha: from, fetched: false, why: `你的 checkout 在 ${ref.replace(/^refs\/heads\//, '')}，不是遠端的主幹 ${branch}` }
  const fetched = await fetch(remote, branch)
  const tip = (await git(['rev-parse', '--verify', '--quiet', `${at}${branch}^{commit}`])).stdout.trim()
  const was = fetched ? '' : '（這次沒抓到遠端，照上次抓到的）'
  if (!/^[0-9a-f]{7,64}$/.test(tip)) return { sha: from, fetched, why: `找不到遠端的 ${branch}${was}` }
  if (tip === from) return { sha: from, fetched, why: `已經在遠端 ${branch} 的最新${was}` }
  if ((await git(['merge-base', '--is-ancestor', from, tip])).exitCode === 0) return { sha: tip, fetched }
  return { sha: from, fetched, why: `起點 ${from.slice(0, 7)} 不在遠端 ${branch} 上${was}` }
}

/**
 * Where crew's branch with nothing of its own yet moves up to (startOf), or
 * why it stays: its tip must still be its base, and no task branch of this
 * PRD's (`tasks`) may have work of its own on that base. `git` runs in the repo.
 */
export const freshTo = async (git: GitRun, fetch: (remote: string, branch: string) => Promise<boolean>, base: string, tip: string, tasks: readonly string[]): Promise<{ sha: string; fetched: boolean } | { why: string }> => {
  if (tip !== base) return { why: 'crew 的分支已經有自己的 commit' }
  const to = await startOf(git, fetch, base)
  if (to.sha === base) return { why: to.why ?? '已經在遠端最新' }
  const held = await tasksUnder(git, tasks, to.sha, base)
  return held === true ? { sha: to.sha, fetched: to.fetched } : { why: heldSaid(held) }
}

/**
 * Whether a move from `base` to `sha` leaves no task branch's own work behind:
 * each (`tasks`) is gone, held by `sha`, or built on a commit newer than
 * `base` (moved up by its builder). The first that would be left, else true.
 */
export const tasksUnder = async (git: GitRun, tasks: readonly string[], sha: string, base: string): Promise<true | string> => {
  for (const branch of tasks) {
    const ref = `refs/heads/${branch}`
    if ((await git(['rev-parse', '--verify', '--quiet', ref])).exitCode !== 0) continue
    if ((await git(['merge-base', '--is-ancestor', ref, sha])).exitCode === 0) continue
    const from = (await git(['merge-base', ref, sha])).stdout.trim()
    if (from === '' || from === base) return branch
  }
  return true
}

/** Why crew's branch stays when it is not as crew left it (moveUp). */
export const OWN_WORK_SAID = 'crew 的分支已經有自己的 commit，或有還沒 commit 的修改'

/** Why crew's branch stays for a task branch's work on its base (tasksUnder). */
export const heldSaid = (branch: string): string => `任務分支 ${branch} 的工作還做在舊的起點上`

/** Whether the brain has not yet been told of each of `left` (leftOut) by crew, as `told` keeps them. Pure. */
export const newlyLeft = (left: readonly string[], told: unknown): boolean => left.some(x => !(Array.isArray(told) && told.includes(x)))

/**
 * What the person (or the brain leading) is told of an earlier PRD's work
 * crew's branch does not hold (leftOut), with why crew did not move it up
 * (freshTo): theirs to say whether that work is still wanted.
 */
export const leftOutSaid = (left: readonly string[], branch: string, why: string | undefined, brain: boolean): string =>
  `之前那份 PRD 在 ${left.join('、')} 做的，不在 ${branch} 裡：crew 當那些任務做完了，這條分支上卻沒有它們的程式碼。` +
  (why === undefined ? '' : `crew 這次沒有移動這條分支：${why}。`) +
  (brain
    ? '先問使用者還要不要那些功能，不要自己合。'
    : `如果還需要那些功能，先把它們合進遠端主幹，再把你的 checkout 切到主幹並 pull，執行 /reload-plugins；${branch} 還沒有自己的 commit、起點也在遠端主幹上時，crew 會移到那裡。`)

/** What the person is told when a move up (freshen) was cut short and its worktree could not be put back. */
export const stuckMoveSaid = (branch: string, dir: string, base: string): string =>
  `crew 把 ${branch} 移到遠端最新時，git 超過 5 分鐘被中斷，${dir} 停在更新到一半，也沒能還原（多半是 git 留下的 index.lock）。確認沒有 git 在那裡跑之後，刪掉 \`git -C ${dir} rev-parse --git-path index.lock\` 印出的檔案，執行 \`git -C ${dir} reset --hard ${base}\`，再執行 /reload-plugins。在那之前全端不會在那裡開工。`

/**
 * git fetch of one branch for startOf: no hooks, no gc, no tags or
 * submodules, no credential helper's login window, and ssh in BatchMode (no
 * passphrase asked on a terminal nobody reads) that gives up on a host that
 * does not answer, as crew's reads for going live do (readArgv), unless the
 * person set their own (core.sshCommand, GIT_SSH): theirs is left to work as
 * they set it.
 */
export const fetchArgv = (root: string, remote: string, branch: string, ownSsh: boolean): string[] =>
  // Named both ends, the remote's own fetch refspecs set aside (--refmap=): this one ref moves, whatever the remote keeps.
  ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'credential.interactive=false', ...(ownSsh ? [] : ['-c', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15']), '-C', root, 'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--refmap=', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]

/** Where the remote is said to be in a toast: fetched now, or as git last fetched it. */
export const remoteSaid = (fetched: boolean, sha: string): string => `遠端${fetched ? '最新' : '（上次抓到）'}的 ${sha.slice(0, 7)}`

const RAN_SHA = /^[0-9a-f]{7,64}$/

/** A task merged untested, read as crew wrote it: its id, and the commands that gave no result (at most as many as run). */
const untestedTaskOf = (x: unknown): UntestedTask[] => {
  const e = (typeof x === 'string' ? { task: x } : x) as Partial<UntestedTask> | null
  if (typeof e !== 'object' || e === null || typeof e.task !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(e.task)) return []
  const cmds = Array.isArray(e.cmds) ? e.cmds.filter((c): c is string => typeof c === 'string').slice(0, MAX_TEST_COMMANDS) : undefined
  return [{ task: e.task, ...(cmds === undefined || cmds.length === 0 ? {} : { cmds }) }]
}

/** A test run crew kept, read as crew wrote it, or nothing. */
export function ranOf(v: unknown): Ran | undefined {
  const r = v as Partial<Ran> | undefined
  if (typeof r !== 'object' || r === null || typeof r.sha !== 'string' || !RAN_SHA.test(r.sha) || typeof r.run !== 'string' || !/^\d{8}-\d{6}(-[a-z0-9-]{1,40})?$/.test(r.run) || typeof r.results !== 'object' || r.results === null) return undefined
  const resultsIn = (v: object): Ran['results'] => {
    const out: Ran['results'] = {}
    for (const [id, x] of Object.entries(v as Record<string, Partial<Ran['results'][string]>>)) {
      if (typeof x === 'object' && x !== null && (x.result === 'passed' || x.result === 'failed') && typeof x.mark === 'string')
        out[id] = { result: x.result, mark: x.mark, ...(typeof x.by === 'number' && Number.isInteger(x.by) && x.by >= 0 && x.by < 5 ? { by: x.by } : {}) }
    }
    return out
  }
  const partsIn = (v: unknown): PartSum[] =>
    Array.isArray(v) ? (v as Partial<PartSum>[]).filter(p => typeof p === 'object' && p !== null && typeof p.cmd === 'string' && typeof p.exit === 'number' && typeof p.ms === 'number' && typeof p.sum === 'string').map(p => ({ cmd: String(p.cmd), exit: Number(p.exit), ms: Number(p.ms), sum: String(p.sum), counted: p.counted === true, ...(p.found === true ? { found: true as const } : {}), ...(p.brain === true ? { brain: true as const } : {}) })) : []
  const results = resultsIn(r.results)
  const parts = partsIn(r.parts)
  const kept = r.carried as { parts?: unknown; results?: unknown } | undefined
  const carriedParts = typeof kept === 'object' && kept !== null ? partsIn(kept.parts) : []
  const carriedRun = carriedParts.length === 0 ? undefined : { parts: carriedParts, results: typeof kept?.results === 'object' && kept.results !== null ? resultsIn(kept.results) : {} }
  const stopped = Array.isArray(r.stopped)
    ? (r.stopped as Partial<Stopped>[]).filter(x => typeof x === 'object' && x !== null && typeof x.cmd === 'string' && typeof x.why === 'string').map(x => ({ cmd: String(x.cmd), why: String(x.why), ...(typeof x.exit === 'number' ? { exit: x.exit } : {}), ...(x.brain === true ? { brain: true as const } : {}) })).slice(0, MAX_TEST_COMMANDS)
    : []
  const why = noResultsFrom(r)
  const carried = typeof r.through === 'object' && r.through !== null ? Object.entries(r.through as Record<string, unknown>).filter(([, x]) => typeof x === 'string' && RAN_SHA.test(x)).slice(0, MAX_TEST_COMMANDS * 4) : []
  const through = carried.length === 0 ? undefined : (Object.fromEntries(carried) as Record<string, string>)
  const untested = Array.isArray(r.untested) ? (r.untested as unknown[]).flatMap(untestedTaskOf).slice(-20) : []
  const letStand = Array.isArray(r.letStand) ? [...new Set((r.letStand as unknown[]).filter((c): c is string => typeof c === 'string' && c !== ''))].slice(0, MAX_TEST_COMMANDS) : []
  return {
    sha: r.sha,
    run: r.run,
    at: typeof r.at === 'number' ? r.at : 0,
    exit: typeof r.exit === 'number' ? r.exit : -1,
    ...(typeof r.dir === 'string' ? { dir: r.dir } : {}),
    ...(through === undefined ? {} : { through }),
    results,
    ...(parts.length === 0 ? {} : { parts }),
    ...(stopped.length === 0 ? {} : { stopped }),
    ...(carriedRun === undefined ? {} : { carried: carriedRun }),
    ...(typeof r.counted === 'boolean' ? { counted: r.counted } : {}),
    ...(untested.length === 0 ? {} : { untested }),
    ...(letStand.length === 0 ? {} : { letStand }),
    ...why,
  }
}

/**
 * The earlier PRDs' branches whose work (the last commit crew saw there) the
 * base of this PRD's branch does not hold: crew counts their tasks done, yet
 * their code is not on this branch. Held by content too: merged as one
 * squashed commit, or rebased, its merge into the base changes nothing, or
 * nothing besides the files that conflict. A commit git no longer has, or a
 * git with no merge-tree --write-tree, says nothing. `git` runs in the repo.
 */
export const leftOut = async (git: GitRun, records: readonly ({ branch: string; last?: string } | undefined)[], base: string): Promise<string[]> => {
  const tree = (await git(['rev-parse', '--verify', '--quiet', `${base}^{tree}`])).stdout.trim()
  const out: string[] = []
  for (const r of records) {
    if (r?.last === undefined || (await git(['merge-base', '--is-ancestor', r.last, base])).exitCode !== 1) continue
    const merged = await git(['merge-tree', '--write-tree', '--name-only', base, r.last])
    const [at = '', ...rest] = merged.stdout.split('\n')
    const made = at.trim()
    if (tree === '' || !/^[0-9a-f]{40,64}$/.test(made)) continue
    if (merged.exitCode === 0) {
      if (made !== tree) out.push(`${r.branch}（${r.last.slice(0, 7)}）`)
      continue
    }
    // Conflicted: left out when the merge changes a file besides the ones that conflict.
    const conflicted = new Set(rest.slice(0, Math.max(0, rest.indexOf(''))).map(f => f.trim()))
    const changed = (await git(['diff', '--name-only', '--no-renames', base, made])).stdout.split('\n').map(f => f.trim()).filter(f => f !== '')
    if (merged.exitCode === 1 && changed.some(f => !conflicted.has(f))) out.push(`${r.branch}（${r.last.slice(0, 7)}）`)
  }
  return out
}

/**
 * Where each of the commands a stored run ran last ran to its end (ended 0,
 * or printed the runner's totals) in the same worktree (`dir`, as made then:
 * one made again keeps none): the run's own commit for those it ran so, and
 * what it carried for those it could not run (`through`). Pure.
 */
export const ranThrough = (r: Ran | undefined, dir: string): Map<string, string> => {
  const at = new Map<string, string>()
  if (r === undefined || r.dir !== dir) return at
  for (const p of r.parts ?? []) if (p.exit === 0 || p.counted) at.set(p.cmd, r.sha)
  for (const [cmd, sha] of Object.entries(r.through ?? {})) if (!at.has(cmd)) at.set(cmd, sha)
  return at
}

/**
 * What a merge broke, by the run before it (`was`, which ran `wasCmds`),
 * command by command: each test case that passed then (no command failed it)
 * and that a command which ran then and runs again fails now, whichever
 * command passed it then; and each command that ran again, ended 0 then, and
 * ends not 0 now telling no test case apart. A command new to this run (one
 * the person set since, a folder the merge adds) is not compared: what it
 * fails is not shown to be the task's doing, though the case fails all the
 * same. A command that could not run this time (its runner not installed
 * here) is not in `parts`: it is not compared either. One that could not run
 * then is compared by what it had before that (`was.carried`). `by`: the
 * commands that fail each case it broke, and the one its pass came from then
 * (a task merged with that one giving no result never had the case tested).
 * Pure.
 */
export const regressed = (was: Ran, wasCmds: readonly string[], parts: readonly PartOut[], board: Tracker, prefix: string): { cases: string[]; commands: { cmd: string; exit: number }[]; by: Record<string, string[]> } => {
  // An earlier PRD's cases too: a merge that breaks one is taken back.
  const cases = trackedCasesOf(board)
  const ids = cases.map(c => c.id)
  const each = new Map(parts.map(p => [p.cmd, combined([p], ids, prefix, 0).results] as const))
  const carried = (was.carried?.parts ?? []).filter(p => !wasCmds.includes(p.cmd))
  const both = [...new Set([...wasCmds, ...carried.map(p => p.cmd)])].filter(cmd => each.has(cmd))
  const by: Record<string, string[]> = {}
  const broke = cases.filter(c => {
    const then = was.results[c.id] ?? was.carried?.results[c.id]
    if (then?.result !== 'passed' || then.mark !== testMark(c)) return false
    const failing = both.filter(cmd => each.get(cmd)?.get(c.id) === 'failed')
    const from = then.by === undefined ? undefined : (was.results[c.id] === undefined ? was.carried?.parts : was.parts)?.[then.by]?.cmd
    if (failing.length > 0) by[c.id] = from === undefined || failing.includes(from) ? failing : [...failing, from]
    return failing.length > 0
  })
  const commands = parts.flatMap(p => {
    const i = wasCmds.indexOf(p.cmd)
    const exitThen = i < 0 ? carried.find(x => x.cmd === p.cmd)?.exit : (was.parts?.[i]?.exit ?? (wasCmds.length === 1 ? was.exit : undefined))
    return exitThen === 0 && p.exit !== 0 && (each.get(p.cmd)?.size ?? 0) === 0 ? [{ cmd: p.cmd, exit: p.exit }] : []
  })
  return { cases: broke.map(c => c.id), commands, by }
}
