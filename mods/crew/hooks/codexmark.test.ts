import { describe, expect, test } from 'claude-code/testing'

import { afterLook, asideNews, forgetLooks, ownRun, RECHECK_EVERY_MS, removing, toLook } from './codexmark'
import { forgetSyslog, setSyslogSink } from './syslog'

/** crew's look at its worktrees for Codex's marking, against a store and a work dir of the test's own. */

const ROOT = '/repo'
const WORK = `${ROOT}/.crew/work`
const NOW = 1_000_000

/** What a look reads and writes: crew's store, the clock, and the names under crew's work dir (none: no work dir; a string: the listing fails). */
const fake = (names: string[] | 'none' | string = []) => {
  forgetLooks()
  forgetSyslog()
  const store = new Map<string, unknown>()
  const clock = { now: NOW }
  const at = { names, storeFails: '', wake: () => {} }
  const $ = {
    store: {
      get: async (k: string) => {
        if (at.storeFails !== '' && k.startsWith(at.storeFails)) throw new Error(`EIO: i/o error, store '${k}'`)
        return store.get(k)
      },
      set: async (k: string, v: unknown) => void store.set(k, v),
    },
    clock: {
      now: async () => clock.now,
      // A wait ends when the test says the time is up.
      sleep: () =>
        new Promise<void>(r => {
          at.wake = r
        }),
    },
    fs: {
      exists: async () => at.names !== 'none',
      list: async () => {
        if (typeof at.names === 'string') throw new Error(at.names)
        return at.names.map(name => ({ name }))
      },
    },
  }
  return { $, store, clock, at }
}

