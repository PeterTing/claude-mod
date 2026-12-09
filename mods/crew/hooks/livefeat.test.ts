import { describe, expect, test } from 'claude-code/testing'

import type { PrdItem, Tracker } from './board'
import type { LiveHow } from './livefeat'
import { liveFeatures, mainlineOf, onMainline, prdsOf } from './livefeat'
import { files } from './register'

/**
 * Whether a feature is live, as the board's archive and the clean-up of an
 * earlier PRD's work folders both ask it: by crew's record of it going live,
 * else by its tasks' commits on the remote's mainline as fetched last.
 */

const sha = (c: string): string => c.repeat(40)
/** The mainline's newest commit and the tree it holds; and one beneath it. */
const MAIN = sha('1')
const MAIN_TREE = sha('7')
const BELOW = sha('2')
/** Task commits: in the mainline's history, squashed onto it untouched since, squashed and changed since, only on crew's branch. */
const IN_HISTORY = sha('a')
const SQUASHED = sha('b')
const CHANGED = sha('c')
const CREW_ONLY = sha('d')
/** Versions crew shipped. */
const SHIPPED = sha('e')
const LAST = sha('f')
/** A commit this machine does not have: git cannot say anything of it. */
const MISSING = sha('9')

/**
 * The person's repo as crew's git sees it, written by hand as world.ts's git
 * answers the same commands: a remote `origin` (unless `remote` is false)
 * whose mainline `main` crew fetched, its commits newest first, its newest
 * holding the work of `has` squashed in; `conflicts`, commits whose merge onto
 * it clashes (changed in the same lines since). A commit not known here is one
 * git cannot say anything of (exit 128), as git does. Every git command is
 * noted in `calls`.
 */
const repo = ({ remote = true } = {}) => {
  const at = {
    main: { sha: MAIN, tree: MAIN_TREE, line: [MAIN, IN_HISTORY, BELOW], has: [SQUASHED, CHANGED] },
    known: new Set([MAIN, IN_HISTORY, BELOW, SQUASHED, CHANGED, CREW_ONLY, SHIPPED, LAST]),
    conflicts: new Set([CHANGED]),
    calls: [] as string[][],
    store: new Map<string, unknown>(),
  }
  const answer = (exitCode: number, stdout = '') => ({ exitCode, stdout, stderr: exitCode === 0 ? '' : 'fatal' })
  const git = (args: string[]) => {
    const [cmd, ...rest] = args
    if (cmd === 'symbolic-ref') return rest.includes('HEAD') ? answer(0, 'refs/heads/main\n') : answer(1)
    if (cmd === 'for-each-ref') return answer(0, '\n')
    if (cmd === 'config') return remote && rest[1] === 'remote.origin.url' ? answer(0, 'git@github.com:o/r.git\n') : answer(1)
    if (cmd === 'rev-parse') {
      const name = rest.at(-1) ?? ''
      if (name === 'refs/remotes/origin/main^{commit}') return remote ? answer(0, `${at.main.sha}\n`) : answer(1)
      if (name === 'refs/remotes/origin/main^{tree}') return remote ? answer(0, `${at.main.tree}\n`) : answer(1)
      return answer(1)
    }
    if (cmd === 'merge-base' && rest[0] === '--is-ancestor') {
      const [a = '', b = ''] = rest.slice(1)
      if (!at.known.has(a) || b !== at.main.sha) return answer(128)
      return answer(at.main.line.includes(a) ? 0 : 1)
    }
    if (cmd === 'merge-tree' && rest.includes('--no-messages')) {
      const b = rest.at(-1) ?? ''
      if (!at.known.has(b)) return answer(128)
      if (at.conflicts.has(b)) return answer(1, `${sha('e')}\nsrc/plan.ts\n`)
      return answer(0, `${at.main.has.includes(b) ? at.main.tree : sha('d')}\n`)
    }
    return answer(129)
  }
  const $ = {
    store: { get: async (key: string) => at.store.get(key) },
    process: {
      run: async (argv: string[]) => {
        // crew's git: `-c` settings, then `-C <dir>`, then the command.
        let i = 1
        while (argv[i] === '-c') i += 2
        const args = argv.slice(i + 2)
        at.calls.push(args)
        return git(args)
      },
    },
  }
  return { $, at }
}

