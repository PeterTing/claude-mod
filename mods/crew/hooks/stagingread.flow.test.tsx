import { describe, expect } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { settle, stageOf, until, press, passing, opened, closed, inBackground, readsOf, removedOf, crew, STAGING, lay, handed, kept, staged, test } from './stagingworld'
import { ROOT, world, write } from './world'

/**
 * Each feature accepted on staging, continued from staginglost.flow (split so
 * each file ends well inside the kit's time for one): a push or a putting back
 * a reload cut short, crew paused, a page in the background, the person's own
 * ssh, crew's last read kept in the store, and an old git.
 */

describe('each feature accepted on staging', () => {
  test('a push a reload cut short after it went out: crew’s own merge on staging says the feature went up as crew’s push, its deploy watched', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/3' }])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'success', 60)
    const merge = w.git.remote.get('staging')?.[0]?.sha ?? ''
    expect(w.git.refs.get('refs/crew/staging/PRD-001')).toBe(merge)
    // As if the push went out and the session reloaded before it wrote so, eleven minutes ago: its record still says pushing.
    const at = w.clock.now() - 11 * 60_000
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha, at, state: 'pushing', remote: 'origin', branch: 'staging' } })
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/4' }])
    const looks = w.gh.calls.length
    await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    expect(w.git.pushes).toHaveLength(1)
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'pushed', merge, at }))
    expect(stageOf(w, 'PRD-001')).toEqual(
      expect.objectContaining({
        env: 'staging',
        state: 'pushed',
        merge: merge.slice(0, 7),
        why: 'QA 看過，crew 把它併進 origin/staging 推上去了',
        deploy: { state: 'running', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/4' },
      }),
    )
    expect(w.gh.calls.slice(looks).some(c => c.argv.includes(merge))).toBe(true)
  })

  test('a feature staging had already when crew came to it, lost from staging since: crew puts it back by itself', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    // Someone merged the feature into staging before crew came to it.
    w.git.remote.set('staging', [...(w.git.branches.get('crew/prd-prd-001') ?? [])])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'in')
    expect(w.git.pushes).toEqual([])
    const fresh = { sha: 'feed'.padEnd(40, '8'), subject: 'staging rebuilt', tree: 'af'.padEnd(40, '8') }
    w.git.remote.set('staging', [fresh, ...base])
    for (let i = 0; i < 8 && w.git.pushes.length < 1; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(1)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(fresh.sha)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'staging 被重建或改寫過，這個版本一度不在上面：crew 把 QA 看過的版本重新併進 origin/staging 推上去了' }))
    expect(removedOf(w)).toBe(1)
  })

  test('staging that lacked the mainline and has it now: crew’s next read says so no more on the card', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const head = w.git.branches.get('HEAD') ?? []
    const main = { sha: 'beef'.padEnd(40, '2'), subject: 'main moved on' }
    w.git.branches.set('refs/remotes/origin/main', [main, ...head])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.behind).toBe(true)
    // Someone merges the mainline into staging.
    const up = w.git.remote.get('staging') ?? []
    w.git.remote.set('staging', [{ sha: 'cafe'.padEnd(40, '2'), subject: 'merge main into staging', parents: [up[0]?.sha ?? '', main.sha] }, main, ...up])
    for (let i = 0; i < 8 && stageOf(w, 'PRD-001')?.behind === true; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')?.behind).toBeUndefined()
    expect(stageOf(w, 'PRD-001')?.state).toBe('pushed')
    expect(w.git.pushes).toHaveLength(1)
  })

  test('staging as fetched lacks a feature crew put there while crew is paused: the card says crew confirms once it goes on, and nothing is read or pushed meanwhile', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    // The person holds the flow later: each of crew's writes of its record from then keeps it held.
    const hold = { on: false, writes: 0 }
    on('state.set', (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string; value: Record<string, unknown> }
      if (!hold.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
      hold.writes += 1
      return next({ ...x, value: { ...x.value, paused: 'person' } } as never)
    })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/6' }])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    hold.on = true
    await passing(w, HEARTBEAT_MS)
    expect(hold.writes).toBeGreaterThan(0)
    // Staging as fetched lacks it; the card is drawn again (the deploy ended).
    const fresh = { sha: 'feed'.padEnd(40, '6'), subject: 'staging rebuilt', tree: 'b0'.padEnd(40, '6') }
    w.git.remote.set('staging', [fresh, ...base])
    w.git.branches.set('refs/remotes/origin/staging', [fresh, ...base])
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/6' }])
    await until(w, () => stageOf(w, 'PRD-001')?.paused === true, 60)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'waiting',
      paused: true,
      why: '這台電腦上次抓到的 staging 上沒有這個版本（staging 可能被重建或改寫過）：crew 暫停中，按［接續］之後先確認；確認了就把 QA 看過的版本重新推上 origin/staging',
    })
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('staging’s branch deleted on the remote after crew put a feature there: crew’s next read says so on the card, nothing is pushed, and once the branch is back the card says the feature is up again', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const line = w.git.remote.get('staging') ?? []
    w.git.remote.delete('staging')
    for (let i = 0; i < 10 && stageOf(w, 'PRD-001')?.env !== 'local'; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      why: '遠端 origin 上已經沒有 staging 這條分支了（被刪掉或改名）：在這台電腦開 app 驗收；staging 換了分支的話，到「設定」改',
    })
    await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')?.env).toBe('local')
    expect(w.git.pushes).toHaveLength(1)
    // The branch is back, with what crew put there: crew's next read says the feature is up again.
    w.git.remote.set('staging', line)
    for (let i = 0; i < 10 && stageOf(w, 'PRD-001')?.env !== 'staging'; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'QA 看過，crew 把它併進 origin/staging 推上去了' }))
    expect(w.git.pushes).toHaveLength(1)
  })

  test('crew reads staging of its own only while a page of crew’s is shown: a tab in the background, or one opened in the background, makes no read; shown again, the read that is due is made at once', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const reads = readsOf(w).length
    // The page's tab goes to the background: past the half hour, and no read (an ssh agent may ask the person at each).
    await inBackground(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads)
    // Shown again: the read that is due is made at once, not at the heartbeat's next turn.
    w.web.say({ t: 'vis', client: 'c-local-0001', visible: true })
    await until(w, () => readsOf(w).length === reads + 1, 30)
    expect(readsOf(w)).toHaveLength(reads + 1)
    // Every page closed, then one opened in the background (its server says so as it comes): past the half hour, and no read.
    await closed(w)
    w.web.say({ t: 'hello', client: 'c-local-0001', tab: 'decide', via: 'local', visible: false })
    await settle()
    await inBackground(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads + 1)
    // A page shown on the tailnet meanwhile: crew reads at once.
    w.web.say({ t: 'hello', client: 'c-phone-0001', tab: 'decide', via: 'tailnet' })
    await until(w, () => readsOf(w).length === reads + 2, 30)
    expect(readsOf(w)).toHaveLength(reads + 2)
  })

  test('the person’s own ssh set in the environment (GIT_SSH_COMMAND or GIT_SSH) is kept: crew’s reads and pushes carry no ssh of crew’s, and crew makes no read of its own until it is gone', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    w.git.env.set('GIT_SSH_COMMAND', 'ssh -i ~/.ssh/work')
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // The read before the push, and the push: the person's ssh as they set it, none of crew's.
    expect(readsOf(w).at(-1)?.argv.some(a => a.startsWith('core.sshCommand='))).toBe(false)
    expect(w.git.pushes[0]?.some(a => a.startsWith('core.sshCommand='))).toBe(false)
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(reads)
    // GIT_SSH in its place: no read of crew's own either.
    w.git.env.delete('GIT_SSH_COMMAND')
    w.git.env.set('GIT_SSH', '/usr/local/bin/work-ssh')
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(reads)
    // Neither set any more: crew reads at the heartbeat's next turn, with its own ssh.
    w.git.env.delete('GIT_SSH')
    await passing(w, HEARTBEAT_MS)
    expect(readsOf(w)).toHaveLength(reads + 1)
    expect(readsOf(w).at(-1)?.argv).toContain('core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15')
  })

  test('a version staging lost that clashes as crew puts it back counts no loss: the card says staging may hold the feature changed, crew’s own try again and the person’s ［重試］ say so too, and once it no longer clashes it goes back up', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    const one = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // staging rebuilt without crew's merge, the feature's lines changed there (rebased, or other changes on the same lines): putting it back clashes.
    const rebuilt = 'feed'.padEnd(40, '9')
    w.git.remote.set('staging', [{ sha: rebuilt, subject: 'staging rebuilt', tree: 'af'.padEnd(40, '9') }, ...base])
    w.git.conflicts.set(one, ['src/plan.ts'])
    for (let i = 0; i < 8 && stageOf(w, 'PRD-001')?.state !== 'conflict'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'conflict', 30)
    const why =
      'staging 上已經沒有這個版本，crew 放回去時和 staging 上的改動衝突（src/plan.ts）。staging 上可能是這個功能 rebase 過或改過的版本，也可能是別的改動碰到同幾行：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收'
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'conflict', why, files: ['src/plan.ts'] }))
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true, tries: 1 }))
    expect(removedOf(w)).toBeUndefined()
    expect(w.git.pushes).toHaveLength(1)
    // crew's own try again ten minutes on clashes as well: said the same way, still no loss counted.
    for (let i = 0; i < 4 && (staged(w)['PRD-001'] as { tries?: number }).tries !== 2; i++) await passing(w, HEARTBEAT_MS)
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true, tries: 2 }))
    expect(stageOf(w, 'PRD-001')?.why).toBe(why)
    expect(removedOf(w)).toBeUndefined()
    // The person's ［重試］ clashes too: said the same way, its tries counted anew.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => (staged(w)['PRD-001'] as { tries?: number }).tries === 1, 30)
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true, tries: 1 }))
    expect(stageOf(w, 'PRD-001')?.why).toBe(why)
    expect(removedOf(w)).toBeUndefined()
    expect(w.git.pushes).toHaveLength(1)
    // No longer clashing: crew's next try puts it back up, onto staging as rebuilt.
    w.git.conflicts.delete(one)
    for (let i = 0; i < 4 && stageOf(w, 'PRD-001')?.state !== 'pushed'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(2)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(rebuilt)
    expect(staged(w)['PRD-001']).not.toHaveProperty('lost')
    expect(removedOf(w)).toBeUndefined()
  })

  test('crew’s last read of staging is kept in the store: reads an earlier load could not make still space out crew’s own, and each read is kept as it is made', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    // An earlier load of crew could not read staging twice in a row, the last time just now.
    w.store.set(`stagingRead:${ROOT}`, { 'origin|staging': { at: w.clock.now(), fails: 2 } })
    await handed($, w)
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    const read = () => (w.store.get(`stagingRead:${ROOT}`) as Record<string, unknown> | undefined)?.['origin|staging']
    expect(read()).toEqual({ at: expect.any(Number), fails: 3 })
    // The third in a row: crew's next read waits an hour, not half an hour.
    const reads = readsOf(w).length
    w.git.fetchFails = ''
    await passing(w, HEARTBEAT_MS * 11)
    expect(readsOf(w)).toHaveLength(reads)
    for (let i = 0; i < 3 && readsOf(w).length === reads; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(readsOf(w)).toHaveLength(reads + 1)
    expect(read()).toEqual({ at: expect.any(Number), fails: 0 })
  })

  test('crew’s own read of staging waits on the newer of its last and the one kept in the store: another session’s read half way through puts crew’s next one off', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const reads = readsOf(w).length
    // Twenty minutes on, a second session on this repo reads staging, and keeps that in the store.
    await passing(w, HEARTBEAT_MS * 4)
    expect(readsOf(w)).toHaveLength(reads)
    const theirs = w.clock.now()
    w.store.set(`stagingRead:${ROOT}`, { 'origin|staging': { at: theirs, fails: 0 } })
    // Past crew's own half hour, short of theirs: crew reads not.
    await passing(w, HEARTBEAT_MS * 4)
    expect(readsOf(w)).toHaveLength(reads)
    // Past theirs: crew reads, and keeps its own.
    for (let i = 0; i < 4 && readsOf(w).length === reads; i++) await passing(w, HEARTBEAT_MS)
    expect(readsOf(w)).toHaveLength(reads + 1)
    const read = (w.store.get(`stagingRead:${ROOT}`) as Record<string, { at: number; fails: number }> | undefined)?.['origin|staging']
    expect(read?.fails).toBe(0)
    expect(read?.at).toBeGreaterThanOrEqual(theirs + 30 * 60_000)
  })

  test('a putting back a reload cut short, which clashes as crew tries it again, is said as a putting back: staging may hold the feature changed', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    const one = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // staging rebuilt without crew's merge, the feature's lines changed there; crew began putting it back, and a reload cut that short eleven minutes ago.
    w.git.remote.set('staging', [{ sha: 'feed'.padEnd(40, '8'), subject: 'staging rebuilt', tree: 'ae'.padEnd(40, '8') }, ...base])
    w.git.conflicts.set(one, ['src/plan.ts'])
    const at = w.clock.now() - 11 * 60_000
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha: one, at, state: 'pushing', remote: 'origin', branch: 'staging', removed: 1, lost: true } })
    for (let i = 0; i < 4 && stageOf(w, 'PRD-001')?.state !== 'conflict'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'conflict', 30)
    expect(stageOf(w, 'PRD-001')).toEqual(
      expect.objectContaining({
        env: 'local',
        state: 'conflict',
        why: 'staging 上已經沒有這個版本，crew 放回去時和 staging 上的改動衝突（src/plan.ts）。staging 上可能是這個功能 rebase 過或改過的版本，也可能是別的改動碰到同幾行：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收',
      }),
    )
    expect(staged(w)['PRD-001']).toEqual(expect.objectContaining({ state: 'conflict', lost: true }))
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a git before 2.29, which knows no --no-write-fetch-head: crew reads staging all the same, as the person’s own fetch does, and asks git with it no more', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    w.git.old = true
    await handed($, w)
    const reads = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // Turned down with the flag once, then read without it; the feature goes up.
    const flags = () => readsOf(w).slice(reads).map(f => f.argv.includes('--no-write-fetch-head'))
    expect(flags()).toEqual([true, false])
    expect(w.git.pushes).toHaveLength(1)
    // Half an hour on: read without it, at the first try.
    await passing(w, HEARTBEAT_MS * 7)
    expect(flags()).toEqual([true, false, false])
  })
})
