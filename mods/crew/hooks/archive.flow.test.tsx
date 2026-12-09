import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { ArchiveFile } from './archive'
import { archivableOf, archivedSaid, archiveFileOf, archiveTextOf, elsewhereSaid, nameOf, shrunkWith, stuckSaid, unmovedSaid, withMarks } from './archive'
import type { PrdItem, Task, Tracker } from './board'
import { newTracker } from './board'
import { taskMark } from './git'
import { HEARTBEAT_MS } from './live'
import { command, NOW, paneText, ROOT, start, world } from './world'

/**
 * Once a feature went live, crew moves its big fields (task details, test
 * case steps and the like, design texts) off the board into .crew/archive/
 * on its next heartbeat: the archive put in place by a move and read back
 * first, the board written with those fields empty after. Whatever reads the
 * board reads it whole; a board whose archive is gone reads as unreadable.
 */

const BOARD = `${ROOT}/.crew/prd-tracker.json`
const ARCHIVES = `${ROOT}/.crew/archive/`
const TEMPS = `${ROOT}/.crew/log/archive/`
const SHIPPED = `shipped:${ROOT}:docs/PRD.md`
const WRITER = `${ROOT}/.crew/writer.json`
const MIB = 1024 * 1024

type W = ReturnType<typeof world>

const bytes = (text: string): number => new TextEncoder().encode(text).length
const sha = (c: string): string => c.repeat(40).slice(0, 40)

/** A feature with a task, a test case and a design, each with words of its own; `commit`, the task's commit, when it has one. */
const feature = (n: number, words: string, commit?: string, detail = `${words}：照設計稿做出畫面與資料，含錯誤訊息。`): PrdItem => ({
  id: `PRD-00${n}`,
  title: words,
  status: 'planned',
  priority: 'P0',
  summary: words,
  acceptance_criteria: [{ id: `AC-00${n}`, text: `可以${words}` }],
  test_cases: [
    {
      id: `TC-00${n}`,
      title: `${words}的案例`,
      status: 'planned',
      use_cases: [`會員要${words}`],
      types: ['e2e'],
      role: 'qa',
      fixture: `一個要${words}的會員`,
      steps: [`打開${words}的頁面`, `按下${words}`],
      expected: `看到${words}完成`,
      automated_status: 'none',
      manual_status: 'none',
      evidence: [],
      acceptance_criteria: [`AC-00${n}`],
    },
  ],
  tasks: [{ id: `TASK-00${n}`, title: words, status: 'planned', acceptance_criteria: [`AC-00${n}`], detail, ...(commit === undefined ? {} : { crew_commits: [commit] }) }],
  gaps: [],
  crew_designs: [{ id: `SCR-00${n}`, title: `${words}畫面`, kind: 'none', body: `${words}：用既有頁面，加一個按鈕。` }],
})

const boardWith = (items: PrdItem[], more: Record<string, unknown> = {}): Tracker => ({ ...newTracker('shop'), crew_prd: { path: 'docs/PRD.md' }, prd_items: items, ...more })

const lay = (w: W, board: Tracker): string => {
  const text = `${JSON.stringify(board, null, 2)}\n`
  w.disk.set(BOARD, text)
  return text
}

const merged = (seq = 1) => ({ seq, from: 'crew/prd', at: NOW, state: 'merged', sha: sha('5') })

const onDisk = (w: W): Tracker => JSON.parse(w.disk.get(BOARD) ?? 'null') as Tracker
const itemOn = (w: W, id: string): PrdItem => onDisk(w).prd_items.find(i => i.id === id) as PrdItem
const archives = (w: W): string[] => [...w.disk.keys()].filter(p => p.startsWith(ARCHIVES)).sort()
const temps = (w: W): string[] => [...w.disk.keys()].filter(p => p.startsWith(TEMPS))
// The size reminders name .crew/archive/ too; a move is told as one that moved (搬到了) or wrote (寫進了) there.
const moveToasts = (w: W): string[] => w.toasts.filter(t => /(搬到了|寫進了) \.crew\/archive\//.test(t))

/** The archive crew makes of a feature as the board holds it: its text and its full path. */
const archiveOf = (item: PrdItem): { text: string; path: string; file: ArchiveFile } => {
  const file = { crew_archive: 1 as const, feature: item.id, ...archivableOf(item, new Map()) } as ArchiveFile
  const text = archiveTextOf(file)
  return { text, path: `${ARCHIVES}${nameOf(item.id, text) ?? ''}`, file }
}

/** The heartbeat, and a moment for what it started to end. */
const beat = async (w: W) => {
  await w.clock.advance(HEARTBEAT_MS)
  await w.clock.advance(1_000)
}

const status = async ($: Engine): Promise<string> => (await $.command.run(command('status'))).text ?? ''
const boardRead = async ($: Engine, feature: string): Promise<string> => String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: `r-${feature}`, feature } as never)) as { result: unknown }).result)
const boardWrite = async ($: Engine, ops: unknown[]): Promise<string> => String(((await $.tool.call({ tool: 'mcp__crew__board_write', tool_use_id: `w-${Math.random()}`, ops } as never)) as { result: unknown }).result)
/** The brain keeps a decision of its own: crew numbers it and writes it on the board's decisions. */
const decide = async ($: Engine, text: string): Promise<void> => {
  await $.tool.call({ tool: 'mcp__crew__memory_save', tool_use_id: `m-${Math.random()}`, type: 'DEC', text } as never)
}
const decisionsOn = (w: W): string[] => (onDisk(w).decisions ?? []).map(d => String((d as { decision?: unknown }).decision))
const TOO_BIG = (w: W): string[] => w.toasts.filter(t => /看板檔 \.crew\/prd-tracker\.json 太大了/.test(t))

