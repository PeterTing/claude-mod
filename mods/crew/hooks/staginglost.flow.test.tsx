import { describe, expect } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { settle, stageOf, until, press, passing, quiet, opened, closed, READ_SPEC, readsOf, removedOf, crew, STAGING, lay, handed, staged, test } from './stagingworld'
import { ROOT, world, write } from './world'

/**
 * Each feature accepted on staging, continued from staging.flow (split so each
 * file ends well inside the kit's time for one): staging that loses a feature
 * crew put there, crew's own reads of it while it cannot read or the branch is
 * gone, and when crew stops putting it back.
 */

describe('each feature accepted on staging', () => {
  test('a staging branch the remote no longer has does not count toward giving up: the card says so, crew reads it again half an hour on and then an hour apart, and puts the feature up once it is back', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const line = w.git.remote.get('staging') ?? []
    w.git.remote.delete('staging')
    const reads = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: '遠端 origin 上沒有 staging 這條分支（被刪掉或改名了）：crew 不會自己在遠端開分支；staging 換了分支的話，到「設定」改',
      cmds: ['git -C /repo ls-remote --heads origin'],
    })
    expect(readsOf(w)).toHaveLength(reads + 1)
    // Kept for crew's next load: what the read found, and when.
    expect((w.store.get(`stagingRead:${ROOT}`) as Record<string, unknown> | undefined)?.['origin|staging']).toEqual({ at: expect.any(Number), fails: 1, missing: true })
    // Read again half an hour on, then an hour apart while it is still not there; never given up on.
    await passing(w, HEARTBEAT_MS * 5)
    expect(readsOf(w)).toHaveLength(reads + 1)
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(reads + 2)
    await passing(w, HEARTBEAT_MS * 10)
    expect(readsOf(w)).toHaveLength(reads + 2)
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(reads + 3)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'refused' }))
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
    expect(w.git.pushes).toEqual([])
    // Back: crew's next read puts the feature up.
    w.git.remote.set('staging', line)
    for (let i = 0; i < 14 && stageOf(w, 'PRD-001')?.state !== 'pushed'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a shared task the mainline has already (an earlier PRD’s, shipped) is not the feature’s to name', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w, {
      tasks: ['TASK-001', 'TASK-002', 'TASK-003'],
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base' },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'], after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
      ],
    })
    // The branch was cut from a mainline that holds 共用版面 already, merged and all; 方案頁 is the feature's own, on top.
    const line = w.git.branches.get('crew/prd-prd-001') ?? []
    const at = line.findIndex(c => c.subject.includes('TASK-001'))
    expect(at).toBeGreaterThan(0)
    expect(line.slice(0, at).some(c => c.subject.includes('TASK-002'))).toBe(true)
    w.git.branches.set('refs/remotes/origin/main', line.slice(at))
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.base).toBeUndefined()
    expect(stageOf(w, 'PRD-001')?.baseHad).toBeUndefined()
    // Staging lacks what the mainline has: that is said instead.
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ behind: true }))
  })

  test('staging rebuilt with the feature merged anew (its commit gone, its changes there): the card says staging has it, and crew pushes nothing again', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // Someone rebuilds staging from the mainline and merges the feature into it anew: crew's merge is gone, the feature's changes are there.
    w.git.remote.set('staging', [{ sha: 'feed'.padEnd(40, '9'), subject: 'staging rebuilt, the feature merged anew', tree: 'ab'.padEnd(40, '9'), has: [sha] }, ...base])
    for (let i = 0; i < 8 && staged(w)['PRD-001']?.state !== 'in'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'in', 30)
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'staging', remote: 'origin', branch: 'staging', url: STAGING, state: 'in', why: 'staging（origin/staging）上已經有 QA 看過的這個版本' })
    // Its deploy is no more crew's to watch: crew's merge is not what staging runs.
    expect(staged(w)['PRD-001']).toEqual({ sha, at: expect.any(Number), state: 'in', remote: 'origin', branch: 'staging' })
    // An hour of heartbeats on: crew reads staging on its turns, finds the feature there each time, and pushes nothing.
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS * 12)
    expect(readsOf(w)).toHaveLength(reads + 2)
    expect(w.git.pushes).toHaveLength(1)
    expect(stageOf(w, 'PRD-001')?.state).toBe('in')
  })

  test('crew reads staging of its own only every half hour while a page of crew’s is open, never asking for a password or a login, and not at all with the person’s own ssh; the person’s ［重試］ reads it at once', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const before = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // The read before the push: its tracking ref alone, no hooks, tags or submodules, ssh in batch mode that gives up on a host that
    // does not answer, nothing written to FETCH_HEAD; never a prompt on a terminal, nor a credential helper's window.
    expect(readsOf(w)).toHaveLength(before + 1)
    const first = readsOf(w)[before]
    expect(first?.argv).toEqual([
      'git',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'gc.auto=0',
      '-c',
      'maintenance.auto=false',
      '-c',
      'credential.interactive=false',
      '-c',
      'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15',
      '-C',
      '/repo',
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-recurse-submodules',
      '--no-write-fetch-head',
      '--refmap=',
      'origin',
      READ_SPEC,
    ])
    // Never a prompt on a terminal, a credential helper's window or an askpass program's; git's words in English (a branch the remote lacks is told by them).
    expect(first?.env).toEqual(expect.objectContaining({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', LC_ALL: 'C' }))
    // The push asks for no login either, and gives up on an ssh host that does not answer.
    expect(w.git.pushes[0]).toContain('credential.interactive=false')
    expect(w.git.pushes[0]).toContain('core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15')
    // Half an hour on, while the page is open: read again.
    await passing(w, HEARTBEAT_MS * 5)
    expect(readsOf(w)).toHaveLength(before + 1)
    await passing(w, HEARTBEAT_MS * 2)
    expect(readsOf(w)).toHaveLength(before + 2)
    // Every page of crew's closed: past the half hour, and no read.
    await closed(w)
    await quiet(w, HEARTBEAT_MS * 8)
    expect(readsOf(w)).toHaveLength(before + 2)
    // A page open again: the read that is due is made at once, not at the heartbeat's next turn.
    await opened(w)
    await until(w, () => readsOf(w).length === before + 3, 30)
    expect(readsOf(w)).toHaveLength(before + 3)
    // The person set their own ssh (it may ask them for a passphrase each time): past the half hour, crew reads staging of its own no more.
    w.git.config.set('core.sshCommand', 'ssh -i ~/.ssh/work')
    await passing(w, HEARTBEAT_MS * 7)
    expect(readsOf(w)).toHaveLength(before + 3)
    // The person's ［重試］ reads it at once, with their ssh; staging still has it, so nothing goes out.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => readsOf(w).length === before + 4, 30)
    expect(readsOf(w)).toHaveLength(before + 4)
    expect(readsOf(w).at(-1)?.argv.some(a => a.startsWith('core.sshCommand='))).toBe(false)
    await settle()
    expect(w.git.pushes).toHaveLength(1)
    expect(stageOf(w, 'PRD-001')?.state).toBe('pushed')
  })

  test('staging as fetched lacks a feature crew put there while crew cannot read staging: the card says crew confirms once it can, nothing is put back meanwhile, and once crew can read it again half an hour on, it puts the feature back', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // The person's own fetch shows staging rebuilt without it; crew's reads of staging fail from here (the network, a login).
    const fresh = { sha: 'feed'.padEnd(40, '7'), subject: 'staging rebuilt', tree: 'ac'.padEnd(40, '7') }
    w.git.remote.set('staging', [fresh, ...base])
    w.git.branches.set('refs/remotes/origin/staging', [fresh, ...base])
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    const reads = readsOf(w).length
    await passing(w, HEARTBEAT_MS)
    expect(readsOf(w)).toHaveLength(reads + 1)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'waiting', 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'waiting',
      why: '這台電腦上次抓到的 staging 上沒有這個版本（staging 可能被重建或改寫過）：crew 現在讀不到 origin/staging（網路或權限），讀得到之後先確認；確認了就把 QA 看過的版本重新推上 origin/staging',
    })
    await passing(w, HEARTBEAT_MS * 5)
    expect(readsOf(w)).toHaveLength(reads + 1)
    expect(w.git.pushes).toHaveLength(1)
    // Readable again: crew's next read, half an hour after the one that failed, finds staging as fetched, and crew puts the feature back on it.
    w.git.fetchFails = ''
    for (let i = 0; i < 4 && w.git.pushes.length < 2; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.why?.startsWith('staging 被重建') === true, 30)
    expect(readsOf(w)).toHaveLength(reads + 2)
    expect(w.git.pushes).toHaveLength(2)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(fresh.sha)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'staging 被重建或改寫過，這個版本一度不在上面：crew 把 QA 看過的版本重新併進 origin/staging 推上去了' }))
    expect(removedOf(w)).toBe(1)
  })

  test('staging as fetched lacks a feature it lost twice already: the card says crew confirms first, and crew’s read finding it there keeps it as it was', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/5' }])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    await settle()
    // Lost twice already; staging as fetched (the person's fetch of a moment it lacked it) lacks it a third time.
    const rec = staged(w)['PRD-001']
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { ...rec, removed: 2 } })
    w.git.branches.set('refs/remotes/origin/staging', [{ sha: 'feed'.padEnd(40, '5'), subject: 'staging as fetched', tree: 'ad'.padEnd(40, '5') }, ...base])
    // crew's read of staging is slow; meanwhile the card is drawn again (the deploy ended).
    w.slow.git = { has: READ_SPEC, ms: 120_000, held: 0 }
    await until(w, () => w.slow.git.held === 1, 330)
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/5' }])
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'waiting', 60)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'waiting',
      why: '這台電腦上次抓到的 staging 上沒有這個版本（staging 可能被重建或改寫過）：crew 正在確認；這是第 3 次，確認了 crew 就不再自己推回去',
    })
    // The read finds it there: nothing was lost, nothing goes out, and nothing more is counted.
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 150)
    expect(w.git.pushes).toHaveLength(1)
    expect(removedOf(w)).toBe(2)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'success', names: ['Deploy staging'] })
  })

  test('a clone whose fetch leaves the staging branch out: crew’s push moves its tracking ref all the same, so the card says the feature is up with no read of staging after the push, and nothing is pushed again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.narrow = true
    const reads = readsOf(w).length
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const merge = w.git.remote.get('staging')?.[0]?.sha ?? ''
    expect(w.git.branches.get('refs/remotes/origin/staging')?.[0]?.sha).toBe(merge)
    // The read before the push is crew's only one: no card took staging as fetched to have lost the feature.
    expect(readsOf(w)).toHaveLength(reads + 1)
    await passing(w, HEARTBEAT_MS * 2)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'QA 看過，crew 把它併進 origin/staging 推上去了', merge: merge.slice(0, 7) }))
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a feature crew put back that stays on staging an hour has the times staging lost it forgotten: lost again, crew puts it back as a first time', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const rebuild = (n: number) => w.git.remote.set('staging', [{ sha: 'feed'.padEnd(40, String(n)), subject: `staging rebuilt ${n}`, tree: 'ae'.padEnd(40, String(n)) }, ...base])
    rebuild(1)
    for (let i = 0; i < 8 && w.git.pushes.length < 2; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(2)
    expect(removedOf(w)).toBe(1)
    // An hour on, still there: forgotten, and the card says it as crew's push.
    for (let i = 0; i < 16 && removedOf(w) !== undefined; i++) await passing(w, HEARTBEAT_MS)
    expect(removedOf(w)).toBeUndefined()
    await until(w, () => stageOf(w, 'PRD-001')?.why === 'QA 看過，crew 把它併進 origin/staging 推上去了', 30)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushed', why: 'QA 看過，crew 把它併進 origin/staging 推上去了' }))
    // Lost again: put back as a first time.
    rebuild(2)
    for (let i = 0; i < 8 && w.git.pushes.length < 3; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(3)
    expect(removedOf(w)).toBe(1)
  })

  test('a try crew made while it could not read staging does not count: once it reads staging again, a push refused three times in a row is what stops it', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.fetchFails = "fatal: unable to access 'https://github.com/acme/shop.git/': Could not resolve host: github.com"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: '抓不到遠端 origin 上的 staging：連不上遠端（網路或權限）。crew 讀得到之後會再推上去',
      cmds: ['git -C /repo fetch origin staging'],
    })
    expect(w.git.pushes).toEqual([])
    // Readable again, and the remote refuses crew's pushes: three of them, then crew stops.
    w.git.fetchFails = ''
    w.git.pushFails = "fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403"
    for (let i = 0; i < 16 && stageOf(w, 'PRD-001')?.gaveUp === undefined; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(3)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'refused', gaveUp: 3 }))
  })
})
