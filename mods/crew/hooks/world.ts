import type { CommandRunInput, On, RenderPropsOf, SessionStartInput, TurnCompleteInput } from 'claude-code'
import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { Tracker } from './board'
import { checkScope } from './flow'
import { requirementsOf } from './prd'

/**
 * crew end to end inside the kit: a repo on an in-memory disk, the PM and QA
 * played by the test through the same tool calls and turn ends a session has.
 */

export const ROOT = '/repo'

/** The board as crew keeps it: in .crew/, or at the root of a repo where crew made it there before 0.5.2. */
const boardOn = (disk: Map<string, string> | undefined): string | undefined => disk?.get(`${ROOT}/.crew/prd-tracker.json`) ?? disk?.get(`${ROOT}/prd-tracker.json`)
export const NOW = Date.UTC(2026, 9, 15, 6, 0, 0)

/** A worktree's detached HEAD in the test world's git: a line of commits named for the worktree, not a branch. */
const DETACHED = /^HEAD@/

export const PRD = '# 會員訂閱\n\n使用者可以選月繳方案，可以隨時取消，取消後用到期末。'

export type Spawn = { subagentType: string; name?: string; description: string; model?: string; prompt: string; cwd?: string }

/** One step of a run on the test world's agy, after its lines (see agyCli). */
export type AgyStep = { out: string[] } | { err: string[] } | { sleep: number } | { untilKilled: true }

/** The world a test made last: what `build` commits into. */
const current: {
  commit?: (subject: string, branch?: string) => string
  clock?: { advance: (ms: number) => Promise<unknown> }
  spawned?: Spawn[]
  disk?: Map<string, string>
  store?: Map<string, unknown>
  /** The QA runs a test ended already: checked() ends each once. */
  ended?: Set<string>
} = {}

