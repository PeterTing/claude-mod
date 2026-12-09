import { describe, expect, test } from 'claude-code/testing'

import { dayAt, lastDays, machineOffset, offsetFor } from './localday'

/** New York in 2026: EST (−300) until 2026-03-08 07:00Z, EDT (−240) until 2026-11-01 06:00Z, EST after. */
const newYork = (t: number): number => (t < Date.UTC(2026, 2, 8, 7) || t >= Date.UTC(2026, 10, 1, 6) ? -300 : -240)

const localDay = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('crew’s day on this computer’s clock', () => {
  test('a day turns at local midnight, not at UTC midnight', () => {
    expect(dayAt(Date.UTC(2026, 11, 7, 16, 30), () => 480)).toBe('2026-12-08')
    expect(dayAt(Date.UTC(2026, 11, 7, 15, 59), () => 480)).toBe('2026-12-07')
  })

  test('west of UTC the day is the one before', () => {
    expect(dayAt(Date.UTC(2026, 11, 8, 3, 0), () => -300)).toBe('2026-12-07')
  })

  test('daylight saving: the offset is the one at that moment', () => {
    expect(dayAt(Date.UTC(2026, 2, 9, 4, 30), newYork)).toBe('2026-03-09')
    expect(dayAt(Date.UTC(2026, 2, 9, 4, 30), () => -300)).toBe('2026-03-08')
    expect(dayAt(Date.UTC(2026, 10, 1, 4, 30), newYork)).toBe('2026-11-01')
  })

  test('an offset that is not a number keeps the UTC day', () => {
    expect(dayAt(Date.UTC(2026, 11, 7, 16, 30), () => Number.NaN)).toBe('2026-12-07')
  })

  test('the last days are calendar days, across a month and a new year', () => {
    expect(lastDays('2026-03-02', 3)).toEqual(['2026-02-28', '2026-03-01', '2026-03-02'])
    expect(lastDays('2027-01-02', 3)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02'])
    expect(lastDays('2026-10-15', 1)).toEqual(['2026-10-15'])
  })

  test('this computer’s offset agrees with Date’s own local day', () => {
    for (const t of [Date.UTC(2026, 0, 1, 0, 30), Date.UTC(2026, 2, 8, 7, 30), Date.UTC(2026, 5, 30, 23, 59), Date.UTC(2026, 11, 7, 16, 30), Date.UTC(2026, 11, 31, 12)]) {
      expect(dayAt(t, machineOffset)).toBe(localDay(t))
    }
  })

  test('no zone, or one Intl does not know, is this computer’s', () => {
    const t = Date.UTC(2026, 6, 1, 12)
    expect(offsetFor(undefined)(t)).toBe(machineOffset(t))
    expect(offsetFor('Not/AZone')(t)).toBe(machineOffset(t))
    expect(offsetFor(':/etc/localtime')(t)).toBe(machineOffset(t))
  })

  test('a named zone follows its daylight saving', () => {
    expect(offsetFor('UTC')(Date.UTC(2026, 6, 1, 12))).toBe(0)
    expect(offsetFor('Asia/Taipei')(Date.UTC(2026, 11, 7, 16, 30))).toBe(480)
    expect(offsetFor('America/New_York')(Date.UTC(2026, 0, 15, 12))).toBe(-300)
    expect(offsetFor('America/New_York')(Date.UTC(2026, 6, 15, 12))).toBe(-240)
    expect(offsetFor('Asia/Kathmandu')(Date.UTC(2026, 6, 15, 12))).toBe(345)
    expect(dayAt(Date.UTC(2026, 2, 9, 4, 30), offsetFor('America/New_York'))).toBe('2026-03-09')
  })
})
