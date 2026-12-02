import { describe, expect, test } from 'claude-code/testing'

import { FRAME_MARGIN_MS, inFrame, lateWork, nextOnce, outOfFrame, putBack } from './frame'
import type { Frame } from './frame'

/** A hook's `$` and `next` as frame.ts reads them: a clock to look on, and a budget and a signal set by hand. */
const hook = (remainingMs?: number) => {
  const looks: Array<{ ms: number; fn: () => void; cancelled: boolean }> = []
  const seen = { cancelled: 0, aborts: [] as Array<() => void> }
  const $ = {
    clock: {
      every: (ms: number, fn: () => void) => {
        const t = { ms, fn, cancelled: false }
        looks.push(t)
        return { cancel: () => void ((t.cancelled = true), (seen.cancelled += 1)) }
      },
    },
  }
  const next: { budget?: { remainingMs: number }; signal: { aborted: boolean; addEventListener: (k: string, f: () => void) => void } } = {
    ...(remainingMs === undefined ? {} : { budget: { remainingMs } }),
    signal: { aborted: false, addEventListener: (_k, f) => void seen.aborts.push(f) },
  }
  /** The look that is due, as the clock would call it. */
  const look = () => {
    const t = looks.at(-1)
    if (t !== undefined && !t.cancelled) t.fn()
  }
  return { $, next, seen, looks, look, left: (ms: number) => void (next.budget = { remainingMs: ms }) }
}

const deferred = <T>() => {
  const d: { resolve: (v: T) => void; reject: (err: unknown) => void } = { resolve: () => undefined, reject: () => undefined }
  const promise = new Promise<T>((resolve, reject) => {
    d.resolve = resolve
    d.reject = reject
  })
  return { promise, ...d, resolve: (v: T) => d.resolve(v), reject: (err: unknown) => d.reject(err) }
}

const ticks = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await Promise.resolve()
}