export const world = (engine: Engine, on: On, { deliver = true, denySpawn = '', denySpawnOf = '', stopped = [] as string[], web: webOn = false, split: splitOn = false } = {}) => {
  /** The next so many `$.clock.after` dispatches are refused, as another plugin's hook can refuse them. */
  const refuse = { timers: 0 }
  const timed = ((event: string, ...rest: unknown[]) => {
    const register = on as unknown as (event: string, ...rest: unknown[]) => unknown
    if (event !== 'clock.after') return register(event, ...rest)
    const hook = rest.at(-1) as (...args: unknown[]) => unknown
    return register(event, ...rest.slice(0, -1), (...args: unknown[]) => {
      if (refuse.timers === 0) return hook(...args)
      refuse.timers -= 1
      return { deny: 'refused by another plugin' }
    })
  }) as unknown as On
  const clock = mock.clock(timed, { now: NOW })
  /** crew's own store, which outlives sessions and is not in the repo. */
  // One agent at a time unless a test sets more: crew's flow on its own branch, as before builds ran side by side.
  /**
   * Each key's version, as Claude Code's store keeps one: any write moves it on (a large number, compared only for equality),
   * a delete clears it. A test that writes the store itself moves it on too. `versions.on` false: a store that answers with
   * none, as an older Claude Code's, where crew does not tell its sessions apart.
   */
  const versions = Object.assign(new Map<string, number>(), { on: true, next: 1_000 })
  const store = new (class extends Map<string, unknown> {
    override set(key: string, value: unknown) {
      versions.next += 7
      versions.set(key, versions.next)
      return super.set(key, value)
    }
    override delete(key: string) {
      versions.delete(key)
      return super.delete(key)
    }
  })([
    [`tests:${ROOT}`, { argv: ['npm', 'test'] }],
    [`settings:${ROOT}`, { agents: 1 }],
    // The Codex module on, as the tests of Codex's work expect; the module's own tests turn it off.
    ['codex:module', { on: true }],
  ])
  on('store.get', async (_$, e) => {
    const { key } = e as { key: string }
    if (broken.storeReads !== '' && key.startsWith(broken.storeReads)) return { deny: `EIO: i/o error, store '${key}'` }
    // Where the board is takes this long to look up, by the test's clock, so work can meet crew still looking.
    if (slow.store > 0 && key.startsWith('board:')) await clock.sleep(slow.store)
    if (slow.git.after !== undefined && key.startsWith(slow.git.after)) slow.git.seen = true
    if (slow.key.ms > 0 && slow.key.prefix !== '' && key.startsWith(slow.key.prefix)) {
      const ms = slow.key.ms
      slow.key.ms = 0
      slow.key.held += 1
      await clock.sleep(ms)
    }
    // A versioned read has the version beside the value; a store that keeps none answers with none.
    if ((e as { isVersioned?: boolean }).isVersioned === true) return { value: store.get(key), version: versions.on ? (versions.get(key) ?? 0) : null } as never
    return { value: store.get(key) }
  })
  on('store.set', (_$, e) => {
    const { key, value, ifVersion } = e as { key: string; value: unknown; ifVersion?: number }
    if (broken.store !== '' && key.startsWith(broken.store)) return { deny: `${broken.reason}, store '${key}'` }
    if (ifVersion !== undefined && versions.on) {
      // Written only while the key stands at that version (0: while unset).
      const was = versions.get(key) ?? 0
      if (was !== ifVersion) return { value: { isSet: false, version: was } }
      store.set(key, JSON.parse(JSON.stringify(value)))
      return { value: { isSet: true, version: versions.get(key) ?? 0 } }
    }
    store.set(key, JSON.parse(JSON.stringify(value)))
    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    const { key, ifVersion } = e as { key: string; ifVersion?: number }
    if (ifVersion !== undefined && versions.on) {
      const was = versions.get(key) ?? 0
      if (was !== ifVersion) return { value: { isDeleted: false, version: was } }
      store.delete(key)
      return { value: { isDeleted: true, version: 0 } }
    }
    store.delete(key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  /** The environment crew reads: none set unless a test sets them, but for crew's web page, which tests do not start unless they ask (`web`), and TZ. */
  // Each feature on a branch of its own only for a test that turns it on: the others keep the PRD's one branch.
  // crew's day goes by TZ: UTC unless a test sets another zone, so no test's 今日 depends on the zone of the machine running it.
  const env = new Map<string, string>([['TZ', 'UTC'], ...(webOn ? [] : ([['CREW_WEB', 'off']] as const)), ...(splitOn ? [] : ([['CREW_SPLIT', 'off']] as const))])
  /**
   * crew's web page, for a test that turns it on: its server (web/server.py)
   * played by the test, ready at once on a port of its own, saying the lines
   * the test gives it (a page opened, a decision sent) in turn; and what crew
   * posted back to it (its answers to decisions, its frames).
   */
  const web = {
    started: 0,
    /** How many of its servers crew stopped (its loop left, as a stop or a new start does), and the port each start asked for. */
    ended: 0,
    ports: [] as number[],
    lines: [] as string[],
    wake: undefined as (() => void) | undefined,
    posts: [] as { url: string; body: string }[],
    /** The server says a line: crew reads it as its next event. */
    say: (ev: Record<string, unknown>) => {
      web.lines.push(JSON.stringify(ev))
      const wake = web.wake
      web.wake = undefined
      wake?.()
    },
    /** crew's answers to the decisions the page sent, by the decision's id. */
    answers: (): { id: string; ok: boolean; text: string; pending?: boolean }[] =>
      web.posts.filter(p => p.url.endsWith('/_crew/reply')).map(p => JSON.parse(p.body) as { id: string; ok: boolean; text: string; pending?: boolean }),
  }
  on('http.fetch', (_$, e, next) => {
    // Only a test that turns the web page on answers crew's posts to it; the rest go on as they did.
    if (!webOn) return next(e)
    const { url, init } = e as { url: string; init?: { body?: unknown } }
    web.posts.push({ url, body: typeof init?.body === 'string' ? init.body : '' })
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
  })
  on('env.get', (_$, e) => ({ value: env.get((e as { name: string }).name) }))
  /** When each file was last written, by the test's clock: a file's modified time. */
  const written = new Map<string, number>()
  let writes = 0
  const disk = new (class extends Map<string, string> {
    override set(path: string, text: string) {
      // A thousandth of a millisecond apart, so two writes at one clock time are still two versions.
      writes += 1
      written.set(path, clock.now() + writes / 1000)
      return super.set(path, text)
    }
  })([[`${ROOT}/docs/PRD.md`, PRD]])
  /** Paths that are symbolic links, and where they lead. */
  const links = new Map<string, string>()
  /** Every prompt that reached the bottom, as the hooks left it. */
  const submitted: { text: string; context?: readonly string[]; kind: string }[] = []
  const spawned: Spawn[] = []
  const sent: { to: string; text: string }[] = []
  const toasts: string[] = []
  const registered = { tools: [] as string[], agents: [] as string[] }
  /** What the small model is asked, and the replies it gives in turn. */
  const completions: { model: string; prompt: string; system?: string }[] = []
  /** What crew submitted to the main conversation. */
  const prompts: string[] = []
  /** The caffeinate runs crew started to keep the Mac awake. */
  const awake: string[][] = []
  /**
   * The app crew starts for QA's check: whether it answers at its URL, the
   * starts and the commands crew ran around it (curl, lsof, kill, mkdir, rm,
   * cp; chmod, as crew makes its copies of the board's archives private), and
   * how to end the running one.
   */
  const app = {
    up: false,
    starts: [] as { argv: string[]; cwd?: string; env?: Record<string, string> }[],
    calls: [] as string[][],
    fails: false,
    stop: undefined as (() => void) | undefined,
    /** When the app crew started last began (the clock's ms): ps counts its elapsed time from it. */
    since: 0,
    /** The start command ends with exit 0 at once, leaving the app up in the background (docker compose up -d), until the stop command. */
    detached: false,
    /** Programs listening on the app's port that were running long before (Docker's own): their ids. */
    others: [] as string[],
    /** Ports something listens on, as lsof lists every listener. */
    ports: [] as string[],
    /** The stop commands crew ran, with where. */
    stops: [] as { argv: string[]; cwd?: string; env?: Record<string, string> }[],
    /** How long after crew starts it the app takes to answer (the clock's ms): 0, at once. */
    upDelay: 0,
    /** /bin/cp ends with exit 1 and copies nothing, as on a full disk or a folder crew may not write. */
    cpFails: false,
  }
  const replies: string[] = []
  /** A path with every link on the way followed, as the file system resolves it. */
  const resolve = (path: string): string => {
    for (const [link, target] of [...links].sort((a, b) => b[0].length - a[0].length)) {
      if (path === link) return target
      if (path.startsWith(`${link}/`)) return `${target}${path.slice(link.length)}`
    }
    return path
  }
  const isDir = (path: string) => [...disk.keys()].some(p => p.startsWith(`${path}/`))
  on('fs.exists', (_$, e) => ({ value: disk.has(resolve(e.path)) || isDir(resolve(e.path)) }))
  /**
   * A repo's git, as far as crew asks it: branches with their commits (newest
   * first; `HEAD` is the person's checkout, made with one commit), worktrees,
   * and the checkout's branch.
   */
  const git = {
    repo: true,
    branches: new Map<string, { sha: string; subject: string; files?: string[]; parents?: string[]; tree?: string; has?: string[] }[]>([['HEAD', [{ sha: 'c0ffee'.padEnd(40, '0'), subject: 'init' }]]]),
    worktrees: new Map<string, string>(),
    /**
     * Each worktree added gets an entry of its own under the repo's .git/worktrees, named for its folder and naming it
     * back, as git makes them: for a test where an outside engine works in more than one worktree. Off (the default),
     * every worktree's `.git` names the one entry `x`, which a test names back itself.
     */
    entries: false,
    /** What `git rev-parse --git-common-dir` says: the main repo's .git. None (the default), and git says it cannot. */
    common: '',
    commands: [] as string[][],
    /** What `git status --porcelain` says in crew's worktree: changes not committed. */
    dirty: '',
    /** What it says in one worktree, in place of `dirty`: what the person's prep left there. */
    dirtyIn: new Map<string, string>(),
    /** Why `git status` fails in crew's worktree, when it does. */
    unreadable: '',
    /** Worktrees whose next `git worktree add` fails, with what git says: once each. */
    addFails: new Map<string, string>(),
    /** Worktrees `git worktree move` refuses, with what git says (locked, a submodule in it). */
    moveFails: new Map<string, string>(),
    /**
     * Worktrees whose next `git worktree remove` is cut part way (killed past its time, exit 143): one file under it
     * goes, `lost` its `.git` too, and git's entry stays. `denied`, as git does with a file it may not delete (a read-only
     * folder): one file goes, git's entry too, the `.git` file and the rest stay, and it fails (exit 255).
     */
    removeCut: new Map<string, 'kept' | 'lost' | 'denied'>(),
    /** `git worktree add <dir> <branch>` refused, as git does, while another worktree is on that branch. Off: every add goes. */
    addHeld: false,
    /** What it says in the person's checkout. */
    checkout: '',
    /** The checkout's branch, as `git symbolic-ref HEAD` says it. */
    ref: 'refs/heads/main',
    /** Commits whose merge conflicts, with the files that conflict; and the conflict a merge under way left. */
    conflicts: new Map<string, string[]>(),
    /**
     * What putting a change on a commit comes to (`merge-tree --merge-base A <onto> B`), by `<onto>:A..B` for that commit
     * alone, else by `A..B` on any, in place of the usual: 'same', the commit it goes on unchanged (it holds that change
     * already: the tree a test gave that commit); 'changed', a tree of its own; files, a clash on them.
     */
    changeOnto: new Map<string, 'same' | 'changed' | string[]>(),
    /** The trees `merge-tree` wrote: the two commits each merges. */
    trees: new Map<string, string[]>(),
    conflicted: [] as string[],
    /** Refs crew keeps of its own outside the branches (refs/crew/shelf/...), with the commit each points at. */
    refs: new Map<string, string>(),
    /** Branches `git update-ref` cannot move, with what git says (a .lock a git killed past its time left): they stay where they are. */
    refFails: new Map<string, string>(),
    /** What `git stash create` set aside, by the commit it made: what `git status` said then, less what `git add` left out. */
    stashed: new Map<string, string>(),
    /** The commit each of those was made on. */
    stashedOn: new Map<string, string>(),
    /** What git shows untracked after the next `git reset --hard`, as a .gitignore put back would: files it ignored till then. */
    unhidden: '',
    /** The set-asides `git stash apply` put back, in order; and those it fails on, with what git says (a CONFLICT puts it back marked). */
    applied: [] as string[],
    applyFails: new Map<string, string>(),
    /** What `mv` moved out of a worktree (where it went → where it was), and back. */
    movedOut: new Map<string, string>(),
    movedBack: [] as string[],
    /** What `git grep` finds in the test files (each line a path, a NUL, what matched); `listed`, the manifests `git ls-files` lists; `blobs`, what `git show HEAD:<path>` prints. */
    grep: '',
    listed: [] as string[],
    blobs: new Map<string, string>(),
    /**
     * What each commit (or tree) holds, by path, for crew's reading of files: `git diff --no-renames --name-status|--name-only -z
     * A B` compares two of them, `git rev-parse --verify --quiet <commit>:<path>` names a file's blob (exit 1: none there), and
     * `git cat-file blob` prints one. For a commit not here git cannot say (exit 128).
     */
    contents: new Map<string, Map<string, string>>(),
    /**
     * The remote's branches (one remote, whatever its name), each a line of commits as `branches` holds them: a fetch of
     * one copies it to its tracking ref (`refs/remotes/<remote>/<branch>` in `branches`), a push moves it forward.
     */
    remote: new Map<string, { sha: string; subject: string; files?: string[]; parents?: string[]; tree?: string; has?: string[] }[]>(),
    /** What `git config --get <key>` says: nothing set (exit 1) unless a test sets it. */
    config: new Map<string, string>(),
    /** Each `git push` crew ran, its words; `pushFails`, what git says while pushes fail (none: they go through). */
    pushes: [] as string[][],
    pushFails: '',
    /** A commit someone else pushes onto a remote branch just before crew's next push to it lands: git then refuses crew's. */
    raced: undefined as { branch: string; commit: { sha: string; subject: string } } | undefined,
    /** Each `git fetch` crew ran, its words and env; `fetchFails`, what git says while fetches fail (none: they go through, a branch the remote lacks aside). */
    fetches: [] as { argv: string[]; env?: Record<string, string> }[],
    fetchFails: '',
    /** A clone whose fetch refspecs leave the staging branch out (one branch, shallow, narrowed by hand): a push moves no tracking ref. */
    narrow: false,
    /** A git before 2.29: a fetch with --no-write-fetch-head is refused, as an unknown option. */
    old: false,
    /** The person's environment as `printenv <name>` tells it, where a test laid a remote: nothing set unless a test sets it. */
    env: new Map<string, string>(),
  }
  /** The paths the last `git add` left out (`:(exclude,literal)<path>`). */
  let excluded: string[] = []
  /** The person's test command as crew runs it: what it prints and how it exits, and each run's words and folder. */
  /** `leaves`: what git shows untracked where a run of the person's ran, after it (a prep that links the packages in). */
  /** `by`: what one command prints and how it exits, by its words joined with spaces, in place of the rest; `failsFor`, a command that cannot start. */
  /**
   * The Codex CLI on this machine for crew's own looks at it (its version, login, list of models and update check):
   * none unless a test lays one with a version. `calls` holds each of those runs; `atDoctor`, what crew kept of the model lists as each update check began; `doctorMs`, how long that check takes;
   * `during`, what happens elsewhere while one runs (the person pressing something in another session).
   */
  const codexCli = { version: '', loggedIn: true, models: '', doctor: '', doctorMs: 0, calls: [] as string[][], atDoctor: [] as unknown[], during: undefined as ((argv: string[]) => void) | undefined }
  /**
   * crew's own Cursor (cursor-agent), as a test sets it: no version, none on
   * this machine. Its checks (`--version`, `status`) and its runs, each with
   * the env crew gave it; a run prints what `answer` gives for it (stream-json
   * lines, stderr, an exit code), and with no answer prints nothing and fails.
   * One that `hangs` prints what it has and then neither writes nor ends (the
   * network gone, a prompt no one answers) till crew closes its stream:
   * `hanging` counts those still open. `gap`: the clock's ms before each of
   * its lines (a run at a long build between them). `left`: what a run left
   * running in its worktree out of its process group (a daemon), as lsof and
   * ps show it (its folder `dir`, its parent launchd), till crew kills it.
   */
  const cursorCli = {
    version: '',
    loggedIn: true,
    calls: [] as { argv: string[]; env?: Record<string, string> }[],
    /** Each run's argv, where it ran, its env, and the group script crew ran it in. */
    runs: [] as { argv: string[]; cwd?: string; env?: Record<string, string>; script?: string }[],
    answer: undefined as ((argv: readonly string[], cwd: string | undefined) => { lines?: string[]; stderr?: string; code?: number; hangs?: true; gap?: number } | undefined) | undefined,
    hanging: 0,
    left: { dir: '', pids: [] as string[], killed: [] as string[] },
  }
  /**
   * crew's own Antigravity (agy): what `agy models` and `agy usage` print
   * (`models` empty, or `signedOut`, is agy saying to sign in; a command that
   * is not on the disk does not start), and each role's run, which `answer`
   * answers as Cursor's does. Each call and run keeps the agy argv, its env,
   * the variables the shell in front of it takes out (`unset`) and the group
   * script crew ran it in (`script`).
   *
   * A run's `steps`, after its `lines`, in order: `out` lines on stdout, `err`
   * pieces on stderr as they are (a line may be cut between two), `sleep` the
   * clock's ms, `untilKilled` neither writing nor ending till crew sends TERM
   * to the process group of one of agy's commands (or closes its stream:
   * `hanging` counts those waiting). A group script that says agy's pid (as
   * crew's for agy does) prints `crew-agy-pid <pid>` first; `pid` '' prints
   * none. `kids`: agy's processes as `pgrep -P` and `ps -o pgid=` show them;
   * `sys`, the pgrep, ps and kill crew ran on agy's processes; `killed`, the
   * groups it sent TERM; `fails`, the one of them that fails.
   */
  const agyCli = {
    models: '',
    signedOut: false,
    usage: '',
    calls: [] as { argv: string[]; env?: Record<string, string>; unset: string[] }[],
    runs: [] as { argv: string[]; cwd?: string; env?: Record<string, string>; unset: string[]; stdin?: boolean; script?: string }[],
    answer: undefined as ((argv: readonly string[], cwd: string | undefined) => { lines?: string[]; stderr?: string; code?: number; hangs?: true; gap?: number; steps?: AgyStep[] } | undefined) | undefined,
    hanging: 0,
    pid: '4100',
    kids: [] as { pid: string; pgid: string }[],
    sys: [] as string[][],
    killed: [] as string[],
    fails: '' as '' | 'pgrep' | 'ps' | 'kill',
    /** Runs waiting till crew ends one of agy's commands. */
    waiting: [] as (() => void)[],
  }
  /** The agy argv and the names `env -u` takes out, from crew's argv in front of it (`… crew-agy-env /usr/bin/env -u N … agy …`). */
  const agyOf = (argv: readonly string[]): { argv: string[]; unset: string[] } => {
    let i = argv.indexOf('/usr/bin/env', argv.indexOf('crew-agy-env')) + 1
    const unset: string[] = []
    while (argv[i] === '-u') {
      unset.push(argv[i + 1] ?? '')
      i += 2
    }
    return { argv: argv.slice(i), unset }
  }
  /** What crew asked osascript to open, each run's script. */
  const opened: string[] = []
  const tests = { exitCode: 0, stdout: '', stderr: '', runs: [] as { argv: string[]; cwd?: string; env?: Record<string, string> }[], fails: '', ms: 0, leaves: '', by: new Map<string, { stdout: string; exitCode: number; cut?: true }>(), failsFor: '' }
  /**
   * GitHub's CLI as crew asks it how the CI runs on a commit stand (`gh run list --json`): what it prints and how it
   * exits; `missing`, no gh on this machine (it cannot start). `calls` holds each run's words and env. `answer`, when a
   * test sets it, answers each run by its words (crew's pull requests: list, create, view, merge; the repo's merge
   * settings); what it leaves undefined gets the rest. An answer with `deny` is a gh that did not run to an end, as
   * Claude Code says it (one stopped past its time, or another error).
   */
  const gh = {
    stdout: '[]',
    exitCode: 0,
    stderr: '',
    missing: false,
    calls: [] as { argv: string[]; env?: Record<string, string> }[],
    answer: undefined as ((argv: readonly string[]) => { stdout?: string; exitCode?: number; stderr?: string; deny?: string } | undefined) | undefined,
  }
  /** Writes under this path fail, as on a full disk; so do writes of store keys that start with `store`, and reads of those that start with `storeReads`. */
  const broken = { writes: '', reason: 'ENOSPC: no space left on device', reads: '', store: '', storeReads: '' }
  let shas = 0
  /**
   * Each branch's reflog, oldest first: the commits git moved it to. A branch a
   * test sets outright is one made anew, with a reflog of its own.
   */
  const reflogs = new Map<string, string[]>()
  const reflogOf = (branch: string): string[] => {
    const top = git.branches.get(branch)?.[0]?.sha
    if (top === undefined) return []
    const log = reflogs.get(branch) ?? []
    if (log.at(-1) === top) return log
    reflogs.set(branch, [top])
    return [top]
  }
  const nextSha = () => {
    shas += 1
    return (0xabc0000 + shas).toString(16).padStart(7, '0')
  }
  /** A blob's id for a content laid out in `contents`, one for each content as git's are, and back to its content. */
  const blobIds = new Map<string, string>()
  const blobOf = (text: string) => {
    const known = blobIds.get(text)
    if (known !== undefined) return known
    const id = `${'b'.repeat(28)}${String(blobIds.size).padStart(12, '0')}`
    blobIds.set(text, id)
    return id
  }
  /** A commit the full-stack made on a branch (crew's, by default the PRD's). */
  const commit = (subject: string, branch = 'crew/prd', files?: string[]) => {
    const moves = reflogOf(branch)
    const sha = nextSha()
    git.branches.set(branch, [{ sha, subject, ...(files === undefined ? {} : { files }) }, ...(git.branches.get(branch) ?? [])])
    reflogs.set(branch, [...moves, sha])
    return sha
  }
  /** The branch moved back to one of its commits, as `git reset --hard` does: the commits above it are on it no more. */
  const reset = (sha: string, branch = 'crew/prd') => {
    const moves = reflogOf(branch)
    const cs = git.branches.get(branch) ?? []
    git.branches.set(branch, cs.slice(Math.max(0, cs.findIndex(c => c.sha === sha))))
    reflogs.set(branch, [...moves, sha])
  }
  /** The branch's newest commit made again, as `git commit --amend` does: a new commit in its place. */
  const amend = (subject: string, branch = 'crew/prd') => {
    const moves = reflogOf(branch)
    const sha = nextSha()
    git.branches.set(branch, [{ sha, subject }, ...(git.branches.get(branch) ?? []).slice(1)])
    reflogs.set(branch, [...moves, sha])
    return sha
  }
  on('process.run', async (_$, e) => {
    const argv = (e as { argv: string[] }).argv
    const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const fail = (stderr = '') => ({ value: { exitCode: 1, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    // agy's processes as crew looks at them, to end the background commands agy waits on: its children, each one's process group, TERM to a group.
    const agyGroupOf = (pid: string): string | undefined => (pid === agyCli.pid ? agyCli.pid : agyCli.kids.find(k => k.pid === pid)?.pgid)
    if (argv[0] === '/usr/bin/pgrep' || (argv[0] === '/bin/ps' && argv.length === 5 && argv[1] === '-o' && argv[2] === 'pgid=' && argv[3] === '-p' && agyGroupOf(argv[4] ?? '') !== undefined) || (argv[0] === '/bin/kill' && argv.length === 4 && argv[1] === '-TERM' && argv[2] === '--' && [agyCli.pid, ...agyCli.kids.map(k => k.pgid)].includes((argv[3] ?? '').slice(1)))) {
      agyCli.sys.push([...argv])
      if (argv[0] === '/usr/bin/pgrep') {
        if (agyCli.fails === 'pgrep') return { value: { exitCode: 2, stdout: '', stderr: 'pgrep: illegal option', isStdoutTruncated: false, isStderrTruncated: false } }
        const kids = argv[1] === '-P' && argv[2] === agyCli.pid ? agyCli.kids.map(k => k.pid) : []
        return kids.length === 0 ? { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } : ok(`${kids.join('\n')}\n`)
      }
      if (argv[0] === '/bin/ps') return agyCli.fails === 'ps' ? fail() : ok(`${(agyGroupOf(argv[4] ?? '') ?? '').padStart(5)}\n`)
      if (agyCli.fails === 'kill') return fail('kill: Operation not permitted')
      const group = (argv[3] ?? '').slice(1)
      agyCli.killed.push(group)
      agyCli.kids = agyCli.kids.filter(k => k.pgid !== group)
      for (const wake of agyCli.waiting.splice(0)) wake()
      return ok()
    }
    // crew's own agy, asked whether it is signed in and how much of its usage is left.
    if (argv[3] === 'crew-agy-env') {
      const init = (e as { init?: { env?: Record<string, string> } }).init
      const run = agyOf(argv)
      agyCli.calls.push({ argv: run.argv, unset: run.unset, ...(init?.env === undefined ? {} : { env: { ...init.env } }) })
      if (!disk.has(resolve(run.argv[0] ?? ''))) return { deny: `spawn ${run.argv[0] ?? ''} ENOENT` }
      if (run.argv[1] === 'models') return ok(agyCli.signedOut || agyCli.models === '' ? 'Fetching available models...\nPlease sign in to view available models\n' : agyCli.models)
      if (run.argv[1] === 'usage') return ok(agyCli.usage)
      return fail(`unknown command '${run.argv[1] ?? ''}'`)
    }
    // crew's own Cursor, asked whether it is here and signed in.
    if (/(^|\/)cursor-agent$/.test(argv[0] ?? '')) {
      const init = (e as { init?: { env?: Record<string, string> } }).init
      cursorCli.calls.push({ argv: [...argv], ...(init?.env === undefined ? {} : { env: { ...init.env } }) })
      if (cursorCli.version === '') return { deny: `spawn ${argv[0] ?? ''} ENOENT` }
      if (argv[1] === '--version') return ok(`${cursorCli.version}\n`)
      if (argv[1] === 'status') return ok(cursorCli.loggedIn ? '✓ Logged in as someone\n' : 'Not logged in\n')
      return fail(`unknown command '${argv[1] ?? ''}'`)
    }
    // crew keeps the Mac awake while it works: not the person's command, nor git's. Ending at once, it is not tried again.
    if (argv[0] === '/usr/bin/caffeinate') {
      awake.push([...argv])
      return ok()
    }
    // QA's check: what crew runs around the app it starts, apart from the person's test command and git.
    // crew moving files a task's .gitignore hid out of a worktree, and back: git no longer shows them there.
    if (argv[0] === '/bin/mv') {
      const [from = '', to = ''] = argv.slice(-2)
      const dir = [...git.worktrees.keys(), ...git.dirtyIn.keys()].find(d => from.startsWith(`${d}/`))
      if (dir !== undefined) {
        const rel = from.slice(dir.length + 1)
        const now = (git.dirtyIn.get(dir) ?? git.dirty).split('\n').filter(l => l.trim() !== '' && l !== `?? ${rel}` && l !== `?? ${rel}/` && l !== `?? "${rel}"`)
        const text = now.length === 0 ? '' : `${now.join('\n')}\n`
        if (git.dirtyIn.has(dir)) git.dirtyIn.set(dir, text)
        else git.dirty = text
        git.movedOut.set(to, from)
      } else if (git.movedOut.has(from)) git.movedBack.push(to)
      return ok()
    }
    if (['/usr/bin/curl', '/usr/sbin/lsof', '/bin/kill', '/bin/mkdir', '/bin/rm', '/bin/cp', '/bin/ps', '/bin/chmod'].includes(argv[0] ?? '')) {
      app.calls.push([...argv])
      if (slow.run.ms > 0 && argv[0] === slow.run.argv0) {
        const ms = slow.run.ms
        slow.run.ms = 0
        slow.run.held += 1
        await clock.sleep(ms)
      }
      // What a Cursor run left running in its worktree: lsof names its folder, ps says launchd holds it and that it just started, kill ends it.
      if (cursorCli.left.pids.length > 0) {
        const { left } = cursorCli
        if (argv[0] === '/usr/sbin/lsof' && argv.includes('pn')) return ok(left.pids.map(p => `p${p}\nn${left.dir}\n`).join(''))
        if (argv[0] === '/bin/ps' && argv.includes('-A')) return ok(left.pids.map(p => `${p} 1 ${p} 00:01\n`).join(''))
        const target = (argv[argv.length - 1] ?? '').replace(/^-/, '')
        if (argv[0] === '/bin/kill' && left.pids.includes(target)) {
          left.pids = left.pids.filter(p => p !== target)
          left.killed.push(target)
          return ok()
        }
      }
      if (argv[0] === '/usr/bin/curl') return app.up ? ok('200') : { value: { exitCode: 7, stdout: '000', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      // Every listener, for the ports in use; or the ids listening on the app's port.
      if (argv[0] === '/usr/sbin/lsof' && argv.includes('-Fn')) return ok(app.ports.map((port, i) => `p${9000 + i}\nn*:${port}\n`).join(''))
      // Docker's own program listens on the app's port too while the app is up.
      if (argv[0] === '/usr/sbin/lsof') return ok((app.up ? ['4242', ...app.others] : []).map(x => `${x}\n`).join(''))
      // How long each process has run: the app since crew started it, the others for days.
      if (argv[0] === '/bin/ps') {
        const ids = (argv[argv.length - 1] ?? '').split(',')
        const ran = Math.floor((clock.now() - app.since) / 1000)
        const mmss = `${String(Math.floor(ran / 60)).padStart(2, '0')}:${String(ran % 60).padStart(2, '0')}`
        return ok(ids.map(id => (id === '4242' ? `${id} ${mmss}` : app.others.includes(id) ? `${id} 3-04:05:06` : '')).filter(x => x !== '').map(x => `  ${x}\n`).join(''))
      }
      if (argv[0] === '/bin/kill') {
        app.up = false
        app.stop?.()
        return ok()
      }
      if (argv[0] === '/bin/cp') {
        if (app.cpFails) return fail('cp: No space left on device')
        const [from = '', to = ''] = argv.slice(-2)
        const v = disk.get(from)
        if (v !== undefined) disk.set(to, v)
        return ok()
      }
      if (argv[0] === '/bin/rm') for (const f of argv.slice(3)) disk.delete(f)
      return ok()
    }
    if (argv[0] === 'codex' && codexCli.version !== '' && ['--version', 'login', 'debug', 'doctor'].includes(argv[1] ?? '')) {
      codexCli.calls.push([...argv])
      codexCli.during?.([...argv])
      if (argv[1] === '--version') return ok(`codex-cli ${codexCli.version}\n`)
      if (argv[1] === 'login') return codexCli.loggedIn ? ok('Logged in using ChatGPT\n') : fail('Not logged in\n')
      if (argv[1] === 'debug') return codexCli.models === '' ? fail('no model list here') : ok(codexCli.models)
      // What crew had kept of the model lists as Codex's slower check began.
      codexCli.atDoctor.push(store.has('models') ? JSON.parse(JSON.stringify(store.get('models'))) : undefined)
      if (codexCli.doctorMs > 0) await clock.sleep(codexCli.doctorMs)
      return codexCli.doctor === '' ? fail("unrecognized subcommand 'doctor'") : ok(codexCli.doctor)
    }
    // crew reading which models are newest (Claude's aliases, Codex's list and its update check): none here, so it keeps what it knew.
    if (argv.includes('--safe-mode') || (argv[0] === 'codex' && (argv[1] === 'debug' || argv[1] === 'doctor'))) return fail('no model list here')
    // crew's run of the person's stop command for the app (CREW_QA=1): the app it left in the background goes down.
    const runInit = (e as { init?: { cwd?: string; env?: Record<string, string> } }).init
    if (argv[0] !== 'git' && runInit?.env?.CREW_QA === '1') {
      app.stops.push({ argv: [...argv], ...(runInit.cwd === undefined ? {} : { cwd: runInit.cwd }), ...(runInit.env === undefined ? {} : { env: { ...runInit.env } }) })
      app.up = false
      app.stop?.()
      return ok('Container app Removed\n')
    }
    // GitHub's CLI, as crew asks it how the CI runs on what it pushed to staging.
    if (argv[0] === 'gh') {
      gh.calls.push({ argv: [...argv], ...(runInit?.env === undefined ? {} : { env: { ...runInit.env } }) })
      if (gh.missing) return { deny: 'spawn gh ENOENT' }
      const said = gh.answer?.(argv)
      if (said?.deny !== undefined) return { deny: said.deny }
      if (said !== undefined) return { value: { exitCode: said.exitCode ?? 0, stdout: said.stdout ?? '', stderr: said.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
      return { value: { exitCode: gh.exitCode, stdout: gh.stdout, stderr: gh.stderr, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // crew asking whether the person set GIT_SSH or GIT_SSH_COMMAND, where a test laid a remote (its branches there, or its address): as `env` says.
    if (argv[0] === 'printenv' && (git.remote.size > 0 || git.config.has('remote.origin.url'))) {
      const value = git.env.get(argv[1] ?? '')
      return { value: { exitCode: value === undefined ? 1 : 0, stdout: value === undefined ? '' : `${value}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    git.commands.push([...argv])
    // What crew asks the Mac's browser to open (`open location "<url>"` through osascript), kept by its words; the run goes on as before.
    if (argv[0] === 'osascript') opened.push(String((e as { init?: { stdin?: string } }).init?.stdin ?? ''))
    if (argv[0] !== 'git') {
      // Anything but git is the person's test command.
      const init = (e as { init?: { cwd?: string; env?: Record<string, string> } }).init
      tests.runs.push({ argv: [...argv], ...(init?.cwd === undefined ? {} : { cwd: init.cwd }), ...(init?.env === undefined ? {} : { env: init.env }) })
      if (tests.fails !== '') return { deny: tests.fails }
      if (tests.failsFor !== '' && argv.join(' ') === tests.failsFor) return { deny: `spawn ${argv[0] ?? ''} ENOENT` }
      const own = tests.by.get(argv.join(' '))
      if (own !== undefined) return { value: { exitCode: own.exitCode, stdout: own.stdout, stderr: '', isStdoutTruncated: own.cut === true, isStderrTruncated: false } }
      // A run that takes this long, by the test's clock, so requests can meet one under way.
      if (tests.ms > 0) await clock.sleep(tests.ms)
      if (tests.leaves !== '' && init?.cwd !== undefined) git.dirtyIn.set(init.cwd, tests.leaves)
      // Unless a test says what the run prints, every test case on the board passes, named by its id.
      const board = JSON.parse(boardOn(disk) ?? '{"prd_items":[]}') as { prd_items: { test_cases?: { id: string }[] }[] }
      const all = board.prd_items.flatMap(i => i.test_cases ?? []).map(c => `✓ ${c.id} passes`).join('\n')
      return { value: { exitCode: tests.exitCode, stdout: tests.stdout === '' ? all : tests.stdout, stderr: tests.stderr, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // `-c name=value` settings come first, then `-C <dir>`.
    let at = 1
    while (argv[at] === '-c') at += 2
    if (argv[at] !== '-C') return fail('no -C')
    const dir = argv[at + 1] ?? ''
    // `worktree add --quiet` adds as `worktree add` does, only without its progress lines.
    // A worktree's git crew hardens (`--git-dir=` its entry under the main repo's .git/worktrees, `--work-tree=` the folder) runs as the same git in that folder.
    const lead: string[] = []
    for (const x of argv.slice(at + 2)) {
      if (lead.length >= 2 || !/^--(git-dir|work-tree)=/.test(x)) break
      lead.push(x)
    }
    const tree = lead.find(x => x.startsWith('--work-tree='))?.slice('--work-tree='.length)
    const entry = lead.find(x => x.startsWith('--git-dir='))?.slice('--git-dir='.length)
    if (tree !== undefined && tree !== dir) return fail(`--work-tree ${tree} is not ${dir}`)
    if (entry !== undefined && (git.common === '' || !entry.startsWith(`${git.common}/worktrees/`))) return fail(`--git-dir ${entry} is no worktree entry of ${git.common}`)
    const said = argv.slice(at + 2 + lead.length)
    // `-c status.showUntrackedFiles=<v>` after -C (crew's removal of an earlier PRD's worktree): the setting the git run takes, kept apart.
    const untrackedSaid = said[0] === '-c' && (said[1] ?? '').startsWith('status.showUntrackedFiles=') ? (said[1] ?? '').slice('status.showUntrackedFiles='.length) : undefined
    const given = untrackedSaid === undefined ? said : said.slice(2)
    /** Whether git lists untracked files where it is not told: as the setting given, or the repo's own (`git.config`). */
    const untrackedShown = (untrackedSaid ?? git.config.get('status.showUntrackedFiles')) !== 'no'
    const args = given[0] === 'worktree' && given[1] === 'add' ? given.filter((x, i) => i < 2 || x !== '--quiet') : given
    // `after`: only a call made once crew has read a store key starting so (`seen`), the step of one flow that comes next: another
    // reading the same ref before then goes on. (The hook does not see who called: Claude Code's own frames fill the stack it gets.)
    // Each call naming `has` while one waits to be held is counted (`looks`), and the one held is which of them (`at`), so a test
    // can say which one it held of several alike.
    if (slow.git.ms > 0 && slow.git.has !== '' && args.join(' ').includes(slow.git.has)) {
      slow.git.looks = (slow.git.looks ?? 0) + 1
      if (slow.git.after === undefined || slow.git.seen === true) {
        const ms = slow.git.ms
        slow.git.ms = 0
        slow.git.held += 1
        slow.git.at = slow.git.looks
        await clock.sleep(ms)
      }
    }
    if (!git.repo) return fail('fatal: not a git repository')
    const top = (name: string) => git.branches.get(name)?.[0]?.sha
    // A setting, as `git config --get` reads it: exit 1 with nothing printed when it is not set.
    if (args[0] === 'config' && args[1] === '--get') {
      const v = git.config.get(args[2] ?? '')
      return v === undefined ? { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } : ok(`${v}\n`)
    }
    // One commit's line: the commits beneath it, from the first line (branch, tracking ref or commit-tree's) that holds it.
    const beneath = (sha: string) => {
      const cs = [...git.branches.values()].find(x => x.some(c => c.sha === sha))
      return cs === undefined ? undefined : cs.slice(cs.findIndex(c => c.sha === sha))
    }
    // A fetch of one branch of the remote a test laid: its tracking ref takes the remote's line. Any other is not known here.
    if (args[0] === 'fetch') {
      git.fetches.push({ argv: [...argv], ...(runInit?.env === undefined ? {} : { env: { ...runInit.env } }) })
      if (git.old && args.includes('--no-write-fetch-head'))
        return { value: { exitCode: 129, stdout: '', stderr: "error: unknown option `no-write-fetch-head'\nusage: git fetch [<options>] [<repository> [<refspec>...]]\n", isStdoutTruncated: false, isStderrTruncated: false } }
      if (git.fetchFails !== '') return { value: { exitCode: 128, stdout: '', stderr: git.fetchFails, isStdoutTruncated: false, isStderrTruncated: false } }
      const spec = /^\+?refs\/heads\/(.+):(refs\/remotes\/.+)$/.exec(args.at(-1) ?? '')
      const line = spec === null ? undefined : git.remote.get(spec[1] ?? '')
      // A branch the remote does not have, as git says it.
      if (spec !== null && line === undefined) return { value: { exitCode: 128, stdout: '', stderr: `fatal: couldn't find remote ref refs/heads/${spec[1] ?? ''}\n`, isStdoutTruncated: false, isStderrTruncated: false } }
      if (spec === null || line === undefined) return fail(`unknown: ${args.join(' ')}`)
      git.branches.set(spec[2] ?? '', [...line])
      return ok()
    }
    // A push of one commit to a branch of the remote: refused (git's porcelain line) unless it holds what the branch has;
    // on its way, the tracking ref moves with it.
    if (args[0] === 'push') {
      git.pushes.push([...argv])
      if (git.pushFails !== '') return fail(git.pushFails)
      const [remote = '', spec = ''] = args.slice(-2)
      const to = /^([0-9a-f]{7,64}):refs\/heads\/(.+)$/.exec(spec)
      if (to === null) return fail(`error: src refspec ${spec} does not match any`)
      const [sha = '', branch = ''] = [to[1], to[2]]
      if (git.raced !== undefined && git.raced.branch === branch) {
        git.remote.set(branch, [git.raced.commit, ...(git.remote.get(branch) ?? [])])
        git.raced = undefined
      }
      const line = beneath(sha)
      if (line === undefined) return fail(`error: src refspec ${sha} does not match any`)
      const there = git.remote.get(branch)?.[0]?.sha
      if (there !== undefined && !line.some(c => c.sha === there))
        return { value: { exitCode: 1, stdout: `To ${remote}\n!\t${spec}\t[rejected] (fetch first)\nDone\n`, stderr: `error: failed to push some refs to '${remote}'\n`, isStdoutTruncated: false, isStderrTruncated: false } }
      git.remote.set(branch, [...line])
      if (!git.narrow) {
        git.branches.set(`refs/remotes/${remote}/${branch}`, [...line])
        git.branches.delete(`commit@${sha}`)
      }
      return ok(`To ${remote}\n \t${spec}\t${there ?? '0000000'}..${sha.slice(0, 7)}\nDone\n`)
    }
    if (args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return ok('true\n')
    if (args[0] === 'rev-parse' && args.includes('--git-common-dir')) return git.common === '' ? fail(`unknown: ${args.join(' ')}`) : ok(`${git.common}\n`)
    if (args[0] === 'rev-parse' && args[1] === '--verify') {
      const name = args[3] ?? ''
      // A file at a commit (`<commit>:<path>`) whose files a test laid out: its blob, or none there (exit 1); git cannot say for another.
      const fileAt = /^([0-9a-f]{7,64}):(.+)$/.exec(name)
      if (fileAt !== null) {
        const held = git.contents.get(fileAt[1] ?? '')
        if (held === undefined) return { value: { exitCode: 128, stdout: '', stderr: `fatal: bad revision '${name}'`, isStdoutTruncated: false, isStderrTruncated: false } }
        const text = held.get(fileAt[2] ?? '')
        return text === undefined ? fail() : ok(`${blobOf(text)}\n`)
      }
      // In a worktree, HEAD is the worktree's own branch.
      const head = dir !== ROOT && git.worktrees.has(dir) ? (git.worktrees.get(dir) ?? 'HEAD') : 'HEAD'
      if (name === 'HEAD^{commit}' || name === 'HEAD') return top(head) === undefined ? fail() : ok(`${top(head)}\n`)
      // crew's own refs, and the commit a set-aside was made on.
      if (name.startsWith('refs/crew/')) return git.refs.has(name) ? ok(`${git.refs.get(name) ?? ''}\n`) : fail()
      if (name.endsWith('^1') && git.stashedOn.has(name.slice(0, -2))) return ok(`${git.stashedOn.get(name.slice(0, -2)) ?? ''}\n`)
      // A commit's first parent: the one it says, or the one beneath it on its line; a merge's second, the one it says.
      const parentOf = /^([0-9a-f]{7,40})\^([12])(\^\{commit\})?$/.exec(name)
      if (parentOf !== null) {
        const line = [...git.branches.values()].find(cs => cs.some(c => c.sha === parentOf[1])) ?? []
        const i = line.findIndex(c => c.sha === parentOf[1])
        const p = parentOf[2] === '2' ? line[i]?.parents?.[1] : (line[i]?.parents?.[0] ?? line[i + 1]?.sha)
        return p === undefined ? fail() : ok(`${p}\n`)
      }
      // A commit's tree, for one a test gave a tree (the same content as another's under a commit of its own: squashed, picked, rebased); none for any other.
      const treeOf = /^(.+)\^\{tree\}$/.exec(name)
      if (treeOf !== null) {
        const r = treeOf[1] ?? ''
        const c = git.branches.get(r.replace('refs/heads/', ''))?.[0] ?? [...git.branches.values()].flat().find(x => x.sha === r)
        return c?.tree === undefined ? fail() : ok(`${c.tree}\n`)
      }
      const branch = name.replace('refs/heads/', '').replace('^{commit}', '')
      // A commit by its short id, as crew's log keeps it, or its full one: the one commit it names, in full.
      if (!git.branches.has(branch) && /^[0-9a-f]{7,64}$/.test(branch)) {
        const named = [...new Set([...git.branches.values()].flat().map(c => c.sha))].filter(sha => sha.startsWith(branch))
        return named.length === 1 ? ok(`${named[0] ?? ''}\n`) : fail()
      }
      return git.branches.has(branch) ? ok(`${top(branch) ?? 'x'}\n`) : fail()
    }
    // The remote's HEAD: none kept here (a repo cloned long ago, or fetched by one branch).
    if (args[0] === 'symbolic-ref' && args.some(a => a.startsWith('refs/remotes/'))) return fail()
    // A worktree's HEAD is its own branch; detached, a line of its own that is no branch.
    if (args[0] === 'symbolic-ref') return dir !== ROOT && git.worktrees.has(dir) ? (DETACHED.test(git.worktrees.get(dir) ?? '') ? fail() : ok(`refs/heads/${git.worktrees.get(dir) ?? ''}\n`)) : git.ref === '' ? fail() : ok(`${git.ref}\n`)
    if (args[0] === 'checkout' && args[1] === '--detach') {
      // At the commit given (and those beneath it), or where the worktree is.
      const at2 = args.slice(2).find(a => !a.startsWith('-'))
      const branch = git.worktrees.get(dir) ?? 'HEAD'
      const head = `HEAD@${dir}`
      const line = at2 === undefined ? undefined : [...git.branches.values()].find(cs => cs.some(c => c.sha === at2))
      if (at2 !== undefined && line === undefined) return fail(`fatal: reference is not a tree: ${at2}`)
      git.branches.set(head, line === undefined ? [...(git.branches.get(branch) ?? [])] : line.slice(line.findIndex(c => c.sha === at2)))
      git.worktrees.set(dir, head)
      return ok()
    }
    if (args[0] === 'checkout') {
      const branch = args.at(-1) ?? ''
      if (!git.branches.has(branch)) return fail(`error: pathspec '${branch}' did not match`)
      const was = git.worktrees.get(dir) ?? ''
      if (DETACHED.test(was)) git.branches.delete(was)
      git.worktrees.set(dir, branch)
      return ok()
    }
    // A ref of crew's own: set to the commit given.
    if (args[0] === 'update-ref' && (args[1] ?? '').startsWith('refs/crew/')) {
      git.refs.set(args[1] ?? '', args[2] ?? '')
      return ok()
    }
    // Staged, but what the pathspecs leave out.
    if (args[0] === 'add') {
      excluded = args.filter(a => a.startsWith(':(exclude,literal)')).map(a => a.slice(':(exclude,literal)'.length))
      return ok()
    }
    const statusIn = (d: string) => (d === ROOT ? git.checkout : (git.dirtyIn.get(d) ?? git.dirty))
    // git shows a name with a space quoted; the pathspec names the file itself.
    const leftOut = (line: string) => line.startsWith('?? ') && (excluded.includes(line.slice(3)) || (line.slice(3).startsWith('"') && excluded.includes(line.slice(4, -1))))
    // A commit of what was staged, made apart from the stash list on the commit HEAD is at; nothing to set aside, nothing printed.
    if (args[0] === 'stash' && args[1] === 'create') {
      const staged = statusIn(dir).split('\n').filter(l => l.trim() !== '' && !leftOut(l))
      if (staged.length === 0) return ok('')
      const sha = nextSha()
      git.stashed.set(sha, `${staged.join('\n')}\n`)
      const head = dir !== ROOT && git.worktrees.has(dir) ? (git.worktrees.get(dir) ?? 'HEAD') : 'HEAD'
      git.stashedOn.set(sha, top(head) ?? '')
      return ok(`${sha}\n`)
    }
    // The index put back as HEAD has it: nothing staged, the worktree as it was.
    if (args[0] === 'reset' && args[1] === '--quiet') return ok()
    // The worktree put back as its branch holds it: what was staged is gone; what git add left out stays, and so does what a
    // .gitignore put back no longer ignores.
    if (args[0] === 'reset' && args[1] === '--hard' && args.at(-1) === 'HEAD') {
      if (dir === ROOT) return ok()
      const kept = [...statusIn(dir).split('\n').filter(l => leftOut(l)), ...git.unhidden.split('\n').filter(l => l.trim() !== '')]
      git.unhidden = ''
      const now = kept.length === 0 ? '' : `${kept.join('\n')}\n`
      if (git.dirtyIn.has(dir)) git.dirtyIn.set(dir, now)
      else git.dirty = now
      return ok()
    }
    // A set-aside put back in the worktree: what it holds shows changed there again.
    if (args[0] === 'stash' && args[1] === 'apply') {
      const sha = args[2] ?? ''
      const said = git.applyFails.get(sha)
      const back = () => {
        const lines = [...statusIn(dir).split('\n'), ...(git.stashed.get(sha) ?? '').split('\n')].filter(l => l.trim() !== '')
        const text = lines.length === 0 ? '' : `${[...new Set(lines)].join('\n')}\n`
        if (git.dirtyIn.has(dir)) git.dirtyIn.set(dir, text)
        else git.dirty = text
        git.applied.push(sha)
      }
      if (said === undefined) {
        back()
        return ok()
      }
      if (said.includes('CONFLICT')) {
        back()
        return { value: { exitCode: 1, stdout: said, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }
      return fail(said)
    }
    // What a set-aside holds, against the commit it was made on.
    if (args[0] === 'diff' && args[1] === `${args[2] ?? ''}^1` && git.stashed.has(args[2] ?? '')) return ok(`diff --git (crew 收起來的) ${args[2] ?? ''}\n${git.stashed.get(args[2] ?? '') ?? ''}`)
    if (args[0] === 'update-ref' && args[1] === '-d') {
      git.branches.delete((args[2] ?? '').replace('refs/heads/', ''))
      return ok()
    }
    if (args[0] === 'update-ref') {
      // Moved from the commit it was at only, to the commit given and those beneath it; made only where it is not, for an empty one.
      const branch = (args[1] ?? '').replace('refs/heads/', '')
      const [to, from] = [args[2] ?? '', args[3] ?? '']
      const stuck = git.refFails.get(branch)
      if (stuck !== undefined) return fail(stuck)
      if (from === '' && git.branches.has(branch)) return fail(`fatal: cannot lock ref 'refs/heads/${branch}': reference already exists`)
      if (from !== '' && top(branch) !== from) return fail(`fatal: cannot lock ref 'refs/heads/${branch}': is at ${top(branch) ?? ''} but expected ${from}`)
      const line = [...git.branches.values()].find(cs => cs.some(c => c.sha === to))
      if (line === undefined) return fail(`fatal: ${to}: not a valid SHA1`)
      git.branches.set(branch, line.slice(line.findIndex(c => c.sha === to)))
      reflogs.set(branch, [...reflogOf(branch), to])
      // A commit-tree's line is no branch once a branch holds it.
      git.branches.delete(`commit@${to}`)
      return ok()
    }
    // A merge in a worktree: its branch takes the commit and those beneath it, under a merge commit of its own;
    // a commit a test said conflicts leaves the files in conflict instead.
    if (args[0] === 'merge' && args[1] === '--no-ff') {
      const branch = git.worktrees.get(dir) ?? 'HEAD'
      const sha = args.at(-1) ?? ''
      const clash = git.conflicts.get(sha)
      if (clash !== undefined) {
        git.conflicted = [...clash]
        return fail(`CONFLICT (content): Merge conflict in ${clash[0] ?? ''}`)
      }
      const line = [...git.branches.values()].find(cs => cs.some(c => c.sha === sha))
      if (line === undefined) return fail(`merge: ${sha} - not something we can merge`)
      const mine = git.branches.get(branch) ?? []
      const theirs = line.slice(line.findIndex(c => c.sha === sha)).filter(c => !mine.some(m => m.sha === c.sha))
      const moves = reflogOf(branch)
      const merged = nextSha()
      git.branches.set(branch, [{ sha: merged, subject: args[args.indexOf('-m') + 1] ?? 'merge', parents: [mine[0]?.sha ?? '', sha] }, ...theirs, ...mine])
      reflogs.set(branch, [...moves, merged])
      return ok()
    }
    if (args[0] === 'merge' && args[1] === '--abort') {
      git.conflicted = []
      return ok()
    }
    if (args[0] === 'merge' && args[1] === '--ff-only') {
      // Forward only: the branch named must hold this branch's newest commit.
      const branch = git.worktrees.get(dir) ?? 'HEAD'
      const to = (args.at(-1) ?? '').replace('refs/heads/', '')
      // A branch, or a commit (one commit-tree made): the line beneath it.
      const held = [...git.branches.values()].find(cs => cs.some(c => c.sha === to))
      const line = git.branches.get(to) ?? (held === undefined ? [] : held.slice(held.findIndex(c => c.sha === to)))
      const head = git.branches.get(branch)?.[0]?.sha
      if (head === undefined || !line.some(c => c.sha === head)) return fail('fatal: Not possible to fast-forward, aborting.')
      git.branches.set(branch, [...line])
      git.branches.delete(`commit@${line[0]?.sha ?? ''}`)
      return ok()
    }
    if (args[0] === 'reset' && args[1] === '--hard') {
      reset(args.at(-1) ?? '', git.worktrees.get(dir) ?? 'HEAD')
      return ok()
    }
    if (args[0] === 'diff' && args[1] === '--name-only') return ok(git.conflicted.join('\n'))
    // The worktrees git lists (`worktree list --porcelain`): the checkout's own first, then each one added, on its branch.
    if (args[0] === 'worktree' && args[1] === 'list' && args[2] === '--porcelain')
      return ok(`${[`worktree ${ROOT}\nHEAD ${git.branches.get('HEAD')?.[0]?.sha ?? ''}\nbranch refs/heads/main`, ...[...git.worktrees].map(([p, b]) => `worktree ${p}\nHEAD ${git.branches.get(b)?.[0]?.sha ?? ''}\n${DETACHED.test(b) ? 'detached' : `branch refs/heads/${b}`}`)].join('\n\n')}\n`)
    if (args[0] === 'worktree' && args[1] === 'add') {
      const fresh = args[2] === '-b'
      // Detached at a commit: a line of its own, from the branch that holds it.
      const detach = args[2] === '--detach'
      const branch = detach ? `HEAD@${args[3] ?? ''}` : (args[3] ?? '')
      const at2 = fresh ? (args[4] ?? '') : detach ? (args[3] ?? '') : (args[2] ?? '')
      if (detach) {
        const sha = args[4] ?? ''
        const line = [...git.branches.values()].find(cs => cs.some(c => c.sha === sha)) ?? []
        git.branches.set(branch, line.slice(Math.max(0, line.findIndex(c => c.sha === sha))))
      }
      if (fresh) {
        // The new branch starts at the commit given, with the history beneath it.
        const from = args[5] ?? 'HEAD'
        // From a branch by its ref: its newest commit.
        const named = from.startsWith('refs/heads/') ? git.branches.get(from.slice('refs/heads/'.length)) : undefined
        const line = named ?? [...git.branches.values()].find(cs => cs.some(c => c.sha === from)) ?? git.branches.get('HEAD') ?? []
        git.branches.set(branch, named !== undefined ? [...named] : line.slice(Math.max(0, line.findIndex(c => c.sha === from))))
      }
      const refused = git.addFails.get(at2)
      if (refused !== undefined) {
        git.addFails.delete(at2)
        return fail(refused)
      }
      const holder = git.addHeld && !fresh && !detach ? [...git.worktrees].find(([p, b]) => b === branch && p !== at2) : undefined
      if (holder !== undefined) return fail(`fatal: '${branch}' is already used by worktree at '${holder[0]}'`)
      // A worktree deleted by hand is still on git's list: refused, as git does, till that entry is removed.
      if (git.worktrees.has(at2) && !disk.has(`${at2}/.git`)) return fail(`fatal: '${at2}' is a missing but already registered worktree;\nuse 'add -f' to override, or 'prune' or 'remove' to clear`)
      git.worktrees.set(at2, branch)
      const entry = git.entries ? (at2.split('/').at(-1) ?? 'x') : 'x'
      // Through a link on the way, as git writes it: a worktree's folder may be one.
      disk.set(resolve(`${at2}/.git`), `gitdir: ${ROOT}/.git/worktrees/${entry}`)
      if (git.entries) disk.set(`${ROOT}/.git/worktrees/${entry}/gitdir`, `${at2}/.git\n`)
      return ok()
    }
    if (args[0] === 'worktree' && args[1] === 'remove') {
      // Refused, as git does, while anything in it is not committed, unless forced.
      const forced = args[2] === '--force'
      const at2 = (forced ? args[3] : args[2]) ?? ''
      // git's own look is a status: ignored files never count, untracked ones as the setting says.
      const counted = (git.dirtyIn.get(at2) ?? git.dirty)
        .split('\n')
        .filter(l => !l.startsWith('!! ') && !(l.startsWith('?? ') && !untrackedShown))
        .join('\n')
      if (!forced && counted !== '') return fail(`fatal: '${at2}' contains modified or untracked files, use --force to delete it`)
      const cutShort = git.removeCut.get(at2)
      if (cutShort !== undefined) {
        git.removeCut.delete(at2)
        const one = [...disk.keys()].find(k => k.startsWith(`${at2}/`) && k !== `${at2}/.git`)
        if (one !== undefined) disk.delete(one)
        if (cutShort === 'lost') disk.delete(`${at2}/.git`)
        if (cutShort === 'denied') {
          git.worktrees.delete(at2)
          git.dirtyIn.delete(at2)
          return { value: { exitCode: 255, stdout: '', stderr: `error: failed to delete '${at2}/locked': Permission denied\n`, isStdoutTruncated: false, isStderrTruncated: false } }
        }
        return { value: { exitCode: 143, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }
      git.dirtyIn.delete(at2)
      git.worktrees.delete(at2)
      // The folder goes whole, as git removes it.
      for (const k of [...disk.keys()]) if (k.startsWith(`${at2}/`)) disk.delete(k)
      return ok()
    }
    // A worktree renamed: git's entry and the folder with all it holds, to where it is said; refused for one git does not list.
    if (args[0] === 'worktree' && args[1] === 'move') {
      const [from = '', to = ''] = args.slice(2)
      const refused = git.moveFails.get(from)
      if (refused !== undefined) return fail(refused)
      if (!git.worktrees.has(from)) return fail(`fatal: '${from}' is not a working tree`)
      if (disk.has(to) || isDir(to)) return fail(`fatal: '${to}' already exists`)
      git.worktrees.set(to, git.worktrees.get(from) ?? '')
      git.worktrees.delete(from)
      const dirty = git.dirtyIn.get(from)
      if (dirty !== undefined) {
        git.dirtyIn.set(to, dirty)
        git.dirtyIn.delete(from)
      }
      for (const k of [...disk.keys()]) {
        if (!k.startsWith(`${from}/`)) continue
        disk.set(`${to}${k.slice(from.length)}`, disk.get(k) ?? '')
        disk.delete(k)
      }
      return ok()
    }
    // Deleted whatever it holds: crew looked first that the branch it merged into holds all of it.
    if (args[0] === 'branch' && args[1] === '-D') {
      if (!git.branches.has(args[2] ?? '')) return fail(`error: branch '${args[2] ?? ''}' not found.`)
      git.branches.delete(args[2] ?? '')
      return ok()
    }
    // A merge with no worktree: its tree names the two commits; one a test said conflicts fails, as git's does.
    // One commit's change, against the commit given as the base, onto another: a commit of it by itself, as cherry-pick makes.
    if (args[0] === 'merge-tree' && args[1] === '--write-tree' && args[2] === '--merge-base') {
      const [onto = '', from = ''] = args.slice(4)
      if (git.conflicts.has(from)) return { value: { exitCode: 1, stdout: `${'e'.repeat(40)}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      git.trees.set(`${'d'.repeat(30)}${String(git.trees.size).padStart(10, '0')}`, [onto, from, 'pick'])
      return ok(`${[...git.trees.keys()].at(-1) ?? ''}\n`)
    }
    // As crew merges onto staging (`--name-only --no-messages`): the files that conflict follow the tree, each on a line.
    if (args[0] === 'merge-tree' && args[1] === '--write-tree' && args.includes('--no-messages')) {
      // `--merge-base <commit>` takes the word after it: the two commits are the rest (crew's ship merges and reverts).
      const rest = args.slice(2)
      const mb = rest.indexOf('--merge-base')
      const [a = '', b = ''] = rest.filter((x, i) => !x.startsWith('-') && (mb === -1 || i !== mb + 1))
      // With -z, a NUL after the tree and after each file, in place of a line's end.
      const end = rest.includes('-z') ? '\0' : '\n'
      // What a test says that change comes to, before anything else.
      const said = mb === -1 ? undefined : (git.changeOnto.get(`${a}:${rest[mb + 1] ?? ''}..${b}`) ?? git.changeOnto.get(`${rest[mb + 1] ?? ''}..${b}`))
      const clash = Array.isArray(said) ? said : said === undefined ? git.conflicts.get(b) : undefined
      if (clash !== undefined) return { value: { exitCode: 1, stdout: `${'e'.repeat(40)}${end}${clash.map(f => `${f}${end}`).join('')}`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      // Onto a commit with a tree of its own whose line carries b's content already (a commit a test says has it): that tree, nothing changed.
      const onto = git.branches.get(a.replace('refs/heads/', '')) ?? beneath(a)
      if (said !== 'changed' && onto?.[0]?.tree !== undefined && (said === 'same' || onto.some(c => c.sha === b || c.has?.includes(b) === true))) return ok(`${onto[0].tree}${end}`)
      git.trees.set(`${'d'.repeat(30)}${String(git.trees.size).padStart(10, '0')}`, [a, b])
      return ok(`${[...git.trees.keys()].at(-1) ?? ''}${end}`)
    }
    if (args[0] === 'merge-tree' && args[1] === '--write-tree') {
      const [a = '', b = ''] = args.slice(2)
      if (git.conflicts.has(b)) return { value: { exitCode: 1, stdout: `${'e'.repeat(40)}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      git.trees.set(`${'d'.repeat(30)}${String(git.trees.size).padStart(10, '0')}`, [a, b])
      return ok(`${[...git.trees.keys()].at(-1) ?? ''}\n`)
    }
    // A merge commit of that tree: a line of its own holding both commits' lines, under the merge.
    if (args[0] === 'commit-tree') {
      const [a = '', b = '', how = ''] = git.trees.get(args[1] ?? '') ?? []
      const lineOf = (sha: string) => {
        const cs = [...git.branches.values()].find(x => x.some(c => c.sha === sha)) ?? []
        return cs.slice(cs.findIndex(c => c.sha === sha))
      }
      // A picked commit: on the commit it went onto, with the files of the one it was picked from, under the subject given.
      // So is one commit-tree makes with a single parent (crew's revert of a ship, or that revert undone).
      const parents = args.flatMap((x, i) => (x === '-p' ? [args[i + 1] ?? ''] : []))
      if (how === 'pick' || parents.length === 1) {
        const picked = nextSha()
        const onto = parents.length === 1 ? (parents[0] ?? a) : a
        const files = lineOf(b)[0]?.files
        git.branches.set(`commit@${picked}`, [{ sha: picked, subject: args[args.indexOf('-m') + 1] ?? 'pick', parents: [onto], ...(files === undefined ? {} : { files }) }, ...lineOf(onto)])
        return ok(`${picked}\n`)
      }
      // The two parents as given (a tree a test laid names none), else the two commits the tree merged.
      const [pa = a, pb = b] = parents.length === 2 ? parents : [a, b]
      const mine = lineOf(pa)
      const theirs = lineOf(pb).filter(c => !mine.some(m => m.sha === c.sha))
      const merged = nextSha()
      git.branches.set(`commit@${merged}`, [{ sha: merged, subject: args[args.indexOf('-m') + 1] ?? 'merge', parents: [pa, pb] }, ...theirs, ...mine])
      return ok(`${merged}\n`)
    }
    if (args[0] === 'branch' && args[1] === '-d') {
      // Only a branch the worktree's own holds all of.
      const name = args[2] ?? ''
      const mine = git.branches.get(git.worktrees.get(dir) ?? 'HEAD') ?? []
      const its = git.branches.get(name)
      if (its === undefined) return fail(`error: branch '${name}' not found.`)
      if (!its.every(c => mine.some(m => m.sha === c.sha))) return fail(`error: the branch '${name}' is not fully merged.`)
      git.branches.delete(name)
      return ok()
    }
    if (args[0] === 'check-ignore') {
      // What crew moves out of a worktree goes under .crew/shelved/, ignored as .crew/.gitignore says.
      const path = args.at(-1) ?? ''
      const rules = (disk.get(`${ROOT}/.crew/.gitignore`) ?? '').split('\n')
      return path.startsWith(`${ROOT}/.crew/shelved/`) && rules.includes('shelved/') ? ok() : { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (args[0] === 'status' && args[1] === '--porcelain') {
      if (dir !== ROOT && git.unreadable !== '') return fail(git.unreadable)
      if (dir === ROOT) return ok(git.checkout)
      // Ignored files only when asked; untracked ones (and so ignored ones) as `--untracked-files` or the setting says.
      const untracked = args.includes('--untracked-files=normal') || args.includes('--untracked-files=all') || untrackedShown
      const ignored = args.some(a => a === '--ignored' || a.startsWith('--ignored='))
      return ok(
        (git.dirtyIn.get(dir) ?? git.dirty)
          .split('\n')
          .filter(l => !(l.startsWith('!! ') && !(ignored && untracked)) && !(l.startsWith('?? ') && !untracked))
          .join('\n'),
      )
    }
    if (args[0] === 'grep') {
      if (git.grep === '') return fail()
      // With -l, git names each file once (a NUL after each with -z): the paths before each line's NUL.
      if (args.includes('-l')) return ok([...new Set(git.grep.split('\n').flatMap(l => (l === '' ? [] : [l.includes('\0') ? l.slice(0, l.indexOf('\0')) : l])))].map(p => `${p}\0`).join(''))
      return ok(git.grep)
    }
    if (args[0] === 'ls-files' && args[1] === '-z') return ok(git.listed.map(p => `${p}\0`).join(''))
    // A file's content, by its blob or as `<commit>:<path>`, for files a test laid out; git cannot say for another.
    if (args[0] === 'cat-file' && args[1] === 'blob') {
      const x = args[2] ?? ''
      const at = /^([0-9a-f]{7,64}):(.+)$/.exec(x)
      const text = at === null ? [...blobIds].find(([, id]) => id === x)?.[0] : git.contents.get(at[1] ?? '')?.get(at[2] ?? '')
      return text === undefined ? { value: { exitCode: 128, stdout: '', stderr: `fatal: bad revision '${x}'`, isStdoutTruncated: false, isStderrTruncated: false } } : ok(text)
    }
    // Two commits (or trees) compared file by file, for those a test laid out: `--name-status` (A, D or M, then the path) or
    // `--name-only`, a NUL after each with -z; git cannot say for another.
    if (args[0] === 'diff' && args[1] === '--no-renames') {
      const [a = '', b = ''] = args.slice(2).filter(x => !x.startsWith('-'))
      const was = git.contents.get(a)
      const is = git.contents.get(b)
      if (was === undefined || is === undefined) return { value: { exitCode: 128, stdout: '', stderr: `fatal: bad revision '${was === undefined ? a : b}'`, isStdoutTruncated: false, isStderrTruncated: false } }
      const end = args.includes('-z') ? '\0' : '\n'
      const status = args.includes('--name-status')
      const rows = [...new Set([...was.keys(), ...is.keys()])].sort().flatMap(p => {
        const how = !is.has(p) ? 'D' : !was.has(p) ? 'A' : was.get(p) === is.get(p) ? undefined : 'M'
        return how === undefined ? [] : [status ? `${how}${end}${p}${end}` : `${p}${end}`]
      })
      return ok(rows.join(''))
    }
    if (args[0] === 'show' && (args[1] ?? '').startsWith('HEAD:')) {
      const blob = git.blobs.get((args[1] ?? '').slice('HEAD:'.length))
      return blob === undefined ? { value: { exitCode: 128, stdout: '', stderr: 'fatal: path not in HEAD', isStdoutTruncated: false, isStderrTruncated: false } } : ok(blob)
    }
    // What crew looks for before it stages: no nested repo untracked (`?? dir/`), no submodule in the index.
    if (args[0] === 'status' && args[1] === '-z') return dir !== ROOT && git.unreadable !== '' ? fail(git.unreadable) : ok('')
    if (args[0] === 'ls-files') return ok('')
    if (args[0] === 'show') {
      // Each commit as `git show` prints it: its sha, its subject, and a diff.
      const shas = args.slice(1, args.indexOf('--') === -1 ? undefined : args.indexOf('--')).filter(a => !a.startsWith('-'))
      const all = [...git.branches.values()].flat()
      return ok(
        shas
          .map(sha => {
            const c = all.find(x => x.sha === sha)
            return `commit ${sha}\n${c?.subject ?? ''}\n\n diff of ${sha}\n${(c?.files ?? []).map(f => `diff --git a/${f} b/${f}\n`).join('')}`
          })
          .join('\n'),
      )
    }
    // A branch's upstream remote, by name: none set here (git prints an empty line).
    if (args[0] === 'for-each-ref' && args.includes('--format=%(upstream:remotename)')) return ok('\n')
    if (args[0] === 'for-each-ref') {
      // The person's branches, as `refs/heads/<name> <sha>`; HEAD stands for the checkout's own. Tracking refs are no branches.
      return ok([...git.branches].filter(([b]) => b !== 'HEAD' && !DETACHED.test(b) && !b.startsWith('refs/remotes/')).map(([b, cs]) => `refs/heads/${b} ${cs[0]?.sha ?? ''}`).join('\n'))
    }
    // A worktree's branch by name (`rev-parse --abbrev-ref HEAD`): its own, or the checkout's.
    if (args[0] === 'rev-parse' && args[1] === '--abbrev-ref' && args[2] === 'HEAD') return ok(`${dir !== ROOT && git.worktrees.has(dir) ? (git.worktrees.get(dir) ?? 'HEAD') : 'HEAD'}\n`)
    // Where two branches meet: the newest commit of the second that the first holds.
    if (args[0] === 'merge-base' && args.length === 3 && !args[1]?.startsWith('-')) {
      const [a = [], b = []] = [args[1], args[2]].map(n => git.branches.get((n ?? '').replace('refs/heads/', '')) ?? [])
      const met = b.find(c => a.some(x => x.sha === c.sha))
      return met === undefined ? fail('fatal: no merge base') : ok(`${met.sha}\n`)
    }
    if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
      // In a worktree, HEAD is its own branch.
      const own = (name: string) => (name === 'HEAD' && dir !== ROOT && git.worktrees.has(dir) ? (git.worktrees.get(dir) ?? 'HEAD') : name.replace('refs/heads/', ''))
      const of = own(args[3] ?? '')
      // A remote's tracking ref by its newest commit; and a commit atop one by the line beneath it, as crew's staging push reads them.
      const remoteTop = (n: string) => (n.startsWith('refs/remotes/') ? top(n) : undefined)
      const remoteLine = (n: string) => [...git.branches].find(([b, cs]) => b.startsWith('refs/remotes/') && cs[0]?.sha === n)?.[1]
      const sha = args[2] === 'HEAD' ? top(own('HEAD')) : (remoteTop(args[2] ?? '') ?? args[2])
      // A commit named by its id (crew's ship reads where one is by the shas it pinned): the commits beneath it.
      const line = git.branches.get(of) ?? remoteLine(args[3] ?? '') ?? (/^[0-9a-f]{7,64}$/.test(of) ? beneath(of) : undefined) ?? []
      return line.some(c => c.sha === sha) ? ok() : { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // A branch's commits since a base, oldest first, by first parents, each with its parents (`%H%x09%P%x09%s`).
    if (args[0] === 'log' && args[1] === '--first-parent') {
      const name = (args.find(a => a.startsWith('refs/heads/')) ?? '').replace('refs/heads/', '')
      const base = args[args.indexOf('--not') + 1] ?? ''
      const cs = git.branches.get(name)
      if (cs === undefined) return { value: { exitCode: 128, stdout: '', stderr: `fatal: bad revision '${name}'`, isStdoutTruncated: false, isStderrTruncated: false } }
      const out: string[] = []
      for (let i = 0; i >= 0 && i < cs.length && cs[i]?.sha !== base; ) {
        const c = cs[i] as { sha: string; subject: string; parents?: string[] }
        const parents = c.parents ?? (cs[i + 1] === undefined ? [] : [cs[i + 1]?.sha ?? ''])
        out.push(`${c.sha}\t${parents.join(' ')}\t${c.subject}`)
        i = c.parents === undefined ? i + 1 : cs.findIndex(x => x.sha === c.parents?.[0])
      }
      return ok(out.reverse().join('\n'))
    }
    if (args[0] === 'log' && args[1] === '-g') {
      // The reflog of the branch named, newest first.
      const name = (args.find(a => a.startsWith('refs/heads/')) ?? '').replace('refs/heads/', '')
      return ok([...reflogOf(name)].reverse().join('\n'))
    }
    // The commits beneath one and not beneath others (`rev-list -n N A --not B --`), newest first.
    if (args[0] === 'rev-list' && args[1] === '-n') {
      const end = args.indexOf('--')
      const not = args.indexOf('--not')
      const from = beneath(args[3] ?? '')
      if (from === undefined) return { value: { exitCode: 128, stdout: '', stderr: `fatal: bad revision '${args[3] ?? ''}'`, isStdoutTruncated: false, isStderrTruncated: false } }
      const shut = new Set((not === -1 ? [] : args.slice(not + 1, end === -1 ? undefined : end)).flatMap(sha => beneath(sha)?.map(c => c.sha) ?? []))
      return ok(
        from
          .filter(c => !shut.has(c.sha))
          .slice(0, Number(args[2]) || 100)
          .map(c => `${c.sha}\n`)
          .join(''),
      )
    }
    // A log read whole (`log -z --format=%H%x01%P%x01%B -n N <ref> --not <commits> --`): each commit's id, its parents (those
    // it names, else the one beneath it) and its message, the records split by NUL.
    if (args[0] === 'log' && args[1] === '-z') {
      const end = args.indexOf('--')
      const not = args.indexOf('--not')
      const ref = (args[5] ?? '').replace('refs/heads/', '')
      const line = git.branches.get(ref) ?? (/^[0-9a-f]{7,64}$/.test(ref) ? beneath(ref) : undefined)
      if (line === undefined) return { value: { exitCode: 128, stdout: '', stderr: `fatal: bad revision '${ref}'`, isStdoutTruncated: false, isStderrTruncated: false } }
      const shut = new Set(
        (not === -1 ? [] : args.slice(not + 1, end === -1 ? undefined : end))
          .filter(a => !a.startsWith('--'))
          .flatMap(sha => [...git.branches.values()].flatMap(cs => (cs.some(c => c.sha === sha) ? cs.slice(cs.findIndex(c => c.sha === sha)).map(c => c.sha) : []))),
      )
      return ok(
        line
          .map((c, i) => ({ c, under: line[i + 1]?.sha }))
          .filter(({ c }) => !shut.has(c.sha))
          .map(({ c, under }) => `${c.sha}\x01${(c.parents ?? (under === undefined ? [] : [under])).join(' ')}\x01${c.subject}\n`)
          .join('\0'),
      )
    }
    if (args[0] === 'log') {
      const end = args.indexOf('--')
      const not = args.indexOf('--not')
      const refs = args.slice(4, not === -1 ? end : not).map(r => r.replace('refs/heads/', ''))
      // A commit by its id: the commits beneath it (as crew's staging push names the version QA checked).
      const lineOf = (r: string) => git.branches.get(r) ?? (/^[0-9a-f]{7,64}$/.test(r) ? beneath(r) : undefined)
      // As in git, a branch that is not there is an error, not an empty log.
      if (refs.some(r => lineOf(r) === undefined)) return { value: { exitCode: 128, stdout: '', stderr: `fatal: bad revision '${refs.find(r => lineOf(r) === undefined) ?? ''}'`, isStdoutTruncated: false, isStderrTruncated: false } }
      const negated = not === -1 ? [] : args.slice(not + 1, end)
      // `--not <sha>`: that commit and those beneath it.
      const shut = new Set(
        negated
          .filter(a => !a.startsWith('--'))
          .flatMap(sha => [...git.branches.values()].flatMap(cs => (cs.some(c => c.sha === sha) ? cs.slice(cs.findIndex(c => c.sha === sha)).map(c => c.sha) : []))),
      )
      // `--exclude=<name> --branches`: every other branch's commits. As in git, the pattern an --exclude
      // gives --branches is the branch's name under refs/heads/: `refs/heads/x` matches nothing.
      const branches = negated.includes('--branches')
      const keep = negated.filter(a => a.startsWith('--exclude=')).map(a => a.slice('--exclude='.length))
      const kept = (b: string) => keep.some(k => (k.endsWith('*') ? b.startsWith(k.slice(0, -1)) : b === k))
      const elsewhere = new Set(branches ? [...git.branches].filter(([b]) => !kept(b) && !b.startsWith('commit@') && !b.startsWith('refs/remotes/')).flatMap(([, cs]) => cs.map(c => c.sha)) : [])
      const seen = new Set<string>()
      const lines = refs
        .flatMap(r => lineOf(r) ?? [])
        .filter(c => !elsewhere.has(c.sha) && !shut.has(c.sha) && !seen.has(c.sha) && seen.add(c.sha) !== undefined)
      return ok(lines.map(c => `${c.sha}\t${c.subject}`).join('\n'))
    }
    return fail(`unknown: ${args.join(' ')}`)
  })
  /**
   * A read of a Markdown file takes this long, by the test's clock, so two looks at the PRD can meet; `store`, the look-up
   * of where the board is; `stat` and `write`, a look at and a write of one file; `writes`, each write under a path. Once each, the next of its kind, `held`
   * counting those held: `git`, a git command naming `has`; `key`, a store read of a key starting with `prefix`; `run`, a
   * run of `argv0` (curl, lsof, ps, kill).
   */
  const slow = { ms: 0, store: 0, stat: { path: '', ms: 0 }, write: { path: '', ms: 0 }, writes: { prefix: '', ms: 0 }, git: { has: '', ms: 0, held: 0 } as { has: string; ms: number; held: number; after?: string; seen?: boolean; looks?: number; at?: number }, key: { prefix: '', ms: 0, held: 0 }, run: { argv0: '', ms: 0, held: 0 } }
  /** How many times each file was read. */
  const reads = new Map<string, number>()
  /** Whether a file's text is past what one read or write takes, as Claude Code's own file system has it: over 4 MiB of UTF-8 rejects. */
  const FS_MAX_BYTES = 4 * 1024 * 1024
  const pastFsMax = (text: string): boolean => text.length * 3 > FS_MAX_BYTES && new TextEncoder().encode(text).length > FS_MAX_BYTES
  on('fs.read', async (_$, e) => {
    reads.set(e.path, (reads.get(e.path) ?? 0) + 1)
    if (broken.reads !== '' && e.path.startsWith(broken.reads)) return { deny: `EACCES: permission denied, open '${e.path}'` }
    if (slow.ms > 0 && e.path.endsWith('.md')) await clock.sleep(slow.ms)
    if (pastFsMax(disk.get(resolve(e.path)) ?? '')) return { deny: `fs.read: '${e.path}' is over 4 MiB` }
    return disk.has(resolve(e.path)) ? { value: disk.get(resolve(e.path)) ?? '' } : { deny: `ENOENT ${e.path}` }
  })
  on('fs.write', async (_$, e) => {
    if (broken.writes !== '' && e.path.startsWith(broken.writes)) return { deny: `${broken.reason}, write '${e.path}'` }
    if (pastFsMax(e.text)) return { deny: `fs.write: '${e.path}' is over 4 MiB` }
    if (slow.write.ms > 0 && e.path === slow.write.path) await clock.sleep(slow.write.ms)
    // Every write under a path, by its start: a file named by the time crew writes it.
    if (slow.writes.ms > 0 && slow.writes.prefix !== '' && e.path.startsWith(slow.writes.prefix)) await clock.sleep(slow.writes.ms)
    // Writes follow links, as a real file system's do.
    disk.set(resolve(e.path), e.text)
    return { value: undefined }
  })
  on('fs.rename', async (_$, e) => {
    if (broken.writes !== '' && (e.from.startsWith(broken.writes) || e.to.startsWith(broken.writes))) return { deny: `${broken.reason}, rename '${e.from}'` }
    const from = resolve(e.from)
    if (!disk.has(from)) return { deny: `ENOENT ${e.from}` }
    disk.set(resolve(e.to), disk.get(from) ?? '')
    disk.delete(from)
    return { value: undefined }
  })
  on('fs.stat', async (_$, e) => {
    if (slow.stat.ms > 0 && e.path === slow.stat.path) await clock.sleep(slow.stat.ms)
    const real = resolve(e.path)
    // A link to nothing is still there: a link, with nowhere it leads.
    if (links.has(e.path) && !disk.has(real) && !isDir(real)) return { value: { kind: 'other' as const, size: 0, mtimeMs: 0, isLink: true } }
    if (!disk.has(real) && !isDir(real)) return { deny: `ENOENT ${e.path}` }
    const text = disk.get(real) ?? ''
    const mtimeMs = written.get(real) ?? 0
    // In bytes, as a real file system's: crew compares it with the bytes it wrote (today's log).
    return { value: { kind: isDir(real) ? ('dir' as const) : ('file' as const), size: new TextEncoder().encode(text).length, mtimeMs, isLink: links.has(e.path), ...(e.resolve ? { realPath: real } : {}) } }
  })
  on('fs.list', (_$, e) => {
    const dir = e.path.endsWith('/') ? e.path : `${e.path}/`
    const names = new Set([...disk.keys()].filter(p => p.startsWith(dir)).map(p => p.slice(dir.length).split('/')[0] ?? ''))
    // A file's size and time come with its entry, as a real listing's do.
    return { value: [...names].map(name => (disk.has(`${dir}${name}`) ? { name, kind: 'file' as const, size: (disk.get(`${dir}${name}`) ?? '').length, mtimeMs: written.get(`${dir}${name}`) ?? 0, isLink: false } : { name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('model.complete', (_$, e) => {
    completions.push({ model: e.model, prompt: e.prompt, ...(e.system === undefined ? {} : { system: e.system }) })
    return { value: { isAnswered: true as const, text: replies.shift() ?? '[]', usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  /** Registrations and spawns, in the order they happened. */
  const order: string[] = []
  on('tool.register', (_$, e) => {
    order.push(`tool:${e.name}`)
    registered.tools.push(e.name)
    return { value: { tool: `mcp__crew__${e.name}` } }
  })
  on('agent.register', (_$, e) => {
    order.push(`agent:${e.name}`)
    registered.agents.push(e.name)
    return { value: { agent: `crew:${e.name}` } }
  })
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  /** The panes crew opened and closed, in order: `open:<id>`, `close:<id>`. */
  const panes: string[] = []
  on('ui.open', (_$, e) => {
    panes.push(`open:${(e as { id: string }).id}`)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_$, e) => {
    panes.push(`close:${(e as { id: string }).id}`)
    return { value: undefined }
  })
  const logs: string[] = []
  /** Log rows that went to the person's transcript, not the debug log alone. */
  const shown: string[] = []
  on('ui.log', (_$, e) => {
    logs.push(String((e as { text?: unknown }).text ?? JSON.stringify(e)))
    if ((e as { to?: unknown }).to !== 'debug') shown.push(String((e as { text?: unknown }).text ?? ''))
    return { value: undefined }
  })
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  // The kit hands a plugin's spawn down as the Agent tool's input, and keeps the agent id to the engine:
  // the plugin finds its agent in the list instead, as it would behind a hook that kept the id back.
  on('agent.spawn', (_$, e) => {
    const input = e as unknown as { subagent_type?: string; subagentType?: string; name?: string; description: string; model?: string; prompt: string; cwd?: string }
    if (denySpawn !== '' && (denySpawnOf === '' || (input.subagentType ?? input.subagent_type) === denySpawnOf)) return { deny: denySpawn }
    order.push(`spawn:${input.subagentType ?? input.subagent_type ?? ''}`)
    spawned.push({
      subagentType: input.subagentType ?? input.subagent_type ?? '',
      description: input.description,
      prompt: input.prompt,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    })
    return { model: input.model ?? 'claude-sonnet-5-5' }
  })
  on('agent.list', () => ({
    value: spawned.map((s, i) => {
      const id = `a-${s.subagentType.replace('crew:', '')}-${i + 1}`
      const status = stopped.includes(id) ? ('completed' as const) : ('running' as const)
      // The rest of what the engine says of an agent, which crew does not read.
      return { id, spawnedBy: 'crew', type: s.subagentType, status, description: s.description, kind: 'local_agent' as const, taskStatus: status, label: s.description, startTime: 0, cwd: s.cwd ?? ROOT, tokenCount: 0, tokenSamples: [], hasRow: false }
    }),
  }))
  /** The next so many messages to an agent are not delivered, as when it cannot take one just then. */
  const failSends = { n: 0 }
  // Resuming a finished agent asks whether its type is offered, as the engine does.
  /** Prompts another plugin drops: the next `times` that match. */
  const drops = { match: /$^/, times: 0 }
  /** The conversation's id, as the engine answers it: a /clear starts another. */
  const session = { id: 'session-1' }
  on('session.id', () => ({ value: session.id }) as never)
  on('session.messages', () => ({ value: [] }) as never)
  /** Claude's subscription windows as the engine reads them: none, as off a subscription, until a test sets them. */
  const limits: { kind: string; percentUsed: number; resetsAt?: string }[] = []
  on('session.usage', () => ({ value: { rateLimits: limits } }) as never)
  on('session.measure', (_$, e) => ({ changed: (e as { changed: unknown }).changed }) as never)
  on('session.send', async (_$, e) => {
    sent.push({ to: String(e.to), text: e.text })
    if (failSends.n > 0) {
      failSends.n -= 1
      return { isDelivered: false, reason: 'not now' }
    }
    const offer = (await engine.agent.offer({ agent: 'crew:pm', description: 'crew PM', source: 'plugin', provider: { plugin: 'crew', tier: 'user' } } as never)) as { isOffered: boolean }
    if (!offer.isOffered) return { isDelivered: false, reason: "Agent type 'crew:pm' is not offered in this session." }
    return deliver ? { isDelivered: true } : { isDelivered: false, reason: 'Agent could not be resumed' }
  })
  on('agent.offer', () => ({ isOffered: true }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_$, e) => {
    // Another plugin dropping the next prompts that match, as a hook may.
    if (drops.times > 0 && drops.match.test(e.text)) {
      drops.times -= 1
      return { drop: 'dropped by another plugin' }
    }
    submitted.push({ text: e.text, kind: e.origin.kind, ...(e.context === undefined ? {} : { context: e.context }) })
    if (e.origin.kind === 'plugin') prompts.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  const board = () => JSON.parse(boardOn(disk) ?? 'null') as Tracker | null
  current.commit = commit
  current.clock = clock
  current.spawned = spawned
  current.ended = new Set()
  current.disk = disk
  current.store = store
  // The app crew starts: it answers once started, prints a line, and runs till crew stops it.
  on('process.spawn', async function* (_$, e, next) {
    const req = e as { argv: readonly string[]; cwd?: string; env?: Record<string, string>; input?: unknown }
    // A role's run on crew's agy, in its process group: what the test has it print, as Cursor's.
    if (req.argv.includes('crew-agy')) {
      const run = agyOf(req.argv)
      agyCli.runs.push({ argv: run.argv, unset: run.unset, ...(req.cwd === undefined ? {} : { cwd: req.cwd }), ...(req.env === undefined ? {} : { env: { ...req.env } }), ...(req.input === undefined ? {} : { stdin: true }), script: req.argv[2] ?? '' })
      if (!disk.has(resolve(run.argv[0] ?? ''))) return { value: { code: 127, signal: null } }
      const said = agyCli.answer?.(run.argv, req.cwd)
      // crew's group script for agy says agy's pid before agy starts.
      if (agyCli.pid !== '' && (req.argv[2] ?? '').split('\n').some(l => l.startsWith('printf \'crew-agy-pid '))) yield { stream: 'stderr' as const, text: `crew-agy-pid ${agyCli.pid}\n` }
      if (said?.stderr !== undefined) yield { stream: 'stderr' as const, text: said.stderr }
      for (const line of said?.lines ?? []) {
        if ((said?.gap ?? 0) > 0) await clock.sleep(said?.gap ?? 0)
        yield { stream: 'stdout' as const, text: `${line}\n` }
      }
      for (const step of said?.steps ?? []) {
        if ('out' in step) for (const line of step.out) yield { stream: 'stdout' as const, text: `${line}\n` }
        else if ('err' in step) for (const piece of step.err) yield { stream: 'stderr' as const, text: piece }
        else if ('sleep' in step) await clock.sleep(step.sleep)
        else {
          agyCli.hanging += 1
          const how = await new Promise<'killed' | 'closed'>(resolve => {
            agyCli.waiting.push(() => resolve('killed'))
            next.signal.addEventListener('abort', () => resolve('closed'), { once: true })
          })
          agyCli.hanging -= 1
          if (how === 'closed') return { value: { code: null, signal: 'SIGTERM' } }
        }
      }
      if (said?.hangs === true) {
        agyCli.hanging += 1
        await new Promise<void>(resolve => next.signal.addEventListener('abort', () => resolve(), { once: true }))
        agyCli.hanging -= 1
        return { value: { code: null, signal: 'SIGTERM' } }
      }
      return { value: { code: said === undefined ? 1 : (said.code ?? 0), signal: null } }
    }
    // A role's run on crew's Cursor, in its process group: what the test has it print.
    if (req.argv.includes('crew-cursor')) {
      const run = req.argv.slice(req.argv.findIndex(a => /(^|\/)cursor-agent$/.test(a)))
      cursorCli.runs.push({ argv: [...run], ...(req.cwd === undefined ? {} : { cwd: req.cwd }), ...(req.env === undefined ? {} : { env: { ...req.env } }), script: req.argv[2] ?? '' })
      if (cursorCli.version === '') return { value: { code: 127, signal: null } }
      const said = cursorCli.answer?.(run, req.cwd)
      if (said?.stderr !== undefined) yield { stream: 'stderr' as const, text: said.stderr }
      for (const line of said?.lines ?? []) {
        if ((said?.gap ?? 0) > 0) await clock.sleep(said?.gap ?? 0)
        yield { stream: 'stdout' as const, text: `${line}\n` }
      }
      if (said?.hangs === true) {
        cursorCli.hanging += 1
        // Closing the stream is what ends it, as the host kills the child of a stream its reader left.
        await new Promise<void>(resolve => next.signal.addEventListener('abort', () => resolve(), { once: true }))
        cursorCli.hanging -= 1
        return { value: { code: null, signal: 'SIGTERM' } }
      }
      return { value: { code: said === undefined ? 1 : (said.code ?? 0), signal: null } }
    }
    // crew's web page's server: ready on its port, then the lines the test gives it, one at a time.
    if (req.argv[0] === 'python3' && req.argv.some(a => a.endsWith('/server.py'))) {
      web.started += 1
      try {
        web.ports.push(Number((JSON.parse(String(req.input ?? '{}')) as { port?: unknown }).port))
      } catch {
        web.ports.push(Number.NaN)
      }
      // Seen only: the server goes on as before, its loop left for good.
      next.signal.addEventListener('abort', () => void (web.ended += 1), { once: true })
      yield { stream: 'stdout' as const, text: `${JSON.stringify({ t: 'ready', port: 18_901, tailnet: false, push: 'p'.repeat(32), key: 'k'.repeat(32), cap: 'c'.repeat(32) })}\n` }
      for (;;) {
        const line = web.lines.shift()
        if (line !== undefined) {
          yield { stream: 'stdout' as const, text: `${line}\n` }
          continue
        }
        await new Promise<void>(resolve => {
          web.wake = resolve
        })
      }
    }
    app.starts.push({ argv: [...req.argv], ...(req.cwd === undefined ? {} : { cwd: req.cwd }), ...(req.env === undefined ? {} : { env: req.env }) })
    app.since = clock.now()
    if (app.fails) return { value: { code: 1, signal: null } }
    if (app.upDelay > 0) await clock.sleep(app.upDelay)
    app.up = true
    if (app.detached) {
      yield { stream: 'stdout' as const, text: 'Container app Started\n' }
      return { value: { code: 0, signal: null } }
    }
    yield { stream: 'stdout' as const, text: 'ready on http://localhost:3000\n' }
    await new Promise<void>(resolve => {
      app.stop = resolve
    })
    return { value: { code: null, signal: 'SIGTERM' } }
  })
  return { disk, env, spawned, sent, toasts, registered, board, completions, replies, order, prompts, logs, shown, clock, links, submitted, store, versions, slow, reads, git, commit, amend, reset, tests, broken, refuse, panes, failSends, session, drops, limits, awake, app, web, codexCli, cursorCli, agyCli, gh, opened }
}

export const start = ($: Engine) => $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as SessionStartInput)

export const command = (args: string): CommandRunInput => ({
  command: 'crew',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 140 },
})

export const write = ($: Engine, agentId: string, ops: unknown[]) =>
  $.tool.call({ tool: 'mcp__crew__board_write', tool_use_id: `t-${Math.random()}`, agentId, ops } as never) as Promise<{ result: unknown }>

export const done = ($: Engine, agentId: string, answer = '完成') =>
  $.turn.complete({ answer, durationMs: 5, isAborted: false, turnId: `turn-${agentId}`, reason: 'answer', agentId } as TurnCompleteInput)

/** The world PRD's one requirement (a paragraph: it has no lists), which every feature of the split answers. */
export const REQ = requirementsOf(PRD)[0]?.id ?? ''

export const SPLIT = [
  { op: 'add_feature', title: '方案選擇', summary: '選月繳', sources: [REQ] },
  { op: 'add_feature', title: '取消訂閱', summary: '用到期末', sources: [REQ] },
  { op: 'add_criterion', feature: 'PRD-001', text: '可以選月繳方案' },
  { op: 'add_criterion', feature: 'PRD-002', text: '取消後仍可使用到期末' },
]

/** The tech lead's plan for SPLIT: one task for each feature's criterion. */
export const PLAN = [
  { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S' },
  { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S' },
]


/** The pane's text on one tab. */
/** crew's pane as the person sees it in the terminal, held open to press and type in. */
export const paneUi = ($: Engine) =>
  $.ui.mount({
    plugin: 'crew',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'crew',
    props: { title: 'Crew', isFocused: true, bodyColumns: 120, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } } as unknown as RenderPropsOf['Pane'],
  })

/** The person presses 接續 in the pane: a flow left running when Claude Code closed goes on. */
export const resumed = async ($: Engine) => {
  const ui = await paneUi($)
  await ui.press({ key: 'resume' })
  await ui.unmount()
}

/** Every text a mounted drawing shows, joined. */
export const textOf = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) => (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')

export const paneText = async ($: Engine, tab?: string) => {
  const ui = await $.ui.mount({
    plugin: 'crew',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'crew',
    props: { title: 'Crew', isFocused: true, bodyColumns: 120, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } } as unknown as RenderPropsOf['Pane'],
  })
  if (tab !== undefined) {
    await ui.press({ key: `tab-${tab}` })
  }
  const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
  await ui.unmount()
  return text
}

/** The full-stack builds each task in turn: a commit that does it on crew's branch, then the end of its run. */
type BoardFile = { prd_items: { id: string; title: string; crew_dropped?: string; crew_designs?: { id: string; crew_dropped?: string; crew_decision?: { verdict: string } }[] }[] }

const boardFile = (): BoardFile => JSON.parse(boardOn(current.disk) ?? '{"prd_items":[]}') as BoardFile

/** The latest agent crew started for a role, by the test world's numbering. */
export const agentOf = (role: string): string => `a-${role}-${(current.spawned ?? []).map(s => s.subagentType).lastIndexOf(`crew:${role}`) + 1}`

/**
 * The UI/UX designer designs every feature that has none (a feature with no
 * new screen), its run ends, and the person approves every design waiting.
 */
export const designed = async ($: Engine) => {
  const agentId = agentOf('uiux')
  const need = boardFile().prd_items.filter(i => i.crew_dropped === undefined && !(i.crew_designs ?? []).some(d => d.crew_dropped === undefined && d.crew_decision?.verdict !== 'rejected'))
  if (need.length > 0) await write($, agentId, need.map(i => ({ op: 'add_design', feature: i.id, title: `${i.title} 畫面`, kind: 'none', body: '沒有新畫面：用既有頁面。' })))
  await done($, agentId)
  const waiting = boardFile().prd_items.flatMap(i => (i.crew_designs ?? []).filter(d => d.crew_dropped === undefined && d.crew_decision === undefined).map(d => d.id))
  if (waiting.length > 0) await $.command.run(command(`approve ${waiting.join(' ')}`))
}

/** The tech lead sends its verdict on the task it reviews, and its run ends. */
export const approve = async ($: Engine, task: string, agentId = 'a-techlead-4', verdict: 'approve' | 'changes' = 'approve', notes?: string) => {
  const r = await $.tool.call({ tool: 'mcp__crew__review_submit', tool_use_id: `r-${Math.random()}`, agentId, task, verdict, ...(notes === undefined ? {} : { notes }) } as never)
  await done($, agentId)
  return r as { result: unknown }
}

/** The full-stack commits each task and the tech lead approves it; then the tests crew runs on the clock pass. */
export const build = async ($: Engine, ids: readonly string[] = ['TASK-001', 'TASK-002'], agentId = 'a-fullstack-5', techlead = 'a-techlead-4') => {
  for (const id of ids) {
    current.commit?.(`${id}: 完成 ${id}`)
    await done($, agentId)
    await approve($, id, techlead)
  }
  await tested()
}

/** The app QA's checks open, as the person sets it on the settings tab when a test has not. */
/** A QA run the test ends itself: checked() leaves it. */
export const qaDone = ($: Engine, agentId: string, answer = '完成') => {
  current.ended?.add(agentId)
  return done($, agentId, answer)
}

export const APP_CMD = 'npm run dev'
export const APP_URL = 'http://localhost:3000'

/**
 * QA, in the app, reports on the feature crew asked it to check: every test
 * case passed, and a picture of each thing the person is to look at (or the
 * API it called, for a feature with no screen), as crew requires.
 */
export const reportShots = async ($: Engine, agentId: string, over: Record<string, unknown> = {}) => {
  const prompt = (current.spawned ?? []).filter(x => x.subagentType === 'crew:checker').at(-1)?.prompt ?? ''
  const feature = /請在 app 裡實際操作 (\S+)/.exec(prompt)?.[1] ?? ''
  const scope = checkScope(JSON.parse(boardOn(current.disk) ?? '{"prd_items":[]}') as Tracker, feature)
  const criteria = scope?.criteria ?? []
  const screen = (scope?.screens.length ?? 0) > 0
  const items = Array.from({ length: Math.min(3, Math.max(1, criteria.length)) }, (_, n) => {
    const shot = (kind: string) => {
      const file = `${feature.toLowerCase()}-${n + 1}-${kind}.png`
      current.disk?.set(`${ROOT}/.crew/qa-shots/${file}`, 'png')
      // No box: a box is crew's measure of an element QA names (boxes.flow.test.tsx), and a picture without one is of the whole screen.
      return { file }
    }
    const c = criteria[n % Math.max(1, criteria.length)]
    return { criterion: c?.id ?? 'AC-001', ask: `看第 ${n + 1} 件`, saw: '照驗收條件做到了', ...(screen ? { desktop: shot('desktop'), phone: shot('phone') } : { api: { request: 'GET /api/items', response: '{"ok":true}', lit: ['ok'] } }) }
  })
  return $.tool.call({ tool: 'mcp__crew__check_report', tool_use_id: `c-${Math.random()}`, agentId, feature, cases: (scope?.cases ?? []).map(c => ({ id: c.id, result: 'passed' })), items, where: { page: '/' }, console: { errors: 0, sample: [] }, failed: [], ...over } as never) as Promise<{ result: unknown }>
}

/** The feature crew asked the latest QA in a terminal (crew:runner) to check: '' before any. */
export const runnerFeature = (): string =>
  /請在終端機照 test case 執行指令，驗證 (\S+)/.exec((current.spawned ?? []).filter(x => x.subagentType === 'crew:runner').at(-1)?.prompt ?? '')?.[1] ?? ''

/** The command QA in a terminal runs for a test case, unless a test says another: what it prints is the test's own Bash hook's. */
export const runCmd = (id: string): string => `node bin/greet.js ${id}`

/**
 * QA, in a terminal (a project with no app), checks the feature crew asked it
 * to: for each test case it runs one command with Bash under its own agent id
 * (crew's hook records it; a test's own Bash hook plays the terminal), and
 * reports every case passed, naming that command in `cmds`. No pictures, no
 * page. `cmd` says another command for a case; `over`, other fields.
 */
export const reportRuns = async ($: Engine, agentId: string, over: Record<string, unknown> = {}, cmd: (id: string) => string = runCmd) => {
  const feature = runnerFeature()
  const cases = checkScope(JSON.parse(boardOn(current.disk) ?? '{"prd_items":[]}') as Tracker, feature)?.cases ?? []
  for (const c of cases) await $.tool.call({ tool: 'Bash', tool_use_id: `b-${Math.random()}`, agentId, command: cmd(c.id) } as never)
  return $.tool.call({ tool: 'mcp__crew__check_report', tool_use_id: `c-${Math.random()}`, agentId, feature, cases: cases.map(c => ({ id: c.id, result: 'passed', cmds: [cmd(c.id)] })), items: [], console: { errors: 0, sample: [] }, failed: [], ...over } as never) as Promise<{ result: unknown }>
}

/**
 * For a project with no app: QA checks each finished feature in a terminal
 * (see reportRuns), crew starting it at the engine's next frame (here the
 * brain's turn ending), until no check is on its way. A QA run the test ended
 * itself (qaDone) is left alone. `report` says what a round of QA does instead.
 */
export const termChecked = async ($: Engine, report: (agentId: string) => Promise<unknown> = agentId => reportRuns($, agentId)) => {
  const ended = current.ended ?? new Set<string>()
  for (let n = 0, idle = 0; n < 60 && idle < 3; n++) {
    await current.clock?.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-term-${n}`, reason: 'answer' } as TurnCompleteInput)
    const runner = agentOf('runner')
    if (runner !== 'a-runner-0' && !ended.has(runner)) {
      ended.add(runner)
      idle = 0
      await report(runner)
      await done($, runner)
      continue
    }
    const flow = (current.store?.get(`state:${ROOT}`) as { flow?: { checks?: Record<string, { state?: string }> } } | undefined)?.flow
    if (!Object.values(flow?.checks ?? {}).some(c => c.state === 'running')) break
    idle += 1
  }
}

/**
 * QA checks each finished feature in the app and reports with pictures (see
 * reportShots): nothing reaches the person without them, so the person sets
 * the app first, as on the settings tab, where a test has not. A QA run crew
 * started to find how to start the app ends with nothing found. `over`: other
 * fields of each report (reportShots).
 */
export const checked = async ($: Engine, over: Record<string, unknown> = {}) => {
  if (current.store?.get(`start:${ROOT}`) === undefined) await $.command.run(command(`start-command ${APP_CMD}`))
  if (current.store?.get(`url:${ROOT}`) === undefined) await $.command.run(command(`app-url ${APP_URL}`))
  const ended = current.ended ?? new Set<string>()
  for (let n = 0, idle = 0; n < 60 && idle < 3; n++) {
    // QA starts at the engine's next frame once the app is up: here the brain's turn ending. The clock moves by whole
    // looks at the PRD (10 s), so a test's looks after this keep their times.
    await current.clock?.advance(10_000)
    await $.turn.complete({ answer: '好', durationMs: 5, isAborted: false, turnId: `turn-brain-${n}`, reason: 'answer' } as TurnCompleteInput)
    const finder = agentOf('finder')
    if (finder !== 'a-finder-0' && !ended.has(finder)) {
      ended.add(finder)
      idle = 0
      await done($, finder)
      continue
    }
    const checker = agentOf('checker')
    if (checker !== 'a-checker-0' && !ended.has(checker)) {
      ended.add(checker)
      idle = 0
      await reportShots($, checker, over)
      await done($, checker)
      continue
    }
    // Nothing new to end: over, unless a check is on its way (its app coming up, or its QA starting at the next frame).
    const flow = (current.store?.get(`state:${ROOT}`) as { flow?: { checks?: Record<string, { state?: string }> } } | undefined)?.flow
    if (!Object.values(flow?.checks ?? {}).some(c => c.state === 'running')) break
    idle += 1
  }
}

/**
 * QA hands each feature over and the person passes it: QA checks each in the
 * app (see checked), then the person presses 通過 on every feature in the
 * pane: the one the test holds open, if it does.
 */
export const accepted = async ($: Engine, open?: Awaited<ReturnType<typeof paneUi>>) => {
  await checked($)
  const ui = open ?? (await paneUi($))
  await ui.press({ key: 'tab-overview' })
  // One the person passed already, with nothing new since, has no card to pass.
  const accepts = (current.store?.get(`state:${ROOT}`) as { flow?: { accepts?: Record<string, { state?: string }> } } | undefined)?.flow?.accepts ?? {}
  for (const i of boardFile().prd_items.filter(x => x.crew_dropped === undefined && accepts[x.id]?.state !== 'passed')) await ui.press({ key: `acc-pass-${i.id}` })
  if (open === undefined) await ui.unmount()
}

/** Lets a test run crew started on the clock go to its end. */
export const tested = async () => {
  await current.clock?.advance(1)
}
