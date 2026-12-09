import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { command, ROOT, start, world } from './world'

/** Today's log file (.crew/log/<day>.jsonl): its limit said once, and the lines another session of the same repo writes kept. */

const LOG = `${ROOT}/.crew/log/2026-10-15.jsonl`

const save = ($: Engine, text: string) => $.tool.call({ tool: 'mcp__crew__memory_save', tool_use_id: `m-${Math.random()}`, type: 'MEM', text } as never)

const linesOf = (text: string | undefined): string[] => (text ?? '').split('\n').filter(l => l !== '')

describe('crew log file', () => {
  test('past the day’s limit, writes once that the rest of the day is not kept, and says so once', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    const full = Array.from({ length: 5_000 }, (_, i) => JSON.stringify({ t: i, kind: 'post', item: 'AC-001', text: `第 ${i} 行` }))
    w.disk.set(LOG, `${full.join('\n')}\n`)
    await save($, '第一條')
    await save($, '第二條')
    await save($, '第三條')
    const lines = linesOf(w.disk.get(LOG))
    expect(lines).toHaveLength(5_001)
    expect(lines.slice(0, 5_000)).toEqual(full)
    expect(JSON.parse(lines[5_000] ?? '{}')).toMatchObject({ kind: 'log-full' })
    expect(w.logs.filter(l => l.includes('今天之後的紀錄沒有記'))).toHaveLength(1)
  })

  test('past the day’s limit with the log folder not to be written, what crew was doing still goes through, and the limit is written once it can be', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    const full = Array.from({ length: 5_000 }, (_, i) => JSON.stringify({ t: i, kind: 'post', item: 'AC-001', text: `第 ${i} 行` }))
    w.disk.set(LOG, `${full.join('\n')}\n`)
    w.broken.writes = `${ROOT}/.crew/log/`
    // The log is a convenience: a line it cannot write never fails the tool that was noting it.
    expect(String(((await save($, '第一條')) as { result: unknown }).result)).toMatch(/已存成 MEM-001/)
    expect(String(((await save($, '第二條')) as { result: unknown }).result)).toMatch(/已存成 MEM-002/)
    expect(linesOf(w.disk.get(LOG))).toEqual(full)
    expect(w.logs.some(l => l.includes('crew: could not write the log'))).toBe(true)
    w.broken.writes = ''
    expect(String(((await save($, '第三條')) as { result: unknown }).result)).toMatch(/已存成 MEM-003/)
    const lines = linesOf(w.disk.get(LOG))
    expect(lines).toHaveLength(5_001)
    expect(JSON.parse(lines[5_000] ?? '{}')).toMatchObject({ kind: 'log-full' })
  })

  test('keeps the lines another session wrote to the same day’s file meanwhile', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await save($, '本對話的第一條')
    const theirs = JSON.stringify({ t: 1, kind: 'post', item: 'AC-002', from: 'qa', text: '另一個對話寫的一行' })
    w.disk.set(LOG, `${w.disk.get(LOG) ?? ''}${theirs}\n`)
    await save($, '本對話的第二條')
    const text = w.disk.get(LOG) ?? ''
    expect(linesOf(text)).toContain(theirs)
    expect(text).toMatch(/本對話的第一條/)
    expect(text).toMatch(/本對話的第二條/)
  })

  test('when the file cannot be looked at (taken away), writes what it knows of the day again, as before', async ($, on) => {
    const w = world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await save($, '本對話的第一條')
    w.disk.delete(LOG)
    await save($, '本對話的第二條')
    const text = w.disk.get(LOG) ?? ''
    expect(text).toMatch(/本對話的第一條/)
    expect(text).toMatch(/本對話的第二條/)
  })
})
