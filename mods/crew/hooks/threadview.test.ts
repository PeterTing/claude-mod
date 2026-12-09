import { describe, expect, test } from 'claude-code/testing'

import type { CrewMessage } from '../types'
import { estimateTokens } from './memory'
import { MESSAGE_TOKENS, THREAD_TOKENS, threadFile, threadView } from './threadview'

const msg = (n: number, over: Partial<CrewMessage> = {}): CrewMessage => ({ t: n, n, item: 'TASK-007', from: 'pm', to: 'fullstack', text: `第 ${n} 則：照驗收條件改`, ...over })

/** What thread_read wrote before it had a limit. */
const before = (messages: readonly CrewMessage[]): string => messages.map(m => `${m.from}${m.to === undefined ? '' : ` → ${m.to}`}：${m.text}`).join('\n')

describe('threadView', () => {
  test('a short thread reads exactly as it always did', () => {
    const messages = [msg(1), msg(2, { from: 'fullstack', to: 'pm', text: '好，改好了' }), msg(3, { from: 'crew', to: undefined, text: 'TASK-007 review 通過' })]
    expect(threadView('TASK-007', messages)).toBe(before(messages))
  })

  test('a thread of about 60K tokens comes back within the limit, with the newest message and where the rest is', () => {
    const long = '請照這個任務的說明完成畫面、後端與測試，並回報結果。'.repeat(40)
    const messages = Array.from({ length: 50 }, (_, i) => msg(i + 1, { text: `第 ${i + 1} 則：${long}` }))
    expect(estimateTokens(before(messages))).toBeGreaterThan(50_000)
    const out = threadView('TASK-007', messages)
    expect(estimateTokens(out)).toBeLessThanOrEqual(THREAD_TOKENS)
    expect(out).toContain('第 50 則：')
    expect(out).not.toContain('第 1 則：')
    expect(out).toContain('.crew/threads/TASK-007.jsonl')
    expect(out.split('\n')[0]).toMatch(/^（這個討論串共 50 則，這裡是最新的 \d+ 則/)
  })

  test('a single message of crew’s past its share is cut, saying where its whole text is', () => {
    const huge = 'x'.repeat(40_000)
    const out = threadView('AC-003', [msg(1, { item: 'AC-003', from: 'crew', text: huge })])
    expect(estimateTokens(out)).toBeLessThanOrEqual(THREAD_TOKENS)
    expect(out).toContain('（這則太長，只列開頭，全文在 .crew/threads/AC-003.jsonl）')
    expect(out).toContain('太長的訊息只列開頭')
    // Cut short of a message's own share, never of the whole budget.
    expect(estimateTokens(out.split('\n')[1] ?? '')).toBeLessThanOrEqual(MESSAGE_TOKENS + 40)
  })

  test('crew’s same hand-out one after another is given once, the count said', () => {
    const handout = `TASK-009：${'把清單頁改成分頁，每頁 20 筆。'.repeat(300)}`
    const messages = [msg(1), ...Array.from({ length: 6 }, (_, i) => msg(i + 2, { from: 'crew', to: 'fullstack', text: handout }))]
    const out = threadView('TASK-009', messages, messages.length, 3_000)
    expect(out.split(handout.slice(0, 20)).length - 1).toBe(1)
    expect(out).toContain('（同一則連續 6 次）')
    expect(out).toContain('少列 5 則')
  })

  test('a thread the session keeps only the latest of says how many there are in all', () => {
    const messages = [msg(61), msg(62)]
    const out = threadView('TASK-007', messages, 62)
    expect(out).toBe(`（這個討論串共 62 則，這裡是最新的 2 則。全文在 .crew/threads/TASK-007.jsonl：一行一則 JSON，最新的在最後，要看較舊的或被截斷的全文就讀那個檔。）\n${before(messages)}`)
  })

  /** crew's hand-out of a task, each round's its own text: about 5,300 tokens. */
  const handout = (n: number): CrewMessage => msg(n, { item: 'TASK-012', from: 'crew', to: 'fullstack', text: `第 ${n} 輪派工：${'請照驗收條件完成這個任務並寫測試。'.repeat(260)}` })
  /** What a role wrote, of about a number of tokens, with an end to look for. */
  const written = (n: number, tokens: number, end: string, over: Partial<CrewMessage> = {}): CrewMessage =>
    msg(n, { item: 'TASK-012', from: 'techlead', to: 'fullstack', text: `第 ${n} 則的細節：${'錯誤訊息照設計稿。'.repeat(Math.ceil(tokens / 10.8))}${end}`, ...over })

  test('what a role wrote is given whole in a long thread: the rest of a review’s notes, past a message’s share', () => {
    const notes = written(9, 2_300, '最後：回呼要驗簽。')
    expect(estimateTokens(notes.text)).toBeGreaterThan(MESSAGE_TOKENS)
    const out = threadView('TASK-012', [handout(1), handout(2), handout(3), notes])
    expect(out).toContain(`techlead → fullstack：${notes.text}`)
    expect(out).toContain('最後：回呼要驗簽。')
    expect(estimateTokens(out)).toBeLessThanOrEqual(THREAD_TOKENS)
    // crew's own hand-outs are still cut to their share.
    expect(out).toContain('第 3 輪派工：')
    expect(out.split('（這則太長，只列開頭').length - 1).toBe(3)
  })

  test('of two long messages roles wrote, the newest is whole and the older takes what is left, cut, its file named whole', () => {
    const file = '/repo/.crew/threads/TASK-012.jsonl'
    const older = written(1, 6_000, '較舊的結尾。', { from: 'fullstack', to: 'techlead' })
    const newest = written(2, 6_000, '最新的結尾。')
    const out = threadView('TASK-012', [older, newest], 2, THREAD_TOKENS, file)
    expect(out).toContain(`techlead → fullstack：${newest.text}`)
    expect(out).toContain('fullstack → techlead：第 1 則的細節：')
    expect(out).not.toContain('較舊的結尾。')
    expect(out).toContain(`…（這則太長，只列開頭，全文在 ${file}）`)
    expect(out.split('\n')[0]).toContain('這裡是最新的 2 則，太長的訊息只列開頭')
    expect(estimateTokens(out)).toBeLessThanOrEqual(THREAD_TOKENS)
    // The older one takes what the newest left, not a message's share alone (room is kept for the line on top at its longest).
    expect(estimateTokens(out)).toBeGreaterThan(THREAD_TOKENS - 60)
  })

  test('the newest a role wrote, longer than the whole reply, is cut to the reply, never to a message’s share', () => {
    const out = threadView('TASK-012', [handout(1), written(2, 14_000, '最新的結尾。')])
    expect(estimateTokens(out)).toBeLessThanOrEqual(THREAD_TOKENS)
    expect(estimateTokens(out)).toBeGreaterThan(THREAD_TOKENS - 60)
    expect(out.split('\n')[0]).toContain('這裡是最新的 1 則，太長的訊息只列開頭')
    expect(out).toContain('（這則太長，只列開頭，全文在 .crew/threads/TASK-012.jsonl）')
    expect(out).not.toContain('最新的結尾。')
  })

  test('an older message a role wrote that would be left less than a message’s share is not given at all', () => {
    const out = threadView('TASK-012', [written(1, 6_000, '較舊的結尾。'), written(2, 9_000, '最新的結尾。')])
    expect(out).toContain('最新的結尾。')
    expect(out).not.toContain('第 1 則的細節：')
    expect(out.split('\n')[0]).toContain('這個討論串共 2 則，這裡是最新的 1 則。')
    expect(estimateTokens(out)).toBeLessThanOrEqual(THREAD_TOKENS)
  })

  test('a long message of the person’s or the brain’s is no more cut than a role’s', () => {
    for (const from of ['person', 'brain', 'pm', 'qa', 'uiux']) {
      const said = written(9, 2_300, '最後一句。', { from, to: 'pm' })
      expect(threadView('TASK-012', [handout(1), handout(2), handout(3), said])).toContain(`${from} → pm：${said.text}`)
    }
  })

  test('names the file by the path it is given, on top and where a message is cut', () => {
    const file = '/Users/someone/repo/.crew/threads/TASK-012.jsonl'
    const out = threadView('TASK-012', [handout(1), handout(2), handout(3)], 3, THREAD_TOKENS, file)
    expect(out.split('\n')[0]).toContain(`全文在 ${file}：一行一則 JSON`)
    expect(out).toContain(`（這則太長，只列開頭，全文在 ${file}）`)
    expect(out.replaceAll(file, '')).not.toContain('.crew/threads/')
  })

  test('names the file as crew writes it, for an id with a sign in it', () => {
    expect(threadFile('TASK-12#2')).toBe('.crew/threads/TASK-12_2.jsonl')
  })
})