/** The board grown to about `size` bytes at an indent of 1, by a field crew keeps through its writes and never moves. */
const padded = (board: Tracker, size: number): string => {
  const line = '看板上的一行'
  const each = 3 + bytes(line) + 4
  const rest = bytes(`${JSON.stringify(board, null, 1)}\n`)
  return `${JSON.stringify({ ...board, migration_maps: { pad: Array.from({ length: Math.floor((size - rest) / each) }, () => line) } }, null, 1)}\n`
}

/** A feature's big fields as the board's file holds them, and the marks of a move: crew's other marks (its record of commits and decisions, which it writes from its own) left out. */
const bigOf = (item: PrdItem) => ({
  tasks: (item.tasks as Record<string, unknown>[]).map(t => [t.detail, t.crew_archived]),
  cases: item.test_cases.map(c => [c.steps, c.expected, c.use_cases, c.fixture, c.crew_archived]),
  designs: ((item.crew_designs ?? []) as Record<string, unknown>[]).map(d => [d.body, d.crew_archived]),
})
const untouched = (w: W, item: PrdItem) => expect(bigOf(itemOn(w, item.id))).toEqual(bigOf(item))

/** The remote's mainline as crew last fetched it: its newest commit with its tree, then `line`. */
const MAIN = sha('d')
const mainline = (w: W, line: string[] = []) => {
  w.git.config.set('remote.origin.url', 'git@github.com:acme/shop.git')
  w.git.branches.set('refs/remotes/origin/main', [{ sha: MAIN, subject: 'main', tree: sha('e') }, ...line.map(s => ({ sha: s, subject: `commit ${s.slice(0, 7)}` }))])
}

/** crew follows `path` in this repo, its flow at rest; `accepts`, the features handed to the person and their state. */
const following = (w: W, path = 'docs/PRD.md', accepts: Record<string, unknown> = {}) =>
  w.store.set(`state:${ROOT}`, { prdPath: path, flow: { stage: 'idle', round: 0, retries: 0, accepts }, questions: [], lead: 'person' })

/**
 * crew's record of a PRD (`path`, docs/PRD.md by default): its branch, the
 * commits it saw do the tasks of `items` that name one (the board's commit
 * marks are crew's, written from this record while it follows a PRD), and,
 * when given, each feature's branch (`legacy`, one on the old way).
 */
const working = (w: W, items: readonly PrdItem[], o: { path?: string; features?: Record<string, { legacy?: string }> } = {}) => {
  const path = o.path ?? 'docs/PRD.md'
  const branch = `crew/${path.replace(/^docs\//, '').replace(/\.md$/, '').toLowerCase()}`
  const seen = Object.fromEntries(items.flatMap(i => (i.tasks as Task[]).flatMap(t => (t.crew_commits ?? []).map(c => [c, { [t.id]: taskMark(t) }]))))
  w.store.set(`work:${ROOT}:${path}`, {
    branch,
    dir: `${ROOT}/.crew/work/${branch.slice('crew/'.length)}`,
    base: sha('b'),
    seen,
    ...(o.features === undefined ? {} : { features: Object.fromEntries(Object.entries(o.features).map(([id, f]) => [id, { branch: `${branch}-${id.toLowerCase()}`, ...f }])) }),
  })
}

