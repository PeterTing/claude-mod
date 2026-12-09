import { describe, expect, test } from 'claude-code/testing'

import type { ArchiveFile } from './archive'
import { archivableOf, archiveTextOf, nameOf } from './archive'
import type { PrdItem, Tracker } from './board'
import { newTracker } from './board'
import { HEARTBEAT_MS } from './live'
import { NOW, ROOT, start, world } from './world'

/**
 * Each archive crew puts in .crew/archive/ is copied to
 * ~/.claude/crew-archive/<project>/ too, and once a load the leading session
 * copies there what the project has and the copy lacks. Only ever added to:
 * a file of the same name with other text is kept and this one put beside it
 * with the time. A copy that fails holds nothing up, and the log tab says why
 * once a reason. A session that follows copies nothing.
 */

const HOME = '/h'
const BOARD = `${ROOT}/.crew/prd-tracker.json`
const ARCHIVES = `${ROOT}/.crew/archive/`
/** ROOT is /repo, outside the home folder: the copy's folder is named by its whole path. */
const COPIES = `${HOME}/.claude/crew-archive/repo-81f9fa/`
const SHIPPED = `shipped:${ROOT}:docs/PRD.md`

type W = ReturnType<typeof world>

const sha = (c: string): string => c.repeat(40).slice(0, 40)

const feature = (n: number, words: string): PrdItem => ({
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
  tasks: [{ id: `TASK-00${n}`, title: words, status: 'planned', acceptance_criteria: [`AC-00${n}`], detail: `${words}：照設計稿做出畫面與資料。` }],
  gaps: [],
  crew_designs: [{ id: `SCR-00${n}`, title: `${words}畫面`, kind: 'none', body: `${words}：用既有頁面，加一個按鈕。` }],
})

const boardWith = (items: PrdItem[]): Tracker => ({ ...newTracker('shop'), crew_prd: { path: 'docs/PRD.md' }, prd_items: items })

const lay = (w: W, board: Tracker): string => {
  const text = `${JSON.stringify(board, null, 2)}\n`
  w.disk.set(BOARD, text)
  return text
}

const merged = (seq = 1) => ({ seq, from: 'crew/prd', at: NOW, state: 'merged', sha: sha('5') })

/** The archive crew makes of a feature as the board holds it: its file name and text. */
const archiveOf = (item: PrdItem): { name: string; text: string } => {
  const file = { crew_archive: 1 as const, feature: item.id, ...archivableOf(item, new Map()) } as ArchiveFile
  const text = archiveTextOf(file)
  return { name: nameOf(item.id, text) ?? '', text }
}

