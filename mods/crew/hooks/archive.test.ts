import { describe, expect, test } from 'claude-code/testing'

import type { ArchiveFile, Moved } from './archive'
import { archivableOf, archivedSaid, archiveFileOf, archiveTextOf, filledWith, missingSaid, movedLine, nameOf, outOfScope, shrunkWith, stuckSaid, unmovedSaid, withMarks } from './archive'
import { archiveCode } from './archivecopy'
import type { Design, PrdItem, TestCase, Tracker } from './board'
import { designMark } from './designs'
import { testMark } from './runs'

/**
 * The board's archive moves the big fields of a feature that went live into
 * a file of its own and leaves them empty on the board, and fills them back
 * whenever the board is read: whatever is read of the board (the fingerprints
 * test results and design decisions are kept by, first) is as it was.
 */

const tc = (id: string, o: Partial<TestCase> = {}): TestCase => ({
  id,
  title: `案例 ${id}`,
  status: 'planned',
  use_cases: ['會員選方案'],
  types: ['e2e'],
  role: 'qa',
  fixture: '一個新會員',
  steps: ['打開方案頁', '選月繳'],
  expected: '看到月繳的價格',
  automated_status: 'none',
  manual_status: 'none',
  evidence: [],
  acceptance_criteria: ['AC-001'],
  crew_result: { result: 'passed', sha: 'abc0001', run: 'r1' },
  ...o,
})

const boardOf = (): Tracker => ({
  schema_version: 1,
  project: 'p',
  mode: 'm',
  source_of_truth: 's',
  acceptance_policy: {},
  summary: {},
  decisions: [{ id: 'DEC-001', text: '決定' }],
  prd_items: [
    {
      id: 'PRD-001',
      title: '方案頁',
      status: 'planned',
      priority: 'P0',
      summary: '選方案',
      acceptance_criteria: [{ id: 'AC-001', text: '看得到方案' }],
      test_cases: [tc('TC-001'), tc('TC-002', { fixture: '', use_cases: [] })],
      tasks: [
        { id: 'TASK-001', title: '方案頁', status: 'planned', acceptance_criteria: ['AC-001'], detail: '做出方案頁，列出月繳與年繳', crew_commits: ['abc0001'], crew_layer: 'ui' },
        { id: 'TASK-002', title: '空的', status: 'planned', acceptance_criteria: ['AC-001'], detail: '' },
      ],
      gaps: [],
      crew_designs: [{ id: 'SCR-001', title: '方案頁', kind: 'screen', body: '上方是方案卡片，下方是說明', crew_decision: { verdict: 'approved' }, crew_mockup: { version: 1, mark: 'm1', bytes: 10 } }],
      crew_unknown: { kept: true },
    },
    {
      id: 'PRD-002',
      title: '取消頁',
      status: 'planned',
      priority: 'P1',
      summary: '取消',
      acceptance_criteria: [],
      test_cases: [tc('TC-003')],
      tasks: [{ id: 'TASK-003', title: '取消頁', status: 'planned', acceptance_criteria: [], detail: '取消後用到期末' }],
      gaps: [],
    },
  ],
})

/** PRD-001 archived as crew does it: the file, its name, the board marked, and the archives by name. */
const archived = (board: Tracker) => {
  const item = board.prd_items[0] as PrdItem
  const moved = archivableOf(item, new Map())
  const file = { crew_archive: 1 as const, feature: item.id, ...moved } as ArchiveFile
  const text = archiveTextOf(file)
  const name = nameOf(item.id, text) as string
  const kept = new Map([[name, archiveFileOf(text) as ArchiveFile]])
  return { moved, text, name, kept, marked: withMarks(board, item.id, name, moved) }
}

const casesOf = (b: Tracker): TestCase[] => b.prd_items.flatMap(i => i.test_cases)
const designsOf = (b: Tracker): Design[] => b.prd_items.flatMap(i => (i.crew_designs ?? []) as Design[])
const tasksOf = (b: Tracker): { id: string; detail: string }[] => b.prd_items.flatMap(i => i.tasks as { id: string; detail: string }[])
/** The board as its file holds it: what crew writes, read back. */
const onDisk = (b: Tracker): Tracker => JSON.parse(JSON.stringify(b, null, 2)) as Tracker

