import { describe, expect, test } from 'claude-code/testing'

import { commitsIn, landingIn, undoingIn, undoneIn } from './reverts'

/** A commit id: `n` in two hex digits, twenty times over (no two of them share a prefix). */
const S = (n: number): string => n.toString(16).padStart(2, '0').repeat(20)

/** A log as `git log -z --format=%H%x01%P%x01%B` writes it, newest first: each body ends in a newline. */
const log = (...commits: [sha: string, parents: string[], body: string][]): string => commits.map(([sha, parents, body]) => `${sha}\x01${parents.join(' ')}\x01${body}\n`).join('\0')

const BASE = S(0xb0)
/** The rollback's merge on the mainline, and the revert commit it brought. */
const ROLLBACK = S(0x10)
const BACK = S(0x11)
const ROLLED = new Set([ROLLBACK, BACK])
const REPO = 'acme/shop'
/** The rollback's own pull request. */
const PR = 13

describe('a rollback undone on the mainline, read from its log', () => {
  test('a log git writes is read commit by commit; what is not a commit is left out', () => {
    const text = `${log([S(1), [S(2)], 'one\n\nbody'], [S(2), [S(3), S(4)], 'two'])}\0garbage\0${S(5)}\x01not-a-sha\x01three\n`
    expect(commitsIn(text)).toEqual([
      { sha: S(1), parents: [S(2)], body: 'one\n\nbody\n' },
      { sha: S(2), parents: [S(3), S(4)], body: 'two\n' },
    ])
    expect(commitsIn('')).toEqual([])
  })

  test('git revert of the rollback undoes it', () => {
    expect(undoneIn(log([S(1), [ROLLBACK], `Revert "回滾 PRD-001"\n\nThis reverts commit ${ROLLBACK}.`]), ROLLED, REPO, PR)).toBe(true)
  })

  test('a revert of a commit the rollback brought undoes it, and so does one naming the rollback cut short', () => {
    expect(undoneIn(log([S(1), [ROLLBACK], `Revert "回滾"\n\nThis reverts commit ${BACK}.`]), ROLLED, REPO, PR)).toBe(true)
    expect(undoneIn(log([S(1), [ROLLBACK], `Revert "回滾"\n\nThis reverts commit ${ROLLBACK.slice(0, 7)}.`]), ROLLED, REPO, PR)).toBe(true)
    expect(undoneIn(log([S(1), [ROLLBACK], `Revert "回滾"\n\nThis reverts commit ${ROLLBACK}.`]), new Set([ROLLBACK.slice(0, 9)]), REPO, PR)).toBe(true)
  })

  test('a revert of that revert brings the rollback back; a third undoes it again', () => {
    const r1: [string, string[], string] = [S(1), [ROLLBACK], `Revert "回滾"\n\nThis reverts commit ${ROLLBACK}.`]
    const r2: [string, string[], string] = [S(2), [S(1)], `Revert "Revert "回滾""\n\nThis reverts commit ${S(1)}.`]
    const r3: [string, string[], string] = [S(3), [S(2)], `Revert "Revert "Revert "回滾"""\n\nThis reverts commit ${S(2)}.`]
    expect(undoneIn(log(r2, r1), ROLLED, REPO, PR)).toBe(false)
    expect(undoneIn(log(r3, r2, r1), ROLLED, REPO, PR)).toBe(true)
    // In whatever order the log lists them.
    expect(undoneIn(log(r1, r3, r2), ROLLED, REPO, PR)).toBe(true)
  })

  test('GitHub’s Revert of the rollback’s pull request undoes it, its repo named in any case; another repo’s pull request of that number does not', () => {
    const merged = (repo: string): string =>
      log([S(1), [ROLLBACK, S(2)], `Merge pull request #15 from acme/revert-13-crew/prd-prd-001-revert\n\nReverts ${repo}#13`], [S(2), [ROLLBACK], 'Revert "回滾 PRD-001"\n'])
    expect(undoneIn(merged('acme/shop'), ROLLED, REPO, PR)).toBe(true)
    expect(undoneIn(merged('Acme/Shop'), ROLLED, REPO, PR)).toBe(true)
    expect(undoneIn(merged('other/shop'), ROLLED, REPO, PR)).toBe(false)
    // Its pull request not known: the number alone undoes nothing.
    expect(undoneIn(merged('acme/shop'), ROLLED, REPO, undefined)).toBe(false)
    // Squashed: the pull request in its subject, the one it reverts in its words.
    expect(undoneIn(log([S(3), [ROLLBACK], 'Revert "回滾 PRD-001" (#15)\n\nReverts acme/shop#13']), ROLLED, REPO, PR)).toBe(true)
  })

  test('the revert pull request reverted on GitHub in turn brings the rollback back: by the merge it reverts, or by its number', () => {
    // #15 reverted the rollback (its merge M1 brought R1); #16 reverted #15 (its merge M2 brought R2).
    const r1: [string, string[], string] = [S(0x21), [BASE], `Revert "回滾 PRD-001"\n\nThis reverts commit ${ROLLBACK}.`]
    const m1: [string, string[], string] = [S(0x31), [BASE, S(0x21)], 'Merge pull request #15 from acme/revert-13\n\nRevert "回滾 PRD-001"']
    const byMerge: [string, string[], string] = [S(0x22), [S(0x31)], `Revert "Merge pull request #15 from acme/revert-13"\n\nThis reverts commit ${S(0x31)}, reversing\nchanges made to ${BASE}.`]
    const m2: [string, string[], string] = [S(0x32), [S(0x31), S(0x22)], 'Merge pull request #16 from acme/revert-15\n\nRevert "Merge pull request #15"']
    expect(undoneIn(log(m1, r1), ROLLED, REPO, PR)).toBe(true)
    expect(undoneIn(log(m2, byMerge, m1, r1), ROLLED, REPO, PR)).toBe(false)
    const byNumber: [string, string[], string] = [S(0x23), [S(0x31)], 'Revert "Merge pull request #15"']
    const m3: [string, string[], string] = [S(0x33), [S(0x31), S(0x23)], 'Merge pull request #16 from acme/revert-15\n\nReverts acme/shop#15']
    expect(undoneIn(log(m3, byNumber, m1, r1), ROLLED, REPO, PR)).toBe(false)
  })

  test('a revert of something else, an empty log, and one git could not write undo nothing', () => {
    expect(undoneIn(log([S(1), [BASE], `Revert "別的"\n\nThis reverts commit ${S(0x99)}.`]), ROLLED, REPO, PR)).toBe(false)
    expect(undoneIn('', ROLLED, REPO, PR)).toBe(false)
    expect(undoneIn('fatal: bad revision', ROLLED, REPO, PR)).toBe(false)
    // A commit that only mentions the rollback is not its revert.
    expect(undoneIn(log([S(1), [ROLLBACK], `修好 ${ROLLBACK} 之後的問題`]), ROLLED, REPO, PR)).toBe(false)
  })

  test('the commits that undo it are named as the log lists them: the merge of GitHub’s Revert and the revert it brought, not a revert taken back', () => {
    // #15 reverted the rollback: its merge M1 names the rollback's pull request, the R1 it brought names the rollback's merge.
    const r1: [string, string[], string] = [S(0x21), [ROLLBACK], `Revert "回滾 PRD-001"\n\nThis reverts commit ${ROLLBACK}.`]
    const m1: [string, string[], string] = [S(0x31), [ROLLBACK, S(0x21)], 'Merge pull request #15 from acme/revert-13\n\nReverts acme/shop#13']
    expect(undoingIn(log(m1, r1), ROLLED, REPO, PR)).toEqual([S(0x31), S(0x21)])
    // A git revert of it taken back by another, then the rollback reverted again: the last revert alone.
    const g1: [string, string[], string] = [S(1), [ROLLBACK], `Revert "回滾"\n\nThis reverts commit ${ROLLBACK}.`]
    const g2: [string, string[], string] = [S(2), [S(1)], `Revert "Revert "回滾""\n\nThis reverts commit ${S(1)}.`]
    const g3: [string, string[], string] = [S(3), [S(2)], `Revert "回滾" again\n\nThis reverts commit ${ROLLBACK}.`]
    expect(undoingIn(log(g3, g2, g1), ROLLED, REPO, PR)).toEqual([S(3)])
    expect(undoingIn(log(g2, g1), ROLLED, REPO, PR)).toEqual([])
    expect(undoingIn('', ROLLED, REPO, PR)).toEqual([])
  })

  test('reverts that name each other (git never makes them) are read to an end', () => {
    const a: [string, string[], string] = [S(1), [ROLLBACK], `This reverts commit ${ROLLBACK}.\nThis reverts commit ${S(2)}.`]
    const b: [string, string[], string] = [S(2), [S(1)], `This reverts commit ${S(1)}.`]
    expect(typeof undoneIn(log(b, a), ROLLED, REPO, PR)).toBe('boolean')
  })
})

