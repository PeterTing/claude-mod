/**
 * Which reverts on a mainline stand, read from its log: whether a rollback
 * crew made there is undone since, by GitHub's Revert of its pull request
 * (merged or squashed) or `git revert`, a revert of that revert taken into
 * account. Pure: ship.ts hands it the log and what the rollback is.
 */

/** One commit of a log written `%H%x01%P%x01%B` with its records split by NUL (`git log -z`). */
type Commit = { sha: string; parents: string[]; body: string }

const HEX = /^[0-9a-f]{7,64}$/
/** What `git revert` writes, and GitHub's Revert in the commit it makes: the commit it reverts. */
const REVERTS_COMMIT = /This reverts commit ([0-9a-f]{7,64})/g
/** What GitHub's Revert writes in its pull request (a squash of it may carry it): the pull request it reverts. */
const REVERTS_PR = /\bReverts ([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})#(\d{1,10})\b/g
/** A pull request's merge on the mainline, by its first line: GitHub's merge commit, or its squash ending in `(#N)`. */
const MERGED_PR = /^Merge pull request #(\d{1,10}) from /
const SQUASHED_PR = /\(#(\d{1,10})\)\s*$/

/** The commits of such a log, as it lists them; a record that is not one is left out. */
export function commitsIn(log: string): Commit[] {
  const out: Commit[] = []
  for (const raw of log.split('\0')) {
    const rec = raw.replace(/^\n+/, '')
    const a = rec.indexOf('\x01')
    const b = a === -1 ? -1 : rec.indexOf('\x01', a + 1)
    if (b === -1) continue
    const sha = rec.slice(0, a)
    const parents = rec
      .slice(a + 1, b)
      .split(' ')
      .filter(p => p !== '')
    if (!HEX.test(sha) || !parents.every(p => HEX.test(p))) continue
    out.push({ sha, parents, body: rec.slice(b + 1) })
  }
  return out
}

/** Whether two commit ids name the same commit: one may be the other cut short. */
const sameId = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a)

/**
 * The commits that undo a rollback on the mainline whose log since it this is,
 * in the log's order: each reverts it (its message names one of `rollback`,
 * the ids of the rollback's merge and of the commits it brought, or names its
 * pull request `pr` on `repo` as GitHub's Revert does), and no revert of it
 * stands after it. A revert of a merge reverts what the merge brought; one of
 * another repo's pull request reverts nothing here.
 */