describe('the board archive, its pure parts', () => {
  test('fills archived fields back so testMark and designMark are what they were before', () => {
    const board = boardOf()
    const { kept, marked } = archived(board)
    const file = onDisk(shrunkWith(marked, kept))
    // The file lost the fields: the fingerprints of what it holds are not the board's.
    expect(casesOf(file).map(testMark)).not.toEqual(casesOf(board).map(testMark))
    const back = filledWith(file, kept)
    expect(casesOf(back).map(testMark)).toEqual(casesOf(board).map(testMark))
    expect(designsOf(back).map(designMark)).toEqual(designsOf(board).map(designMark))
    expect(tasksOf(back).map(t => t.detail)).toEqual(tasksOf(board).map(t => t.detail))
    // Whole, field for field: only the marks are added.
    expect(back).toEqual(marked)
    // A board with no mark is the very board.
    expect(filledWith(board, kept)).toBe(board)
  })

  test('writes empty values only for fields equal to the archive, and keeps the mark', () => {
    const board = boardOf()
    const { kept, marked, name } = archived(board)
    const file = shrunkWith(marked, kept)
    const item = file.prd_items[0] as PrdItem & { crew_unknown?: unknown }
    const [one, two] = item.test_cases as [TestCase, TestCase]
    expect(one).toMatchObject({ steps: [], expected: '', use_cases: [], fixture: '', crew_archived: name, title: '案例 TC-001', crew_result: { result: 'passed', sha: 'abc0001', run: 'r1' }, types: ['e2e'] })
    // TC-002 had no fixture and no use cases: those stay as they were, the rest is moved.
    expect(two).toMatchObject({ steps: [], expected: '', use_cases: [], fixture: '', crew_archived: name })
    const [t1, t2] = item.tasks as [Record<string, unknown>, Record<string, unknown>]
    expect(t1).toMatchObject({ detail: '', crew_archived: name, crew_commits: ['abc0001'], crew_layer: 'ui', title: '方案頁' })
    // An empty task has nothing to move: no mark.
    expect(t2).toEqual({ id: 'TASK-002', title: '空的', status: 'planned', acceptance_criteria: ['AC-001'], detail: '' })
    expect((item.crew_designs as Record<string, unknown>[])[0]).toMatchObject({ body: '', crew_archived: name, crew_decision: { verdict: 'approved' }, crew_mockup: { version: 1, mark: 'm1', bytes: 10 } })
    // The rest of the board, and fields crew does not know, are as they were.
    expect(item.crew_unknown).toEqual({ kept: true })
    expect(file.decisions).toEqual(board.decisions)
    expect(file.prd_items[1]).toBe(marked.prd_items[1])
    // No archive read: the board as it is.
    expect(shrunkWith(marked, new Map())).toBe(marked)
    // A board with no mark is the very board.
    expect(shrunkWith(board, kept)).toBe(board)
  })

  test('a field changed on the board wins, and is then written in full without the mark', () => {
    const board = boardOf()
    const { kept, marked, name } = archived(board)
    const file = onDisk(shrunkWith(marked, kept))
    // Someone wrote new steps on the board's file.
    const c = (file.prd_items[0] as PrdItem).test_cases[0] as TestCase
    c.steps = ['新的步驟']
    const back = filledWith(file, kept)
    const read = (back.prd_items[0] as PrdItem).test_cases[0] as TestCase
    expect(read.steps).toEqual(['新的步驟'])
    // The fields left empty still come back from the archive.
    expect(read.expected).toBe('看到月繳的價格')
    expect(read.crew_archived).toBe(name)
    // Written again: that case whole, no mark; the others as archived.
    const again = shrunkWith(back, kept)
    const written = (again.prd_items[0] as PrdItem).test_cases as TestCase[]
    expect(written[0]).toEqual({ ...tc('TC-001'), steps: ['新的步驟'] })
    expect(written[0]?.crew_archived).toBeUndefined()
    expect(written[1]).toMatchObject({ steps: [], crew_archived: name })
    // And it is to move again: the archive no longer holds it as it is.
    expect(Object.keys(archivableOf(back.prd_items[0] as PrdItem, kept).test_cases)).toEqual(['TC-001'])
    expect(Object.keys(archivableOf(marked.prd_items[0] as PrdItem, kept).test_cases)).toEqual([])
  })

  test('leaves out entries of the wrong type and empty ones', () => {
    const item: PrdItem = {
      id: 'PRD-009',
      title: 't',
      status: 'planned',
      priority: 'P0',
      summary: '',
      acceptance_criteria: [],
      test_cases: [
        tc('TC-010', { steps: ['a', 3 as unknown as string] }),
        tc('TC-011', { expected: 5 as unknown as string }),
        tc('TC-012', { steps: [], expected: '', use_cases: [], fixture: '' }),
        tc('TC-013'),
        tc('TC-014'),
        tc('TC-014', { title: '同一個編號' }),
      ],
      tasks: [
        { id: 'TASK-010', title: 'x', detail: 7 },
        { id: 'TASK-011', title: 'x', detail: '' },
        { title: 'no id', detail: '有內容' },
        'not a task',
        { id: 'TASK-012', title: 'x', detail: '有內容' },
      ],
      gaps: [],
      crew_designs: [{ id: 'SCR-010', title: 'x', kind: 'none', body: '' }, { id: 'SCR-011', title: 'x', kind: 'none', body: ['a'] }, { id: 'SCR-012', title: 'x', kind: 'none', body: '有內容' }],
    }
    const moved: Moved = archivableOf(item, new Map())
    expect(Object.keys(moved.test_cases)).toEqual(['TC-013'])
    expect(Object.keys(moved.tasks)).toEqual(['TASK-012'])
    expect(Object.keys(moved.designs)).toEqual(['SCR-012'])
    expect(moved.test_cases['TC-013']).toEqual({ steps: ['打開方案頁', '選月繳'], expected: '看到月繳的價格', use_cases: ['會員選方案'], fixture: '一個新會員' })
    // An archive file with anything crew does not write is not read.
    expect(archiveFileOf('{"crew_archive":1,"feature":"PRD-1","tasks":{"T":{"detail":3}}}')).toBeUndefined()
    expect(archiveFileOf('{"crew_archive":1,"feature":"PRD-1","tasks":{"T":{"other":"x"}}}')).toBeUndefined()
    expect(archiveFileOf('{"crew_archive":2,"feature":"PRD-1"}')).toBeUndefined()
    expect(archiveFileOf('{"crew_archive":1,"feature":"../x"}')).toBeUndefined()
    expect(archiveFileOf('{"crew_archive":1,"feature":"PRD-1","test_cases":[]}')).toBeUndefined()
    expect(archiveFileOf('not json')).toBeUndefined()
    expect(archiveFileOf('{"crew_archive":1,"feature":"PRD-1","designs":{"SCR-1":{"body":"b"}}}')).toEqual({ crew_archive: 1, feature: 'PRD-1', designs: { 'SCR-1': { body: 'b' } } })
  })

  test('names an archive by its content and refuses an id that is not a plain name', () => {
    const { text, name } = archived(boardOf())
    expect(name).toMatch(/^PRD-001-[0-9a-f]{6}\.json$/)
    expect(nameOf('PRD-001', text)).toBe(name)
    // The same content, as crew writes it, is the same text.
    expect(archiveTextOf(archiveFileOf(text) as ArchiveFile)).toBe(text)
    expect(text.endsWith('\n')).toBe(true)
    expect(text).toMatch(/^\{\n "crew_archive": 1,\n "feature": "PRD-001",\n "tasks": \{/)
    expect(nameOf('PRD-001', text.replace('月繳', '季繳'))).not.toBe(name)
    expect(nameOf('../x', text)).toBeUndefined()
    expect(nameOf('', text)).toBeUndefined()
    expect(nameOf('a'.repeat(65), text)).toBeUndefined()
    expect(nameOf('a'.repeat(64), text)).toMatch(/^a{64}-[0-9a-f]{6}\.json$/)
    expect(nameOf('PRD/1', text)).toBeUndefined()
  })

  test("says what was moved in the person's words", () => {
    expect(archivedSaid(3, 3_489_565, 2_608_000, true, 0)).toBe(
      'crew 把 3 個已上線功能的設計稿、test case 步驟和任務細節搬到了 .crew/archive/（每個功能一個檔），看板檔從 3.33 MiB 變成 2.49 MiB。crew 讀看板時會自動把它們讀回來，角色、面板和網頁看到的內容都不變。這些檔跟看板是一組的：看板有進 git 的專案，請把 .crew/archive/ 和看板一起 commit。看板沒有進 git 的專案，備份或搬移專案時要把 .crew/archive/ 一起帶走。crew 不會刪這些檔。流程先前因為看板太大停住了：到面板的「設定」分頁按［接續］就會接著做。',
    )
    expect(archivedSaid(3, 3_489_565, 2_608_000, false, 2)).toBe(
      'crew 把 3 個已上線功能的設計稿、test case 步驟和任務細節搬到了 .crew/archive/（每個功能一個檔），看板檔從 3.33 MiB 變成 2.49 MiB。另外有 2 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上（例如用 squash 合併之後，同幾行又被改過），這次沒有搬。crew 讀看板時會自動把它們讀回來，角色、面板和網頁看到的內容都不變。這些檔跟看板是一組的：看板有進 git 的專案，請把 .crew/archive/ 和看板一起 commit。看板沒有進 git 的專案，備份或搬移專案時要把 .crew/archive/ 一起帶走。crew 不會刪這些檔。',
    )
    // A board under 1 MiB: its sizes in KB, so the move shows (72505 to 68429 bytes read 0.07 MiB both ways); bytes when KB reads the same too.
    expect(archivedSaid(1, 72_505, 68_429, false, 0)).toMatch(/^crew 把 1 個已上線功能的設計稿、test case 步驟和任務細節搬到了 \.crew\/archive\/（每個功能一個檔），看板檔從 71 KB 變成 67 KB。crew 讀看板時/)
    expect(archivedSaid(1, 1_200_000, 900_000, false, 0)).toContain('看板檔從 1.14 MiB 變成 879 KB。')
    expect(archivedSaid(1, 72_505, 72_300, false, 0)).toContain('看板檔從 72505 位元組變成 72300 位元組。')
    expect(unmovedSaid(4_100_000, 0, { failed: false, differs: ['.crew/archive/PRD-001-3f2a9c.json'], busy: [] })).toBe(
      '看板檔還是 3.91 MiB，crew 寫不進去，流程停著。crew 剛才試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/，但一個都沒有搬成。.crew/archive/ 裡已經有同名的檔（.crew/archive/PRD-001-3f2a9c.json），內容跟 crew 要寫的不同，可能被手動改過。crew 不會蓋掉它們，所以這些功能沒有搬。這些檔如果是 crew 先前寫的，請把它們還原成原本的內容（用 git 或備份）。如果不是，請把它們移到 .crew/archive/ 以外的地方。處理好之後 crew 會再試著搬。',
    )
    expect(stuckSaid(4_100_000, 0)).toBe(
      '看板檔還是 3.91 MiB，crew 寫不進去，流程停著。crew 剛才試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/，但沒有可以搬的：還沒有 crew 確認已上線、移出範圍或之前的 PRD 已經做完，而且還有大欄位留在看板上的功能。crew 沒辦法自己再把看板變小，要由使用者決定怎麼處理（例如先讓做好的功能上線，或把 PRD 拆小）；看板變小之後在面板的「設定」分頁按［接續］。',
    )
    expect(stuckSaid(4_100_000, 2)).toBe(
      '看板檔還是 3.91 MiB，crew 寫不進去，流程停著。crew 剛才試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/，但沒有可以搬的：有 2 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上（例如用 squash 合併之後，同幾行又被改過），其他功能還沒上線。crew 沒辦法自己再把看板變小，要由使用者決定怎麼處理（例如先讓做好的功能上線，或把 PRD 拆小）；看板變小之後在面板的「設定」分頁按［接續］。',
    )
    expect(stuckSaid(4_100_000, 1, { n: 2, after: 4_095_000 })).toBe(
      'crew 把 2 個已上線功能的設計稿、test case 步驟和任務細節寫進了 .crew/archive/，但看板拿掉它們之後還是 3.91 MiB，超過 3.9 MiB，所以看板沒有改（現在 3.91 MiB），流程停著。另外有 1 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上，沒有搬。crew 沒辦法自己再把看板變小，要由使用者決定怎麼處理（例如先讓做好的功能上線，或把 PRD 拆小）；看板變小之後在面板的「設定」分頁按［接續］。',
    )
    expect(missingSaid(['.crew/archive/PRD-001-3f2a9c.json找不到'], 4)).toBe(
      '封存檔讀不到（.crew/archive/PRD-001-3f2a9c.json找不到）：看板上有 4 個項目的步驟、任務細節或設計稿放在這些檔裡。請把這些檔放回 .crew/archive/（看板有進 git 的專案用 git 還原，沒有進 git 的從備份拿回來），再重新開啟 Claude Code',
    )
    expect(missingSaid(['.crew/archive/A-111111.json找不到', '.crew/archive/B-222222.json讀不懂', '.crew/archive/C-333333.json裡沒有 TC-009', '.crew/archive/D-444444.json找不到'], 9)).toBe(
      '封存檔讀不到（.crew/archive/A-111111.json找不到、.crew/archive/B-222222.json讀不懂、.crew/archive/C-333333.json裡沒有 TC-009等 4 個檔）：看板上有 9 個項目的步驟、任務細節或設計稿放在這些檔裡。請把這些檔放回 .crew/archive/（看板有進 git 的專案用 git 還原，沒有進 git 的從備份拿回來），再重新開啟 Claude Code',
    )
  })

  test('says how many of each kind it moved: live, out of scope, and finished under an earlier PRD', () => {
    // Live ones alone read as they always did.
    expect(archivedSaid({ live: 3, dropped: 0, old: 0 }, 3_489_565, 2_608_000, false, 0)).toBe(archivedSaid(3, 3_489_565, 2_608_000, false, 0))
    expect(archivedSaid({ live: 2, dropped: 1, old: 4 }, 3_489_565, 2_608_000, false, 1)).toBe(
      'crew 把 7 個功能（已上線的 2 個、移出範圍的 1 個、之前的 PRD 已經做完、但沒有上線紀錄的 4 個）的設計稿、test case 步驟和任務細節搬到了 .crew/archive/（每個功能一個檔），看板檔從 3.33 MiB 變成 2.49 MiB。另外有 1 個功能沒有上線紀錄，crew 也確認不了它們的程式已經在遠端主幹上（例如用 squash 合併之後，同幾行又被改過），這次沒有搬。crew 讀看板時會自動把它們讀回來，角色、面板和網頁看到的內容都不變。這些檔跟看板是一組的：看板有進 git 的專案，請把 .crew/archive/ 和看板一起 commit。看板沒有進 git 的專案，備份或搬移專案時要把 .crew/archive/ 一起帶走。crew 不會刪這些檔。',
    )
    expect(archivedSaid({ live: 0, dropped: 2, old: 0 }, 72_505, 68_429, false, 0)).toMatch(/^crew 把 2 個功能（移出範圍的 2 個）的設計稿、test case 步驟和任務細節搬到了 \.crew\/archive\/（每個功能一個檔），看板檔從 71 KB 變成 67 KB。crew 讀看板時/)
    expect(stuckSaid(4_100_000, 0, { n: { live: 0, dropped: 1, old: 1 }, after: 4_095_000 })).toMatch(/^crew 把 2 個功能（移出範圍的 1 個、之前的 PRD 已經做完、但沒有上線紀錄的 1 個）的設計稿、test case 步驟和任務細節寫進了 \.crew\/archive\/，但看板拿掉它們之後還是 3\.91 MiB/)
    expect(movedLine({ live: 1, dropped: 0, old: 2 })).toBe('crew 把 3 個功能（已上線的 1 個、之前的 PRD 已經做完、但沒有上線紀錄的 2 個）的設計稿、test case 步驟和任務細節搬到了 .crew/archive/。')
  })

  test('a feature is out of scope when the PM dropped it, or every requirement it answers, a drop taken back aside', () => {
    const board = boardOf()
    const one = board.prd_items[0] as PrdItem
    expect(outOfScope(board, one)).toBe(false)
    expect(outOfScope(board, { ...one, crew_dropped: '不做了' })).toBe(true)
    const refs = { ...one, source_refs: ['R-aaaaaa', 'R-bbbbbb'] } as PrdItem
    const drop = (ids: string[], status = 'accepted') => ({ id: `DEC-${ids.join('')}`, requirements: ids, reason: '不做了', status })
    expect(outOfScope({ ...board, decisions: [drop(['R-aaaaaa'])] }, refs)).toBe(false)
    expect(outOfScope({ ...board, decisions: [drop(['R-aaaaaa']), drop(['R-bbbbbb'])] }, refs)).toBe(true)
    // Linked again (link_requirements marks the drop superseded): back in scope.
    expect(outOfScope({ ...board, decisions: [drop(['R-aaaaaa']), drop(['R-bbbbbb'], 'superseded')] }, refs)).toBe(false)
    // A feature that answers no requirement is not out of scope by any drop of one.
    expect(outOfScope({ ...board, decisions: [drop(['R-aaaaaa'])] }, one)).toBe(false)
  })

  test("names a project's copy folder by its path under the home folder, or its whole path", () => {
    expect(archiveCode('/Users/me/Documents/my shop', '/Users/me')).toBe('Documents_my_shop-99285d')
    expect(archiveCode('/Users/me/Documents/shop/', '/Users/me/')).toBe('Documents_shop-5342f2')
    expect(archiveCode('/repo', '/Users/me')).toBe('repo-81f9fa')
    expect(archiveCode('/Volumes/work disk/shop', '/Users/me')).toBe('Volumes_work_disk_shop-9d15c9')
    // A folder beside home whose name starts the same is not under it.
    expect(archiveCode('/Users/meow/shop', '/Users/me')).toBe('Users_meow_shop-09387b')
    expect(archiveCode('/Users/me', '/Users/me')).toBe('Users_me-882ab1')
    expect(archiveCode('/Users/me/a/b', '/Users/me')).not.toBe(archiveCode('/Users/me/a_b', '/Users/me'))
    expect(archiveCode(`/Volumes/${'x'.repeat(300)}`, '/Users/me')?.length).toBe(80 + 7)
    expect(archiveCode('/', '/Users/me')).toBeUndefined()
  })
})
