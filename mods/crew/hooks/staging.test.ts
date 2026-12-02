import { describe, expect, test } from 'claude-code/testing'

import { branchProblem, carriedTasksIn, ciMentions, clashFiles, githubRepoOf, lastOf, mergeByHand, pushArgv, pushRaced, readArgv, runsState, shellWord, stagingUrlsIn, urlProblem, watchable } from './staging'

/**
 * How crew reads what it needs to put a feature on staging: the branch and
 * address the person may name, what the repo's CI and README say, the push it
 * makes, and how the CI on GitHub stands.
 */

describe('the staging branch the person may name', () => {
  test('a branch of letters, digits and . _ / - is one crew may push a feature to', () => {
    expect(branchProblem('staging')).toBeUndefined()
    expect(branchProblem('env/staging-2')).toBeUndefined()
    expect(branchProblem('stg')).toBeUndefined()
  })

  test('a name git would refuse or a shell would read apart is not', () => {
    for (const bad of ['', '-staging', 'stag ing', 'a..b', 'a//b', 'a/.b', 'staging/', 'staging.', 'staging.lock', 'st$aging', 'x'.repeat(101)]) expect(branchProblem(bad)).toMatch(/分支名稱只能用/)
  })

  test('a mainline or production branch, or the remote’s own default, is never staging: shipping is another step', () => {
    for (const main of ['main', 'master', 'trunk', 'HEAD', 'production', 'prod', 'Main', 'PRODUCTION', 'head']) expect(branchProblem(main)).toMatch(/主幹或正式環境/)
    expect(branchProblem('develop', 'develop')).toMatch(/develop 是主幹或正式環境的分支/)
    expect(branchProblem('develop', 'main')).toBeUndefined()
    expect(branchProblem('Develop', 'develop')).toMatch(/Develop 是主幹或正式環境的分支/)
  })

  test('crew’s own branches are not the person’s staging', () => {
    expect(branchProblem('crew/prd-prd-001')).toMatch(/crew\/ 開頭的是 crew 自己的分支/)
  })
})

describe('the staging address', () => {
  test('an http or https address of another machine', () => {
    expect(urlProblem('https://staging.shop.example')).toBeUndefined()
    expect(urlProblem('http://stg.shop.example:8080/app')).toBeUndefined()
  })

  test('no credentials, no scheme but http(s), nothing a page could run, and not too long', () => {
    for (const bad of ['https://user:pass@staging.shop.example', 'ftp://staging.shop.example', 'javascript:alert(1)', 'https://staging.shop.example/"><x', `https://staging.shop.example/${'a'.repeat(300)}`, 'staging.shop.example']) expect(urlProblem(bad)).toMatch(/http 或 https 的網址/)
  })

  test('this machine is local acceptance, not staging', () => {
    for (const local of ['http://localhost:3000', 'https://app.localhost', 'http://127.0.0.1:8080', 'http://0.0.0.0']) expect(urlProblem(local)).toMatch(/localhost/)
  })
})

