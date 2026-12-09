import { describe, expect } from 'claude-code/testing'

import { HEARTBEAT_MS } from './live'
import { STOPPED_WATCHING } from './staging'
import { settle, cardOf, stageOf, until, press, passing, quiet, removedOf, crew, typed, STAGING, INIT, RACED, lay, handed, kept, staged, memoryHas, test } from './stagingworld'
import { build, checked, command, designed, done, paneUi, PLAN, ROOT, SPLIT, start, world, write } from './world'

/**
 * Each feature accepted on staging: crew looks in the repo for how the
 * project goes up to staging and the person says it once (or that there is
 * none). A feature QA checked on a branch of its own is merged into the
 * staging branch and pushed, never rewriting it; its card says where to
 * accept it and why, links the page on staging, names the shared tasks it
 * took along and how the deploy goes. A clash or a refused push leaves that
 * feature alone on this machine, with why and the lines to do it by hand.
 */

describe('each feature accepted on staging', () => {
  test('the card asks where to accept, with what crew found in the repo; the person’s press keeps it, and the feature goes up merged, never forced', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    // The card is drawn while crew still looks in the repo, and again once it has.
    await until(w, () => stageOf(w, 'PRD-001')?.found !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'ask',
      why: '還沒確認這個專案上 staging 的做法：確認之前在這台電腦開 app 驗收',
      found: { remote: 'origin', branch: 'staging', url: STAGING, deploy: 'actions', where: ['origin/staging', '.github/workflows/deploy.yml', 'README.md'] },
    })
    // Nothing goes out before the person says so, and ［開 app］ is there meanwhile.
    expect(w.git.pushes).toEqual([])
    expect(cardOf(w, 'PRD-001')?.open).toBeDefined()

    expect((await press(w, `crew staging：用 origin staging ${STAGING}`))?.text).toBe(`記下了：QA 看過的功能，crew 會自動 merge 進 origin/staging 並推上去，到 ${STAGING} 驗收。`)
    expect(kept(w)).toEqual(expect.objectContaining({ remote: 'origin', branch: 'staging', url: STAGING, memory: expect.stringMatching(/^[A-Z]{2,5}-\d+$/) }))
    expect(memoryHas(w, '這個專案上 staging 的做法（使用者確認）：功能 QA 看過，crew 把功能分支的那個版本 merge 進 origin/staging 並推上去（只 merge＋push，不改寫歷史）')).toBe(true)

    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const line = w.git.remote.get('staging') ?? []
    const top = line[0]
    expect(top?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    // The version QA checked, on top of what staging had: nothing of staging's is gone.
    expect(top?.parents?.[0]).toBe(INIT)
    expect(w.git.branches.get('crew/prd-prd-001')?.some(c => c.sha === top?.parents?.[1])).toBe(true)
    expect(line.some(c => c.sha === INIT)).toBe(true)
    // One push of that merge: no force, no hooks of the repo's, ssh never asking for a passphrase.
    expect(w.git.pushes).toHaveLength(1)
    const push = w.git.pushes[0] ?? []
    expect(push.slice(-2)).toEqual(['origin', `${top?.sha}:refs/heads/staging`])
    expect(push.some(a => a.startsWith('--force') || a.startsWith('+'))).toBe(false)
    expect(push).toEqual(expect.arrayContaining(['core.hooksPath=/dev/null', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=15', '--no-follow-tags']))
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'staging',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'pushed',
      why: 'QA 看過，crew 把它併進 origin/staging 推上去了',
      merge: top?.sha.slice(0, 7),
      deploy: { state: 'waiting' },
    })

    // The deploy, as GitHub's CLI says it: under way, then done.
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/7' }])
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 60)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'running', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/7' })
    expect(w.gh.calls[0]?.argv).toEqual(['gh', 'run', 'list', '-R', 'acme/shop', '--commit', top?.sha, '--json', 'status,conclusion,url,workflowName', '--limit', '20'])
    expect(w.gh.calls[0]?.env).toEqual(expect.objectContaining({ GH_PROMPT_DISABLED: '1' }))
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'success', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/7' }])
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'success', 60)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'success', names: ['Deploy staging'] })
    // Deployed: crew looks no more, heartbeats and all; and pushes nothing again.
    const looks = w.gh.calls.length
    await w.clock.advance(HEARTBEAT_MS * 2)
    await settle()
    expect(w.gh.calls.length).toBe(looks)
    expect(w.git.pushes).toHaveLength(1)
    // The person's ［重試］ on a feature staging holds already: what said it went up stays, its deploy with it.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await settle()
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ state: 'pushed', merge: top?.sha.slice(0, 7), deploy: { state: 'success', names: ['Deploy staging'] } }))
    expect(w.git.pushes).toHaveLength(1)
    expect(w.gh.calls.length).toBe(looks)
  })

  test('a project without staging: the person says so once; the card says to accept it on this machine with ［開 app］, and nothing is pushed', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    await handed($, w)
    // A repo with no remote: crew found nothing, and asks.
    await until(w, () => stageOf(w, 'PRD-001')?.found !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'ask', why: '還沒確認這個專案上 staging 的做法：確認之前在這台電腦開 app 驗收', found: { where: [] } })
    expect((await press(w, 'crew staging：沒有'))?.text).toBe('記下了：這個專案沒有 staging，功能在這台電腦開 app 驗收。之後不會再問；有 staging 了，到「設定」改。')
    await until(w, () => stageOf(w, 'PRD-001')?.env === 'local')
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'local', why: '你說過這個專案沒有 staging：在這台電腦開 app 驗收' })
    expect(cardOf(w, 'PRD-001')?.open).toBeDefined()
    expect(kept(w)).toEqual(expect.objectContaining({ none: true }))
    expect(memoryHas(w, '這個專案沒有 staging（使用者確認）')).toBe(true)
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.git.pushes).toEqual([])
    expect(w.gh.calls).toEqual([])
  })

  test('a feature that clashes with staging is accepted on this machine with why and the lines to merge it by hand; the other goes up all the same, and a retry once it no longer clashes puts it up', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w, { tasks: ['TASK-001', 'TASK-002'] })
    const one = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    w.git.conflicts.set(one, ['src/plan.ts', 'src/shared.ts'])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'conflict' && stageOf(w, 'PRD-002')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'conflict',
      why: 'crew/prd-prd-001 和 staging 上的改動衝突（src/plan.ts、src/shared.ts）：crew 不會自己解衝突，這個功能先在這台電腦開 app 驗收',
      files: ['src/plan.ts', 'src/shared.ts'],
      cmds: [
        // The version QA checked, by its commit: the branch may have moved on since.
        `git -C /repo fetch origin staging && git -C /repo worktree add --detach .crew/staging-merge origin/staging && git -C /repo/.crew/staging-merge merge ${one}`,
        '解完衝突之後：git -C /repo/.crew/staging-merge commit --no-edit && git -C /repo/.crew/staging-merge push origin HEAD:refs/heads/staging && git -C /repo worktree remove .crew/staging-merge',
      ],
    })
    expect(cardOf(w, 'PRD-001')?.open).toBeDefined()
    const two = w.git.remote.get('staging')?.[0]
    expect(two?.subject).toBe('crew: 上 staging PRD-002（crew/prd-prd-002）')
    expect(stageOf(w, 'PRD-002')?.env).toBe('staging')

    w.git.conflicts.delete(one)
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    // On top of PRD-002's: staging keeps it.
    const now = w.git.remote.get('staging') ?? []
    expect(now[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    expect(now[0]?.parents?.[0]).toBe(two?.sha)
    expect(stageOf(w, 'PRD-002')?.state).toBe('pushed')
  })

  test('a push the remote refuses leaves the feature on this machine with git’s words and the push to run by hand; the heartbeat tries it again after ten minutes', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.pushFails = "remote: Permission to acme/shop.git denied to someone.\nfatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    const merge = staged(w)['PRD-001']?.merge ?? ''
    expect(merge).toMatch(/^[0-9a-f]{7,}$/)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: "推不上 origin/staging：remote: Permission to acme/shop.git denied to someone. fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403",
      cmds: [`git -C /repo push origin ${merge}:refs/heads/staging`],
    })
    // The merge is kept by a ref of crew's own, so that push still finds it; staging is as it was.
    expect(w.git.refs.get('refs/crew/staging/PRD-001')).toBe(merge)
    expect(w.git.remote.get('staging')?.map(c => c.sha)).toEqual([INIT])

    // Not tried again before ten minutes.
    w.git.pushFails = ''
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.git.pushes).toHaveLength(1)
    for (let i = 0; i < 3 && stageOf(w, 'PRD-001')?.state !== 'pushed'; i++) {
      await w.clock.advance(HEARTBEAT_MS)
      await settle()
    }
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.remote.get('staging')?.[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
  })

  test('a push turned down because staging moved on meanwhile is merged again onto the new staging and pushed once more', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.raced = { branch: 'staging', commit: { sha: 'f00d001', subject: 'hotfix on staging' } }
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    const line = w.git.remote.get('staging') ?? []
    expect(line[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    expect(line[0]?.parents?.[0]).toBe('f00d001')
    expect(line.some(c => c.sha === INIT)).toBe(true)
    expect(w.git.pushes).toHaveLength(2)
  })

  test('a feature that took a shared task along says so on its card', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    // 共用版面 is shared (station base), built after the feature's own task: it comes into the feature's branch before QA checks it.
    await handed($, w, {
      tasks: ['TASK-001', 'TASK-002'],
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'] },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base', after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-002'] },
      ],
    })
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.base).toEqual(['TASK-002'])
    // What went up holds the shared task's work.
    const up = w.git.remote.get('staging') ?? []
    expect(up.some(c => c.subject === 'TASK-002: 做好了')).toBe(true)
  })

  test('only the person says where crew pushes: the brain’s word and a relayed press are refused, and nothing goes out', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    expect(await typed($, `staging branch staging ${STAGING}`, 'peer')).toBe('staging 的做法要使用者自己在 crew 網頁的「設定」確認（crew 會把功能推到那條分支）。')
    expect(String((await crew($, { action: 'decide', text: `crew staging：用 origin staging ${STAGING}`, question: '1' })).result)).toMatch(/只在 crew 網頁|不能轉給 crew/)
    // A press that does not name the remote crew found (the page before this one), or names one the repo lacks, keeps nothing.
    expect((await press(w, `crew staging：用 staging ${STAGING}`))?.text).toBe('沒有設定：這個 repo 沒有按鈕上說的那個遠端，重新整理之後再看一次 crew 找到的做法。')
    expect((await press(w, 'crew staging：用 staging'))?.text).toBe('crew 沒有記下：看不懂這個 staging 的按鈕，重新整理之後再按。')
    expect((await press(w, 'crew staging：用 upstream staging'))?.text).toBe('沒有設定：這個 repo 沒有按鈕上說的那個遠端，重新整理之後再看一次 crew 找到的做法。')
    expect(kept(w)).toBeUndefined()
    // From another device on the tailnet, it is the person's own press.
    expect((await press(w, 'crew staging：沒有', 'tailnet'))?.text).toMatch(/^記下了：這個專案沒有 staging/)
    expect(kept(w)).toEqual(expect.objectContaining({ none: true }))
    expect(w.git.pushes).toEqual([])
  })

  test('the person’s typed /crew staging sets the branch, then the address; a mainline branch or this machine’s address is refused; off clears it and crew asks again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await start($)
    expect(await typed($, 'staging')).toBe(`還沒有設定 staging。crew 在 repo 裡找到：推到 origin/staging，網址 ${STAGING}（從 origin/staging、.github/workflows/deploy.yml、README.md）。使用者在「設定」確認之後才會用。`)
    expect(await typed($, 'staging branch main')).toBe('沒有設定：main 是主幹或正式環境的分支：crew 只把功能推到 staging，上線是另一步')
    expect(await typed($, 'staging branch staging')).toBe('記下了：QA 看過的功能，crew 會自動 merge 進 origin/staging 並推上去。還可以填 staging 網址，卡片就有直接打開那一頁的連結。')
    expect(kept(w)).toEqual(expect.objectContaining({ remote: 'origin', branch: 'staging' }))
    expect(kept(w)?.url).toBeUndefined()
    expect(await typed($, 'staging url http://localhost:3000')).toBe('沒有設定：staging 網址不能是這台電腦（localhost）：這台電腦上的是本機驗收，用卡片上的［開 app］')
    expect(await typed($, `staging url ${STAGING}`)).toBe(`記下了：staging 網址 ${STAGING}。`)
    expect(kept(w)?.url).toBe(STAGING)
    expect(await typed($, 'staging')).toBe(`staging：QA 看過的功能 crew 會 merge 進 origin/staging 並推上去，網址 ${STAGING}。`)
    const said = kept(w)?.memory
    expect(await typed($, 'staging off')).toBe('已清掉 staging 的設定：crew 會再問一次這個專案上 staging 的做法。')
    // Cleared, with the memory that says so kept, so the next word replaces it.
    expect(kept(w)).toEqual({ cleared: true, at: expect.any(Number), memory: expect.stringMatching(/^[A-Z]{2,5}-\d+$/) })
    expect(kept(w)?.memory).not.toBe(said)
    expect(memoryHas(w, '使用者清掉了 staging 的設定')).toBe(true)
    expect(await typed($, 'staging')).toMatch(/^還沒有設定 staging。crew 在 repo 裡找到/)
  })

  test('a feature on the PRD’s one branch is accepted on this machine: putting it on staging would take the others along, so nothing is asked on its card either', async ($, on) => {
    const w = world($, on, { web: true })
    lay(w)
    await start($)
    await $.command.run(command('start docs/PRD.md'))
    await write($, 'a-pm-1', SPLIT)
    await done($, 'a-pm-1')
    await write($, 'a-qa-2', [{ op: 'add_test_case', criteria: ['AC-001', 'AC-002'], title: 't', steps: ['s'], expected: 'e' }])
    await done($, 'a-qa-2')
    await designed($)
    await write($, 'a-techlead-4', PLAN)
    await done($, 'a-techlead-4')
    await build($)
    await checked($)
    await until(w, () => stageOf(w, 'PRD-001') !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'local', why: '它和其他功能一起在 PRD 的分支上，推上 staging 會連其他功能一起帶上去：在這台電腦開 app 驗收' })
    expect(await typed($, `staging branch staging ${STAGING}`)).toMatch(/^記下了/)
    await until(w, () => stageOf(w, 'PRD-001')?.remote !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      why: '它和其他功能一起在 PRD 的分支上，推上 staging 會連其他功能一起帶上去：在這台電腦開 app 驗收',
    })
    expect(w.git.pushes).toEqual([])
  })

  test('a deploy crew cannot see says why: no gh here, gh logged out, a failed run links to it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.gh.missing = true
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'unknown')
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'unknown', why: '這台電腦沒有 gh（GitHub CLI）：crew 看不到部署的狀態' })
    // Logged out: seen again on the heartbeat.
    w.gh.missing = false
    w.gh.exitCode = 1
    w.gh.stderr = 'To get started with GitHub CLI, please run:  gh auth login'
    await w.clock.advance(HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.why?.includes('還沒登入') === true, 30)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'unknown', why: 'gh（GitHub CLI）還沒登入：在終端機跑 gh auth login，crew 才看得到部署的狀態' })
    // Logged in: the run failed, and the card links to it.
    w.gh.exitCode = 0
    w.gh.stderr = ''
    w.gh.stdout = JSON.stringify([{ status: 'completed', conclusion: 'failure', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/9' }])
    await w.clock.advance(HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'failure', 30)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'failure', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/9' })
  })

  test('the settings tab: crew looks in the repo when asked, says what it found, and keeps it once the person presses ［用找到的做法］', async ($, on) => {
    const w = world($, on, { split: true })
    lay(w)
    await start($)
    const ui = await paneUi($)
    await ui.press({ key: 'tab-settings' })
    const text = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(await text()).toContain('還沒設定：功能交給你驗收時 crew 會在 repo 裡找，也可以按［找找看］')
    await ui.press({ key: 'staging-find' })
    await settle()
    expect(await text()).toContain(`crew 在 repo 找到：推到 origin/staging，推上去會跑 CI，網址 ${STAGING}（從 origin/staging、.github/workflows/deploy.yml、README.md）。確認之後才會用`)
    // Nothing is kept, and nothing pushed, before the person's press.
    expect(kept(w)).toBeUndefined()
    await ui.press({ key: 'staging-use' })
    await settle()
    expect(kept(w)).toEqual(expect.objectContaining({ remote: 'origin', branch: 'staging', url: STAGING }))
    expect(await text()).toContain(`QA 看過的功能，crew 自動 merge 進 origin/staging 並推上去，到 ${STAGING} 驗收`)
    expect(w.git.pushes).toEqual([])
    await ui.unmount()
  })

  test('the person’s word taken back while crew merges: nothing goes out, and the feature is as it was', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    // crew makes the merge slowly; meanwhile the person says the project has no staging.
    w.slow.git = { has: 'crew: 上 staging', ms: 60_000, held: 0 }
    expect((await press(w, `crew staging：用 origin staging ${STAGING}`))?.text).toMatch(/^記下了/)
    await until(w, () => w.slow.git.held === 1, 30)
    expect(staged(w)['PRD-001']?.state).toBe('pushing')
    expect((await press(w, 'crew staging：沒有'))?.text).toMatch(/^記下了：這個專案沒有 staging/)
    await until(w, () => staged(w)['PRD-001'] === undefined, 90)
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.slow.git.held).toBe(1)
    expect(w.git.pushes).toEqual([])
    expect(w.git.remote.get('staging')?.map(c => c.sha)).toEqual([INIT])
    expect(staged(w)['PRD-001']).toBeUndefined()
    expect(stageOf(w, 'PRD-001')).toEqual({ env: 'local', why: '你說過這個專案沒有 staging：在這台電腦開 app 驗收' })
  })

  test('the person’s word taken back between two features: the one already on its way stays up, the next does not go', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w, { tasks: ['TASK-001', 'TASK-002'] })
    // The first push takes a while; meanwhile the person says the project has no staging.
    w.slow.git = { has: 'push --quiet', ms: 60_000, held: 0 }
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => w.slow.git.held === 1, 30)
    expect((await press(w, 'crew staging：沒有'))?.text).toMatch(/^記下了：這個專案沒有 staging/)
    await until(w, () => Object.values(staged(w)).length > 0 && Object.values(staged(w)).every(r => r.state !== 'pushing'), 90)
    await w.clock.advance(HEARTBEAT_MS)
    await settle()
    expect(w.git.pushes).toHaveLength(1)
    const up = Object.entries(staged(w))
    expect(up.map(([id, r]) => [id, r.state])).toEqual([['PRD-001', 'pushed']])
    expect(w.git.remote.get('staging')?.[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
    // The person's word now: both are accepted on this machine.
    expect(stageOf(w, 'PRD-001')?.env).toBe('local')
    expect(stageOf(w, 'PRD-002')).toEqual({ env: 'local', why: '你說過這個專案沒有 staging：在這台電腦開 app 驗收' })
  })

  test('a deploy that starts late is seen, paused or not; one still under way forty minutes after the push is watched no more, and the card says so', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    // The person holds the flow: each of crew's writes of its record from here keeps it held.
    const hold = { on: false, writes: 0 }
    on('state.set', (_$, e, next) => {
      const x = e as unknown as { plugin: string; key: string; value: Record<string, unknown> }
      if (!hold.on || x.plugin !== 'crew' || x.key !== 'live') return next(e)
      hold.writes += 1
      return next({ ...x, value: { ...x.value, paused: 'person' } } as never)
    })
    lay(w)
    await handed($, w)
    // No run on the merge yet: waiting for five minutes, then none.
    w.gh.stdout = '[]'
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'waiting' })
    for (let i = 0; i < 12 && stageOf(w, 'PRD-001')?.deploy?.state !== 'none'; i++) await w.clock.advance(30_000)
    await settle()
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'none' })
    // Held, crew still looks on the heartbeat: the CI started late.
    hold.on = true
    w.gh.stdout = JSON.stringify([{ status: 'in_progress', conclusion: '', workflowName: 'Deploy staging', url: 'https://github.com/acme/shop/actions/runs/8' }])
    await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.deploy?.state === 'running', 30)
    // crew's record was written held: crew is paused.
    expect(hold.writes).toBeGreaterThan(0)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'running', names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/8' })
    // Forty minutes after the push and still under way: crew stops looking, and says where to.
    for (let i = 0; i < 10 && stageOf(w, 'PRD-001')?.deploy?.state !== 'unknown'; i++) await passing(w, HEARTBEAT_MS)
    expect(stageOf(w, 'PRD-001')?.deploy).toEqual({ state: 'unknown', why: STOPPED_WATCHING, names: ['Deploy staging'], url: 'https://github.com/acme/shop/actions/runs/8' })
    const looks = w.gh.calls.length
    await passing(w, HEARTBEAT_MS * 3)
    expect(w.gh.calls.length).toBe(looks)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a push refused three times in a row is tried no more by itself, and the card says so; the person’s ［重試］ tries again', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.pushFails = "fatal: unable to access 'https://github.com/acme/shop.git/': The requested URL returned error: 403"
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
    for (let i = 0; i < 9 && w.git.pushes.length < 3; i++) await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(3)
    await until(w, () => stageOf(w, 'PRD-001')?.gaveUp !== undefined, 30)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'local', state: 'refused', gaveUp: 3 }))
    // Twenty minutes on: no fourth try of crew's own.
    await passing(w, HEARTBEAT_MS * 4)
    expect(w.git.pushes).toHaveLength(3)
    w.git.pushFails = ''
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(4)
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
  })

  test('staging that lacks what the mainline has now says so on the card: rebuilding it is the person’s', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    // The mainline moved on since staging was made from it.
    w.git.branches.set('refs/remotes/origin/main', [{ sha: 'beef'.padEnd(40, '1'), subject: 'main moved on' }, ...(w.git.branches.get('HEAD') ?? [])])
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(stageOf(w, 'PRD-001')?.behind).toBe(true)
    // Nothing of staging's rewritten: the merge sits on what it had.
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe(INIT)
    expect(w.git.pushes).toHaveLength(1)
  })

  test('a shared task staging has already is not taken along again: the second feature’s card says staging had it', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    // 共用版面 is shared (station base), built first: both features' branches hold it.
    await handed($, w, {
      tasks: ['TASK-001', 'TASK-002', 'TASK-003'],
      plan: [
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '共用版面', detail: '', size: 'S', touches: ['src/auth.ts'], station: 'base' },
        { op: 'add_task', feature: 'PRD-001', criteria: ['AC-001'], title: '方案頁', detail: '', size: 'S', touches: ['src/plan.ts'], after: ['TASK-001'] },
        { op: 'add_task', feature: 'PRD-002', criteria: ['AC-002'], title: '取消流程', detail: '', size: 'S', touches: ['src/cancel.ts'], after: ['TASK-001'] },
      ],
    })
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed' && stageOf(w, 'PRD-002')?.state === 'pushed')
    const cards = [stageOf(w, 'PRD-001'), stageOf(w, 'PRD-002')]
    // Whichever went up first took it along; the other found it there.
    expect(cards.filter(c => JSON.stringify(c?.base) === JSON.stringify(['TASK-001']))).toHaveLength(1)
    expect(cards.filter(c => c?.base === undefined && JSON.stringify(c?.baseHad) === JSON.stringify(['TASK-001']))).toHaveLength(1)
    expect(w.git.pushes).toHaveLength(2)
  })

  test('staging rebuilt without a feature crew put there: crew’s own read on the heartbeat’s turn finds it gone and puts it back; lost a third time, it stops and says so, and the person’s ［重試］ puts it back', { timeoutMs: 150_000 }, async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const base = w.git.branches.get('HEAD') ?? []
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed')
    expect(w.git.pushes).toHaveLength(1)
    // Someone rebuilds staging from the mainline (a tree of its own): what crew merged there is gone from it. crew reads staging
    // again on the heartbeat's turn, half an hour after its last read, while a page of crew's is open.
    const rebuild = (n: number): string => {
      const fresh = { sha: 'feed'.padEnd(40, String(n)), subject: `staging rebuilt ${n}`, tree: 'aa'.padEnd(40, String(n)) }
      w.git.remote.set('staging', [fresh, ...base])
      return fresh.sha
    }
    for (const n of [1, 2]) {
      const tip = rebuild(n)
      for (let i = 0; i < 8 && w.git.pushes.length < n + 1; i++) await passing(w, HEARTBEAT_MS)
      await until(w, () => stageOf(w, 'PRD-001')?.merge === w.git.remote.get('staging')?.[0]?.sha.slice(0, 7), 60)
      expect(w.git.pushes).toHaveLength(n + 1)
      const top = w.git.remote.get('staging')?.[0]
      expect(top?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
      // Merged onto staging as rebuilt: nothing of the rebuild is gone.
      expect(top?.parents?.[0]).toBe(tip)
      expect(stageOf(w, 'PRD-001')).toEqual(
        expect.objectContaining({ env: 'staging', state: 'pushed', why: 'staging 被重建或改寫過，這個版本一度不在上面：crew 把 QA 看過的版本重新併進 origin/staging 推上去了' }),
      )
      expect(removedOf(w)).toBe(n)
    }
    // Lost a third time: whoever takes it off may mean it. Once crew's read confirms it, crew stops, and the card says why and what to press.
    rebuild(3)
    for (let i = 0; i < 8 && stageOf(w, 'PRD-001')?.state !== 'refused'; i++) await passing(w, HEARTBEAT_MS)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused', 30)
    expect(stageOf(w, 'PRD-001')).toEqual({
      env: 'local',
      remote: 'origin',
      branch: 'staging',
      url: STAGING,
      state: 'refused',
      why: 'staging 上的這個版本已經被拿掉 3 次（staging 被重建或改寫），crew 不再自己推回去：要再推上去請按［重試推上 staging］',
    })
    await passing(w, HEARTBEAT_MS * 4)
    expect(w.git.pushes).toHaveLength(3)
    // The person's ［重試］ puts it back, and the count starts anew.
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 再把 PRD-001 推上 staging 一次。')
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 60)
    expect(w.git.pushes).toHaveLength(4)
    expect(w.git.remote.get('staging')?.[0]?.parents?.[0]).toBe('feed'.padEnd(40, '3'))
    expect(stageOf(w, 'PRD-001')?.why).toBe('QA 看過，crew 把它併進 origin/staging 推上去了')
    expect(removedOf(w)).toBeUndefined()
  })

  test('a push another session has under way is left to it; one older than a push can take was cut short, and crew pushes it again', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    // A second session's pass wrote it a moment ago, and pushes it meanwhile.
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha, at: w.clock.now(), state: 'pushing', remote: 'origin', branch: 'staging' } })
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushing', 30)
    await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toEqual([])
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ env: 'staging', state: 'pushing' }))
    // Ten minutes on and still under way: that pass was cut short (its session reloaded, or went), and crew does it.
    await passing(w, HEARTBEAT_MS * 2)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'pushed', 30)
    expect(w.git.pushes).toHaveLength(1)
    expect(w.git.remote.get('staging')?.[0]?.subject).toBe('crew: 上 staging PRD-001（crew/prd-prd-001）')
  })

  test('a push turned down as staging moved on, and down again on the new staging, says crew redoes it in ten minutes', async ($, on) => {
    const w = world($, on, { split: true, web: true })
    lay(w)
    await handed($, w)
    w.git.pushFails = RACED
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(stageOf(w, 'PRD-001')?.why).toMatch(/^推不上 origin\/staging：staging 在 crew 推的時候被別人更新了，crew 過十分鐘會在新的 staging 上重做：/)
    expect(stageOf(w, 'PRD-001')?.gaveUp).toBeUndefined()
  })

  test('a push cut short after two refused tries counts them on: a third refused is crew’s last, its why promises no redo, and a ［重試］ while crew is paused says nothing went', async ($, on) => {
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
    const sha = w.git.branches.get('crew/prd-prd-001')?.[0]?.sha ?? ''
    // A pass that had failed twice was cut short (a reload) while it pushed a third time, eleven minutes ago.
    w.store.set(`staged:${ROOT}:docs/PRD.md`, { 'PRD-001': { sha, at: w.clock.now() - 11 * 60_000, state: 'pushing', remote: 'origin', branch: 'staging', tries: 2 } })
    w.git.pushFails = RACED
    await press(w, `crew staging：用 origin staging ${STAGING}`)
    await until(w, () => stageOf(w, 'PRD-001')?.state === 'refused')
    expect(w.git.pushes).toHaveLength(1)
    expect(stageOf(w, 'PRD-001')).toEqual(expect.objectContaining({ state: 'refused', env: 'local', gaveUp: 3 }))
    expect(stageOf(w, 'PRD-001')?.why).toMatch(/^推不上 origin\/staging：staging 在 crew 推的時候被別人更新了：/)
    await passing(w, HEARTBEAT_MS * 4)
    expect(w.git.pushes).toHaveLength(1)
    // Paused: the person's ［重試］ says plainly that nothing went.
    hold.on = true
    await passing(w, HEARTBEAT_MS)
    expect(hold.writes).toBeGreaterThan(0)
    w.git.pushFails = ''
    expect((await press(w, 'crew staging：重試 PRD-001'))?.text).toBe('crew 暫停中，沒有推 PRD-001：按［接續］之後再按一次重試。')
    await passing(w, HEARTBEAT_MS)
    expect(w.git.pushes).toHaveLength(1)
  })
})
