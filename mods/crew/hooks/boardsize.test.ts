import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { bigWhy, BOARD_NARROW, BOARD_REFUSE, BOARD_WARN, boardTextOf, FS_MAX, sizeSaid, sizeTold } from './boardsize'
import { command, done, ROOT, SPLIT, start, world, write } from './world'

/**
 * The board is one file for every PRD of a repo, and one read or write of a
 * file takes 4 MiB: a board past that can be neither read nor written (a
 * user's board stood at 83% of it on 2026-12-06). crew measures the board as
 * it writes it: it says so early, writes it narrower to last longer, refuses
 * a write that would come too near with the size in words, and says a file
 * already too large is too large rather than unreadable.
 */

const BOARD = `${ROOT}/.crew/prd-tracker.json`
const MIB = 1024 * 1024

type Board = { prd_items: { id: string; acceptance_criteria?: (string | { id: string; text?: string })[] }[]; migration_maps?: { pad?: string[] }; [field: string]: unknown }

const boardOf = (w: { disk: Map<string, string> }): Board => JSON.parse(w.disk.get(BOARD) ?? '{"prd_items":[]}') as Board
const bytes = (text: string): number => new TextEncoder().encode(text).length
/** Each criterion's words, without its id. */
const criteria = (b: Board): string[] => b.prd_items.flatMap(i => (i.acceptance_criteria ?? []).map(a => (typeof a === 'string' ? a.replace(/^\[[^\]]*\]\s*/, '') : (a.text ?? ''))))

/** The PM split the PRD: a board of two features crew wrote itself. */
const split = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
}

/**
 * The board grown to about `size` bytes as `indent` writes it, by a field crew
 * keeps through its writes without reading it: many short lines, as a board's
 * own are, so the indent tells in the size.
 */
const grown = (w: { disk: Map<string, string> }, size: number, indent: 1 | 2, line = '看板上的一行'): string => {
  const { migration_maps: _grownBefore, ...b } = boardOf(w)
  // One entry's line: its indent (three levels deep), the quoted words, a comma and the line end.
  const each = 3 * indent + bytes(line) + 4
  const text = `${JSON.stringify({ ...b, migration_maps: { pad: Array.from({ length: Math.floor((size - bytes(JSON.stringify(b, null, indent))) / each) }, () => line) } }, null, indent)}\n`
  w.disk.set(BOARD, text)
  return text
}

const ONE = [{ op: 'add_criterion', feature: 'PRD-001', text: '可以改成年繳' }]