const task = (id: string, commit?: string, dropped?: string) => ({ id, title: `工作 ${id}`, status: 'planned', acceptance_criteria: [], detail: '', ...(commit === undefined ? {} : { crew_commits: [commit] }), ...(dropped === undefined ? {} : { crew_dropped: dropped }) })
const feature = (id: string, tasks: unknown[], dropped?: string): PrdItem => ({ id, title: `功能 ${id}`, status: 'planned', priority: 'P1', summary: '', acceptance_criteria: [], test_cases: [], tasks, gaps: [], ...(dropped === undefined ? {} : { crew_dropped: dropped }) })
const boardOf = (items: PrdItem[], crew_prd: unknown = { path: 'docs/PRD.md' }): Tracker => ({ schema_version: 1, project: 'p', mode: 'prd', source_of_truth: '', acceptance_policy: {}, summary: {}, prd_items: items, crew_prd })

/** A record of going live as crew keeps it for one feature, under the key ship.ts keeps a PRD's under. */
const rec = (state: string, more: Record<string, unknown> = {}) => ({ seq: 1, from: 'crew/prd', at: 1, state, ...more })
const shippedKey = (path: string) => `shipped:${files.root}:${path}`

const shown = (live: Map<string, LiveHow>) => Object.fromEntries(live)
const PRDS = ['docs/PRD.md']

describe('prdsOf', () => {
  test('the PRD under way, then the board’s, then each earlier one the board keeps, oldest first, each once', () => {
    const board = boardOf([], { path: 'docs/B.md', earlier: [{ path: 'docs/A.md', ids: [] }, { path: 'docs/B.md', ids: [] }, { path: 'docs/C.md', ids: [] }] })
    expect(prdsOf(board, 'docs/C.md')).toEqual(['docs/C.md', 'docs/B.md', 'docs/A.md'])
    expect(prdsOf(board, null)).toEqual(['docs/B.md', 'docs/A.md', 'docs/C.md'])
  })

  test('none empty: the folded record with no path, a path of blanks, and anything that is no text are left out', () => {
    const board = boardOf([], { path: '  ', earlier: [{ path: '', ids: ['R-1'] }, { path: 7 }, null, { path: 'docs/A.md', ids: [] }] })
    expect(prdsOf(board, '')).toEqual(['docs/A.md'])
    expect(prdsOf({ ...boardOf([]), crew_prd: undefined }, null)).toEqual([])
    expect(prdsOf(boardOf([], { path: 'docs/A.md', earlier: 'x' }), null)).toEqual(['docs/A.md'])
  })

  test('a path spelled another way is the same PRD', () => {
    const board = boardOf([], { path: 'docs/./A.md', earlier: [{ path: 'docs/x/../A.md', ids: [] }] })
    expect(prdsOf(board, 'docs/A.md')).toEqual(['docs/A.md'])
  })
})