describe('the board archive', () => {
  test("moves a live feature's fields to .crew/archive after the heartbeat and tells the person once", { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱')])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    await start($)
    const readBefore = await boardRead($, 'TC-001')
    const featureBefore = await boardRead($, 'PRD-001')
    expect(archives(w)).toEqual([])
    await beat(w)
    const { text, path } = archiveOf(board.prd_items[0] as PrdItem)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(path)).toBe(text)
    expect(archiveFileOf(text)).toMatchObject({ feature: 'PRD-001', tasks: { 'TASK-001': { detail: '選方案：照設計稿做出畫面與資料，含錯誤訊息。' } }, test_cases: { 'TC-001': { steps: ['打開選方案的頁面', '按下選方案'], expected: '看到選方案完成' } }, designs: { 'SCR-001': { body: '選方案：用既有頁面，加一個按鈕。' } } })
    // On the board's file: those fields empty, each item naming its archive; the other feature as it was.
    const name = path.slice(ARCHIVES.length)
    const one = itemOn(w, 'PRD-001')
    expect(one.test_cases[0]).toMatchObject({ steps: [], expected: '', use_cases: [], fixture: '', crew_archived: name, title: '選方案的案例' })
    expect(one.tasks[0]).toMatchObject({ detail: '', crew_archived: name, title: '選方案' })
    expect((one.crew_designs ?? [])[0]).toMatchObject({ body: '', crew_archived: name, title: '選方案畫面', kind: 'none' })
    expect(itemOn(w, 'PRD-002')).toEqual(board.prd_items[1])
    expect(onDisk(w).decisions).toEqual(board.decisions)
    expect(bytes(w.disk.get(BOARD) ?? '')).toBeLessThan(bytes(before))
    expect(temps(w)).toEqual([])
    // A role reads it whole, to the letter.
    expect(await boardRead($, 'TC-001')).toBe(readBefore)
    expect(await boardRead($, 'PRD-001')).toBe(featureBefore)
    expect(readBefore).toMatch(/打開選方案的頁面/)
    // Told once, with the sizes.
    expect(moveToasts(w)).toEqual([`crew：${archivedSaid(1, bytes(before), bytes(w.disk.get(BOARD) ?? ''), false, 0)}`])
    // Nothing more to move: the next heartbeat writes nothing and says nothing.
    const after = w.disk.get(BOARD)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(after)
    expect(moveToasts(w)).toHaveLength(1)
    // A write of the board keeps the fields moved: written empty again, read whole.
    await decide($, '取消後寄一封信')
    expect(decisionsOn(w)).toContain('取消後寄一封信')
    expect(itemOn(w, 'PRD-001')).toEqual(one)
    expect(await boardRead($, 'TC-001')).toBe(readBefore)
  })

  test('writes the archive and reads it back before the board loses anything', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const before = lay(w, boardWith([feature(1, '改方案'), feature(2, '退款')]))
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    w.broken.writes = `${ROOT}/.crew/archive`
    await start($)
    await beat(w)
    expect(archives(w)).toEqual([])
    expect(w.disk.get(BOARD)).toBe(before)
    expect(moveToasts(w)).toEqual([])
    // Its own file beside the archive is not left behind.
    expect(temps(w)).toEqual([])
    // Tried again on the next heartbeat, once it can be written.
    w.broken.writes = ''
    await beat(w)
    expect(archives(w)).toHaveLength(1)
    expect(moveToasts(w)).toHaveLength(1)
  })

  test('puts an archive in place only by a move, so its name never holds part of one', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '看帳單'), feature(2, '改通知設定')])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    // A write of the archive's own name would stop here for ten minutes.
    w.slow.writes = { prefix: ARCHIVES, ms: 600_000 }
    await start($)
    await beat(w)
    const { text, path } = archiveOf(board.prd_items[0] as PrdItem)
    expect(w.disk.get(path)).toBe(text)
    expect(bytes(w.disk.get(BOARD) ?? '')).toBeLessThan(bytes(before))
  })

  test('another conversation putting the same archive in place meanwhile: the name holds a whole file all along, and one archive is left', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '下載收據'), feature(2, '換卡')])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    // crew's file beside the archive stops half way.
    w.slow.writes = { prefix: TEMPS, ms: 60_000 }
    await start($)
    await w.clock.advance(HEARTBEAT_MS)
    const { text, path } = archiveOf(board.prd_items[0] as PrdItem)
    for (let i = 0; i < 10; i++) {
      await w.clock.advance(1_000)
      expect(w.disk.has(path)).toBe(false)
      expect(w.disk.get(BOARD)).toBe(before)
    }
    // Another conversation of crew puts the same archive in place.
    w.disk.set(path, text)
    await w.clock.advance(60_000)
    await w.clock.advance(1_000)
    expect(w.disk.get(path)).toBe(text)
    expect(archives(w)).toEqual([path])
    expect(bytes(w.disk.get(BOARD) ?? '')).toBeLessThan(bytes(before))
    expect(temps(w)).toEqual([])
  })

  test('does not overwrite an archive of the same name that differs, and leaves the board whole', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '暫停訂閱'), feature(2, '恢復訂閱')])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    const { path } = archiveOf(board.prd_items[0] as PrdItem)
    const theirs = '{"crew_archive":1,"feature":"PRD-001"}\n'
    w.disk.set(path, theirs)
    await start($)
    await beat(w)
    expect(w.disk.get(path)).toBe(theirs)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(BOARD)).toBe(before)
    expect(moveToasts(w)).toEqual([])
  })

  test('a run cut between the archive and the board finishes on the next one with the same file', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '升級方案'), feature(2, '降級方案')])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    // The archive was put in place, and the board not written yet, when crew stopped.
    const { text, path } = archiveOf(board.prd_items[0] as PrdItem)
    w.disk.set(path, text)
    await start($)
    await beat(w)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(path)).toBe(text)
    expect(itemOn(w, 'PRD-001').tasks[0]).toMatchObject({ detail: '', crew_archived: path.slice(ARCHIVES.length) })
    expect(bytes(w.disk.get(BOARD) ?? '')).toBeLessThan(bytes(before))
    expect(moveToasts(w)).toHaveLength(1)
  })

  test('leaves features that are not live, rolled back, or being fixed', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    mainline(w)
    // PRD-001: no record, and not done (no commit; one whose commit is not on the mainline is the test below). PRD-002: rolled back. PRD-003: live, and being fixed.
    const board = boardWith([feature(1, '開發票'), feature(2, '改地址'), feature(3, '綁定新卡')])
    lay(w, board)
    w.store.set(SHIPPED, { 'PRD-002': { ...merged(), down: true }, 'PRD-003': merged(2) })
    w.store.set(`state:${ROOT}`, { prdPath: 'docs/PRD.md', flow: { stage: 'building', round: 0, retries: 0, accepts: { 'PRD-003': { state: 'fixing', round: 1 } } }, questions: [], lead: 'person' })
    await start($)
    await beat(w)
    expect(archives(w)).toEqual([])
    for (const item of board.prd_items) untouched(w, item)
    expect(moveToasts(w)).toEqual([])
  })

  test('a board whose archive is gone reads as unreadable, names the file, and is not written', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '看用量'), feature(2, '匯出用量')])
    const item = board.prd_items[0] as PrdItem
    const { text, path } = archiveOf(item)
    const name = path.slice(ARCHIVES.length)
    const moved = withMarks(board, item.id, name, archivableOf(item, new Map()))
    // The board as crew wrote it after the move; the archive never reached this machine.
    const file = lay(w, shrunkWith(moved, new Map([[name, archiveFileOf(text) as ArchiveFile]])))
    await start($)
    expect(await status($)).toMatch(/⚠ 看板讀不到/)
    const said = await paneText($)
    expect(said).toContain(`.crew/prd-tracker.json 的封存檔讀不到（.crew/archive/${name} 找不到）：看板上有 3 個項目的步驟、任務細節或設計稿放在這些檔裡。`)
    // The board itself was read: it is its archive that is not there, not the board that cannot be read.
    expect(said).not.toContain('讀不懂')
    const r = await boardWrite($, [{ op: 'add_criterion', feature: 'PRD-002', text: '匯出成 CSV' }])
    expect(r).toContain(`.crew/prd-tracker.json 的封存檔讀不到（.crew/archive/${name} 找不到）`)
    expect(r).toContain('crew 沒有改動看板。')
    expect(r).not.toContain('讀不懂')
    expect(w.disk.get(BOARD)).toBe(file)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(file)
  })

  test('another copy writing the board: nothing is archived', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const before = lay(w, boardWith([feature(1, '查發票'), feature(2, '寄發票')]))
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    await start($)
    await w.clock.advance(HEARTBEAT_MS - 10_000)
    w.disk.set(`${ROOT}/.crew/writer.json`, `${JSON.stringify({ holder: 'another-copy-of-crew', session: 'bg-0611abcdef', at: w.clock.now() })}\n`)
    await w.clock.advance(11_000)
    expect(archives(w)).toEqual([])
    expect(w.disk.get(BOARD)).toBe(before)
    expect(moveToasts(w)).toEqual([])
  })

  test("an earlier PRD's feature with every task commit on the remote's mainline is moved, one with a commit only on crew's branch is not", { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w, 'docs/B.md')
    const onMain = sha('1')
    mainline(w, [onMain])
    const board = boardWith([feature(1, '舊的方案頁', onMain), feature(2, '舊的取消頁', sha('2'))], { crew_prd: { path: 'docs/B.md', earlier: [{ path: 'docs/PRD.md', ids: [] }] } })
    lay(w, board)
    working(w, board.prd_items)
    await start($)
    await beat(w)
    const { path } = archiveOf(board.prd_items[0] as PrdItem)
    expect(archives(w)).toEqual([path])
    expect(itemOn(w, 'PRD-001').tasks[0]).toMatchObject({ detail: '' })
    expect(itemOn(w, 'PRD-002')).toEqual(board.prd_items[1])
    // PRD-002's commit is on crew's branch alone: one crew could not confirm.
    expect(moveToasts(w)).toHaveLength(1)
    expect(moveToasts(w)[0]).toContain('另外有 1 個功能沒有上線紀錄')
  })

  test("an earlier PRD's feature squashed onto the mainline and changed there since is not moved, and is counted as one crew could not confirm", { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const onMain = sha('3')
    const squashed = sha('4')
    mainline(w, [onMain])
    w.git.conflicts.set(squashed, ['src/plan.ts'])
    const board = boardWith([feature(1, '方案比較', onMain), feature(3, '價目表', squashed)])
    lay(w, board)
    working(w, board.prd_items)
    await start($)
    await beat(w)
    expect(archives(w)).toHaveLength(1)
    expect(itemOn(w, 'PRD-003')).toEqual(board.prd_items[1])
    expect(moveToasts(w)).toHaveLength(1)
    expect(moveToasts(w)[0]).toContain('另外有 1 個功能沒有上線紀錄')
  })

  test('a board refused for its size is written again once a live feature is moved, says the flow had stopped, and the stop is lifted', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    lay(w, boardWith([feature(1, '大量匯入'), feature(2, '小量匯入')]))
    await start($)
    // The heartbeat after the start: nothing live yet, nothing moved.
    await beat(w)
    expect(archives(w)).toEqual([])
    // PRD-001's task detail grows the board past what crew writes; another part of it, which does not move, holds the rest.
    const grown = onDisk(w)
    const big = '這個任務要做的事，寫得很長。'.repeat(Math.floor((2 * MIB) / bytes('這個任務要做的事，寫得很長。')))
    ;((grown.prd_items[0] as PrdItem).tasks[0] as { detail: string }).detail = big
    const text = padded(grown, 3.95 * MIB)
    w.disk.set(BOARD, text)
    expect(bytes(text)).toBeGreaterThan(3.9 * MIB)
    expect(bytes(text)).toBeLessThan(4 * MIB)
    await decide($, '匯入一百筆')
    expect(TOO_BIG(w)).toHaveLength(1)
    expect(await status($)).toMatch(/看板寫不進去/)
    // It went live meanwhile.
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    await beat(w)
    expect(archives(w)).toHaveLength(1)
    expect((itemOn(w, 'PRD-001').tasks[0] as { detail: string }).detail).toBe('')
    expect(bytes(w.disk.get(BOARD) ?? '')).toBeLessThan(2.5 * MIB)
    expect(moveToasts(w)).toHaveLength(1)
    expect(moveToasts(w)[0]).toContain('流程先前因為看板太大停住了：到面板的「設定」分頁按［接續］就會接著做。')
    expect(await status($)).not.toMatch(/看板寫不進去|太大了/)
    await decide($, '匯入兩百筆')
    expect(decisionsOn(w)).toContain('匯入兩百筆')
    // Read whole: the detail is back.
    expect(await boardRead($, 'PRD-001')).toContain('這個任務要做的事，寫得很長。')
  })

  test('a board refused for its size with nothing live to move says so once, naming the features crew could not confirm', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const changed = sha('6')
    mainline(w)
    w.git.conflicts.set(changed, ['src/plan.ts'])
    const board = boardWith([feature(1, '批次寄信', changed), feature(2, '寄信紀錄')])
    working(w, board.prd_items)
    const text = padded(board, 3.95 * MIB)
    w.disk.set(BOARD, text)
    expect(bytes(text)).toBeGreaterThan(3.9 * MIB)
    expect(bytes(text)).toBeLessThan(4 * MIB)
    await start($)
    // Nothing to move, and the board not refused yet: nothing said.
    await beat(w)
    expect(moveToasts(w)).toEqual([])
    await decide($, '可以重寄')
    expect(TOO_BIG(w)).toHaveLength(1)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(archives(w)).toEqual([])
    const stuck = w.toasts.filter(t => /但沒有可以搬的/.test(t))
    expect(stuck).toEqual([`crew：${stuckSaid(bytes(text), 1)}`])
    expect(stuck[0]).toContain('有 1 個功能沒有上線紀錄')
    // Refused again, the file as it was: not said again.
    await decide($, '可以重寄兩次')
    expect(w.disk.get(BOARD)).toBe(text)
    await beat(w)
    expect(w.toasts.filter(t => /但沒有可以搬的/.test(t))).toHaveLength(1)
  })

  test("a board aligned to another PRD is left as it is: no archive, no write, the writer's word not taken; moved once it is this PRD's", { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    const onMain = sha('7')
    mainline(w, [onMain])
    // The board is docs/PRD.md's (a teammate's branch, say), and this conversation follows docs/mine.md. PRD-001 went live by its record, PRD-002 by its commit on the mainline.
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱', onMain), feature(3, '看帳單')])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    following(w, 'docs/mine.md')
    working(w, board.prd_items, { path: 'docs/mine.md' })
    // Another copy of crew wrote the board last, its word lapsed since: nothing crew does on its own takes it over here.
    const word = `${JSON.stringify({ holder: 'another-copy-of-crew', session: 'bg-0611abcdef', at: NOW - 10 * 60_000 })}\n`
    w.disk.set(WRITER, word)
    await start($)
    await beat(w)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(before)
    expect(archives(w)).toEqual([])
    expect(temps(w)).toEqual([])
    expect(w.disk.get(WRITER)).toBe(word)
    expect(moveToasts(w)).toEqual([])
    // Aligned to this conversation's PRD since: the next heartbeat moves what went live (PRD-002; PRD-001's record is docs/PRD.md's, which the board no longer names).
    const ours = boardWith(board.prd_items, { crew_prd: { path: 'docs/mine.md' } })
    lay(w, ours)
    await beat(w)
    expect(archives(w)).toEqual([archiveOf(board.prd_items[1] as PrdItem).path])
    expect(itemOn(w, 'PRD-002').tasks[0]).toMatchObject({ detail: '' })
    expect(itemOn(w, 'PRD-001')).toEqual(board.prd_items[0])
    expect(moveToasts(w)).toHaveLength(1)
  })

  test('a board aligned to another PRD while crew looked at what went live is not written', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    const onMain = sha('7')
    mainline(w, [onMain])
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱', onMain)], { crew_prd: { path: 'docs/mine.md' } })
    lay(w, board)
    following(w, 'docs/mine.md')
    working(w, board.prd_items, { path: 'docs/mine.md' })
    // git is slow to say PRD-002's commit is on the mainline; meanwhile another conversation aligns the board to its PRD.
    w.slow.git = { has: `--is-ancestor ${onMain}`, ms: 30_000, held: 0 }
    await start($)
    await w.clock.advance(HEARTBEAT_MS)
    await w.clock.advance(1_000)
    expect(w.slow.git.held).toBe(1)
    const theirs = lay(w, { ...onDisk(w), crew_prd: { path: 'docs/PRD.md' } })
    await w.clock.advance(30_000)
    await w.clock.advance(1_000)
    expect(w.disk.get(BOARD)).toBe(theirs)
    expect(archives(w)).toEqual([])
    expect(temps(w)).toEqual([])
    expect(moveToasts(w)).toEqual([])
  })

  test("following no PRD, crew moves nothing and does not take the writer's word: the board may be anyone's", { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    const onMain = sha('7')
    mainline(w, [onMain])
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱', onMain)])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    const word = `${JSON.stringify({ holder: 'another-copy-of-crew', session: 'bg-0611abcdef', at: NOW - 10 * 60_000 })}\n`
    w.disk.set(WRITER, word)
    await start($)
    await beat(w)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(before)
    expect(archives(w)).toEqual([])
    expect(w.disk.get(WRITER)).toBe(word)
    expect(moveToasts(w)).toEqual([])
  })

  test("a board refused for its size does not count a feature of the PRD under way that waits its turn to go live, and counts one on the old way", { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    mainline(w)
    // Each done, its commit on crew's branches alone, no record of going live: PRD-002 on its own branch, waiting for the person; PRD-003 the old way.
    const board = boardWith([feature(1, '查訂單'), feature(2, '改訂單', sha('8')), feature(3, '退訂單', sha('9'))])
    const text = padded(board, 3.95 * MIB)
    w.disk.set(BOARD, text)
    following(w, 'docs/PRD.md', { 'PRD-002': { state: 'waiting', round: 1 } })
    working(w, board.prd_items, { features: { 'PRD-002': {}, 'PRD-003': { legacy: '舊的做法' } } })
    await start($)
    await beat(w)
    await decide($, '訂單保留一年')
    expect(TOO_BIG(w).length).toBeGreaterThan(0)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    const stuck = w.toasts.filter(t => /但沒有可以搬的/.test(t))
    expect(stuck).toEqual([`crew：${stuckSaid(bytes(text), 1)}`])
    expect(stuck[0]).toContain('有 1 個功能沒有上線紀錄')
  })

  /** A board refused for its size: PRD-001, live by its record, holds a long task detail; the rest of the board, which does not move, pads it near 4 MiB. */
  const refusedWithLive = async ($: Engine, w: W, words: string[]): Promise<{ board: Tracker; text: string }> => {
    const board = boardWith([feature(1, words[0] ?? ''), feature(2, words[1] ?? '')])
    const big = '這個任務要做的事，寫得很長。'.repeat(Math.floor((2 * MIB) / bytes('這個任務要做的事，寫得很長。')))
    ;((board.prd_items[0] as PrdItem).tasks[0] as { detail: string }).detail = big
    const text = padded(board, 3.95 * MIB)
    w.disk.set(BOARD, text)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    return { board, text }
  }

  test('a board refused for its size whose live feature cannot be put in .crew/archive/ says the folder cannot be written, not that nothing is live, and moves it once it can', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const { text } = await refusedWithLive($, w, ['匯出報表', '排程報表'])
    w.broken.writes = `${ROOT}/.crew/archive`
    await start($)
    await beat(w)
    await decide($, '報表保留三個月')
    expect(TOO_BIG(w).length).toBeGreaterThan(0)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(archives(w)).toEqual([])
    const said = w.toasts.filter(t => /但一個都沒有搬成/.test(t))
    expect(said).toEqual([`crew：${unmovedSaid(bytes(text), 0, { failed: true, differs: [], busy: [] })}`])
    expect(said[0]).toContain('封存檔寫不進 .crew/archive/ 這個資料夾')
    expect(w.toasts.some(t => /還沒有 crew 確認已上線/.test(t))).toBe(false)
    // Tried again on each heartbeat, and not said again for the same board.
    await beat(w)
    expect(w.toasts.filter(t => /但一個都沒有搬成/.test(t))).toHaveLength(1)
    // The folder can be written again: moved, and the flow can go on.
    w.broken.writes = ''
    await beat(w)
    expect(archives(w)).toHaveLength(1)
    expect(moveToasts(w).at(-1)).toContain('流程先前因為看板太大停住了：到面板的「設定」分頁按［接續］就會接著做。')
  })

  test('a board refused for its size whose live feature has an archive of the same name with other text names that file', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const { board, text } = await refusedWithLive($, w, ['匯入名單', '匯出名單'])
    const { path } = archiveOf(board.prd_items[0] as PrdItem)
    const theirs = '{"crew_archive":1,"feature":"PRD-001"}\n'
    w.disk.set(path, theirs)
    await start($)
    await beat(w)
    await decide($, '名單去掉重複')
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(w.disk.get(path)).toBe(theirs)
    const said = w.toasts.filter(t => /但一個都沒有搬成/.test(t))
    expect(said).toEqual([`crew：${unmovedSaid(bytes(text), 0, { failed: false, differs: [`.crew/archive/${path.slice(ARCHIVES.length)}`], busy: [] })}`])
    expect(said[0]).toContain(`.crew/archive/ 裡已經有同名的檔（.crew/archive/${path.slice(ARCHIVES.length)}），內容跟 crew 要寫的不同`)
    expect(w.toasts.some(t => /還沒有 crew 確認已上線/.test(t))).toBe(false)
  })

  test('a board refused for its size whose live feature is being fixed says so, not that nothing is live', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    following(w, 'docs/PRD.md', { 'PRD-001': { state: 'fixing', round: 1 } })
    const { text } = await refusedWithLive($, w, ['發送通知', '通知紀錄'])
    await start($)
    await beat(w)
    await decide($, '通知只寄一次')
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(archives(w)).toEqual([])
    const said = w.toasts.filter(t => /但一個都沒有搬成/.test(t))
    expect(said).toEqual([`crew：${unmovedSaid(bytes(text), 0, { failed: false, differs: [], busy: ['PRD-001'] })}`])
    expect(said[0]).toContain('已上線的功能（PRD-001）正在修改或等使用者驗收，crew 先不搬它們。修改要等看板變小才能接著做。')
    expect(w.toasts.some(t => /還沒有 crew 確認已上線/.test(t))).toBe(false)
  })

  /** A PRD of the person's own, long enough that crew's record of it on the board takes the board past what crew writes. */
  const MINE = `# 我的 PRD\n\n${Array.from({ length: 80 }, (_, i) => `- 使用者可以在第 ${i + 1} 個頁面看到完整的報表內容，並且可以依照日期、類別與負責人篩選，也可以匯出成檔案下載保存。`).join('\n')}\n`
  const startMine = async ($: Engine): Promise<string> => String((await $.command.run(command('start docs/mine.md'))).text ?? '')

  test('following no PRD, a start refused for the board\'s size has crew move what went live of the board\'s own PRD on the next heartbeat, as the refusal said, and the start goes through after', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    const { text } = await refusedWithLive($, w, ['匯出報表', '排程報表'])
    w.disk.set(`${ROOT}/docs/mine.md`, MINE)
    await start($)
    // Not refused yet: crew writes nothing on its own on a board it does not follow.
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(archives(w)).toEqual([])
    const refused = await startMine($)
    expect(refused).toMatch(/^crew 沒有開始：看板檔 \.crew\/prd-tracker\.json 太大了/)
    expect(refused).toContain('crew 會在下一次例行檢查（5 分鐘內）試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/')
    expect(w.disk.get(BOARD)).toBe(text)
    await beat(w)
    expect(archives(w)).toHaveLength(1)
    expect((itemOn(w, 'PRD-001').tasks[0] as { detail: string }).detail).toBe('')
    expect(moveToasts(w)).toEqual([`crew：${archivedSaid(1, bytes(text), bytes(w.disk.get(BOARD) ?? ''), true, 0, false)}`])
    // No flow to go on with: the start is made again, not ［接續］.
    expect(moveToasts(w)[0]).toContain('剛才因為看板太大沒有寫進去的修改（例如開始一份 PRD），現在可以再做一次。')
    expect(moveToasts(w)[0]).not.toContain('［接續］')
    expect(await startMine($)).toMatch(/^crew 開始/)
    expect((onDisk(w) as { crew_prd?: { path?: string } }).crew_prd?.path).toBe('docs/mine.md')
  })

  test('following no PRD, a start refused for the board\'s size with nothing live to move: said once, as no flow stopped, and how the person goes on', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    const board = boardWith([feature(1, '批次寄信'), feature(2, '寄信紀錄')])
    const text = padded(board, 3.95 * MIB)
    w.disk.set(BOARD, text)
    w.disk.set(`${ROOT}/docs/mine.md`, MINE)
    await start($)
    await beat(w)
    expect(await startMine($)).toMatch(/^crew 沒有開始：/)
    await beat(w)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(archives(w)).toEqual([])
    const stuck = w.toasts.filter(t => /但沒有可以搬的/.test(t))
    expect(stuck).toEqual([`crew：${stuckSaid(bytes(text), 0, undefined, false)}`])
    expect(stuck[0]).not.toContain('流程停著')
    expect(stuck[0]).toContain('或把 PRD 拆小）。看板變小之後，再做一次剛才沒寫進去的修改（例如開始一份 PRD）。')
    expect(stuck[0]).not.toContain('；')
  })

  test('a live feature waiting for the person is not moved and that is said with what the person can do; after ［重設流程］ a start refused for the board\'s size has it moved, and the start goes through', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    following(w, 'docs/PRD.md', { 'PRD-001': { state: 'waiting', round: 1 } })
    working(w, [])
    const { text } = await refusedWithLive($, w, ['匯出報表', '排程報表'])
    w.disk.set(`${ROOT}/docs/mine.md`, MINE)
    await start($)
    await beat(w)
    await decide($, '報表保留三個月')
    expect(TOO_BIG(w).length).toBeGreaterThan(0)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(archives(w)).toEqual([])
    const said = w.toasts.filter(t => /但一個都沒有搬成/.test(t))
    expect(said).toEqual([`crew：${unmovedSaid(bytes(text), 0, { failed: false, differs: [], busy: ['PRD-001'] })}`])
    expect(said[0]).toContain('修改要等看板變小才能接著做。crew 沒辦法自己再把看板變小，要由使用者決定怎麼處理')
    expect(said[0]).toContain('看板變小之後在面板的「設定」分頁按［接續］。')
    expect(said[0]).not.toContain('處理完之後 crew 會再試著搬')
    // The person lets the flow go (［重設流程］): crew no longer holds PRD-001 for them, and follows no PRD.
    expect(String((await $.command.run(command('reset'))).text ?? '')).toMatch(/已清掉/)
    expect(await startMine($)).toMatch(/^crew 沒有開始：看板檔/)
    await beat(w)
    expect(archives(w)).toHaveLength(1)
    expect((itemOn(w, 'PRD-001').tasks[0] as { detail: string }).detail).toBe('')
    expect(moveToasts(w).at(-1)).toContain('現在可以再做一次')
    expect(await startMine($)).toMatch(/^crew 開始/)
  })

  test('a start refused for the board\'s size while the board is aligned to another PRD than the one followed: nothing is moved there, that is said once with how to go on, and going on that way moves it', { timeoutMs: 180_000 }, async ($, on) => {
    const w = world($, on)
    following(w, 'docs/mine.md')
    working(w, [], { path: 'docs/mine.md' })
    const { text } = await refusedWithLive($, w, ['匯出報表', '排程報表'])
    w.disk.set(`${ROOT}/docs/next.md`, MINE)
    await start($)
    await beat(w)
    expect(String((await $.command.run(command('start docs/next.md'))).text ?? '')).toMatch(/^crew 沒有開始：看板檔/)
    await beat(w)
    await beat(w)
    expect(w.disk.get(BOARD)).toBe(text)
    expect(archives(w)).toEqual([])
    const said = w.toasts.filter(t => /看板現在對準另一份 PRD/.test(t))
    expect(said).toEqual([`crew：${elsewhereSaid(bytes(text), 'docs/PRD.md', 'docs/mine.md')}`])
    expect(said[0]).toContain('看板現在對準另一份 PRD（docs/PRD.md），不是這個對話在跟的 docs/mine.md')
    // As said: ［重設流程］, a start refused again, the next heartbeat moves what went live, and the start goes through.
    expect(String((await $.command.run(command('reset'))).text ?? '')).toMatch(/已清掉/)
    expect(String((await $.command.run(command('start docs/next.md'))).text ?? '')).toMatch(/^crew 沒有開始：看板檔/)
    await beat(w)
    expect(archives(w)).toHaveLength(1)
    expect(String((await $.command.run(command('start docs/next.md'))).text ?? '')).toMatch(/^crew 開始/)
  })
})
