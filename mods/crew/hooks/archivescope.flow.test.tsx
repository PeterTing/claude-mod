import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { ArchiveFile } from './archive'
import { archivableOf, archivedSaid, archiveTextOf, nameOf } from './archive'
import type { Op, PrdItem, Task, Tracker } from './board'
import { applyOps, DEFAULT_PREFIXES, newTracker } from './board'
import { taskMark } from './git'
import { HEARTBEAT_MS } from './live'
import { ROOT, start, world } from './world'

/**
 * Besides the features that went live, crew moves the big fields of two more
 * kinds off the board: those out of scope (the PM dropped the feature, or
 * every requirement it answers), and an earlier PRD's whose every task has a
 * commit though crew cannot confirm they are live. The PRD under way's own
 * such features stay. Taken back into scope, a feature reads whole.
 */

const BOARD = `${ROOT}/.crew/prd-tracker.json`
const ARCHIVES = `${ROOT}/.crew/archive/`

type W = ReturnType<typeof world>

const bytes = (text: string): number => new TextEncoder().encode(text).length
const sha = (c: string): string => c.repeat(40).slice(0, 40)

/** A feature with a task, a test case and a design, each with words of its own; `commit`, the task's commit, when it has one; `refs`, the PRD requirements it answers. */
const feature = (n: number, words: string, commit?: string, refs?: string[]): PrdItem => ({
  id: `PRD-00${n}`,
  title: words,
  status: 'planned',
  priority: 'P0',
  summary: words,
  ...(refs === undefined ? {} : { source_refs: refs }),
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
  tasks: [{ id: `TASK-00${n}`, title: words, status: 'planned', acceptance_criteria: [`AC-00${n}`], detail: `${words}：照設計稿做出畫面與資料，含錯誤訊息。`, ...(commit === undefined ? {} : { crew_commits: [commit] }) }],
  gaps: [],
  crew_designs: [{ id: `SCR-00${n}`, title: `${words}畫面`, kind: 'none', body: `${words}：用既有頁面，加一個按鈕。` }],
})

const boardWith = (items: PrdItem[], more: Record<string, unknown> = {}): Tracker => ({ ...newTracker('shop'), crew_prd: { path: 'docs/PRD.md' }, prd_items: items, ...more })

const lay = (w: W, board: Tracker): string => {
  const text = `${JSON.stringify(board, null, 2)}\n`
  w.disk.set(BOARD, text)
  return text
}