describe('a feature live by crew’s record of it going live', () => {
  test('merged is steady at the version shipped; one on its way live again is live but not steady; a rollback is not live though its commits are on the mainline, and git is not asked', async () => {
    const { $, at } = repo()
    at.store.set(shippedKey('docs/PRD.md'), {
      'PRD-001': rec('merged', { sha: SHIPPED }),
      'PRD-002': rec('preparing', { sha: CREW_ONLY, last: { sha: LAST, merged: MAIN } }),
      'PRD-003': rec('merged', { sha: SHIPPED, down: true }),
      'PRD-004': rec('merged', { sha: SHIPPED, back: { state: 'merged', at: 2 } }),
    })
    const board = boardOf([
      feature('PRD-001', [task('TASK-001', CREW_ONLY)]),
      feature('PRD-002', [task('TASK-002', CREW_ONLY)]),
      feature('PRD-003', [task('TASK-003', IN_HISTORY)]),
      feature('PRD-004', [task('TASK-004', IN_HISTORY)]),
    ])
    const got = await liveFeatures($, board, PRDS)
    expect(shown(got.live)).toEqual({
      'PRD-001': { how: 'shipped', steady: true, shas: [SHIPPED] },
      'PRD-002': { how: 'shipped', steady: false, shas: [LAST] },
    })
    expect(got.unsure).toEqual([])
    expect(at.calls).toEqual([])
  })

  test('held with every task commit on the mainline: live, not steady, and not one crew could not confirm; ready with one off it: neither', async () => {
    const { $, at } = repo()
    at.store.set(shippedKey('docs/PRD.md'), { 'PRD-001': rec('held', { why: '測試沒過' }), 'PRD-002': rec('ready', { pr: 7 }) })
    const board = boardOf([feature('PRD-001', [task('TASK-001', IN_HISTORY), task('TASK-002', SQUASHED)]), feature('PRD-002', [task('TASK-003', CREW_ONLY)])])
    const got = await liveFeatures($, board, PRDS)
    expect(shown(got.live)).toEqual({ 'PRD-001': { how: 'onMain', steady: false, shas: [IN_HISTORY, SQUASHED] } })
    expect(got.unsure).toEqual([])
  })

  test('the record of the first PRD that has one counts, an earlier PRD’s included', async () => {
    const { $, at } = repo()
    at.store.set(shippedKey('docs/OLD.md'), { 'PRD-001': rec('merged', { sha: SHIPPED }), 'PRD-002': rec('merged', { sha: LAST }) })
    at.store.set(shippedKey('docs/PRD.md'), { 'PRD-002': rec('merged', { sha: SHIPPED, down: true }) })
    const board = boardOf([feature('PRD-001', []), feature('PRD-002', [])], { path: 'docs/PRD.md', earlier: [{ path: 'docs/OLD.md', ids: [] }] })
    const prds = prdsOf(board, 'docs/PRD.md')
    expect(prds).toEqual(['docs/PRD.md', 'docs/OLD.md'])
    const got = await liveFeatures($, board, prds)
    expect(shown(got.live)).toEqual({ 'PRD-001': { how: 'shipped', steady: true, shas: [SHIPPED] } })
    expect(got.unsure).toEqual([])
  })
})

