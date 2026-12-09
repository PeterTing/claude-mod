import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { build, command, designed, done, PLAN, ROOT, SPLIT, start, tested, world, write } from './world'

/**
 * What crew says back, and keeps, when it does not do what was asked: an answer too long to keep whole, a question
 * still open among many answered, a tool call it does not take, a test run that ended with no board to read.
 */

const call = ($: Engine, tool: string, input: Record<string, unknown>, agentId?: string) =>
  $.tool.call({ tool: `mcp__crew__${tool}`, tool_use_id: `p-${Math.random()}`, ...(agentId === undefined ? {} : { agentId }), ...input } as never) as Promise<{ result: unknown }>

const crew = ($: Engine, input: Record<string, unknown>) => call($, 'crew', input)

type Question = { id: string; question: string; from: string; status: 'open' | 'answered'; answer?: string; t: number }
const questions = (w: { store: Map<string, unknown> }): Question[] => (w.store.get(`state:${ROOT}`) as { questions: Question[] }).questions

/** The PM splits the PRD and asks the person something on the way: Q-01. */
const asked = async ($: Engine) => {
  await $.command.run(command('start docs/PRD.md'))
  await write($, 'a-pm-1', SPLIT)
  expect(String((await call($, 'ask_person', { question: '年繳要不要做？要的話怎麼計價、怎麼退費？', item: 'PRD-001' }, 'a-pm-1')).result)).toMatch(/Q-01/)
}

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

describe('an answer to a question', () => {
  // Six points, the last ones past the 500 characters crew used to keep.
  const points = (chars: number): string => `${'一二三四五六七八九十'.repeat(Math.ceil(chars / 10)).slice(0, chars - 5)}第六點結尾`

  test('relayed by the brain is kept whole: nothing past 500 characters is cut off', async ($, on) => {
    const w = world($, on)
    await start($)
    await asked($)
    const answer = points(501)
    expect([...answer]).toHaveLength(501)
    expect(String((await crew($, { action: 'answer', question: 'Q-01', text: answer })).result)).toBe('已把 Q-01 的回答轉給 PM。')
    expect(questions(w).find(q => q.id === 'Q-01')).toMatchObject({ status: 'answered', answer })
    // The role that asked reads all of it too.
    expect(w.disk.get(`${ROOT}/.crew/threads/PRD-001.jsonl`)).toContain('第六點結尾')
  })

  test('as long as the limit is taken, by the person’s own typing too', async ($, on) => {
    const w = world($, on)
    await start($)
    await asked($)
    const answer = points(2_000)
    expect((await $.command.run(command(`answer Q-01 ${answer}`))).text).toBe('已把 Q-01 的回答轉給 PM。')
    expect(questions(w).find(q => q.id === 'Q-01')).toMatchObject({ status: 'answered', answer })
  })

  test('past the limit is not taken, and says so: the question stays open for a shorter one', async ($, on) => {
    const w = world($, on)
    await start($)
    await asked($)
    const said = String((await crew($, { action: 'answer', question: 'Q-01', text: points(2_001) })).result)
    expect(said).toBe('Q-01 的回答有 2001 字，上限 2000 字，沒有記下：請精簡後再送。')
    expect(questions(w).find(q => q.id === 'Q-01')).toMatchObject({ status: 'open' })
    expect(questions(w).find(q => q.id === 'Q-01')?.answer).toBeUndefined()
    // The person's own typing is held to the same limit, and hears the same.
    expect((await $.command.run(command(`answer Q-01 ${points(2_001)}`))).text).toMatch(/有 2001 字，上限 2000 字，沒有記下/)
    expect(questions(w).find(q => q.id === 'Q-01')).toMatchObject({ status: 'open' })
    // Shortened, it is taken.
    expect(String((await crew($, { action: 'answer', question: 'Q-01', text: '先不做年繳。' })).result)).toBe('已把 Q-01 的回答轉給 PM。')
    // A number that is no open question is told as before, however long the words.
    expect(String((await crew($, { action: 'answer', question: 'Q-99', text: points(2_001) })).result)).toMatch(/編號要是還沒回答的問題/)
  })
})

