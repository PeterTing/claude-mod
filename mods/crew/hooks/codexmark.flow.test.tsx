import { describe, expect, test } from 'claude-code/testing'

import { ASIDE_MAX, forgetLooks, RECHECK_EVERY_MS } from './codexmark'
import { ROOT, start, world } from './world'

/** What crew's work dir holds after a Codex full-stack of an earlier crew ran: crew marks its own worktrees, and only those. */

const WORK = `${ROOT}/.crew/work`

/** A worktree of crew's own, as git makes one: its `.git` names an entry under the repo's .git/worktrees, which names it back. */
const ours = (w: ReturnType<typeof world>, name: string) => {
  w.disk.set(`${WORK}/${name}/.git`, `gitdir: ${ROOT}/.git/worktrees/${name}\n`)
  w.disk.set(`${ROOT}/.git/worktrees/${name}/gitdir`, `${WORK}/${name}/.git\n`)
}

/** A Codex full-stack of an earlier crew ran in this repo: its schema file is there, and crew has not looked since. */
const ranCodex = (w: ReturnType<typeof world>) => {
  forgetLooks()
  w.git.common = `${ROOT}/.git`
  w.disk.set(`${ROOT}/.crew/codex/fullstack.schema.json`, '{}')
}

describe('a Codex run of an earlier crew', () => {
  test('marks crew’s own worktrees and is done looking', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    ours(w, 'prd')
    await start($)
    expect(w.disk.get(`${ROOT}/.git/worktrees/prd/crew-codex`)).toBe(`${WORK}/prd\n`)
    expect(typeof (w.store.get(`codexSeen:${ROOT}`) as { at?: unknown } | undefined)?.at).toBe('number')
    expect(w.shown.join('\n')).not.toMatch(/worktree|工作目錄/)
  })

  test('leaves a folder git pruned, another repo’s worktree and a clone alone, tells the brain once, and is done looking all the same', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    ours(w, 'prd')
    // git pruned its entry: no git runs there.
    w.disk.set(`${WORK}/gone/.git`, `gitdir: ${ROOT}/.git/worktrees/gone\n`)
    // Another repo's live worktree, made under crew's work dir: that repo's, not this one's.
    w.disk.set(`${WORK}/source/.git`, `gitdir: /backend/.git/worktrees/source\n`)
    w.disk.set('/backend/.git/worktrees/source/gitdir', `${WORK}/source/.git\n`)
    // A repo of its own (its .git a folder): no worktree of this repo's.
    w.disk.set(`${WORK}/clone/.git/HEAD`, 'ref: refs/heads/main\n')
    await start($)
    // crew's own worktree is marked; nothing is written in the other repo's git or the clone's.
    expect(w.disk.get(`${ROOT}/.git/worktrees/prd/crew-codex`)).toBe(`${WORK}/prd\n`)
    expect(w.disk.has('/backend/.git/worktrees/source/crew-codex')).toBe(false)
    expect(w.disk.has(`${WORK}/clone/.git/crew-codex`)).toBe(false)
    expect(w.disk.has(`${ROOT}/.git/worktrees/gone/crew-codex`)).toBe(false)
    // Nothing in the person's conversation, and no advice to repair a worktree another repo owns.
    expect(w.shown.join('\n')).not.toMatch(/worktree|工作目錄|could not mark/)
    const said = w.logs.filter(l => l.includes('crew 不用'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(new RegExp(`${WORK}/gone[^\\n]*已經不在`))
    expect(said[0]).toMatch(new RegExp(`${WORK}/source[^\\n]*/backend[^\\n]*不要動`))
    expect(said[0]).toMatch(new RegExp(`${WORK}/clone[^\\n]*不是這個 repo 的工作目錄`))
    expect(said[0]).not.toMatch(/worktree repair \//)
    expect(w.logs.join('\n')).not.toMatch(/could not mark/)
    // Done looking: the next load does not go through them again.
    expect(typeof (w.store.get(`codexSeen:${ROOT}`) as { at?: unknown } | undefined)?.at).toBe('number')
  })

  test('looks again next load at a worktree of crew’s it cannot mark, and only at it: one made later is not marked', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    ours(w, 'prd')
    w.broken.writes = `${ROOT}/.git/worktrees/prd/crew-codex`
    await start($)
    expect((w.store.get(`codexRecheck:${ROOT}`) as { dirs?: unknown } | undefined)?.dirs).toEqual([`${WORK}/prd`])
    expect(w.shown.join('\n')).not.toMatch(/could not mark/)
    expect(w.logs.join('\n')).toMatch(/could not mark .*\/\.crew\/work\/prd as a worktree/)
    // A worktree made since, for a full-stack on Claude: no Codex run of an earlier crew wrote it.
    ours(w, 'later')
    w.broken.writes = ''
    await w.clock.advance(RECHECK_EVERY_MS)
    await start($)
    expect(w.disk.has(`${ROOT}/.git/worktrees/later/crew-codex`)).toBe(false)
    expect(w.disk.get(`${ROOT}/.git/worktrees/prd/crew-codex`)).toBe(`${WORK}/prd\n`)
    expect((w.store.get(`codexRecheck:${ROOT}`) as { dirs?: unknown } | undefined)?.dirs).toEqual([])
  })
  test('tells the brain to repair a worktree the repo or the folder moved away from, once over loads, and looks again next load', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    ours(w, 'prd')
    // The repo moved: the folder's .git and the repo's record of it both name where it was.
    w.disk.set(`${WORK}/old/.git`, `gitdir: /moved-from/.git/worktrees/old\n`)
    w.disk.set(`${ROOT}/.git/worktrees/old/gitdir`, `/moved-from/.crew/work/old/.git\n`)
    w.disk.set(`${ROOT}/.git/worktrees/old/HEAD`, 'ref: refs/heads/crew/old\n')
    await start($)
    expect(w.disk.has(`${ROOT}/.git/worktrees/old/crew-codex`)).toBe(false)
    expect(w.logs.join('\n')).not.toMatch(/could not mark/)
    const said = w.logs.filter(l => l.includes('crew 不用'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(new RegExp(`${WORK}/old[^\\n]*搬過位置[^\\n]*worktree repair ${WORK}/old`))
    // Looked at again next load, and no other: told of no more meanwhile; a worktree made since is not marked.
    expect((w.store.get(`codexRecheck:${ROOT}`) as { dirs?: unknown } | undefined)?.dirs).toEqual([`${WORK}/old`])
    ours(w, 'later')
    await w.clock.advance(RECHECK_EVERY_MS)
    await start($)
    expect(w.logs.filter(l => l.includes('crew 不用'))).toHaveLength(1)
    expect(w.disk.has(`${ROOT}/.git/worktrees/later/crew-codex`)).toBe(false)
    // Put right with git worktree repair: crew's own worktree again, marked at the next load.
    ours(w, 'old')
    await w.clock.advance(RECHECK_EVERY_MS)
    await start($)
    expect(w.disk.get(`${ROOT}/.git/worktrees/old/crew-codex`)).toBe(`${WORK}/old\n`)
    expect((w.store.get(`codexRecheck:${ROOT}`) as { dirs?: unknown } | undefined)?.dirs).toEqual([])
  })

  test('leaves a copy of crew’s worktree alone without advice to repair it, and does not try to mark it', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    ours(w, 'prd')
    // A copy: its .git names the record of prd, which names prd back, not the copy.
    w.disk.set(`${WORK}/prd-copy/.git`, `gitdir: ${ROOT}/.git/worktrees/prd\n`)
    await start($)
    expect(w.disk.get(`${ROOT}/.git/worktrees/prd/crew-codex`)).toBe(`${WORK}/prd\n`)
    expect(w.logs.join('\n')).not.toMatch(/could not mark/)
    const said = w.logs.filter(l => l.includes('crew 不用'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(new RegExp(`${WORK}/prd-copy[^\\n]*${WORK}/prd/\\.git[^\\n]*複製[^\\n]*不要在這個 repo 跑 git worktree repair`))
    expect(said[0]).not.toMatch(/worktree repair \//)
    expect(typeof (w.store.get(`codexSeen:${ROOT}`) as { at?: unknown } | undefined)?.at).toBe('number')
  })

  test('names a git dir inside the repo’s own .git, the repo’s .git itself and a linked .git for what they are', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    w.disk.set(`${WORK}/sub/.git`, `gitdir: ${ROOT}/.git/modules/sub\n`)
    w.disk.set(`${ROOT}/.git/modules/sub/HEAD`, 'ref: refs/heads/main\n')
    w.disk.set(`${WORK}/second/.git`, `gitdir: ${ROOT}/.git\n`)
    w.disk.set(`${WORK}/lnk/README`, '')
    w.links.set(`${WORK}/lnk/.git`, '/elsewhere/.git')
    w.disk.set('/elsewhere/.git/HEAD', 'ref: refs/heads/main\n')
    await start($)
    const said = w.logs.filter(l => l.includes('crew 不用'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(new RegExp(`${WORK}/sub[^\\n]*這個 repo 自己 \\.git 裡[^\\n]*子模組`))
    expect(said[0]).not.toMatch(/另一個 repo/)
    expect(said[0]).toMatch(new RegExp(`${WORK}/lnk[^\\n]*連結`))
    expect(said[0]).toMatch(new RegExp(`${WORK}/second[^\\n]*第二份 checkout`))
    expect(w.disk.has(`${ROOT}/.git/modules/sub/crew-codex`)).toBe(false)
    expect(w.disk.has('/elsewhere/.git/crew-codex')).toBe(false)
  })

  test('says as many folders as fit in one system message, the rest counted, with any secret in a path masked', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    const token = `ghp_${'A1b2C3d4E5'.repeat(4)}`
    for (let n = 0; n < 9; n++) w.disk.set(`${WORK}/gone-${n}-${'x'.repeat(40)}/.git`, `gitdir: /old/${token}/${'y'.repeat(60)}/.git/worktrees/gone-${n}\n`)
    await start($)
    const said = w.logs.filter(l => l.includes('crew 不用'))
    expect(said).toHaveLength(1)
    expect(said[0]?.length).toBeLessThanOrEqual(ASIDE_MAX)
    expect(said[0]).toMatch(/還有 \d+ 個沒列出來/)
    expect(said[0]).not.toContain('ghp_A1b2')
  })

  test('with the repo’s .git unreadable tries to mark crew’s worktrees as before, and looks at them again', async ($, on) => {
    const w = world($, on)
    ranCodex(w)
    w.git.common = ''
    ours(w, 'prd')
    await start($)
    expect((w.store.get(`codexRecheck:${ROOT}`) as { dirs?: unknown } | undefined)?.dirs).toEqual([`${WORK}/prd`])
    expect(w.logs.filter(l => l.includes('crew 不用'))).toHaveLength(0)
    expect(w.logs.join('\n')).toMatch(/could not mark .*\/\.crew\/work\/prd as a worktree/)
  })
})