export function undoingIn(log: string, rollback: ReadonlySet<string>, repo: string, pr: number | undefined): string[] {
  const commits = commitsIn(log)
  const bySha = new Map(commits.map(c => [c.sha, c]))
  const ids = [...rollback]
  const isRollback = (hex: string): boolean => ids.some(id => sameId(id, hex))
  const find = (hex: string): Commit | undefined => bySha.get(hex) ?? commits.find(c => sameId(c.sha, hex))
  // Each pull request's merge or squash on this log, by its number: the newest listed is kept.
  const byPr = new Map<number, Commit>()
  for (const c of commits) {
    const first = c.body.split('\n')[0] ?? ''
    const m = MERGED_PR.exec(first) ?? SQUASHED_PR.exec(first)
    const n = Number(m?.[1])
    if (m !== null && Number.isInteger(n) && !byPr.has(n)) byPr.set(n, c)
  }
  // The commits of this log a commit's parents reach, itself left out.
  const reach = (from: readonly string[]): Set<string> => {
    const seen = new Set<string>()
    const todo = [...from]
    while (todo.length > 0) {
      const s = todo.pop() ?? ''
      const c = bySha.get(s)
      if (c === undefined || seen.has(s)) continue
      seen.add(s)
      todo.push(...c.parents)
    }
    return seen
  }
  // What a merge brought: what its other parents reach on this log that its first does not.
  const broughtBy = new Map<string, string[]>()
  const brought = (m: Commit): string[] => {
    const had = broughtBy.get(m.sha)
    if (had !== undefined) return had
    const kept = reach(m.parents.slice(0, 1))
    const out = m.parents.length < 2 ? [] : [...reach(m.parents.slice(1))].filter(s => !kept.has(s))
    broughtBy.set(m.sha, out)
    return out
  }
  const lowerRepo = repo.toLowerCase()
  // What a commit reverts: the rollback itself, and the commits of this log it names (a merge with what it brought).
  const targetsOf = (c: Commit): { rollback: boolean; shas: Set<string> } => {
    let rolled = false
    const shas = new Set<string>()
    const add = (t: Commit | undefined): void => {
      if (t === undefined || t.sha === c.sha) return
      shas.add(t.sha)
      for (const s of brought(t)) shas.add(s)
    }
    for (const m of c.body.matchAll(REVERTS_COMMIT)) {
      const hex = m[1] ?? ''
      if (isRollback(hex)) rolled = true
      else add(find(hex))
    }
    for (const m of c.body.matchAll(REVERTS_PR)) {
      if ((m[1] ?? '').toLowerCase() !== lowerRepo) continue
      const n = Number(m[2])
      if (pr !== undefined && n === pr) rolled = true
      else add(byPr.get(n))
    }
    return { rollback: rolled, shas }
  }
  const targets = new Map(commits.map(c => [c.sha, targetsOf(c)]))
  // Whether a commit's revert stands: no revert of it stands after it. A loop (git makes none) counts as standing.
  const memo = new Map<string, boolean | 'busy'>()
  const stands = (c: Commit): boolean => {
    const had = memo.get(c.sha)
    if (had === 'busy') return true
    if (had !== undefined) return had
    memo.set(c.sha, 'busy')
    const undone = commits.some(d => d.sha !== c.sha && (targets.get(d.sha)?.shas.has(c.sha) ?? false) && stands(d))
    memo.set(c.sha, !undone)
    return !undone
  }
  return commits.filter(c => (targets.get(c.sha)?.rollback ?? false) && stands(c)).map(c => c.sha)
}

/**
 * The commit of a mainline's first-parent line from `tip` (it, its first
 * parent, that one's, and so on, as far as the log lists them) that brought
 * `sha` onto that line: the oldest one there whose history holds it, so the
 * merge that brought it in. None when `sha` is on that line itself, or the
 * log does not list it or `tip`.
 */
export function landingIn(log: string, tip: string, sha: string): string | undefined {
  const commits = commitsIn(log)
  const bySha = new Map(commits.map(c => [c.sha, c]))
  if (!bySha.has(sha) || !bySha.has(tip)) return undefined
  const line: string[] = []
  const onLine = new Set<string>()
  for (let at: string | undefined = tip; at !== undefined && bySha.has(at) && !onLine.has(at); at = bySha.get(at)?.parents[0]) {
    line.push(at)
    onLine.add(at)
  }
  if (onLine.has(sha)) return undefined
  // The commits whose history holds `sha` on this log: its children, theirs, and so on.
  const kids = new Map<string, string[]>()
  for (const c of commits)
    for (const p of c.parents) {
      const had = kids.get(p)
      if (had === undefined) kids.set(p, [c.sha])
      else had.push(c.sha)
    }
  const holds = new Set<string>()
  const todo = [sha]
  while (todo.length > 0)
    for (const k of kids.get(todo.pop() ?? '') ?? [])
      if (!holds.has(k)) {
        holds.add(k)
        todo.push(k)
      }
  // The line runs newest first, and each commit on it newer than one that holds `sha` holds it too: the last that does.
  let landing: string | undefined
  for (const s of line) if (holds.has(s)) landing = s
  return landing
}

/** Whether a rollback is undone on that mainline: a commit there undoes it (undoingIn). */
export function undoneIn(log: string, rollback: ReadonlySet<string>, repo: string, pr: number | undefined): boolean {
  return undoingIn(log, rollback, repo, pr).length > 0
}
