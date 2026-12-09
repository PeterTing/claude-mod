import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { requirementsOf } from './prd'
import { webShell } from './review'
import { agentOf, build, checked, command, designed, done, PLAN, ROOT, SPLIT, start, world, write } from './world'

/**
 * QA's proposal on how to verify a test case is decided in crew's web page's
 * own column of 待你決定, above the decide page, not on the decide page itself
 * (its presses are one test case at a time). The decide page below says it in
 * its own count, so it never says nothing waits while that card does (S3-3:
 * the second PRD's Q-11, asked while its design waited, read as missing).
 */

type W = ReturnType<typeof world>
type Question = { id: string; status: string; verify?: { cases: { id: string }[] } }

const questions = (w: W): Question[] => (w.store.get(`state:${ROOT}`) as { questions?: Question[] } | undefined)?.questions ?? []
const verifyCard = (w: W): Question | undefined => questions(w).find(q => q.verify !== undefined && q.status === 'open')

/** Lets crew go on, a second of the clock at a time, until `cond` (or the most it waits). */
const until = async (w: W, cond: () => boolean, most = 30) => {
  for (let n = 0; n < most && !cond(); n++) await w.clock.advance(1_000)
}

/** The frames crew sent the page of `client`, as the page reads each. */
type Frame = { body?: unknown; nav?: { tabs?: unknown[][] }; decide?: { src?: string; others?: number } | null }
const framesOf = (w: W, client: string): Frame[] =>
  w.web.posts
    .filter(p => p.url.endsWith('/_crew/frame'))
    .map(p => JSON.parse(p.body) as { client: string; frame: Frame })
    .filter(p => p.client === client)
    .map(p => p.frame)
const lastFrame = (w: W, client: string): Frame | undefined => framesOf(w, client).at(-1)

/** The decide page's data as crew last wrote it: what its own count holds. */
const pageData = (w: W): { designs?: { id: string; state: string }[]; questions?: { id: string; state: string }[]; accept?: { feature: string; code: string }[] } => {
  const file = [...w.disk.keys()].filter(p => p.endsWith('/data.json') && p.includes('/designs/')).at(-1) ?? ''
  return JSON.parse(w.disk.get(file) ?? '{}')
}

let sent = 0
/** The person's word on crew's web page, sent as the decide page sends it: crew's answer to it. */
const press = async (w: W, text: string) => {
  sent += 1
  const id = `d-${sent}`
  w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local' })
  w.web.say({ t: 'decide', client: 'c-local-0001', id, text, via: 'local' })
  await until(w, () => w.web.answers().some(a => a.id === id), 30)
  return w.web.answers().find(a => a.id === id)?.text ?? ''
}

/** The first PRD on the board, built, checked by QA and passed by the person on crew's web page. */
const firstDone = async ($: Engine, w: W) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  await done($, 'a-pm-1')
  await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: '方案與取消', steps: ['s'], expected: 'e' }])
  await done($, 'a-qa-2')
  await designed($)
  await write($, 'a-techlead-4', PLAN)
  await done($, 'a-techlead-4')
  await build($)
  await checked($)
  await until(w, () => w.web.started > 0, 5)
  for (const feature of ['PRD-001', 'PRD-002']) {
    const code = (pageData(w).accept ?? []).find(a => a.feature === feature)?.code ?? ''
    expect(await press(w, `crew 驗收：通過 ${feature}\n代碼 ${code}`)).toBe(`crew 記下了：${feature} 通過。`)
  }
}

