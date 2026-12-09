import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { UNRUN_QA } from './flow'
import { logOf } from './logbook'
import { webShell } from './review'
import { build, command, designed, done, PLAN, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * A question crew handed the brain first (its own system problem) that the
 * brain answers with its fix: the decide page, the log tab, what the roles are
 * told and what crew keeps say the brain answered it, never the person. One the
 * person answers says it is theirs, as before.
 */

const crew = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__crew__crew', tool_use_id: `b-${Math.random()}`, ...input } as never) as Promise<{ result: unknown }>

type Q = { id: string; status: string; brain?: unknown; options?: string[]; answeredBy?: string }
type W = ReturnType<typeof world>

const saved = (w: W) => w.store.get(`state:${ROOT}`) as { questions: Q[]; memories?: unknown }

/** The questions on crew's decide page, as last written. */
const pageQuestions = (w: W) => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  return (JSON.parse(w.disk.get(file) ?? '{}') as { questions?: { id: string; state: string; answer?: string; by?: string }[] }).questions ?? []
}

/** The rows of crew's 記錄 tab: crew's log lines, as the tab reads them. */
const logTab = (w: W, now: number) => {
  const lines = [...w.disk.entries()].filter(([p]) => p.includes('/.crew/log/') && p.endsWith('.jsonl')).flatMap(([, t]) => t.split('\n').filter(l => l !== ''))
  return logOf(lines, now)
    .map(e => `${e.who}：${e.full ?? e.text}`)
    .join('\n')
}

/** The run names no test case and no test file names one: each has no result, none failed, and QA may propose another way. */
const unrunAsked = async ($: Engine, w: W, brain: boolean) => {
  w.tests.stdout = 'Tests  5 passed (5)'
  await start($)
  if (brain) await crew($, { action: 'start', path: 'docs/PRD.md' })
  else await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
  await build($)
  await tested()
  await w.clock.advance(60_000)
  return saved(w).questions.find(q => q.status === 'open' && (q.options ?? []).includes(UNRUN_QA))
}

describe('a question the brain answers with its fix of crew’s system problem', () => {
  test('is the brain’s on the decide page, in the log tab, to QA and in what crew keeps', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on, { web: true })
    const held = await unrunAsked($, w, true)
    expect(held?.brain).toBeDefined()
    const id = held?.id ?? ''
    const sentBefore = w.sent.length

    const taken = String((await crew($, { action: 'fix', question: id, outcome: 'fixed', cause: '沒有測試寫這些編號', did: ['看過測試'], text: UNRUN_QA })).result)
    expect(taken).toMatch(/已記成 .* 修好/)

    // Kept as the brain's answer.
    expect(saved(w).questions.find(q => q.id === id)).toMatchObject({ status: 'answered', answer: UNRUN_QA, answeredBy: 'brain' })
    // The decide page: the row says the brain answered it.
    expect(pageQuestions(w).find(q => q.id === id)).toMatchObject({ state: 'answered', by: 'brain' })
    expect(webShell('docs/PRD.md')).toContain("q.by === 'brain' ? '大腦回答了：' : '你回答了：'")
    // QA hears the brain asked, not the person.
    const toQa = w.sent.slice(sentBefore).map(s => s.text).filter(t => /test case 適合用哪種方式驗證/.test(t))
    expect(toQa.length).toBeGreaterThan(0)
    for (const t of toQa) {
      expect(t).toMatch(/^大腦請你看這 \d+ 個 test case/)
      expect(t).not.toMatch(/使用者請你看/)
    }
    // The log tab: crew's message to QA, and the record, as the brain's.
    const log = logTab(w, w.clock.now())
    expect(log).toMatch(/大腦請你看這 \d+ 個 test case/)
    expect(log).not.toMatch(/使用者請你看/)
    expect(log).toMatch(/大腦處理系統問題（B-\d+）：請 QA 提議其他驗證方式/)
    expect(log).not.toMatch(/使用者決定：請 QA 提議其他驗證方式/)
  })

  test('the person’s own answer on the same question is theirs, as before', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on, { web: true })
    const asked = await unrunAsked($, w, false)
    expect(asked?.brain).toBeUndefined()
    const id = asked?.id ?? ''
    const sentBefore = w.sent.length

    await $.command.run(command(`answer ${id} ${UNRUN_QA}`))

    const q = saved(w).questions.find(x => x.id === id)
    expect(q).toMatchObject({ status: 'answered', answer: UNRUN_QA })
    expect(q?.answeredBy).toBeUndefined()
    const row = pageQuestions(w).find(x => x.id === id)
    expect(row).toMatchObject({ state: 'answered' })
    expect(row?.by).toBeUndefined()
    const toQa = w.sent.slice(sentBefore).map(s => s.text).filter(t => /test case 適合用哪種方式驗證/.test(t))
    expect(toQa.length).toBeGreaterThan(0)
    for (const t of toQa) expect(t).toMatch(/^使用者請你看這 \d+ 個 test case/)
    const log = logTab(w, w.clock.now())
    expect(log).toMatch(/使用者請你看這 \d+ 個 test case/)
    expect(log).not.toMatch(/大腦請你看|大腦處理系統問題/)
    expect(log).toMatch(/使用者決定：請 QA 提議其他驗證方式/)
  })
})
