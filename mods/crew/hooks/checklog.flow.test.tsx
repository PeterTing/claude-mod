import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { logOf } from './logbook'
import { build, command, designed, done, PLAN, ROOT, SPLIT, start, termChecked, world, write } from './world'

/**
 * The log tab on a round QA checks in a terminal (a project with no app):
 * crew's own lines of the round (its start, QA's run, its end) each say it
 * was in a terminal, so the tab never calls it QA in a browser.
 */

const terminal = (on: On) =>
  on('tool.call', { tool: 'Bash' }, (_$, e: any) => ({ result: { stdout: `Hello, ${String(e.command).split(' ').pop()}`, stderr: '', interrupted: false } }))

const planned = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
}

/** crew's day log, its lines as written. */
const logLines = (w: ReturnType<typeof world>): string[] =>
  [...w.disk.entries()]
    .filter(([p]) => p.startsWith(`${ROOT}/.crew/log/`) && p.endsWith('.jsonl') && !p.includes('/log/runs/') && !p.includes('/log/archive/'))
    .flatMap(([, text]) => text.split('\n').filter(l => l.trim() !== ''))

describe('the log of a check in a terminal', () => {
  test('QA’s run and the round’s end are written as in a terminal, and the log tab says no browser for them', async ($, on) => {
    const w = world($, on, { web: true })
    terminal(on)
    await start($)
    await planned($)
    await $.command.run(command('no-app'))
    await build($)
    await termChecked($)
    const lines = logLines(w).map(l => JSON.parse(l) as Record<string, unknown>)
    const of = (kind: string) => lines.filter(e => e.kind === kind)
    expect(of('check_start').length).toBeGreaterThan(0)
    for (const kind of ['check_start', 'check_qa', 'check_end']) {
      expect(of(kind).length).toBeGreaterThan(0)
      for (const e of of(kind)) expect(e.terminal).toBe(true)
    }
    const rows = logOf(logLines(w), Date.now()).filter(e => /^QA /.test(e.word))
    expect(new Set(rows.map(e => e.word))).toEqual(new Set(['QA 在終端機驗證', 'QA 執行指令', 'QA 驗證結果']))
    for (const e of rows) expect(`${e.word} ${e.text}`).not.toMatch(/瀏覽器|實際操作|app/)
  })
})