const onDisk = (w: W): Tracker => JSON.parse(w.disk.get(BOARD) ?? 'null') as Tracker
const detailOf = (w: W, id: string): string => ((onDisk(w).prd_items.find(i => i.id === id) as PrdItem).tasks[0] as { detail: string }).detail
const copies = (w: W): string[] => [...w.disk.keys()].filter(p => p.startsWith(COPIES)).map(p => p.slice(COPIES.length)).sort()
const projectArchives = (w: W): string[] => [...w.disk.keys()].filter(p => p.startsWith(ARCHIVES)).map(p => p.slice(ARCHIVES.length)).sort()
const moveToasts = (w: W): string[] => w.toasts.filter(t => /(搬到了|寫進了) \.crew\/archive\//.test(t))
/** The log tab's lines of copies that failed. */
const failRows = (w: W): Record<string, unknown>[] =>
  [...w.disk.entries()]
    .filter(([p]) => p.startsWith(`${ROOT}/.crew/log/`) && p.endsWith('.jsonl'))
    .flatMap(([, t]) => t.split('\n').filter(l => l !== '').map(l => JSON.parse(l) as Record<string, unknown>))
    .filter(e => e.kind === 'archive' && typeof e.backup === 'string')

const beat = async (w: W) => {
  await w.clock.advance(HEARTBEAT_MS)
  await w.clock.advance(1_000)
}

const following = (w: W) => w.store.set(`state:${ROOT}`, { prdPath: 'docs/PRD.md', flow: { stage: 'idle', round: 0, retries: 0, accepts: {} }, questions: [], lead: 'person' })

describe("the board archive's copy outside the project", () => {
  test('an archive put in place is copied to ~/.claude/crew-archive/<project>/, private, and nothing else is left there', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    w.env.set('HOME', HOME)
    following(w)
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱')])
    lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    await start($)
    await beat(w)
    const { name, text } = archiveOf(board.prd_items[0] as PrdItem)
    expect(projectArchives(w)).toEqual([name])
    expect(copies(w)).toEqual([name])
    expect(w.disk.get(`${COPIES}${name}`)).toBe(text)
    // Both folders made readable by the person's account only, and the file made so before it took its name.
    expect(w.app.calls).toContainEqual(['/bin/mkdir', '-p', '-m', '700', `${HOME}/.claude/crew-archive`, `${HOME}/.claude/crew-archive/repo-81f9fa`])
    expect(w.git.commands).toContainEqual(['/bin/chmod', '700', `${HOME}/.claude/crew-archive`, `${HOME}/.claude/crew-archive/repo-81f9fa`])
    const private_ = w.git.commands.filter(c => c[0] === '/bin/chmod' && c[1] === '600' && String(c[2]).startsWith(COPIES))
    expect(private_).toHaveLength(1)
    expect(private_[0]?.[2]).toMatch(new RegExp(`^${COPIES.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.${name.replace(/\./g, '\\.')}\\..+\\.tmp$`))
    expect(failRows(w)).toEqual([])
    expect(moveToasts(w)).toHaveLength(1)
  })

  test('only added to: the same text is left as it is, other text is kept and this one put beside it with the time', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    w.env.set('HOME', HOME)
    following(w)
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱')])
    lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged(), 'PRD-002': merged(2) })
    const one = archiveOf(board.prd_items[0] as PrdItem)
    const two = archiveOf(board.prd_items[1] as PrdItem)
    // A copy of PRD-001's archive is there already, as crew wrote it; one of PRD-002's name holds other text.
    const theirs = '{"crew_archive":1,"feature":"PRD-002"}\n'
    w.disk.set(`${COPIES}${one.name}`, one.text)
    w.disk.set(`${COPIES}${two.name}`, theirs)
    await start($)
    await beat(w)
    expect(projectArchives(w)).toEqual([one.name, two.name].sort())
    const stem = two.name.replace(/\.json$/, '')
    const beside = copies(w).filter(n => n !== one.name && n !== two.name)
    expect(beside).toHaveLength(1)
    expect(beside[0]).toMatch(new RegExp(`^${stem}\\.2026-10-15T\\d\\d-\\d\\d-\\d\\dZ\\.json$`))
    expect(w.disk.get(`${COPIES}${beside[0]}`)).toBe(two.text)
    // Neither written over.
    expect(w.disk.get(`${COPIES}${one.name}`)).toBe(one.text)
    expect(w.disk.get(`${COPIES}${two.name}`)).toBe(theirs)
    expect(failRows(w)).toEqual([])
  })

  test('a copy that fails holds nothing up: the board moves, and the log tab says why once for the reason', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    w.env.set('HOME', HOME)
    following(w)
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱'), feature(3, '看帳單')])
    const before = lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged(), 'PRD-002': merged(2) })
    w.broken.writes = `${HOME}/.claude/crew-archive`
    await start($)
    await beat(w)
    // Moved as ever: both archives in place, the board smaller, the person told.
    expect(projectArchives(w)).toHaveLength(2)
    expect(detailOf(w, 'PRD-001')).toBe('')
    expect(detailOf(w, 'PRD-002')).toBe('')
    expect(w.disk.get(BOARD)).not.toBe(before)
    expect(moveToasts(w)).toHaveLength(1)
    expect(copies(w)).toEqual([])
    // Two copies failed for one reason: one row.
    const rows = failRows(w)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.backup).toBe('寫入備份檔失敗（ENOSPC: no space left on device, write）')
    expect(String(rows[0]?.text)).toContain('crew 沒辦法把封存檔備份到 ~/.claude/crew-archive/：寫入備份檔失敗')
    expect(String(rows[0]?.text)).not.toContain(HOME)
    // Tried again on no heartbeat after: the move is done, and its copy is not crew's to keep trying.
    await beat(w)
    expect(failRows(w)).toHaveLength(1)
  })

  test('once a load, the leading session copies the archives the project has and the copy lacks', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    w.env.set('HOME', HOME)
    const a = archiveOf(feature(1, '選方案'))
    const b = archiveOf(feature(2, '取消訂閱'))
    const c = archiveOf(feature(3, '看帳單'))
    w.disk.set(`${ARCHIVES}${a.name}`, a.text)
    w.disk.set(`${ARCHIVES}${b.name}`, b.text)
    w.disk.set(`${ARCHIVES}${c.name}`, c.text)
    // Not an archive of crew's: left where it is.
    w.disk.set(`${ARCHIVES}notes.txt`, '我的筆記\n')
    // A's copy is there; B's name holds other text, with a copy of B's text beside it already, from an earlier load.
    w.disk.set(`${COPIES}${a.name}`, a.text)
    w.disk.set(`${COPIES}${b.name}`, 'other\n')
    const earlier = `${b.name.replace(/\.json$/, '')}.2026-10-01T00-00-00Z.json`
    w.disk.set(`${COPIES}${earlier}`, b.text)
    await start($)
    expect(copies(w)).toEqual([a.name, b.name, earlier].sort())
    await beat(w)
    expect(copies(w)).toEqual([a.name, b.name, c.name, earlier].sort())
    expect(w.disk.get(`${COPIES}${c.name}`)).toBe(c.text)
    expect(w.disk.get(`${COPIES}${b.name}`)).toBe('other\n')
    expect(w.disk.get(`${COPIES}${a.name}`)).toBe(a.text)
    // Once a load: one copied later by hand out of the project is not looked for again.
    w.disk.delete(`${COPIES}${c.name}`)
    await beat(w)
    expect(copies(w)).toEqual([a.name, b.name, earlier].sort())
    expect(failRows(w)).toEqual([])
  })

  test('a session that follows another copies nothing', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    w.env.set('HOME', HOME)
    const a = archiveOf(feature(1, '選方案'))
    w.disk.set(`${ARCHIVES}${a.name}`, a.text)
    // Another session leads crew on this repo, and keeps renewing its record.
    const key = `helm:${ROOT}`
    const other = { v: 1, seat: 'other-seat', name: '桌面版（~/repo）', since: NOW, gen: 1, why: 'start' }
    w.store.set(key, { ...other, at: w.clock.now() })
    await start($)
    for (let t = 0; t < 3 * HEARTBEAT_MS; t += 30_000) {
      w.store.set(key, { ...other, at: w.clock.now() })
      await w.clock.advance(30_000)
    }
    expect((w.store.get(key) as { seat?: string }).seat).toBe('other-seat')
    expect(copies(w)).toEqual([])
    expect([...w.app.calls, ...w.git.commands].filter(c => c.some(a => a.startsWith(`${HOME}/.claude/crew-archive`)))).toEqual([])
  })

  test('with no home folder known, the archive still moves, and the log tab says why', { timeoutMs: 120_000 }, async ($, on) => {
    const w = world($, on)
    following(w)
    const board = boardWith([feature(1, '選方案'), feature(2, '取消訂閱')])
    lay(w, board)
    w.store.set(SHIPPED, { 'PRD-001': merged() })
    await start($)
    await beat(w)
    expect(projectArchives(w)).toHaveLength(1)
    expect(detailOf(w, 'PRD-001')).toBe('')
    expect(failRows(w).map(r => r.backup)).toEqual(['找不到使用者的家目錄（HOME 沒有設定）'])
  })
})
