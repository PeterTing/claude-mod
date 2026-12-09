import { describe, expect, test } from 'claude-code/testing'

import { newTracker } from './board'
import type { Tracker } from './board'
import { helm, joinedAs } from './helmflag'
import { featuresOfPrd, gbSaid, keptSaid, oldWorkOf, oldWorkSoon, rebuilt, statusParts, sweptSaid, targetOk, worktreesOf } from './oldwork'
import { files } from './register'

/** What crew removes of an earlier PRD's worktrees, and what it says (oldwork.ts): the parts that ask nothing of git or the disk. */

const R_OLD = 'R-aaaaaa'
const R_OLD2 = 'R-aaaaab'
const R_NEW = 'R-bbbbbb'

/** A board on docs/NEW.md that keeps docs/OLD.md before it. */
const board = (items: readonly Record<string, unknown>[], earlier: readonly Record<string, unknown>[] = [{ path: 'docs/OLD.md', ids: [R_OLD, R_OLD2] }]): Tracker =>
  ({
    ...newTracker('repo'),
    prd_items: items,
    crew_prd: { path: 'docs/NEW.md', requirements: [{ id: R_NEW, text: '新的需求', section: '' }], synced_at: '2026-12-07', earlier },
  }) as unknown as Tracker

const item = (id: string, refs: readonly string[], more: Record<string, unknown> = {}) => ({ id, title: id, status: 'planned', source_refs: refs, ...more })

describe('what goes with a worktree', () => {
  test('O1 rebuilt: packages, build output and caches by their last part or ending; a file the person may have put there is not', () => {
    for (const x of ['node_modules/', 'node_modules', 'a/b/__pycache__/', 'x.egg-info/', 'web/.next/', 'tsconfig.tsbuildinfo', 'm.pyc', '.DS_Store']) expect(rebuilt(x)).toBe(true)
    for (const x of ['.env', 'dev.db', 'uploads/', 'notes.txt', 'node_modules_old/', 'builds/']) expect(rebuilt(x)).toBe(false)
  })

  test('O2 statusParts: ignored lines apart and unquoted, the rest as git wrote it; a cut folder’s taken-off tracked files left out', () => {
    const status = ' M src/a.ts\n?? notes.txt\n!! node_modules/\n!! "my db.sqlite"\n D src/gone.ts\n'
    expect(statusParts(status)).toEqual({ changed: ' M src/a.ts\n?? notes.txt\n D src/gone.ts', ignored: ['node_modules/', 'my db.sqlite'] })
    expect(statusParts(status, true)).toEqual({ changed: ' M src/a.ts\n?? notes.txt', ignored: ['node_modules/', 'my db.sqlite'] })
    expect(statusParts('')).toEqual({ changed: '', ignored: [] })
  })

  test('O3 worktreesOf: the checkout’s own left out, each folder with its HEAD, its branch and whether it is locked', () => {
    const porcelain = [
      'worktree /repo\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main',
      'worktree /repo/.crew/work/old\nHEAD 2222222222222222222222222222222222222222\nbranch refs/heads/crew/old',
      'worktree /repo/.crew/work/old-qa\nHEAD 3333333333333333333333333333333333333333\ndetached\nlocked',
      'worktree /repo/.crew/work/old-t001\nHEAD 4444444444444444444444444444444444444444\nbranch refs/heads/crew/old-task-001\nlocked moved by hand',
    ].join('\n\n')
    expect(worktreesOf(`${porcelain}\n`)).toEqual([
      { dir: '/repo/.crew/work/old', head: '2222222222222222222222222222222222222222', branch: 'crew/old', locked: false },
      { dir: '/repo/.crew/work/old-qa', head: '3333333333333333333333333333333333333333', locked: true },
      { dir: '/repo/.crew/work/old-t001', head: '4444444444444444444444444444444444444444', branch: 'crew/old-task-001', locked: true },
    ])
    expect(worktreesOf('worktree /repo\nHEAD 1111111\nbranch refs/heads/main\n')).toEqual([])
  })

  test('O4 targetOk: one name right under .crew/work, never outside it, deeper, a parent, a renamed one or the PRD under way’s', () => {
    const current = ['/repo/.crew/work/new', '/repo/.crew/work/new-qa', '/repo/.crew/work/new-t001']
    const ok = (dir: string) => targetOk({ root: '/repo', dir, current })
    expect(ok('/repo/.crew/work/old')).toBe(true)
    expect(ok('/repo/.crew/work/old-qa')).toBe(true)
    for (const dir of ['/repo/old', '/repo/.claude/worktrees/x', '/repo/.crew/work/old/inner', '/repo/.crew/work/..', '/repo/.crew/work/', '/repo/.crew/work/.gone-old', '/elsewhere/.crew/work/old', '/repo/.crew/work/Old']) expect(ok(dir)).toBe(false)
    for (const dir of current) expect(ok(dir)).toBe(false)
    expect(targetOk({ root: '', dir: '/.crew/work/old', current: [] })).toBe(false)
  })

  test('the record as stored: malformed parts read as nothing', () => {
    expect(oldWorkOf(undefined)).toEqual({ told: {}, gone: {} })
    expect(oldWorkOf({ at: 5, told: { 'docs/OLD.md': 'not-live', x: 3 }, gone: { '.gone-old': { from: 'old', prd: 'docs/OLD.md', since: 1 }, 'old': { from: 'old', prd: 'p', since: 1 }, '.gone-x': { from: '../x', prd: 'p', since: 1 } } })).toEqual({
      at: 5,
      told: { 'docs/OLD.md': 'not-live' },
      gone: { '.gone-old': { from: 'old', prd: 'docs/OLD.md', since: 1 } },
    })
  })
})