describe('the questions crew keeps', () => {
  const old = (n: number, status: 'open' | 'answered'): Question => ({ id: `Q-${String(n).padStart(2, '0')}`, question: `第 ${n} 題`, from: 'brain', status, ...(status === 'answered' ? { answer: '好' } : {}), t: n })

  test('never let go of one still open, however many were asked and answered after it', async ($, on) => {
    const w = world($, on)
    // As the last session left it: Q-01 still waits for the person, and 199 asked since were answered.
    w.store.set(`state:${ROOT}`, { prdPath: null, flow: { stage: 'idle', round: 0, retries: 0 }, questions: [old(1, 'open'), ...Array.from({ length: 199 }, (_, i) => old(i + 2, 'answered'))], lead: 'person' })
    await start($)
    expect(String((await call($, 'ask_person', { question: '第 201 題：要不要做年繳？' })).result)).toMatch(/Q-201/)
    const kept = questions(w)
    // The oldest answered one made room: the open one is still there, with the new one.
    expect(kept).toHaveLength(200)
    expect(kept.map(q => q.id)).toContain('Q-01')
    expect(kept.map(q => q.id)).not.toContain('Q-02')
    expect(kept.at(-1)).toMatchObject({ id: 'Q-201', status: 'open' })
    // And it can still be answered.
    expect((await $.command.run(command('answer Q-01 先不做'))).text).toMatch(/已記下 Q-01 的回答/)
    expect(questions(w).find(q => q.id === 'Q-01')).toMatchObject({ status: 'answered', answer: '先不做' })
  })

  test('are the newest two hundred once every one is answered, as before', async ($, on) => {
    const w = world($, on)
    w.store.set(`state:${ROOT}`, { prdPath: null, flow: { stage: 'idle', round: 0, retries: 0 }, questions: Array.from({ length: 200 }, (_, i) => old(i + 1, 'answered')), lead: 'person' })
    await start($)
    expect(String((await call($, 'ask_person', { question: '第 201 題：要不要做年繳？' })).result)).toMatch(/Q-201/)
    const kept = questions(w)
    expect(kept).toHaveLength(200)
    expect(kept[0]?.id).toBe('Q-02')
    expect(kept.at(-1)?.id).toBe('Q-201')
  })
})

describe('a tool call crew does not take', () => {
  test('thread_post with no such role names every role a message can go to', async ($, on) => {
    world($, on)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    const said = String((await call($, 'thread_post', { item: 'PRD-001', to: 'ui', text: '方案頁要不要比較表？' }, 'a-pm-1')).result)
    for (const role of ['pm', 'qa', 'uiux', 'techlead', 'fullstack']) expect(said).toContain(role)
    // Named right, it is posted.
    expect(String((await call($, 'thread_post', { item: 'PRD-001', to: 'uiux', text: '方案頁要不要比較表？' }, 'a-pm-1')).result)).toMatch(/已寫在 PRD-001 的討論串/)
  })

  test('review_submit in a turn that is no review says the review will come and that nothing is wrong', async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    const reviews = () => JSON.stringify([...w.store.entries()].filter(([k]) => k.startsWith('work:')))
    const before = reviews()
    // The tech lead, woken for something else, sends a verdict on a task no review was handed to it for.
    const said = String((await call($, 'review_submit', { task: 'TASK-001', verdict: 'approve' }, 'a-techlead-4')).result)
    expect(said).toMatch(/現在沒有要 review 的任務/)
    expect(said).toMatch(/沒有記下/)
    expect(said).toMatch(/之後會把 review 交給你/)
    expect(said).toMatch(/不用回報成系統問題/)
    expect(said).toMatch(/不用把結論寫進討論串/)
    // Nothing was recorded of it.
    expect(reviews()).toBe(before)
    // The review itself, once handed over, is taken as ever.
    w.commit('TASK-001: 方案頁')
    await done($, 'a-fullstack-5')
    expect(String((await call($, 'review_submit', { task: 'TASK-001', verdict: 'approve' }, 'a-techlead-4')).result)).not.toMatch(/現在沒有要 review 的任務/)
  })
})

describe('a test run that ends with no board to read', () => {
  test('tells the person why, instead of ending without a word', { timeoutMs: 60_000 }, async ($, on) => {
    const w = world($, on)
    await start($)
    await planned($)
    await build($)
    w.tests.ms = 60_000
    expect((await $.command.run(command('test'))).text).toMatch(/跑完會通知/)
    await tested()
    // While the tests run, another tool rewrites the board and turns one feature's criteria into text: crew cannot read it.
    const board = JSON.parse(w.disk.get(`${ROOT}/.crew/prd-tracker.json`) ?? '{}') as { prd_items: Record<string, unknown>[] }
    w.disk.set(`${ROOT}/.crew/prd-tracker.json`, `${JSON.stringify({ ...board, prd_items: [{ ...board.prd_items[0], acceptance_criteria: 'AC-001' }, ...board.prd_items.slice(1)] }, null, 2)}\n`)
    const before = w.toasts.length
    await w.clock.advance(60_000)
    // The run's end says why its results went nowhere, once.
    const told = w.toasts.slice(before).filter(t => /^crew：\.crew\/prd-tracker\.json 讀不懂/.test(t))
    expect(told).toEqual(['crew：.crew/prd-tracker.json 讀不懂：PRD-001 的 acceptance_criteria 不是清單。請先修好；crew 沒有改動它。'])
  })
})