describe('a hook’s work in its frame', () => {
  test('ends in time: the hook answers with what the work came to, and stops looking', async () => {
    const h = hook(10_000)
    const answer = inFrame(h.$, h.next, async () => 'done', () => 'settled', () => undefined, () => undefined)
    expect(await answer).toBe('done')
    // One look was asked, for when the margin could come soonest, and never made.
    expect(h.looks.map(t => t.ms)).toEqual([10_000 - FRAME_MARGIN_MS])
    expect(h.seen.cancelled).toBe(1)
    expect(lateWork.count).toBe(0)
  })

  test('with its budget nearly gone, the hook answers and the work goes on late, outside any frame until it ends', async () => {
    const h = hook(10_000)
    const work = deferred<string>()
    const told: number[] = []
    const seen: { frame?: Frame; after?: boolean } = {}
    const answer = inFrame(
      h.$,
      h.next,
      async frame => {
        seen.frame = frame
        const v = await work.promise
        seen.after = frame.late
        return v
      },
      () => 'settled',
      left => told.push(left),
      () => undefined,
    )
    // Plenty left (its time stopped while it waited on a call of Claude Code's): the look sets the next one.
    h.left(8_000)
    h.look()
    await ticks()
    expect(told).toEqual([])
    expect(h.looks.map(t => t.ms)).toEqual([10_000 - FRAME_MARGIN_MS, 8_000 - FRAME_MARGIN_MS])
    expect(h.looks.map(t => t.cancelled)).toEqual([true, false])
    h.left(FRAME_MARGIN_MS)
    h.look()
    expect(await answer).toBe('settled')
    expect(told).toEqual([FRAME_MARGIN_MS])
    expect(seen.frame?.late).toBe(true)
    expect(h.looks.every(t => t.cancelled)).toBe(true)
    // A start given no frame of its own waits for one while the work goes on late; one in a frame of its own does not.
    expect(lateWork.count).toBe(1)
    expect(outOfFrame()).toBe(true)
    expect(outOfFrame({ late: false })).toBe(false)
    work.resolve('done')
    await ticks()
    expect(seen.after).toBe(true)
    expect(lateWork.count).toBe(0)
    expect(outOfFrame()).toBe(false)
  })

  test('its signal aborted (the person interrupted): the hook answers at once and the work goes on', async () => {
    const h = hook(9_000)
    const work = deferred<string>()
    const answer = inFrame(h.$, h.next, async () => work.promise, () => 'settled', () => undefined, () => undefined)
    h.next.signal.aborted = true
    h.seen.aborts.forEach(f => f())
    expect(await answer).toBe('settled')
    work.resolve('done')
    await ticks()
    expect(lateWork.count).toBe(0)
  })

  test('work that fails after the hook answered is told, and no longer counts as late', async () => {
    const h = hook(10_000)
    const work = deferred<string>()
    const failures: unknown[] = []
    const answer = inFrame(h.$, h.next, async () => work.promise, () => 'settled', () => undefined, err => failures.push(err))
    h.left(1_000)
    h.look()
    expect(await answer).toBe('settled')
    work.reject(new Error('git broke'))
    await ticks()
    expect(failures.map(String)).toEqual(['Error: git broke'])
    expect(lateWork.count).toBe(0)
  })

  test('a hook with its budget all but gone as it starts: its work goes on late from the first', async () => {
    const h = hook(FRAME_MARGIN_MS - 1)
    const work = deferred<string>()
    const seen: { late?: boolean } = {}
    const answer = inFrame(h.$, h.next, async frame => {
      const v = await work.promise
      seen.late = frame.late
      return v
    }, () => 'settled', () => undefined, () => undefined)
    expect(await answer).toBe('settled')
    expect(h.looks).toHaveLength(0)
    work.resolve('done')
    await ticks()
    expect(seen.late).toBe(true)
    expect(lateWork.count).toBe(0)
  })

  test('work that fails in time fails the hook as it would have', async () => {
    const h = hook(10_000)
    const answer = inFrame(h.$, h.next, async () => Promise.reject(new Error('no board')), () => 'settled', () => undefined, () => undefined)
    await expect(answer).rejects.toThrow('no board')
    expect(h.seen.cancelled).toBe(1)
    expect(lateWork.count).toBe(0)
  })

  test('a hook nothing meters, or with no clock to look on, runs its work as it is', async () => {
    for (const h of [hook(), hook(Number.POSITIVE_INFINITY)]) {
      expect(await inFrame(h.$, h.next, async frame => (frame.late ? 'late' : 'done'), () => 'settled', () => undefined, () => undefined)).toBe('done')
      expect(h.looks).toHaveLength(0)
    }
    const noClock = { clock: { every: () => { throw new Error('no clock') } } }
    const work = deferred<string>()
    const answer = inFrame(noClock, { budget: { remainingMs: 10_000 } }, async () => work.promise, () => 'settled', () => undefined, () => undefined)
    work.resolve('done')
    expect(await answer).toBe('done')
    expect(lateWork.count).toBe(0)
  })
})

describe('the hook’s one call of next', () => {
  test('the hook’s answer and its late work share one call', async () => {
    const calls: string[] = []
    const pass = nextOnce(async (e: string) => {
      calls.push(e)
      return `${e}!`
    })
    expect(await Promise.all([pass('turn'), pass('again')])).toEqual(['turn!', 'turn!'])
    expect(calls).toEqual(['turn'])
  })

  test('once the signal aborted, the dispatch went on without the hook: next is not called again', async () => {
    const calls: string[] = []
    const next = Object.assign(async (e: string) => {
      calls.push(e)
      return `${e}!`
    }, { signal: { aborted: true } })
    expect(await nextOnce(next)('turn')).toBeUndefined()
    expect(calls).toEqual([])
  })
})

describe('starts a late drain did not reach', () => {
  const w = (lane: string, n: number) => ({ start: { lane }, n })

  test('wait first, in their order, behind none for a lane a newer start took', () => {
    const queue = [w('qa', 9)]
    // The one a newer start replaced is handed back: a question it carried is told so.
    expect(putBack(queue, [w('pm', 1), w('qa', 2), w('slot-2', 3)])).toEqual([w('qa', 2)])
    expect(queue).toEqual([w('pm', 1), w('slot-2', 3), w('qa', 9)])
  })
})
