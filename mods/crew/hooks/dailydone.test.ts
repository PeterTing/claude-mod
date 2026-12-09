import { describe, expect, test } from 'claude-code/testing'

import type { CrewLive } from '../types'
import { newTracker } from './board'
import { emptyLive, snapshotOf } from './live'

const BOARD = newTracker('shop')

/** New York in 2026: EST (−300) until 2026-03-08 07:00Z, EDT (−240) after. */
const newYork = (t: number): number => (t < Date.UTC(2026, 2, 8, 7) ? -300 : -240)

const liveWith = (activity: CrewLive['activity']): CrewLive => ({ ...emptyLive(), activity })

describe('the tasks done each day, on this computer’s clock', () => {
  test('each finished item counts on this computer’s day of its own time', () => {
    const live = liveWith([
      // 01:00 on 10/16 in Taiwan, written while UTC still said 10/15.
      { t: Date.UTC(2026, 9, 15, 17, 0), day: '2026-10-15', role: 'qa', id: 'TC-001', title: '選月繳' },
      // 23:00 on 10/15 in Taiwan.
      { t: Date.UTC(2026, 9, 15, 15, 0), day: '2026-10-15', role: 'qa', id: 'TC-002', title: '取消' },
    ])
    const s = snapshotOf({ board: BOARD, live, now: Date.UTC(2026, 9, 15, 17, 30), offsetAt: () => 480 })
    expect(s.progress?.daily.at(-1)).toEqual({ day: '10/16', done: 1 })
    expect(s.progress?.daily.at(-2)).toEqual({ day: '10/15', done: 1 })
  })

  test('the five days skip none and repeat none across the spring daylight saving change', () => {
    // 11:00 on 03/08 in New York, the day the clocks go forward.
    const live = liveWith([{ t: Date.UTC(2026, 2, 8, 15), day: '2026-03-08', role: 'pm', id: 'PRD-001', title: '方案選擇' }])
    // 00:30 EDT on 03/09.
    const s = snapshotOf({ board: BOARD, live, now: Date.UTC(2026, 2, 9, 4, 30), offsetAt: newYork })
    expect(s.progress?.daily.map(d => d.day)).toEqual(['03/05', '03/06', '03/07', '03/08', '03/09'])
    expect(s.progress?.daily.find(d => d.day === '03/08')).toEqual({ day: '03/08', done: 1 })
  })
})