describe('what crew says', () => {
  test('O5 why a PRD’s folders or one folder stay, word for word', () => {
    const prd = { prd: 'docs/OLD.md' }
    const dir = { dir: '.crew/work/old-qa' }
    const dirs = ['.crew/work/old', '.crew/work/old-qa']
    const hand = '確定不要了可以自己刪：在 repo 裡跑 git worktree remove <資料夾>（分支會留著），要刪的資料夾是 .crew/work/old、.crew/work/old-qa。'
    expect(keptSaid(prd, { why: 'not-live', ids: ['F-003', 'F-007'], main: 'refs/remotes/origin/main', dirs })).toBe(
      `crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：還有 2 個功能還沒進主幹 origin/main（F-003、F-007）。用 squash 合併之後主幹又改過同一段程式的功能，crew 也會當成還沒進。${hand}`,
    )
    expect(keptSaid(prd, { why: 'unmerged', branch: 'crew/old', main: 'refs/remotes/origin/main', dirs })).toBe(
      `crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：分支 crew/old 上有 crew 確認不了已經進了主幹（origin/main）的 commit。用 squash 合併之後主幹又改過同一段程式時，crew 也會確認不了。${hand}`,
    )
    expect(keptSaid({ dir: '.crew/work/old-t018' }, { why: 'task-unmerged', task: 'TASK-018', branch: 'crew/old-task-018', main: 'refs/remotes/origin/main', dirs: ['.crew/work/old-t018'] })).toBe(
      'crew：先不刪 .crew/work/old-t018：任務 TASK-018 的分支 crew/old-task-018 上有沒有合回、也沒有進主幹 origin/main 的 commit（例如任務被移出範圍或沒有核准）。確定不要了可以自己刪：在 repo 裡跑 git worktree remove <資料夾>（分支會留著），要刪的資料夾是 .crew/work/old-t018。',
    )
    expect(keptSaid(prd, { why: 'no-mainline', dirs })).toBe(`crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：crew 不知道這個 repo 的主幹是哪一條分支（沒有遠端，或 git 沒記下遠端的預設分支），沒辦法確認它的 commit 都進了主幹。${hand}`)
    expect(keptSaid(prd, { why: 'no-features', dirs })).toBe('crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：看板上找不到這份 PRD 的功能，crew 判斷不了它是不是都上線了。')
    expect(keptSaid(prd, { why: 'shelved', task: 'TASK-123', dirs })).toBe('crew：先不刪之前那份 PRD（docs/OLD.md）留下的工作目錄：任務 TASK-123 還有 crew 先收起來、還沒做完的修改（在 .crew/shelved）。')
    expect(keptSaid(dir, { why: 'head-unmerged', sha: '1a2b3c4d5e6f' })).toBe('crew：先不刪 .crew/work/old-qa：它現在停在的 commit（1a2b3c4）不在任何已經進主幹的版本裡。')
    expect(keptSaid(dir, { why: 'changes', files: ['notes.txt', 'src/x.ts'] })).toBe('crew：先不刪 .crew/work/old-qa：裡面有還沒 commit 的修改或新檔案（notes.txt、src/x.ts）。')
    expect(keptSaid(dir, { why: 'changes', files: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toBe('crew：先不刪 .crew/work/old-qa：裡面有還沒 commit 的修改或新檔案（a、b、c、d、e 等 7 個）。')
    expect(keptSaid(dir, { why: 'ignored', files: ['dev.db', 'uploads/'] })).toBe('crew：先不刪 .crew/work/old-qa：裡面有被 .gitignore 忽略、但不是套件或建置產物的檔案（dev.db、uploads/），可能是你自己放的。不要了就把它們刪掉，crew 每天會再看一次。')
    expect(keptSaid(dir, { why: 'in-use' })).toBe('crew：先不刪 .crew/work/old-qa：有程式正在裡面執行（另一個對話、你開的 app 或終端機）。')
    expect(keptSaid(dir, { why: 'use-unknown' })).toBe('crew：先不刪 .crew/work/old-qa：crew 看不出有沒有程式正在裡面執行。')
    expect(keptSaid(dir, { why: 'session-cwd' })).toBe('crew：先不刪 .crew/work/old-qa：這個對話的工作目錄就在裡面。')
    expect(keptSaid(dir, { why: 'git', said: 'fatal: cannot move a locked working tree' })).toBe('crew：先不刪 .crew/work/old-qa：git 沒有讓 crew 刪（fatal: cannot move a locked working tree）。')
    expect(keptSaid({ dir: '.crew/work/old' }, { why: 'cut', gone: '.crew/work/.gone-old' })).toBe(
      'crew：先不刪 .crew/work/old：crew 刪這個目錄刪到一半被打斷了，剩下的部分在 .crew/work/.gone-old。裡面只剩 crew 刪除前確認過不用留的檔案，git 已經不認得它，crew 不會用 rm 去刪。不要了可以自己刪掉這個資料夾，crew 之後會把 git 的登記一起清掉。',
    )
    // What git said is cut at 160 characters.
    expect(keptSaid(dir, { why: 'git', said: 'x'.repeat(300) })).toBe(`crew：先不刪 .crew/work/old-qa：git 沒有讓 crew 刪（${'x'.repeat(160)}…）。`)
  })

  test('O8 a folder crew renamed to remove: how to keep what is in it, added after changes, ignored files or a commit; never to a folder not renamed', () => {
    const g = { dir: '.crew/work/.gone-old-qa' }
    const moveOut = '這個資料夾是 crew 改了名、準備要刪的：要留的檔案請先搬到別的地方。要在裡面 commit 的話，先用 git switch -c <新分支名稱> 開一條分支再 commit，分支會留著。'
    const keepCommit = '要留下這個 commit，請在裡面用 git switch -c <新分支名稱> 開一條分支，分支會留著。確定不要了可以自己刪：在 repo 裡跑 git worktree remove .crew/work/.gone-old-qa。'
    expect(keptSaid(g, { why: 'changes', files: ['notes.txt'] })).toBe(`crew：先不刪 .crew/work/.gone-old-qa：裡面有還沒 commit 的修改或新檔案（notes.txt）。${moveOut}`)
    expect(keptSaid(g, { why: 'ignored', files: ['dev.db'] })).toBe(`crew：先不刪 .crew/work/.gone-old-qa：裡面有被 .gitignore 忽略、但不是套件或建置產物的檔案（dev.db），可能是你自己放的。不要了就把它們刪掉，crew 每天會再看一次。${moveOut}`)
    expect(keptSaid(g, { why: 'gone-commit', sha: '9f8e7d6c5b4a' })).toBe(`crew：先不刪 .crew/work/.gone-old-qa：裡面有 crew 把它改名之後才多出來的 commit（9f8e7d6），crew 不會刪它。${keepCommit}`)
    expect(keptSaid(g, { why: 'head-unmerged', sha: '9f8e7d6c5b4a' })).toBe(`crew：先不刪 .crew/work/.gone-old-qa：它現在停在的 commit（9f8e7d6）不在任何已經進主幹的版本裡。${keepCommit}`)
    expect(keptSaid(g, { why: 'session-cwd' })).toBe('crew：先不刪 .crew/work/.gone-old-qa：這個對話的工作目錄就在裡面。')
    expect(keptSaid({ dir: '.crew/work/old-qa' }, { why: 'changes', files: ['notes.txt'] })).toBe('crew：先不刪 .crew/work/old-qa：裡面有還沒 commit 的修改或新檔案（notes.txt）。')
  })

  test('O8 the record as stored keeps the commit a renamed folder was at, only a commit id', () => {
    expect(oldWorkOf({ gone: { '.gone-old': { from: 'old', prd: 'p', since: 1, head: 'ab'.repeat(20) } } }).gone).toEqual({ '.gone-old': { from: 'old', prd: 'p', since: 1, head: 'ab'.repeat(20) } })
    expect(oldWorkOf({ gone: { '.gone-old': { from: 'old', prd: 'p', since: 1, head: 'HEAD; rm -rf /' } } }).gone).toEqual({ '.gone-old': { from: 'old', prd: 'p', since: 1 } })
  })

  test('O9 a session that follows another (decision 4) does not look at all; one alone does', async () => {
    const was = { ...helm }
    const root = { root: files.root, crew: files.crew }
    const reads: string[] = []
    // Its store read is where a look begins; it stops the look there.
    const $ = { clock: { now: async () => 1, after: () => ({ cancel: () => {} }) }, store: { get: async (k: string) => (reads.push(k), Promise.reject(new Error('stop'))) }, ui: { log: () => {} } }
    const done = async () => {
      for (let i = 0; i < 50; i += 1) await Promise.resolve()
    }
    try {
      files.root = '/r'
      files.crew = '/r/.crew'
      joinedAs('follow')
      oldWorkSoon($, true)
      await done()
      expect(reads).toEqual([])
      joinedAs('solo')
      oldWorkSoon($, true)
      await done()
      expect(reads).toEqual(['oldWork:/r'])
    } finally {
      Object.assign(files, root)
      Object.assign(helm, was)
    }
  })

  test('O10 a renamed folder git no longer lists: what git said, cut at 160 characters, or nothing when it said nothing', () => {
    const t = { dir: '.crew/work/old' }
    expect(keptSaid(t, { why: 'unlisted', gone: '.crew/work/.gone-old', said: "error: failed to delete '/r/.crew/work/.gone-old/x': Permission denied" })).toBe(
      "crew：先不刪 .crew/work/old：crew 刪這個目錄時沒有刪完（git 說：error: failed to delete '/r/.crew/work/.gone-old/x': Permission denied），剩下的部分在 .crew/work/.gone-old。git 已經不認得這個資料夾，crew 不會用 rm 去刪。不要了可以自己刪掉這個資料夾。",
    )
    expect(keptSaid(t, { why: 'unlisted', gone: '.crew/work/.gone-old' })).toBe('crew：先不刪 .crew/work/old：crew 刪這個目錄時沒有刪完，剩下的部分在 .crew/work/.gone-old。git 已經不認得這個資料夾，crew 不會用 rm 去刪。不要了可以自己刪掉這個資料夾。')
    expect(keptSaid(t, { why: 'unlisted', gone: '.crew/work/.gone-old', said: 'y'.repeat(200) })).toContain(`（git 說：${'y'.repeat(160)}…）`)
    expect(oldWorkOf({ gone: { '.gone-old': { from: 'old', prd: 'p', since: 1, said: 'z'.repeat(400) } } }).gone['.gone-old']?.said).toBe(`${'z'.repeat(300)}…`)
    expect(oldWorkOf({ gone: { '.gone-old': { from: 'old', prd: 'p', since: 1, said: 5 } } }).gone).toEqual({ '.gone-old': { from: 'old', prd: 'p', since: 1 } })
  })

  test('O5 what went and how much space came free, word for word', () => {
    const tail = '。這些 PRD 的功能都上線了，工作目錄裡也沒有還沒進主幹的 commit 或還沒 commit 的修改。分支都留著，程式還在分支上。'
    expect(gbSaid(2_936_013)).toBe('2.8 GB')
    expect(gbSaid(400_000)).toBe('391 MB')
    expect(gbSaid(10)).toBe('不到 1 MB')
    expect(sweptSaid([{ prd: 'docs/prd.md', dir: '.crew/work/prd', task: false, kb: 1_835_008 }, { prd: 'docs/prd.md', dir: '.crew/work/prd-qa', task: false, kb: 1_101_005 }])).toBe(`刪掉了之前的 PRD 留下的工作目錄，空出約 2.8 GB：docs/prd.md（.crew/work/prd、.crew/work/prd-qa）${tail}`)
    // Three task folders or more are counted; PRDs are joined.
    expect(
      sweptSaid([
        { prd: 'docs/a.md', dir: '.crew/work/a', task: false, kb: 1024 },
        { prd: 'docs/a.md', dir: '.crew/work/a-t001', task: true, kb: 1024 },
        { prd: 'docs/a.md', dir: '.crew/work/a-t002', task: true, kb: 1024 },
        { prd: 'docs/a.md', dir: '.crew/work/a-t003', task: true },
        { prd: 'docs/b.md', dir: '.crew/work/b-t001', task: true, kb: 1024 },
      ]),
    ).toBe(`刪掉了之前的 PRD 留下的工作目錄，空出至少約 4 MB（有 1 個目錄 crew 沒量到大小）：docs/a.md（.crew/work/a、3 個任務目錄）；docs/b.md（.crew/work/b-t001）${tail}`)
    expect(sweptSaid([{ prd: 'docs/a.md', dir: '.crew/work/a', task: false }])).toBe(`刪掉了之前的 PRD 留下的工作目錄：docs/a.md（.crew/work/a）${tail}（空出多少空間 crew 沒量到。）`)
  })
})

describe('which features are an earlier PRD’s', () => {
  test('O6 those that answer its requirements or are named as its, not moved out, and not the PRD under way’s', () => {
    const b = board([
      item('PRD-001', [R_OLD]),
      item('PRD-002', [R_OLD2]),
      // Answers both PRDs: the PRD under way's.
      item('PRD-003', [R_OLD, R_NEW]),
      item('PRD-004', [R_OLD], { crew_dropped: { reason: '移出', by: 'pm', date: '2026-12-01' } }),
      item('PRD-005', [R_NEW]),
    ])
    expect(featuresOfPrd(b, 'docs/OLD.md')).toEqual(['PRD-001', 'PRD-002'])
    expect(featuresOfPrd(b, 'docs/NEW.md')).toEqual(['PRD-003', 'PRD-005'])
    // An unnumbered feature an earlier PRD names as its own.
    const named = board([item('PRD-009', [])], [{ path: 'docs/OLD.md', ids: [], features: ['PRD-009'] }])
    expect(featuresOfPrd(named, 'docs/OLD.md')).toEqual(['PRD-009'])
  })

  test('O7 none for a PRD the board keeps no record of', () => {
    const b = board([item('PRD-001', [R_OLD])])
    expect(featuresOfPrd(b, 'docs/OTHER.md')).toEqual([])
    expect(featuresOfPrd(board([item('PRD-001', [R_OLD])], []), 'docs/OLD.md')).toEqual([])
  })
})