const onDisk = (w: W): Tracker => JSON.parse(w.disk.get(BOARD) ?? 'null') as Tracker
const itemOn = (w: W, id: string): PrdItem => onDisk(w).prd_items.find(i => i.id === id) as PrdItem
const archives = (w: W): string[] => [...w.disk.keys()].filter(p => p.startsWith(ARCHIVES)).sort()
const moveToasts = (w: W): string[] => w.toasts.filter(t => /(搬到了|寫進了) \.crew\/archive\//.test(t))
/** The log tab's lines of crew's moves. */
const moveRows = (w: W): Record<string, unknown>[] =>
  [...w.disk.entries()]
    .filter(([p]) => p.startsWith(`${ROOT}/.crew/log/`) && p.endsWith('.jsonl'))
    .flatMap(([, t]) => t.split('\n').filter(l => l !== '').map(l => JSON.parse(l) as Record<string, unknown>))
    .filter(e => e.kind === 'archive' && e.backup === undefined)

/** The archive crew makes of a feature as the board holds it: its text and its full path. */
const archiveOf = (item: PrdItem): { text: string; path: string } => {
  const file = { crew_archive: 1 as const, feature: item.id, ...archivableOf(item, new Map()) } as ArchiveFile
  const text = archiveTextOf(file)
  return { text, path: `${ARCHIVES}${nameOf(item.id, text) ?? ''}` }
}

/** A feature's big fields as the board's file holds them, and the marks of a move. */
const bigOf = (item: PrdItem) => ({
  tasks: (item.tasks as Record<string, unknown>[]).map(t => [t.detail, t.crew_archived]),
  cases: item.test_cases.map(c => [c.steps, c.expected, c.use_cases, c.fixture, c.crew_archived]),
  designs: ((item.crew_designs ?? []) as Record<string, unknown>[]).map(d => [d.body, d.crew_archived]),
})

const beat = async (w: W) => {
  await w.clock.advance(HEARTBEAT_MS)
  await w.clock.advance(1_000)
}

const boardRead = async ($: Engine, feature: string): Promise<string> => String(((await $.tool.call({ tool: 'mcp__crew__board_read', tool_use_id: `r-${feature}-${Math.random()}`, feature } as never)) as { result: unknown }).result)
/** The brain keeps a decision of its own: crew writes the board with it. */
const decide = async ($: Engine, text: string): Promise<void> => {
  await $.tool.call({ tool: 'mcp__crew__memory_save', tool_use_id: `m-${Math.random()}`, type: 'DEC', text } as never)
}
const decisionsOn = (w: W): string[] => (onDisk(w).decisions ?? []).map(d => String((d as { decision?: unknown }).decision))
/** The PM's ops on the board's file, as crew applies them for the PM (the brain may not drop or link): laid as the PM's write leaves it. */
const pmWrites = (w: W, ops: Op[]): void => {
  const r = applyOps(onDisk(w), ops, { by: 'pm', today: '2026-10-15', prefixes: DEFAULT_PREFIXES })
  if (!r.ok) throw new Error(r.errors.join('\n'))
  lay(w, r.tracker)
}

const MAIN = sha('d')
const mainline = (w: W, line: string[] = []) => {
  w.git.config.set('remote.origin.url', 'git@github.com:acme/shop.git')
  w.git.branches.set('refs/remotes/origin/main', [{ sha: MAIN, subject: 'main', tree: sha('e') }, ...line.map(s => ({ sha: s, subject: `commit ${s.slice(0, 7)}` }))])
}

const following = (w: W, path = 'docs/PRD.md') => w.store.set(`state:${ROOT}`, { prdPath: path, flow: { stage: 'idle', round: 0, retries: 0, accepts: {} }, questions: [], lead: 'person' })

/** crew's record of docs/PRD.md: the commits it saw do the tasks of `items` that name one. */
const working = (w: W, items: readonly PrdItem[]) => {
  const seen = Object.fromEntries(items.flatMap(i => (i.tasks as Task[]).flatMap(t => (t.crew_commits ?? []).map(c => [c, { [t.id]: taskMark(t) }]))))
  w.store.set(`work:${ROOT}:docs/PRD.md`, { branch: 'crew/prd', dir: `${ROOT}/.crew/work/prd`, base: sha('b'), seen })
}

describe('the board archive beyond live features', () => {
  test('a feature the PM moved out of scope is moved off the board, reads the same, and reads whole once taken back into scope by hand', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '匯出名單'), feature(2, '匯入名單')])
    lay(w, board)
    await start($)
    const whole = { feature: await boardRead($, 'PRD-002'), tc: await boardRead($, 'TC-002'), task: await boardRead($, 'TASK-002') }
    expect(whole.feature).toMatch(/匯入名單：用既有頁面，加一個按鈕。/)
    pmWrites(w, [{ op: 'drop_feature', id: 'PRD-002', reason: '這一版不做' }])
    expect(itemOn(w, 'PRD-002').crew_dropped).toBe('這一版不做')
    const dropped = { feature: await boardRead($, 'PRD-002'), tc: await boardRead($, 'TC-002'), task: await boardRead($, 'TASK-002') }
    const before = w.disk.get(BOARD) ?? ''
    await beat(w)
    const item = board.prd_items[1] as PrdItem
    const { text, path } = archiveOf(item)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(path)).toBe(text)
    const name = path.slice(ARCHIVES.length)
    expect(bigOf(itemOn(w, 'PRD-002'))).toEqual({ tasks: [['', name]], cases: [[[], '', [], '', name]], designs: [['', name]] })
    expect(itemOn(w, 'PRD-002').crew_dropped).toBe('這一版不做')
    // The feature in scope, never moved, stays as it was.
    expect(bigOf(itemOn(w, 'PRD-001'))).toEqual(bigOf(board.prd_items[0] as PrdItem))
    expect(bytes(w.disk.get(BOARD) ?? '')).toBeLessThan(bytes(before))
    // Read whole, to the letter.
    expect({ feature: await boardRead($, 'PRD-002'), tc: await boardRead($, 'TC-002'), task: await boardRead($, 'TASK-002') }).toEqual(dropped)
    // Told once, as one moved out of scope; and on the log tab.
    expect(moveToasts(w)).toEqual([`crew：${archivedSaid({ live: 0, dropped: 1, old: 0 }, bytes(before), bytes(w.disk.get(BOARD) ?? ''), false, 0)}`])
    expect(moveToasts(w)[0]).toContain('crew 把 1 個功能（移出範圍的 1 個）的設計稿')
    expect(moveRows(w).map(e => [e.live, e.dropped, e.old])).toEqual([[0, 1, 0]])
    // Taken back into scope by hand (crew has no step that does it): the board read whole, as it was before the drop.
    const back = onDisk(w)
    delete (back.prd_items[1] as { crew_dropped?: string }).crew_dropped
    lay(w, back)
    expect({ feature: await boardRead($, 'PRD-002'), tc: await boardRead($, 'TC-002'), task: await boardRead($, 'TASK-002') }).toEqual(whole)
    // Its archive as it was; a write of the board keeps its fields moved, and nothing more is moved.
    await decide($, '匯出成 CSV')
    expect(decisionsOn(w)).toContain('匯出成 CSV')
    expect(bigOf(itemOn(w, 'PRD-002'))).toEqual({ tasks: [['', name]], cases: [[[], '', [], '', name]], designs: [['', name]] })
    await beat(w)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(path)).toBe(text)
    expect(await boardRead($, 'TC-002')).toBe(whole.tc)
  })

  test('a feature whose every requirement the PM moved out of scope is moved, and reads whole once a requirement is linked again', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '寄送通知', undefined, ['R-a1b2c3']), feature(2, '通知設定', undefined, ['R-d4e5f6', 'R-0a0b0c'])])
    lay(w, board)
    await start($)
    const whole = { feature: await boardRead($, 'PRD-001'), tc: await boardRead($, 'TC-001') }
    // One of PRD-002's two requirements dropped: still in scope.
    pmWrites(w, [
      { op: 'drop_requirement', id: 'R-a1b2c3', reason: '這一版不寄' },
      { op: 'drop_requirement', id: 'R-d4e5f6', reason: '先不做' },
    ])
    const dropped = { feature: await boardRead($, 'PRD-001'), tc: await boardRead($, 'TC-001') }
    const before = w.disk.get(BOARD) ?? ''
    await beat(w)
    const { text, path } = archiveOf(board.prd_items[0] as PrdItem)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(path)).toBe(text)
    expect((itemOn(w, 'PRD-001').tasks[0] as { detail: string }).detail).toBe('')
    expect(bigOf(itemOn(w, 'PRD-002'))).toEqual(bigOf(board.prd_items[1] as PrdItem))
    expect({ feature: await boardRead($, 'PRD-001'), tc: await boardRead($, 'TC-001') }).toEqual(dropped)
    expect(moveToasts(w)).toEqual([`crew：${archivedSaid({ live: 0, dropped: 1, old: 0 }, bytes(before), bytes(w.disk.get(BOARD) ?? ''), false, 0)}`])
    // The PM links the requirement again: the drop is taken back, the feature is in scope, and it reads whole.
    pmWrites(w, [{ op: 'link_requirements', feature: 'PRD-001', requirements: ['R-a1b2c3'] }])
    expect({ feature: await boardRead($, 'PRD-001'), tc: await boardRead($, 'TC-001') }).toEqual(whole)
    // Written again with work on it: its fields stay in the archive and read whole, and nothing more is moved.
    await decide($, '寄送失敗會重試')
    expect(decisionsOn(w)).toContain('寄送失敗會重試')
    expect((itemOn(w, 'PRD-001').tasks[0] as { detail: string }).detail).toBe('')
    await beat(w)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(path)).toBe(text)
    expect(moveToasts(w)).toHaveLength(1)
    expect(await boardRead($, 'TC-001')).toBe(whole.tc)
  })

  test("an earlier PRD's finished feature crew cannot confirm is live is moved; the PRD under way's is not, and is the only one counted", { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w, 'docs/B.md')
    mainline(w)
    // PRD-001 and PRD-002 are docs/PRD.md's, an earlier PRD: PRD-001 done (its commit on crew's branch alone), PRD-002 not done (no commit). PRD-003 is docs/B.md's, done the same way as PRD-001.
    const board = boardWith([feature(1, '舊的匯出', sha('2')), feature(2, '舊的匯入'), feature(3, '新的搜尋', sha('3'))], {
      crew_prd: { path: 'docs/B.md', earlier: [{ path: 'docs/PRD.md', ids: [], features: ['PRD-001', 'PRD-002'] }] },
    })
    const before = lay(w, board)
    working(w, board.prd_items)
    await start($)
    const read = await boardRead($, 'PRD-001')
    await beat(w)
    const { text, path } = archiveOf(board.prd_items[0] as PrdItem)
    expect(archives(w)).toEqual([path])
    expect(w.disk.get(path)).toBe(text)
    expect((itemOn(w, 'PRD-001').tasks[0] as { detail: string }).detail).toBe('')
    expect(bigOf(itemOn(w, 'PRD-002'))).toEqual(bigOf(board.prd_items[1] as PrdItem))
    expect(bigOf(itemOn(w, 'PRD-003'))).toEqual(bigOf(board.prd_items[2] as PrdItem))
    expect(await boardRead($, 'PRD-001')).toBe(read)
    expect(moveToasts(w)).toEqual([`crew：${archivedSaid({ live: 0, dropped: 0, old: 1 }, bytes(before), bytes(w.disk.get(BOARD) ?? ''), false, 1)}`])
    expect(moveToasts(w)[0]).toContain('crew 把 1 個功能（之前的 PRD 已經做完、但沒有上線紀錄的 1 個）')
    // Only PRD-003, left on the board, is counted as one crew could not confirm.
    expect(moveToasts(w)[0]).toContain('另外有 1 個功能沒有上線紀錄')
    expect(moveRows(w).map(e => [e.live, e.dropped, e.old])).toEqual([[0, 0, 1]])
  })
})