describe('what the repo says of staging', () => {
  test('a GitHub Actions workflow that runs on a push to the branch', () => {
    const yml = ['name: deploy', 'on:', '  push:', '    branches: [staging]', 'jobs:', '  deploy:', '    runs-on: ubuntu-latest'].join('\n')
    expect(ciMentions(yml, 'staging')).toBe(true)
    expect(ciMentions(['on:', '  push:', '    branches:', '      - staging'].join('\n'), 'staging')).toBe(true)
    expect(ciMentions('    if: github.ref == \'refs/heads/staging\'', 'staging')).toBe(true)
  })

  test('GitLab’s and Bitbucket’s ways of naming it', () => {
    expect(ciMentions(['deploy:', '  only:', '    - stage'].join('\n'), 'stage')).toBe(true)
    expect(ciMentions('  rules:\n    - if: $CI_COMMIT_REF_NAME == "stg"', 'stg')).toBe(true)
    expect(ciMentions(['pipelines:', '  branches:', '    staging:', '      - step: deploy'].join('\n'), 'staging')).toBe(true)
  })

  test('a comment, another branch that only holds the name, or the word in prose is not CI running on it', () => {
    expect(ciMentions('# branches: [staging]', 'staging')).toBe(false)
    expect(ciMentions('    branches: [staging-old]', 'staging')).toBe(false)
    expect(ciMentions('    branches: [pre/staging]', 'staging')).toBe(false)
    expect(ciMentions('Deploy to staging by hand when ready.', 'staging')).toBe(false)
  })

  test('a list’s items at its key’s own indent, as YAML allows, are still beneath it; the next key at that indent ends it', () => {
    expect(ciMentions(['on:', '  push:', '    branches:', '    - staging'].join('\n'), 'staging')).toBe(true)
    expect(ciMentions(['on:', '  push:', '    branches-ignore:', '    - staging', '    branches:', '    - main'].join('\n'), 'staging')).toBe(false)
    expect(ciMentions(['on:', '  push:', '    branches:', '    - main', '    tags:', '    - staging'].join('\n'), 'staging')).toBe(false)
  })

  test('staging addresses by their hosts: origins only, at most five, never this machine', () => {
    const readme = 'See https://staging.shop.example/login and https://shop-stg.example.com, docs at https://docs.example.com; local http://staging.localhost:3000 and https://staging.shop.example/again'
    expect(stagingUrlsIn(readme)).toEqual(['https://staging.shop.example', 'https://shop-stg.example.com'])
    expect(stagingUrlsIn('https://user:secret@staging.shop.example')).toEqual([])
    const many = Array.from({ length: 8 }, (_, i) => `https://stage${i}.example.com`)
      .map(u => u.replace('stage', 'stage.'))
      .join(' ')
    expect(stagingUrlsIn(many)).toHaveLength(5)
    expect(stagingUrlsIn('https://backstage.example.com https://staged.example.com')).toEqual([])
  })

  test('a GitHub remote as gh names it, by ssh or https; another host is none', () => {
    expect(githubRepoOf('git@github.com:acme/shop.git')).toBe('acme/shop')
    expect(githubRepoOf('https://github.com/acme/shop.git')).toBe('acme/shop')
    expect(githubRepoOf('https://x-access-token@github.com/acme/shop')).toBe('acme/shop')
    expect(githubRepoOf('ssh://git@github.com:22/acme/shop.git')).toBe('acme/shop')
    expect(githubRepoOf('git@gitlab.com:acme/shop.git')).toBeUndefined()
    expect(githubRepoOf('https://github.com.evil.example/acme/shop')).toBeUndefined()
  })
})