describe('the board’s size on disk', () => {
  test('refuses a write that would leave the board too large to read, says its size, and leaves the file as it was', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await split($)
    // 3.95 MiB written narrow: the same board at an indent of 2 is past the 4 MiB one write takes.
    const held = grown(w, 3.95 * MIB, 1)
    expect(bytes(held)).toBeGreaterThan(3.9 * MIB)
    expect(bytes(held)).toBeLessThan(4 * MIB)
    const r = await write($, 'a-pm-1', ONE)
    expect(String(r.result)).toMatch(/^board_write 沒有生效：看板檔 \.crew\/prd-tracker\.json 太大了：這次寫入後會是 3\.9\d MiB.*一次最多讀寫 4 MiB.*檔案沒有動/)
    expect(String(r.result)).not.toMatch(/merge 衝突|格式錯誤/)
    expect(w.disk.get(BOARD)).toBe(held)
    // The person is told too, in the size's own words.
    expect(w.toasts.some(t => /看板檔 \.crew\/prd-tracker\.json 太大了/.test(t))).toBe(true)
    // The board is still read: only the write is refused.
    expect(criteria(boardOf(w))).not.toContain('可以改成年繳')
  })

  test('writes a board past 3.6 MiB with an indent of 1, a field a line still, and reads the same board back', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await split($)
    grown(w, 3.7 * MIB, 2)
    const before = boardOf(w)
    expect(bytes(w.disk.get(BOARD) ?? '')).toBeGreaterThan(3.6 * MIB)
    expect(String((await write($, 'a-pm-1', ONE)).result)).not.toMatch(/沒有生效/)
    const text = w.disk.get(BOARD) ?? ''
    // An indent of 1: one field a line, as git merges it.
    expect(text.startsWith('{\n "')).toBe(true)
    expect(text.endsWith('}\n')).toBe(true)
    expect(text.split('\n').length).toBeGreaterThan(before.migration_maps?.pad?.length ?? 0)
    expect(bytes(text)).toBeLessThan(3.6 * MIB)
    // The same board: what was there, and the criterion just written.
    const after = boardOf(w)
    expect(after.migration_maps).toEqual(before.migration_maps)
    expect(criteria(after).sort()).toEqual([...criteria(before), '可以改成年繳'].sort())
    // The next write reads it and writes it the same way.
    expect(String((await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-002', text: '可以隨時恢復訂閱' }])).result)).not.toMatch(/沒有生效/)
    expect((w.disk.get(BOARD) ?? '').startsWith('{\n "')).toBe(true)
    expect(criteria(boardOf(w))).toContain('可以隨時恢復訂閱')
  })

  test('says a board file over 4 MiB is too large, not that it may hold a merge conflict', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await split($)
    // Another tool, or a merge of two sides' boards, left it past what one read takes. (The world's stat counts a file's size in the string's units, so this one is plain ASCII.)
    const held = grown(w, 4.3 * MIB, 2, 'one line of the board')
    expect(held.length).toBeGreaterThan(4 * MIB)
    expect(bytes(held)).toBeGreaterThan(4 * MIB)
    const r = await write($, 'a-pm-1', ONE)
    expect(String(r.result)).toMatch(/^board_write 沒有生效：\.crew\/prd-tracker\.json 讀不懂：檔案太大（4\.\d\d MiB，Claude Code 一次最多讀 4 MiB）/)
    expect(String(r.result)).not.toMatch(/可能有 merge 衝突/)
    expect(w.disk.get(BOARD)).toBe(held)
  })

  test('tells the brain once when the board passes 3.2 MiB, and again only when it is written narrower', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    // The brain leads the PRD it starts.
    await $.command.run(command('lead on'))
    await split($)
    const told = () => w.submitted.filter(s => /看板檔 \.crew\/prd-tracker\.json/.test(s.text))
    grown(w, 3.3 * MIB, 2)
    expect(String((await write($, 'a-pm-1', ONE)).result)).not.toMatch(/沒有生效/)
    // Written as before: an indent of 2.
    expect((w.disk.get(BOARD) ?? '').startsWith('{\n  "')).toBe(true)
    await w.clock.advance(65_000)
    expect(told()).toHaveLength(1)
    // Kept in crew's own store, so a reload does not say it again.
    expect(w.store.get(`boardSize:${BOARD}`)).toEqual({ level: 1 })
    expect(told()[0]?.text).toMatch(/看板檔 \.crew\/prd-tracker\.json 已經 3\.3\d MiB.*一次最多讀寫 4 MiB.*3\.6 MiB.*3\.9 MiB/)
    // The next writes at that size say nothing more.
    expect(String((await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-002', text: '可以隨時恢復訂閱' }])).result)).not.toMatch(/沒有生效/)
    await w.clock.advance(65_000)
    expect(told()).toHaveLength(1)
    // Past 3.6 MiB crew writes it narrower: said once more, as that is a whole-file change in git.
    grown(w, 3.7 * MIB, 2)
    expect(String((await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-002', text: '到期前三天提醒' }])).result)).not.toMatch(/沒有生效/)
    await w.clock.advance(65_000)
    expect(told()).toHaveLength(2)
    expect(w.store.get(`boardSize:${BOARD}`)).toEqual({ level: 2 })
    expect(told()[1]?.text).toMatch(/照原本的寫法（縮排 2）會是 3\.\d\d MiB，超過 3\.6 MiB：crew 從這次起改用縮排 1 寫（3\.\d\d MiB）/)
    // The person's own toast is for when no brain leads.
    expect(w.toasts.filter(t => /看板檔/.test(t))).toEqual([])
  })

  test('tells the person in a toast, once, when no brain leads', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await split($)
    const told = () => w.toasts.filter(t => /看板檔 \.crew\/prd-tracker\.json 已經 3\.3\d MiB/.test(t))
    grown(w, 3.3 * MIB, 2)
    expect(String((await write($, 'a-pm-1', ONE)).result)).not.toMatch(/沒有生效/)
    expect(told()).toHaveLength(1)
    expect(String((await write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-002', text: '可以隨時恢復訂閱' }])).result)).not.toMatch(/沒有生效/)
    expect(told()).toHaveLength(1)
    await w.clock.advance(65_000)
    expect(w.submitted.filter(s => /看板檔/.test(s.text))).toEqual([])
  })

  test('writes a board of an ordinary size as before: an indent of 2, and nobody told', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await split($)
    expect(String((await write($, 'a-pm-1', ONE)).result)).not.toMatch(/沒有生效/)
    const text = w.disk.get(BOARD) ?? ''
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
    expect(w.toasts.filter(t => /看板檔/.test(t))).toEqual([])
  })
})

/**
 * A board cut down starts over: once it is well under the first mark (80% of
 * it, in bytes), what crew said of its size is forgotten, and it is told
 * again as it grows back; else the next the person hears would be the
 * refusal at 3.9 MiB. One that only dips under a mark is told once.
 */
describe('a board cut down after crew told of its size', () => {
  const said = (w: { toasts: string[] }) => w.toasts.filter(t => /看板檔 \.crew\/prd-tracker\.json (已經|照原本的寫法)/.test(t))
  let n = 0
  const more = ($: Engine) => write($, 'a-pm-1', [{ op: 'add_criterion', feature: 'PRD-001', text: `第 ${++n} 條` }])

  test('is told again as it grows back past a mark, once it was cut well under the first one', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await split($)
    // Told at 3.3 MiB, and again as it is written narrower past 3.6 MiB.
    grown(w, 3.3 * MIB, 2)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    grown(w, 3.7 * MIB, 2)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    expect(said(w)).toHaveLength(2)
    expect(w.store.get(`boardSize:${BOARD}`)).toEqual({ level: 2 })
    // The person moved old records out: 2.2 MiB, under 80% of the first mark (in bytes: its text is too long to be taken for small uncounted).
    const cut = grown(w, 2.2 * MIB, 2)
    expect(bytes(cut)).toBeLessThan(0.8 * BOARD_WARN)
    expect(cut.length * 3).toBeGreaterThan(BOARD_WARN)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    expect(said(w)).toHaveLength(2)
    expect(w.store.get(`boardSize:${BOARD}`)).toEqual({ level: 0 })
    // It grows back: each mark is told again, not left for the refusal.
    grown(w, 3.3 * MIB, 2)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    expect(said(w)).toHaveLength(3)
    expect(said(w)[2]).toMatch(/已經 3\.3\d MiB/)
    grown(w, 3.7 * MIB, 2)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    expect(said(w)).toHaveLength(4)
    expect(w.store.get(`boardSize:${BOARD}`)).toEqual({ level: 2 })
  })

  test('starts over too when it was cut down while crew was not loaded: the level kept from the load before goes', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    // A load before told of 3.7 MiB (crew's store has it); the board was cut down since, and this load's first write finds it small.
    w.store.set(`boardSize:${BOARD}`, { level: 2 })
    await split($)
    expect(said(w)).toEqual([])
    expect(w.store.get(`boardSize:${BOARD}`)).toEqual({ level: 0 })
    grown(w, 3.3 * MIB, 2)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    expect(said(w)).toHaveLength(1)
  })

  test('is not told again for dipping under a mark and back: only well under the first mark starts over', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await split($)
    grown(w, 3.3 * MIB, 2)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    expect(said(w)).toHaveLength(1)
    // 3.0 MiB: under the mark, not under 80% of it.
    const dipped = grown(w, 3.0 * MIB, 2)
    expect(bytes(dipped)).toBeGreaterThan(0.8 * BOARD_WARN)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    grown(w, 3.3 * MIB, 2)
    expect(String((await more($)).result)).not.toMatch(/沒有生效/)
    expect(said(w)).toHaveLength(1)
    expect(w.store.get(`boardSize:${BOARD}`)).toEqual({ level: 1 })
  })
})

describe('boardTextOf', () => {
  /** A board of `n` short lines three levels deep, as `grown` makes one. */
  const of = (n: number) => ({ prd_items: [], migration_maps: { pad: Array.from({ length: n }, () => '看板上的一行') } })
  /** How many such lines an indent of 2 writes in `size` bytes. */
  const lines = (size: number) => Math.floor(size / 28)

  test('writes a board under the first mark as JSON.stringify with an indent of 2 does, uncounted when it is far under', () => {
    const small = of(10)
    expect(boardTextOf(small)).toEqual({ text: `${JSON.stringify(small, null, 2)}\n`, bytes: 0, level: 0 })
    // Long enough to count, still under 3.2 MiB: written the same way, and nothing to say.
    const mid = boardTextOf(of(lines(3 * MIB)))
    expect(mid.level).toBe(0)
    expect(mid.bytes).toBe(bytes(mid.text))
    expect(mid.text.startsWith('{\n  "')).toBe(true)
  })

  test('counts bytes, not the string’s units: text that is three bytes a character passes the marks at a third of the length', () => {
    const t = boardTextOf(of(lines(3.3 * MIB)))
    expect(t.level).toBe(1)
    expect(t.text.length).toBeLessThan(BOARD_WARN)
    expect(t.bytes).toBe(bytes(t.text))
    expect(t.bytes).toBeGreaterThan(BOARD_WARN)
    expect(t.bytes).toBeLessThanOrEqual(BOARD_NARROW)
    expect(t.text.startsWith('{\n  "')).toBe(true)
    expect(t.wide).toBeUndefined()
  })

  test('writes one past 3.6 MiB with an indent of 1: the same board, a field a line, and what an indent of 2 came to', () => {
    const board = of(lines(3.7 * MIB))
    const t = boardTextOf(board)
    expect(t.level).toBe(2)
    expect(t.text).toBe(`${JSON.stringify(board, null, 1)}\n`)
    expect(JSON.parse(t.text)).toEqual(board)
    expect(t.bytes).toBe(bytes(t.text))
    expect(t.wide).toBe(bytes(`${JSON.stringify(board, null, 2)}\n`))
    expect(t.wide ?? 0).toBeGreaterThan(BOARD_NARROW)
    expect(t.bytes).toBeLessThan(BOARD_NARROW)
  })

  test('refuses one past 3.9 MiB even at an indent of 1, still under what one write takes', () => {
    // 25 bytes a line at an indent of 1.
    const t = boardTextOf(of(Math.floor((3.95 * MIB) / 25)))
    expect(t.level).toBe(3)
    expect(t.bytes).toBeGreaterThan(BOARD_REFUSE)
    expect(t.bytes).toBeLessThan(FS_MAX)
  })

  test('keeps the marks in order under the 4 MiB of one write', () => {
    expect(BOARD_WARN).toBeLessThan(BOARD_NARROW)
    expect(BOARD_NARROW).toBeLessThan(BOARD_REFUSE)
    expect(BOARD_REFUSE).toBeLessThan(FS_MAX)
    expect(FS_MAX).toBe(4_194_304)
  })
})

describe('bigWhy', () => {
  test('says a file past 4 MiB is too large, by the size its version carries, and nothing for one a read takes', () => {
    expect(bigWhy('missing')).toBe('')
    expect(bigWhy('1733500000000:3489565')).toBe('')
    expect(bigWhy(`1733500000000.25:${FS_MAX}`)).toBe('')
    expect(bigWhy(`1733500000000.25:${FS_MAX + 1}`)).toMatch(/^檔案太大（4\.01 MiB，Claude Code 一次最多讀 4 MiB），不是格式錯誤/)
    expect(bigWhy('0:5242880')).toMatch(/^檔案太大（5\.00 MiB/)
  })
})

describe('sizeSaid and sizeTold', () => {
  test('says each level in its own words, with the sizes', () => {
    expect(sizeSaid('prd-tracker.json', { text: '', bytes: 3_460_301, level: 1 })).toMatch(/^看板檔 prd-tracker\.json 已經 3\.30 MiB。.*現在還能照常做/)
    expect(sizeSaid('prd-tracker.json', { text: '', bytes: 3_460_301, level: 2, wide: 3_879_731 })).toMatch(/^看板檔 prd-tracker\.json 照原本的寫法（縮排 2）會是 3\.70 MiB，超過 3\.6 MiB：crew 從這次起改用縮排 1 寫（3\.30 MiB）/)
    expect(sizeSaid('prd-tracker.json', { text: '', bytes: 4_141_875, level: 3, wide: 4_600_000 })).toMatch(/^看板檔 prd-tracker\.json 太大了：這次寫入後會是 3\.95 MiB.*檔案沒有動/)
  })

  test('knows only its own refusals', () => {
    expect(sizeTold(new Error('看板檔太大了'))).toBe(false)
    expect(sizeTold(undefined)).toBe(false)
    expect(sizeTold('看板檔太大了')).toBe(false)
  })
})
