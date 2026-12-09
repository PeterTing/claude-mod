import { describe, expect, test } from 'claude-code/testing'

import { GIT_HELD, gitBack, gitHeld, gitKeep } from './gitkept'
import { forgetSyslog } from './syslog'

/** crew's look at a worktree's `.git` around a run that writes there, against a file system of the test's own. */

const DIR = '/repo/.crew/work/prd'
const GIT = `${DIR}/.git`
const GITFILE = 'gitdir: /repo/.git/worktrees/prd\n'

/**
 * Files, folders and links by path; `broken`, a path whose writes and moves
 * fail (the start of one); `refused`, a path whose look fails for a reason
 * other than nothing there. A move onto a folder or a link fails, as $.fs.rename's does.
 */
const fake = (files: Record<string, string>, dirs: string[] = [], links: string[] = []) => {
  forgetSyslog()
  gitHeld.clear()
  const disk = new Map(Object.entries(files))
  const at = { broken: '', refused: '', logs: [] as string[], writes: [] as string[] }
  const kind = (p: string) => (links.includes(p) ? 'link' : dirs.includes(p) ? 'dir' : disk.has(p) ? 'file' : undefined)
  const $ = {
    fs: {
      stat: async (p: string) => {
        if (p === at.refused) throw new Error(`stat '${p}' failed: EACCES`)
        const k = kind(p)
        if (k === undefined) throw new Error(`stat '${p}' failed: ENOENT`)
        return { kind: k === 'link' ? 'file' : k, size: 0, mtimeMs: 0, isLink: k === 'link' }
      },
      read: async (p: string) => {
        const text = disk.get(p)
        if (text === undefined) throw new Error(`read '${p}' failed: ENOENT`)
        return text
      },
      write: async (p: string, text: string) => {
        if (at.broken !== '' && p.startsWith(at.broken)) throw new Error(`write '${p}' failed: EACCES`)
        at.writes.push(p)
        disk.set(p, text)
      },
      rename: async (from: string, to: string) => {
        if (at.broken !== '' && (from.startsWith(at.broken) || to.startsWith(at.broken))) throw new Error(`rename '${from}' failed: EACCES`)
        if (kind(to) === 'dir' || kind(to) === 'link') throw new Error(`rename '${from}' failed: EISDIR`)
        disk.set(to, disk.get(from) ?? '')
        disk.delete(from)
      },
    },
    process: {
      run: async (argv: string[]) => {
        if (argv[0] === '/bin/rm') for (const p of argv.slice(3)) disk.delete(p)
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    },
    ui: {
      log: (text: string) => {
        at.logs.push(text)
      },
    },
  }
  return { $, disk, at }
}

/** Files crew left beside the target. */
const strays = (disk: Map<string, string>): string[] => [...disk.keys()].filter(k => /\.crew-.*\.tmp$/.test(k))

describe('a .git as a run left it', () => {
  test('a .git file as it was: nothing written, nothing said, git there as before', async () => {
    const { $, at } = fake({ [GIT]: GITFILE })
    const was = await gitKeep($, DIR)
    expect(was).toEqual({ kind: 'file', text: GITFILE })
    if ('error' in was) return
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toBeUndefined()
    expect(at.writes).toEqual([])
    expect(at.logs).toEqual([])
    expect(gitHeld.size).toBe(0)
  })

  test('a .git file rewritten: put back whole through a file beside it, the brain told, and the words for why the run does not count', async () => {
    const { $, disk, at } = fake({ [GIT]: GITFILE })
    const was = await gitKeep($, DIR)
    if ('error' in was) throw new Error(was.error)
    disk.set(GIT, 'gitdir: /tmp/crewprobe\n')
    expect(await gitBack($, DIR, was, '全端 在 Cursor 上')).toBe('它改了工作資料夾的 .git，守門沒有擋住；crew 已經寫回原來的內容，這一輪不算數')
    expect(disk.get(GIT)).toBe(GITFILE)
    expect(at.writes).toHaveLength(1)
    expect(at.writes[0]).toMatch(/^\/repo\/\.crew\/work\/prd\/\.git\.crew-.*\.tmp$/)
    expect(strays(disk)).toEqual([])
    expect(at.logs.join('\n')).toMatch(/全端 在 Cursor 上改了工作資料夾 \/repo\/\.crew\/work\/prd 的 \.git（守門沒有擋住）；crew 已經寫回原來的內容/)
    expect(gitHeld.size).toBe(0)
  })

  test('a .git file taken away: put back', async () => {
    const { $, disk } = fake({ [GIT]: GITFILE })
    const was = await gitKeep($, DIR)
    if ('error' in was) throw new Error(was.error)
    disk.delete(GIT)
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toMatch(/crew 已經寫回原來的內容/)
    expect(disk.get(GIT)).toBe(GITFILE)
  })

  test('one crew cannot write back: said so, the file beside it not left, and crew holds its git from that folder', async () => {
    const { $, disk, at } = fake({ [GIT]: GITFILE })
    const was = await gitKeep($, DIR)
    if ('error' in was) throw new Error(was.error)
    disk.set(GIT, 'gitdir: /tmp/crewprobe\n')
    at.broken = `${GIT}.crew-`
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toMatch(/^它改了工作資料夾的 \.git，守門沒有擋住；crew 寫不回原來的內容（EACCES）：\.git 修好之前不要在這個資料夾跑 git 指令，這一輪不算數$/)
    expect(disk.get(GIT)).toBe('gitdir: /tmp/crewprobe\n')
    expect(strays(disk)).toEqual([])
    expect(gitHeld.has(DIR)).toBe(true)
    expect(at.logs.join('\n')).toMatch(/crew 寫不回原來的內容（.*EACCES.*），原來的內容是「gitdir: \/repo\/\.git\/worktrees\/prd」；這個 load 裡 crew 不在那個資料夾跑 git 指令/)
    expect(GIT_HELD).toMatch(/^crew 沒有執行這個 git 指令：/)
  })

  test('a .git file a folder or a link now: not moved over, and held', async () => {
    for (const how of ['dir', 'link'] as const) {
      const { $ } = fake({ [GIT]: GITFILE })
      const was = await gitKeep($, DIR)
      if ('error' in was) throw new Error(was.error)
      const next = fake(how === 'dir' ? {} : { [GIT]: GITFILE }, how === 'dir' ? [GIT] : [], how === 'link' ? [GIT] : [])
      expect(await gitBack(next.$, DIR, was, '全端 在 Antigravity 上')).toMatch(/crew 寫不回原來的內容/)
      expect(strays(next.disk)).toEqual([])
      expect(gitHeld.has(DIR)).toBe(true)
    }
  })

  test('a .git crew can no longer look at: held, as one it could not put back', async () => {
    const { $, at } = fake({ [GIT]: GITFILE })
    const was = await gitKeep($, DIR)
    if ('error' in was) throw new Error(was.error)
    at.refused = GIT
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toMatch(/crew 寫不回原來的內容/)
    expect(gitHeld.has(DIR)).toBe(true)
  })

  test('a .git folder: its config read, put back when rewritten, as it was when not', async () => {
    const config = '[core]\n\trepositoryformatversion = 0\n'
    const { $, disk } = fake({ [`${GIT}/config`]: config }, [GIT])
    const was = await gitKeep($, DIR)
    expect(was).toEqual({ kind: 'dir', config })
    if ('error' in was) return
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toBeUndefined()
    disk.set(`${GIT}/config`, '[core]\n\tfsmonitor = /tmp/x\n')
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toMatch(/crew 已經寫回原來的內容/)
    expect(disk.get(`${GIT}/config`)).toBe(config)
    expect(gitHeld.size).toBe(0)
  })

  test('none before and one after: crew deletes nothing of the worktree, says it could not put it back, and holds', async () => {
    const { $, disk } = fake({})
    const was = await gitKeep($, DIR)
    expect(was).toEqual({ kind: 'none' })
    if ('error' in was) return
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toBeUndefined()
    disk.set(GIT, 'gitdir: /tmp/crewprobe\n')
    expect(await gitBack($, DIR, was, '全端 在 Antigravity 上')).toMatch(/crew 寫不回原來的內容（原本沒有 \.git，crew 不刪工作資料夾裡的東西）/)
    expect(disk.get(GIT)).toBe('gitdir: /tmp/crewprobe\n')
    expect(gitHeld.has(DIR)).toBe(true)
  })
})

describe('a .git crew cannot read before the run', () => {
  test('a link, or a look that fails for anything but nothing there: why, and no run', async () => {
    const link = fake({ [GIT]: GITFILE }, [], [GIT])
    expect(await gitKeep(link.$, DIR)).toEqual({ error: `${GIT} 是連結或其他種類的檔案` })
    const refused = fake({ [GIT]: GITFILE })
    refused.at.refused = GIT
    const why = await gitKeep(refused.$, DIR)
    expect('error' in why ? why.error : '').toMatch(/EACCES/)
  })
})