describe('crew’s push to staging', () => {
  test('one commit onto the branch, with no hooks, tags or submodules, never asking for a password, an ssh host that does not answer given up on', () => {
    const argv = pushArgv('/repo', 'origin', 'abc1234', 'staging', false)
    expect(argv.slice(0, 1)).toEqual(['git'])
    expect(argv).toEqual(expect.arrayContaining(['core.hooksPath=/dev/null', 'push.recurseSubmodules=no', 'credential.interactive=false', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15', '--no-follow-tags', '--porcelain']))
    expect(argv.slice(-2)).toEqual(['origin', 'abc1234:refs/heads/staging'])
    // The person's own ssh is kept as they set it.
    expect(pushArgv('/repo', 'origin', 'abc1234', 'staging', true).some(a => a.startsWith('core.sshCommand='))).toBe(false)
    // Never forced: history on staging is not rewritten.
    expect(argv.some(a => a.startsWith('--force') || a.startsWith('+'))).toBe(false)
  })

  test('crew’s read of staging: its tracking ref alone, no hooks, tags or submodules, never a prompt or a login window, an ssh host that does not answer given up on, nothing written to FETCH_HEAD', () => {
    expect(readArgv('/repo', 'origin', 'staging', false)).toEqual([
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
      '+refs/heads/staging:refs/remotes/origin/staging',
    ])
    // The person's own ssh is kept as they set it.
    const own = readArgv('/repo', 'origin', 'env/staging', true)
    expect(own.some(a => a.startsWith('core.sshCommand='))).toBe(false)
    expect(own.at(-1)).toBe('+refs/heads/env/staging:refs/remotes/origin/env/staging')
    // A git before 2.29 knows no --no-write-fetch-head: the read there writes FETCH_HEAD, as the person's own fetch does; the rest is as it was.
    const head = readArgv('/repo', 'origin', 'staging', false, true)
    expect(head).not.toContain('--no-write-fetch-head')
    expect(head).toEqual(readArgv('/repo', 'origin', 'staging', false).filter(a => a !== '--no-write-fetch-head'))
  })

  test('a push turned down because staging moved on is told from one refused for another reason', () => {
    expect(pushRaced('To origin\n!\tabc:refs/heads/staging\t[rejected] (fetch first)\nDone')).toBe(true)
    expect(pushRaced('! [remote rejected] (non-fast-forward)')).toBe(true)
    expect(pushRaced('remote: Permission to acme/shop.git denied to someone.')).toBe(false)
    expect(pushRaced('! [remote rejected] staging (protected branch hook declined)')).toBe(false)
  })

  test('the files a clashing merge names, each once, after its tree', () => {
    expect(clashFiles(`${'e'.repeat(40)}\nsrc/a.ts\nsrc/b.ts\nsrc/a.ts\n\n`)).toEqual(['src/a.ts', 'src/b.ts'])
    expect(clashFiles(`${'e'.repeat(40)}\n${Array.from({ length: 30 }, (_, i) => `f${i}`).join('\n')}`)).toHaveLength(20)
  })

  test('the lines to merge it by hand, quoted where a shell would read the path apart', () => {
    expect(shellWord('/repo')).toBe('/repo')
    expect(shellWord("/my repo/it's")).toBe(`'/my repo/it'\\''s'`)
    const [first = '', second = ''] = mergeByHand('/my repo', 'origin', 'staging', 'crew/prd-prd-001')
    expect(first).toBe("git -C '/my repo' fetch origin staging && git -C '/my repo' worktree add --detach .crew/staging-merge origin/staging && git -C '/my repo'/.crew/staging-merge merge crew/prd-prd-001")
    expect(second).toMatch(/^解完衝突之後：.*push origin HEAD:refs\/heads\/staging && git -C '\/my repo' worktree remove \.crew\/staging-merge$/)
  })
})

describe('how the CI on what crew pushed stands', () => {
  const run = (status: string, conclusion: string, workflowName = 'Deploy staging', url = 'https://github.com/acme/shop/actions/runs/123') => ({ status, conclusion, workflowName, url })

  test('no run yet: waiting for a while after the push, then none', () => {
    expect(runsState('[]', 60_000)).toEqual({ state: 'waiting' })
    expect(runsState('[]', 6 * 60_000)).toEqual({ state: 'none' })
  })

  test('a run not finished is the deploy under way, with the link to the one not done', () => {
    expect(runsState(JSON.stringify([run('completed', 'success', 'Lint', 'https://github.com/acme/shop/actions/runs/1'), run('in_progress', '')]), 0)).toEqual({ state: 'running', names: ['Lint', 'Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/123' })
  })

  test('all finished well (or skipped) is deployed; one failing is a failed deploy, with its run', () => {
    expect(runsState(JSON.stringify([run('completed', 'success'), run('completed', 'skipped', 'Docs')]), 0)).toEqual({ state: 'success', names: ['Deploy staging', 'Docs'] })
    expect(runsState(JSON.stringify([run('completed', 'success', 'Lint'), run('completed', 'failure')]), 0)).toEqual({ state: 'failure', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/123' })
  })

  test('a link that is not a GitHub run is not kept, and what gh prints that is not a list reads as nothing yet', () => {
    expect(runsState(JSON.stringify([run('completed', 'failure', 'Deploy', 'https://evil.example/actions/runs/1')]), 0)).toEqual({ state: 'failure', names: ['Deploy'] })
    expect(runsState('not json', 0)).toEqual({ state: 'waiting' })
    expect(runsState('{"a":1}', 10 * 60_000)).toEqual({ state: 'none' })
  })
})

describe('which deploys crew still looks at', () => {
  const MIN = 60_000
  const rec = (deploy?: { state: 'waiting' | 'running' | 'success' | 'failure' | 'none' | 'unknown' }, at = 0) => ({ sha: 'a'.repeat(40), at, state: 'pushed' as const, remote: 'origin', branch: 'staging', merge: 'b'.repeat(40), ...(deploy === undefined ? {} : { deploy: { ...deploy, checked: at, since: at } }) })

  test('one that ended, or a push not made, is not looked at', () => {
    expect(watchable(rec({ state: 'success' }), MIN)).toBe(false)
    expect(watchable(rec({ state: 'failure' }), MIN)).toBe(false)
    expect(watchable({ ...rec({ state: 'waiting' }), state: 'refused' as never }, MIN)).toBe(false)
    expect(watchable({ ...rec({ state: 'waiting' }), merge: undefined }, MIN)).toBe(false)
  })

  test('within forty minutes of the push, any other is; past that, only one still under way, once more', () => {
    for (const state of ['waiting', 'running', 'none', 'unknown'] as const) expect(watchable(rec({ state }), 39 * MIN)).toBe(true)
    expect(watchable(rec(), 39 * MIN)).toBe(true)
    expect(watchable(rec({ state: 'running' }), 41 * MIN)).toBe(true)
    expect(watchable(rec({ state: 'waiting' }), 41 * MIN)).toBe(true)
    expect(watchable(rec({ state: 'none' }), 41 * MIN)).toBe(false)
    expect(watchable(rec({ state: 'unknown' }), 41 * MIN)).toBe(false)
  })
})

describe('the shared tasks a branch carried over', () => {
  test('a commit crew carried from the shared tasks’ branch names the task it merged; nothing else does', () => {
    const log = ['a1b2c3d\tcrew: 搬來 0123abc（crew: 合回 TASK-7）', 'b2c3d4e\tcrew: 合回 TASK-8', 'c3d4e5f\tcrew: 搬來 0123abc（crew: 合回 TASK-7）', 'd4e5f6a\tcrew: 搬來 nothex（crew: 合回 TASK-9）'].join('\n')
    expect(carriedTasksIn(log)).toEqual(['TASK-7'])
  })

  test('a commit crew carried from a full-stack’s branch names the tasks its own subject named, one or several', () => {
    const log = ['a1b2c3d\tcrew: 搬來 abc1234（TASK-003: 加登入）', 'b2c3d4e\tcrew: 搬來 abc1235（TASK-004、TASK-005: 一起做）', 'c3d4e5f\tcrew: 搬來 abc1236（修好錯字）', 'd4e5f6a\tcrew: 搬來 abc1237（[TASK-006] 加測試）'].join('\n')
    expect(carriedTasksIn(log)).toEqual(['TASK-003', 'TASK-004', 'TASK-005', 'TASK-006'])
  })
})

describe('crew’s last read of staging', () => {
  test('the newer of this load’s and the one the store kept; one dated more than five minutes past now (the clock set back) counts as none', () => {
    const now = 1_000_000
    const far = now + 5 * 60_000 + 1
    expect(lastOf(undefined, undefined, now)).toBeUndefined()
    expect(lastOf({ at: 10, fails: 0 }, undefined, now)).toEqual({ at: 10, fails: 0 })
    expect(lastOf(undefined, { at: 10, fails: 1 }, now)).toEqual({ at: 10, fails: 1 })
    // Another session's newer read, or this load's.
    expect(lastOf({ at: 10, fails: 0 }, { at: 20, fails: 2 }, now)).toEqual({ at: 20, fails: 2 })
    expect(lastOf({ at: 30, fails: 1 }, { at: 20, fails: 0 }, now)).toEqual({ at: 30, fails: 1 })
    expect(lastOf({ at: 20, fails: 0 }, { at: 20, fails: 3 }, now)).toEqual({ at: 20, fails: 0 })
    // A little past now (the clock set back a little, as on waking from sleep): it counts all the same.
    expect(lastOf({ at: now, fails: 0 }, undefined, now)).toEqual({ at: now, fails: 0 })
    expect(lastOf({ at: now + 1, fails: 0 }, undefined, now)).toEqual({ at: now + 1, fails: 0 })
    expect(lastOf(undefined, { at: now + 5 * 60_000, fails: 2 }, now)).toEqual({ at: now + 5 * 60_000, fails: 2 })
    expect(lastOf({ at: 10, fails: 0 }, { at: now + 60_000, fails: 1 }, now)).toEqual({ at: now + 60_000, fails: 1 })
    // Further past now: none, and the other one is the last.
    expect(lastOf({ at: far, fails: 0 }, undefined, now)).toBeUndefined()
    expect(lastOf(undefined, { at: far, fails: 3 }, now)).toBeUndefined()
    expect(lastOf({ at: 10, fails: 0 }, { at: far, fails: 3 }, now)).toEqual({ at: 10, fails: 0 })
    expect(lastOf({ at: far, fails: 0 }, { at: 20, fails: 1 }, now)).toEqual({ at: 20, fails: 1 })
  })
})