describe('QA’s proposal on how to verify, on crew’s web page', () => {
  test('a second PRD’s proposal asked while its design waits is on 待你決定 with its presses, and the decide page below counts it, before and after the design is approved', async ($, on) => {
    const w = world($, on, { web: true })
    await start($)
    await firstDone($, w)
    // The next PRD on the same board: its feature split, its test case written, its design drawn and waiting.
    const second = '# 帳單\n\n每月寄出電子發票。'
    w.disk.set(`${ROOT}/docs/BILLING.md`, second)
    await $.command.run(command('start docs/BILLING.md'))
    const pm = agentOf('pm')
    await write($, pm, [
      { op: 'add_feature', title: '電子發票', summary: '', sources: [requirementsOf(second)[0]?.id ?? ''] },
      { op: 'add_criterion', feature: 'PRD-003', text: '每月寄出發票' },
    ])
    await done($, pm)
    const qa = agentOf('qa')
    const wrote = String((await write($, qa, [{ op: 'add_test_case', criteria: ['AC-003'], title: '發票寄出', steps: ['看寄出的發票'], expected: '收到發票' }])).result)
    const tc = /TC-\d+/.exec(wrote)?.[0] ?? ''
    expect(tc).toMatch(/^TC-\d+$/)
    const uiux = agentOf('uiux')
    await write($, uiux, [{ op: 'add_design', feature: 'PRD-003', title: '電子發票 畫面', kind: 'none', body: '沒有新畫面：寄出的是郵件。' }])
    await done($, uiux)
    // QA proposes the person confirms it as they accept, the design still waiting.
    expect(String((await write($, qa, [{ op: 'propose_check', id: tc, method: 'accept', reason: '寄出的郵件要人看過才算數' }])).result)).not.toMatch(/沒有生效/)
    await done($, qa)
    const q = verifyCard(w)
    expect(q?.verify?.cases.map(c => c.id)).toEqual([tc])
    const design = (pageData(w).designs ?? []).find(d => d.state === 'waiting')?.id ?? ''
    expect(design).toMatch(/^SCR-\d+$/)
    // The person opens 待你決定 on crew's web page.
    await until(w, () => w.web.started > 0, 5)
    const client = 'c-local-0001'
    w.web.say({ t: 'hello', client, tab: 'decide', via: 'local' })
    w.web.say({ t: 'press', client, key: 'decide', kind: 'nav', id: 'n-1', via: 'local' })
    await until(w, () => (lastFrame(w, client)?.decide ?? null) !== null, 10)
    const before = lastFrame(w, client)
    // The card is there with its presses, in crew's own column; the decide page below holds the design.
    expect(JSON.stringify(before?.body)).toContain(`verify-all-${q?.id ?? '?'}`)
    expect(JSON.stringify(before?.body)).toContain(`verify-one-${q?.id ?? '?'}-${tc}`)
    expect(before?.decide?.src).toMatch(/^\/decide\/[0-9a-f]{32}\/web\.html$/)
    // The decide page counts the card with its own: 1 there and 1 here make the tab's 2, as the pane counts them.
    expect(before?.decide?.others).toBe(1)
    const page = pageData(w)
    const own = (page.designs ?? []).filter(d => d.state === 'waiting').length + (page.questions ?? []).filter(x => x.state === 'open').length
    expect({ own, others: before?.decide?.others, tab: before?.nav?.tabs?.[0]?.[2] }).toEqual({ own: 1, others: 1, tab: 2 })
    // The design approved: the decide page has nothing of its own left, and still says the card waits above it.
    await $.command.run(command(`approve ${design}`))
    await until(w, () => lastFrame(w, client)?.nav?.tabs?.[0]?.[2] === 1, 10)
    const after = lastFrame(w, client)
    expect(after?.decide?.others).toBe(1)
    expect(JSON.stringify(after?.body)).toContain(`verify-all-${q?.id ?? '?'}`)
    expect((pageData(w).designs ?? []).filter(d => d.state === 'waiting')).toEqual([])
    // The person's own press settles it: nothing waits above the decide page any more.
    w.web.say({ t: 'press', client, key: `verify-all-${q?.id ?? '?'}`, kind: 'press', id: 'p-1', via: 'local' })
    await until(w, () => verifyCard(w) === undefined, 10)
    expect(questions(w).find(x => x.id === q?.id)?.status).toBe('answered')
    await until(w, () => lastFrame(w, client)?.decide?.others === undefined, 10)
    expect(lastFrame(w, client)?.decide?.others).toBeUndefined()
  })

  test('the decide page says what waits above it in its own count, and never that nothing waits while something does there', () => {
    const page = webShell('docs/BILLING.md')
    // crew's web page tells the frame how many wait in its own column; the page keeps the number and counts again.
    expect(page).toContain("else if (m.crew === 'others' && typeof m.n === 'number' && isFinite(m.n)) { others = Math.max(0, Math.min(999, Math.floor(m.n))); if (data) tally(); }")
    expect(page).toContain("if (WEB && others) parts.push(total ? '上面還有 ' + others + ' 件' : '上面有 ' + others + ' 件等你決定');")
    // Said before the words that nothing waits, which come only when nothing at all was said.
    const tally = page.slice(page.indexOf('function tally()'))
    expect(tally.indexOf("parts.push(total ? '上面還有 '")).toBeLessThan(tally.indexOf("if (!parts.length) parts.push('現在沒有等你決定的事');"))
  })
})
