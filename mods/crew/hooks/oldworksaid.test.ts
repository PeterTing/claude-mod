import { describe, expect, test } from 'claude-code/testing'

import { logOf } from './logbook'
import { gbSaid, sweptOf, sweptSaid, sweptToast } from './oldworksaid'
import type { Swept } from './oldworksaid'

/**
 * What crew says once it removed an earlier PRD's worktrees: Claude Code's
 * toast shows a few short lines, so the toast says what went, the space and
 * that the branches stay, and points to the log tab, whose row of that look
 * has all of it. A size under one MB is said so, never as about one.
 */

const NOW = Date.UTC(2026, 11, 7, 10, 0, 0)

/** How wide a text is, counted in full-width characters: a half-width one is half. */
const width = (text: string): number => [...text].reduce((n, c) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(c) ? 1 : 0.5), 0)

const TWO: Swept[] = [
  { prd: 'docs/crew/greet-options-PRD.md', dir: '.crew/work/greet-options-prd', task: false, kb: 24 },
  { prd: 'docs/crew/greet-options-PRD.md', dir: '.crew/work/greet-options-prd-qa', task: false, kb: 16 },
]

const line = (t: number, e: Record<string, unknown>) => JSON.stringify({ t, ...e })

describe('the toast once crew removed an earlier PRD’s worktrees', () => {
  test('is short: what went and the space first, then that the branches stay and where the rest is', () => {
    const big: Swept[] = [
      { prd: 'docs/a.md', dir: '.crew/work/a', task: false, kb: 1_835_008 },
      { prd: 'docs/a.md', dir: '.crew/work/a-qa', task: false, kb: 1_101_005 },
      { prd: 'docs/b.md', dir: '.crew/work/b-t001', task: true, kb: 524_288 },
    ]
    const said = sweptToast(big)
    expect(said).toBe('crew：刪掉之前的 PRD 留下的 3 個工作目錄，空出約 3.3 GB，分支都留著。細節在「記錄」分頁。')
    expect(width(said)).toBeLessThanOrEqual(45)
    // The paths are the log tab's: a long one never pushes what matters out of the toast.
    expect(said).not.toMatch(/docs\/|\.crew\/work/)
    // Unmeasured folders: no size, or at least what was measured.
    expect(sweptToast([{ prd: 'docs/a.md', dir: '.crew/work/a', task: false }])).toBe('crew：刪掉之前的 PRD 留下的 1 個工作目錄，分支都留著。細節在「記錄」分頁。')
    expect(sweptToast([...big, { prd: 'docs/a.md', dir: '.crew/work/a-t001', task: true }])).toBe('crew：刪掉之前的 PRD 留下的 4 個工作目錄，空出至少約 3.3 GB，分支都留著。細節在「記錄」分頁。')
  })

  test('says a size under one MB as under one MB, never as about one', () => {
    // 40 KB, as the live run measured.
    const said = sweptToast(TWO)
    expect(said).toBe('crew：刪掉之前的 PRD 留下的 2 個工作目錄，空出不到 1 MB，分支都留著。細節在「記錄」分頁。')
    expect(width(said)).toBeLessThanOrEqual(45)
    expect(said).not.toMatch(/約 1 MB/)
    expect(sweptSaid(TWO)).toMatch(/^刪掉了之前的 PRD 留下的工作目錄，空出不到 1 MB：/)
    expect(gbSaid(40)).toBe('不到 1 MB')
    expect(gbSaid(1023)).toBe('不到 1 MB')
    expect(gbSaid(1024)).toBe('1 MB')
    // Part measured and under one MB: not said as at least under one.
    expect(sweptSaid([...TWO, { prd: 'docs/crew/greet-options-PRD.md', dir: '.crew/work/greet-options-prd-t001', task: true }])).toMatch(/^刪掉了之前的 PRD 留下的工作目錄，量到的目錄空出不到 1 MB（有 1 個目錄 crew 沒量到大小）：/)
  })
})

describe('the log tab’s row of a look', () => {
  test('has all of what went: the PRD, each folder, the space, and that the branches stay', () => {
    const rows = logOf([line(NOW - 60_000, { kind: 'oldwork', removed: '.crew/work/greet-options-prd', prd: 'docs/crew/greet-options-PRD.md', kb: 24 }), line(NOW - 30_000, { kind: 'oldwork', swept: TWO })], NOW)
    // Each folder's own line is the record's: only the look's is a row.
    expect(rows.map(e => [e.word, e.who, e.text, e.full])).toEqual([
      [
        '刪工作目錄',
        'crew',
        '刪掉了之前的 PRD 留下的工作目錄，空出不到 1 MB：docs/crew/greet-options-PRD.md（.crew/work/greet-options-prd、.crew/work/greet-options-prd-qa）。這些 PRD 的功能都上線了，工作目錄裡也沒有還沒進主幹的 commit 或還沒 commit 的修改。分支都留著，程式還在分支上。',
        undefined,
      ],
    ])
  })

  test('has the whole reason a folder stays', () => {
    const why = '先不刪 .crew/work/greet-options-prd-qa：裡面有還沒 commit 的修改或新檔案（note.txt）。'
    const rows = logOf([line(NOW, { kind: 'oldwork', kept: '.crew/work/greet-options-prd-qa', why: 'changes', text: why })], NOW)
    expect(rows.map(e => [e.word, e.who, e.text])).toEqual([['先不刪', 'crew', why]])
    // A line from before the reason was kept with it is no row.
    expect(logOf([line(NOW, { kind: 'oldwork', kept: '.crew/work/x', why: 'changes' })], NOW)).toEqual([])
  })

  test('reads only well-formed folders from a line', () => {
    expect(sweptOf([{ prd: 'docs/a.md', dir: '.crew/work/a', task: true, kb: 5 }, { prd: 1, dir: '.crew/work/b' }, null, { prd: 'docs/a.md', dir: '.crew/work/c', kb: -1 }])).toEqual([
      { prd: 'docs/a.md', dir: '.crew/work/a', task: true, kb: 5 },
      { prd: 'docs/a.md', dir: '.crew/work/c', task: false },
    ])
    expect(sweptOf('x')).toEqual([])
  })
})
