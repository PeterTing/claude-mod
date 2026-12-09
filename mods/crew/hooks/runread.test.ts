import { describe, expect, test } from 'claude-code/testing'

import { maskedTail, RUN_QUIET_LOOK_MS, RUN_QUIET_MS } from './runread'

describe('the last words of a failed run, as crew says them', () => {
  // Made up here, in the shape of a key: never one that worked.
  const key = `sk-${'Zq7Lm2Xv9Rt4Kp8Wn3Bc6Hy1Df5Gj0Sa'.split('').reverse().join('')}`

  test('a key that straddles the cut to the last 400 is masked whole: its second half is not said (Codex and Cursor alike)', () => {
    const after = ` is not valid; request failed.${' retry later'.repeat(40)}`.slice(0, 380)
    const said = `${'starting up\n'.repeat(30)}AuthError: the key ${key}${after}`
    // Cut first, the last 400 would start with the key's last 20 characters.
    expect(said.slice(-400).startsWith(key.slice(-20))).toBe(true)
    const tail = maskedTail(said)
    for (const part of [key, key.slice(-20), key.slice(-12)]) expect(tail).not.toContain(part)
    expect(tail).toContain('is not valid; request failed.')
    expect(tail.length).toBeLessThanOrEqual(400)
  })

  test('a key whole inside the last 400 is masked as before; words with no key are said as they are, the last 400 of them', () => {
    const tail = maskedTail(`Error: ${key} was refused`)
    expect(tail).not.toContain(key.slice(3))
    expect(tail).toMatch(/^Error: .* was refused$/)
    expect(maskedTail('結束了')).toBe('結束了')
    expect(maskedTail('')).toBe('')
    const long = 'x'.repeat(390) + 'y'.repeat(400)
    expect(maskedTail(long)).toBe('y'.repeat(400))
  })
})

describe('how long a run may say nothing', () => {
  test('30 minutes, looked at every 5: a whole number of looks', () => {
    expect(RUN_QUIET_MS).toBe(30 * 60_000)
    expect(RUN_QUIET_MS % RUN_QUIET_LOOK_MS).toBe(0)
  })
})