describe('a feature with no record of going live', () => {
  test('every task commit in the mainline’s history, or squashed onto it and not changed since: live and steady at those commits; a dropped task does not count', async () => {
    const { $ } = repo()
    const board = boardOf([feature('PRD-001', [task('TASK-001', IN_HISTORY)]), feature('PRD-002', [task('TASK-002', IN_HISTORY), task('TASK-003', SQUASHED), task('TASK-004', undefined, '不做了')])])
    const got = await liveFeatures($, board, PRDS)
    expect(shown(got.live)).toEqual({
      'PRD-001': { how: 'onMain', steady: true, shas: [IN_HISTORY] },
      'PRD-002': { how: 'onMain', steady: true, shas: [IN_HISTORY, SQUASHED] },
    })
    expect(got.unsure).toEqual([])
  })

  test('a squash changed in the same lines since, or a commit only on crew’s branch: not live, and one crew could not confirm; the look stops at the first such commit', async () => {
    const { $, at } = repo()
    const board = boardOf([feature('PRD-001', [task('TASK-001', CHANGED), task('TASK-002', SQUASHED)]), feature('PRD-002', [task('TASK-003', IN_HISTORY), task('TASK-004', CREW_ONLY)])])
    const got = await liveFeatures($, board, PRDS)
    expect(shown(got.live)).toEqual({})
    expect(got.unsure).toEqual(['PRD-001', 'PRD-002'])
    // PRD-001's second commit is never asked of: CHANGED settled it.
    expect(at.calls.some(c => c.includes(SQUASHED))).toBe(false)
  })

  test('no task, a task with no commit, or dropped: not live and nothing crew failed to confirm; only the features asked for are looked at', async () => {
    const { $ } = repo()
    const board = boardOf([
      feature('PRD-001', []),
      feature('PRD-002', [task('TASK-001', IN_HISTORY), task('TASK-002')]),
      feature('PRD-003', [task('TASK-003', IN_HISTORY)], '移出範圍'),
      feature('PRD-004', [task('TASK-004', IN_HISTORY)]),
      feature('PRD-005', [task('TASK-005', CREW_ONLY)]),
    ])
    const all = await liveFeatures($, board, PRDS)
    expect([...all.live.keys()]).toEqual(['PRD-004'])
    expect(all.unsure).toEqual(['PRD-005'])
    const some = await liveFeatures($, board, PRDS, new Set(['PRD-005']))
    expect([...some.live.keys()]).toEqual([])
    expect(some.unsure).toEqual(['PRD-005'])
  })

  test('no remote here: none is live by git, and those with every commit are ones crew could not confirm', async () => {
    const { $, at } = repo({ remote: false })
    at.store.set(shippedKey('docs/PRD.md'), { 'PRD-001': rec('merged', { sha: SHIPPED }) })
    const board = boardOf([feature('PRD-001', [task('TASK-001', CREW_ONLY)]), feature('PRD-002', [task('TASK-002', IN_HISTORY)])])
    expect(await mainlineOf($)).toBeUndefined()
    const got = await liveFeatures($, board, PRDS)
    expect(shown(got.live)).toEqual({ 'PRD-001': { how: 'shipped', steady: true, shas: [SHIPPED] } })
    expect(got.unsure).toEqual(['PRD-002'])
    expect(at.calls.some(c => c[0] === 'merge-base' || c[0] === 'merge-tree')).toBe(false)
  })

  test('text on the board that is no commit id is never put to git', async () => {
    const { $, at } = repo()
    const board = boardOf([feature('PRD-001', [task('TASK-001', '--output=/tmp/x')])])
    const got = await liveFeatures($, board, PRDS)
    expect(got.live.size).toBe(0)
    expect(got.unsure).toEqual(['PRD-001'])
    expect(at.calls.some(c => c.some(a => a.includes('--output')))).toBe(false)
  })

  test('what git said of the same commits on the same mainline is not asked again; once the mainline moves, it is; what git could not say is asked again', async () => {
    const { $, at } = repo()
    // A mainline of this test's own: what another test's look kept is not this one's.
    at.main = { ...at.main, sha: sha('4'), line: [sha('4'), IN_HISTORY, BELOW] }
    at.known.add(sha('4'))
    const board = boardOf([feature('PRD-001', [task('TASK-001', SQUASHED)]), feature('PRD-002', [task('TASK-002', MISSING)])])
    const asked = (from: number, commit: string) => at.calls.slice(from).filter(c => c.includes(commit)).length
    let from = at.calls.length
    let got = await liveFeatures($, board, PRDS)
    expect([...got.live.keys()]).toEqual(['PRD-001'])
    expect(got.unsure).toEqual(['PRD-002'])
    expect(asked(from, SQUASHED)).toBe(2)
    expect(asked(from, MISSING)).toBe(1)
    from = at.calls.length
    got = await liveFeatures($, board, PRDS)
    expect([...got.live.keys()]).toEqual(['PRD-001'])
    expect(asked(from, SQUASHED)).toBe(0)
    expect(asked(from, MISSING)).toBe(1)
    // The mainline moves on, and SQUASHED's lines were changed in the move.
    at.main = { sha: sha('3'), tree: sha('8'), line: [sha('3'), ...at.main.line], has: [] }
    at.known.add(sha('3'))
    at.conflicts.add(SQUASHED)
    from = at.calls.length
    got = await liveFeatures($, board, PRDS)
    expect(asked(from, SQUASHED)).toBe(2)
    expect(got.live.size).toBe(0)
    expect(got.unsure).toEqual(['PRD-001', 'PRD-002'])
  })
})

describe('the mainline and a commit on it', () => {
  test('the remote’s mainline as fetched last; a commit in its history or squashed onto it untouched is on it; one changed since, off it, unknown here, or no commit id is not', async () => {
    const { $ } = repo()
    const main = await mainlineOf($)
    expect(main).toEqual({ ref: 'refs/remotes/origin/main', sha: MAIN })
    if (main === undefined) return
    expect(await onMainline($, IN_HISTORY, main)).toBe(true)
    expect(await onMainline($, SQUASHED, main)).toBe(true)
    expect(await onMainline($, CHANGED, main)).toBe(false)
    expect(await onMainline($, CREW_ONLY, main)).toBe(false)
    expect(await onMainline($, MISSING, main)).toBe(false)
    expect(await onMainline($, 'HEAD', main)).toBe(false)
  })

  test('git failing to run is no answer: not on the mainline, and no throw', async () => {
    const { $ } = repo()
    const main = { ref: 'refs/remotes/origin/main', sha: MAIN }
    const broken = { ...$, process: { run: async () => Promise.reject(new Error('spawn git EAGAIN')) } }
    expect(await onMainline(broken, IN_HISTORY, main)).toBe(false)
    expect(await mainlineOf(broken)).toBeUndefined()
  })
})