describe('crew’s look at its worktrees for Codex’s marking', () => {
  test('a look at the folders to look at again never moves back the time a Codex run of crew’s moved on meanwhile', async () => {
    const { $, store } = fake(['again-a'])
    store.set(`codexSeen:${ROOT}`, { at: 10 })
    store.set(`codexRecheck:${ROOT}`, { dirs: [`${WORK}/again-a`] })
    const look = await toLook($, ROOT, 10, WORK)
    expect(look).toEqual({ names: ['again-a'], all: false, at: 10, due: [`${WORK}/again-a`], since: NOW })
    // A Codex run of this crew ends while crew looks: it moves the time on (codexSeen).
    store.set(`codexSeen:${ROOT}`, { at: 20 })
    await afterLook($, ROOT, look!, WORK, [], [])
    expect(store.get(`codexSeen:${ROOT}`)).toEqual({ at: 20 })
    expect(store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [] })
  })

  test('a look at all of them keeps a newer time a Codex run of crew’s wrote meanwhile', async () => {
    const { $, store } = fake(['all-a'])
    const look = await toLook($, ROOT, 10, WORK)
    expect(look?.all).toBe(true)
    store.set(`codexSeen:${ROOT}`, { at: 20 })
    await afterLook($, ROOT, look!, WORK, [], [])
    expect(store.get(`codexSeen:${ROOT}`)).toEqual({ at: 20 })
    // With none meanwhile, the time it looked by.
    const again = fake(['all-b'])
    const look2 = await toLook(again.$, ROOT, 10, WORK)
    await afterLook(again.$, ROOT, look2!, WORK, [], [])
    expect(again.store.get(`codexSeen:${ROOT}`)).toEqual({ at: 10 })
  })

  test('waits for a Codex run of crew’s own to note its time, rather than take it for an earlier crew’s', async () => {
    const { $, store } = fake(['own-a'])
    store.set(`codexSeen:${ROOT}`, { at: 10 })
    let release = () => {}
    const gate = new Promise<void>(r => {
      release = r
    })
    // The run wrote the schema file (its time 20) and has not noted it yet.
    const run = ownRun(async () => {
      await gate
      store.set(`codexSeen:${ROOT}`, { at: 20 })
    })
    const look = toLook($, ROOT, 20, WORK)
    release()
    await run
    expect(await look).toBeUndefined()
  })

  test('a Codex run of crew’s own that fails to note its time holds no look, and one that never ends holds it only so long', async () => {
    const { $, store, at } = fake(['fail-a'])
    store.set(`codexSeen:${ROOT}`, { at: 20 })
    await expect(ownRun(async () => Promise.reject(new Error('ENOSPC')))).rejects.toThrow(/ENOSPC/)
    expect(await toLook($, ROOT, 20, WORK)).toBeUndefined()
    // One that never ends: the look fails once the wait is up, rather than hold crew's git everywhere.
    void ownRun(() => new Promise(() => {}))
    const look = toLook($, ROOT, 20, WORK)
    await Promise.resolve()
    at.wake()
    await expect(look).rejects.toThrow(/did not note its time/)
  })

  test('a Codex run of crew’s own that never notes its time is waited for once in a load: later looks fail at once, the brain hears it, and looks go on once it ends', async () => {
    const { $, store, at } = fake(['stuck-a'])
    store.set(`codexSeen:${ROOT}`, { at: 20 })
    const said: string[] = []
    setSyslogSink(t => void said.push(t))
    let end = () => {}
    void ownRun(
      () =>
        new Promise<void>(r => {
          end = r
        }),
    )
    const first = toLook($, ROOT, 20, WORK)
    await Promise.resolve()
    at.wake()
    await expect(first).rejects.toThrow(/did not note its time/)
    expect(said.some(t => t.includes('Codex') && t.includes('重新載入'))).toBe(true)
    // Later looks in this load do not wait the whole time again.
    let slept = 0
    $.clock.sleep = () => {
      slept += 1
      return new Promise<void>(() => {})
    }
    await expect(toLook($, ROOT, 20, WORK)).rejects.toThrow(/did not note its time/)
    await expect(toLook($, ROOT, 20, WORK)).rejects.toThrow(/did not note its time/)
    expect(slept).toBe(0)
    // Once it ends, a look goes on.
    end()
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
    expect(await toLook($, ROOT, 20, WORK)).toBeUndefined()
  })

  test('looks again at a folder at most every few minutes within a load, counted from a look that went through', async () => {
    const { $, store, clock } = fake(['slow-a'])
    store.set(`codexSeen:${ROOT}`, { at: 10 })
    store.set(`codexRecheck:${ROOT}`, { dirs: [`${WORK}/slow-a`] })
    const look = await toLook($, ROOT, 10, WORK)
    expect(look?.names).toEqual(['slow-a'])
    await afterLook($, ROOT, look!, WORK, [], [`${WORK}/slow-a`])
    expect(await toLook($, ROOT, 10, WORK)).toBeUndefined()
    clock.now += RECHECK_EVERY_MS - 1
    expect(await toLook($, ROOT, 10, WORK)).toBeUndefined()
    clock.now += 1
    expect((await toLook($, ROOT, 10, WORK))?.names).toEqual(['slow-a'])
  })

  test('a folder crew could not mark stays to look at again; one gone from the work dir leaves the list', async () => {
    const { $, store } = fake(['keep-a'])
    store.set(`codexSeen:${ROOT}`, { at: 10 })
    store.set(`codexRecheck:${ROOT}`, { dirs: [`${WORK}/keep-a`, `${WORK}/keep-gone`] })
    const look = await toLook($, ROOT, 10, WORK)
    expect(look?.names).toEqual(['keep-a'])
    await afterLook($, ROOT, look!, WORK, [], [`${WORK}/keep-a`])
    expect(store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [`${WORK}/keep-a`] })
  })

  test('when crew cannot list its work dir the look fails, records nothing and is tried again at once; with no work dir, nothing to look at', async () => {
    const { $, store, at } = fake('EACCES: permission denied')
    store.set(`codexSeen:${ROOT}`, { at: 10 })
    store.set(`codexRecheck:${ROOT}`, { dirs: [`${WORK}/list-a`] })
    await expect(toLook($, ROOT, 10, WORK)).rejects.toThrow(/EACCES/)
    expect(store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [`${WORK}/list-a`] })
    at.names = ['list-a']
    expect((await toLook($, ROOT, 10, WORK))?.names).toEqual(['list-a'])
    expect(await toLook(fake('none').$, ROOT, 10, WORK)).toEqual({ names: [], all: true, at: 10, due: [], since: NOW })
  })

  test('a record crew cannot read fails the look instead of being taken for none', async () => {
    const seen = fake(['read-a'])
    seen.at.storeFails = 'codexSeen:'
    await expect(toLook(seen.$, ROOT, 10, WORK)).rejects.toThrow(/EIO/)
    const again = fake(['read-b'])
    again.store.set(`codexSeen:${ROOT}`, { at: 10 })
    again.at.storeFails = 'codexRecheck:'
    await expect(toLook(again.$, ROOT, 10, WORK)).rejects.toThrow(/EIO/)
    // At the end of a look: nothing written over what crew could not read.
    const end = fake(['read-c'])
    end.store.set(`codexSeen:${ROOT}`, { at: 10 })
    end.store.set(`codexRecheck:${ROOT}`, { dirs: [`${WORK}/read-c`, `${WORK}/read-d`] })
    const look = await toLook(end.$, ROOT, 10, WORK)
    end.at.storeFails = 'codexRecheck:'
    await expect(afterLook(end.$, ROOT, look!, WORK, [], [])).rejects.toThrow(/EIO/)
    expect(end.store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [`${WORK}/read-c`, `${WORK}/read-d`] })
    // What comes after one that failed goes on: a worktree crew removes leaves the list.
    end.at.storeFails = ''
    await removing(end.$, ROOT, ['worktree', 'remove', '--force', `${WORK}/read-d`])
    expect(end.store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [`${WORK}/read-c`] })
  })

  test('a worktree crew removes leaves the list and what the brain was told, so one made again there is not taken for it', async () => {
    const { $, store } = fake()
    store.set(`codexRecheck:${ROOT}`, { dirs: [`${WORK}/rm-a`, `${WORK}/rm-b`] })
    store.set(`codexAside:${ROOT}`, { told: [`moved:${WORK}/rm-a`, `gone:${WORK}/rm-c`] })
    await removing($, ROOT, ['worktree', 'remove', '--force', `${WORK}/rm-a`])
    expect(store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [`${WORK}/rm-b`] })
    expect(store.get(`codexAside:${ROOT}`)).toEqual({ told: [`gone:${WORK}/rm-c`] })
    await removing($, ROOT, ['worktree', 'add', `${WORK}/rm-b`])
    await removing($, ROOT, ['status'])
    expect(store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [`${WORK}/rm-b`] })
  })

  test('a look that began before crew removed a worktree does not put it back', async () => {
    const { $, store } = fake(['mid-a', 'mid-b'])
    store.set(`codexSeen:${ROOT}`, { at: 10 })
    store.set(`codexRecheck:${ROOT}`, { dirs: [`${WORK}/mid-a`, `${WORK}/mid-b`] })
    const look = await toLook($, ROOT, 10, WORK)
    await removing($, ROOT, ['worktree', 'remove', '--force', `${WORK}/mid-a`])
    // The look had found mid-a moved and could not mark mid-b.
    await afterLook($, ROOT, look!, WORK, [{ dir: `${WORK}/mid-a`, of: { kind: 'moved', gitDir: `${ROOT}/.git/worktrees/mid-a` } }], [`${WORK}/mid-b`])
    expect(store.get(`codexRecheck:${ROOT}`)).toEqual({ dirs: [`${WORK}/mid-b`] })
    expect(store.get(`codexAside:${ROOT}`)).toBeUndefined()
  })

  test('a look at all of them records what it was told as it is now: a folder gone since is forgotten', async () => {
    const { $, store } = fake()
    store.set(`codexAside:${ROOT}`, { told: [`gone:${WORK}/told-old`] })
    const news = await asideNews($, ROOT, [{ dir: `${WORK}/told-new`, of: { kind: 'gone', said: '/x' } }])
    expect(news.map(a => a.dir)).toEqual([`${WORK}/told-new`])
    expect(store.get(`codexAside:${ROOT}`)).toEqual({ told: [`gone:${WORK}/told-new`] })
  })
})
