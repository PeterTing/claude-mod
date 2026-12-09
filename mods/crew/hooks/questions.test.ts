import { describe, expect, test } from 'claude-code/testing'

import { answerTooLong, keptQuestions } from './questions'

const q = (n: number, status: 'open' | 'answered') => ({ id: `Q-${n}`, status })
const ids = (qs: readonly { id: string }[]): string[] => qs.map(x => x.id)

describe('the questions kept', () => {
  test('are all of them while there is room', () => {
    const all = [q(1, 'open'), q(2, 'answered'), q(3, 'answered')]
    expect(keptQuestions(all, 3)).toEqual(all)
    expect(keptQuestions(all, 200)).toEqual(all)
    expect(keptQuestions([], 200)).toEqual([])
  })

  test('are the newest once every one is answered', () => {
    const all = Array.from({ length: 5 }, (_, i) => q(i + 1, 'answered'))
    expect(ids(keptQuestions(all, 3))).toEqual(['Q-3', 'Q-4', 'Q-5'])
  })

  test('let the oldest answered ones go, never one still open', () => {
    const all = [q(1, 'open'), q(2, 'answered'), q(3, 'open'), q(4, 'answered'), q(5, 'answered'), q(6, 'open')]
    // Two over: Q-2 and Q-4, the oldest answered, make room.
    expect(ids(keptQuestions(all, 4))).toEqual(['Q-1', 'Q-3', 'Q-5', 'Q-6'])
    // One over: only Q-2 goes.
    expect(ids(keptQuestions(all, 5))).toEqual(['Q-1', 'Q-3', 'Q-4', 'Q-5', 'Q-6'])
  })

  test('run past the most when more than that are still open', () => {
    const all = [q(1, 'open'), q(2, 'answered'), q(3, 'open'), q(4, 'open')]
    expect(ids(keptQuestions(all, 2))).toEqual(['Q-1', 'Q-3', 'Q-4'])
  })

  test('are worked out afresh each time: the same list in gives the same list out', () => {
    const all = [q(1, 'open'), q(2, 'answered'), q(3, 'answered'), q(4, 'answered')]
    expect(ids(keptQuestions(all, 3))).toEqual(ids(keptQuestions(all, 3)))
    expect(all).toHaveLength(4)
  })
})

describe('an answer’s length', () => {
  test('is fine up to the most, counted in characters as the person reads them', () => {
    expect(answerTooLong('Q-12', '好', 2_000)).toBeUndefined()
    expect(answerTooLong('Q-12', '字'.repeat(2_000), 2_000)).toBeUndefined()
    // An emoji is one character, however many code units it takes.
    expect(answerTooLong('Q-12', '👍'.repeat(2_000), 2_000)).toBeUndefined()
  })

  test('past the most says how long it is, the limit, that nothing was kept and what to do', () => {
    expect(answerTooLong('Q-12', '字'.repeat(2_001), 2_000)).toBe('Q-12 的回答有 2001 字，上限 2000 字，沒有記下：請精簡後再送。')
  })
})