describe('the commit that brought a commit onto the mainline, read from its log', () => {
  // The line from S(1): S(1), the merge S(2) and S(3). S(2) brought in S(4) and the revert S(5) under it.
  const text = log(
    [S(1), [S(2)], 'later on the mainline'],
    [S(2), [S(3), S(4)], 'Merge pull request #15 from acme/revert-13\n\nRevert "回滾 PRD-001"'],
    [S(4), [S(5)], '把漏掉的那一行放回來'],
    [S(5), [BASE], `Revert "回滾 PRD-001"\n\nThis reverts commit ${ROLLBACK}.`],
    [S(3), [BASE], 'hotfix'],
  )

  test('a commit a merge on the line brought in lands by that merge, not by a newer commit on the line that holds it too', () => {
    expect(landingIn(text, S(1), S(5))).toBe(S(2))
    expect(landingIn(text, S(1), S(4))).toBe(S(2))
  })

  test('a commit on the line itself lands by none', () => {
    expect(landingIn(text, S(1), S(3))).toBeUndefined()
    expect(landingIn(text, S(1), S(2))).toBeUndefined()
    expect(landingIn(text, S(1), S(1))).toBeUndefined()
  })

  test('a branch merged into another before that one came onto the line lands by the merge on the line', () => {
    const nested = log(
      [S(10), [S(11), S(12)], 'Merge pull request #16 from acme/x'],
      [S(12), [S(13), S(14)], 'Merge branch y into x'],
      [S(14), [BASE], 'Revert "回滾 PRD-001"'],
      [S(13), [BASE], 'x'],
      [S(11), [BASE], 'on the mainline'],
    )
    expect(landingIn(nested, S(10), S(14))).toBe(S(10))
    expect(landingIn(nested, S(10), S(12))).toBe(S(10))
  })

  test('a commit or a tip the log does not list lands by none', () => {
    expect(landingIn(text, S(1), S(9))).toBeUndefined()
    expect(landingIn(text, S(9), S(5))).toBeUndefined()
    expect(landingIn('', S(1), S(5))).toBeUndefined()
  })
})
