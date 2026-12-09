import { describe, expect, test } from 'claude-code/testing'

import { HIDDEN_EVERY, passesBy, shownAgain } from './webpace'
import type { Paced } from './webpace'

/** A page with nothing to carry, shown or in the background as `shown` says. */
const page = (shown?: boolean): Paced => ({ ...(shown === undefined ? {} : { shown }), force: false, acks: [], toasts: [], decided: [] })

/** Which of `ticks` ticks draw the page, by number (1 is the first). */
const drawnAt = (c: Paced, ticks: number): number[] => {
  const drawn: number[] = []
  for (let n = 1; n <= ticks; n += 1) if (!passesBy(c)) drawn.push(n)
  return drawn
}

describe('how often a page of crew’s web page is drawn', () => {
  test('a tab shown, or one that never said, is drawn at each tick', () => {
    expect(drawnAt(page(true), 12)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(drawnAt(page(), 5)).toEqual([1, 2, 3, 4, 5])
  })

  test('a tab in the background is drawn once in ten ticks', () => {
    expect(HIDDEN_EVERY).toBe(10)
    expect(drawnAt(page(false), 30)).toEqual([10, 20, 30])
  })

  test('a tab in the background with something to carry is drawn at once, and counts again from there', () => {
    const carrying: Partial<Paced>[] = [{ force: true }, { acks: [{ id: 'a' }] }, { toasts: [{ id: 1, text: 't' }] }, { decided: [{ id: 'd' }] }, { go: { tab: 'accept' } }]
    for (const more of carrying) {
      const c: Paced = page(false)
      expect(drawnAt(c, 4)).toEqual([])
      Object.assign(c, more)
      expect(passesBy(c)).toBe(false)
      Object.assign(c, page(false), { go: undefined })
      expect(drawnAt(c, 10)).toEqual([10])
    }
  })

  test('a tab shown again is drawn anew at once; one already shown, or going to the background, is not', () => {
    const c = page(false)
    expect(drawnAt(c, 3)).toEqual([])
    expect(shownAgain(c, true)).toBe(true)
    expect(c.shown).toBe(true)
    expect(c.force).toBe(true)
    expect(passesBy(c)).toBe(false)
    const shown = page(true)
    expect(shownAgain(shown, true)).toBe(false)
    expect(shown.force).toBe(false)
    const never = page()
    expect(shownAgain(never, true)).toBe(false)
    expect(shownAgain(never, false)).toBe(false)
    expect(never.shown).toBe(false)
    expect(never.force).toBe(false)
  })
})
