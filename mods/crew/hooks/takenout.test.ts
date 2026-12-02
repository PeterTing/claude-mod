import { describe, expect, test } from 'claude-code/testing'

import type { GitRun } from './takenout'
import { changesIn, linesLeft, MOST_CLASHES, pathsIn, takenOut } from './takenout'

/** An object id: `c` forty times over. */
const id = (c: string): string => c.repeat(40)

/** The mainline before the rollback, the rollback's merge, the mainline now, and the tree git's merge wrote. */
const BEFORE = id('1')
const UNDO = id('2')
const TRUNK = id('3')
const MERGED = id('e')
const TRUNK_TREE = id('4')

/**
 * A repository as takenOut reads it: each commit's files (the merged tree's too, which it compares with the mainline's), what
 * putting the rollback's change on the mainline comes to (merge-tree's exit and the files that clash), and the words git
 * fails or cuts short on. Every call kept, in order.
 */
type Repo = {
  files: Record<string, Record<string, string>>
  merge: { exitCode: number; clash?: string[]; tree?: string }
  fails?: (args: readonly string[]) => boolean
  cut?: (args: readonly string[]) => boolean
  calls: string[][]
}

const gitOf = (repo: Repo): GitRun => {
  const blobs = new Map<string, string>()
  const blobOf = (text: string) => {
    const known = [...blobs].find(([, t]) => t === text)?.[0]
    if (known !== undefined) return known
    const made = `b${String(blobs.size).padStart(39, '0')}`
    blobs.set(made, text)
    return made
  }
  const at = (name: string): [string, string] => {
    const i = name.indexOf(':')
    return [name.slice(0, i), name.slice(i + 1)]
  }
  return async args => {
    repo.calls.push([...args])
    if (repo.fails?.(args) === true) return { exitCode: 128, stdout: '' }
    const done = (stdout: string) => ({ exitCode: 0, stdout, isStdoutTruncated: repo.cut?.(args) === true })
    const name = args.at(-1) ?? ''
    if (args[0] === 'rev-parse' && name === `${TRUNK}^{tree}`) return done(`${TRUNK_TREE}\n`)
    if (args[0] === 'rev-parse') {
      const [c, p] = at(name)
      const held = repo.files[c]?.[p]
      return held === undefined ? { exitCode: 1, stdout: '' } : done(`${blobOf(held)}\n`)
    }
    if (args[0] === 'merge-tree') {
      const tree = repo.merge.tree ?? (repo.merge.exitCode === 1 ? MERGED : TRUNK_TREE)
      return { exitCode: repo.merge.exitCode, stdout: `${tree}\0${(repo.merge.clash ?? []).map(f => `${f}\0`).join('')}`, isStdoutTruncated: repo.cut?.(args) === true }
    }
    if (args[0] === 'diff') {
      const [a = '', b = ''] = args.slice(1).filter(x => !x.startsWith('-'))
      const was = repo.files[a] ?? {}
      const is = repo.files[b] ?? {}
      const status = args.includes('--name-status')
      return done(
        [...new Set([...Object.keys(was), ...Object.keys(is)])]
          .sort()
          .flatMap(p => {
            const how = !(p in is) ? 'D' : !(p in was) ? 'A' : was[p] === is[p] ? undefined : 'M'
            return how === undefined ? [] : [status ? `${how}\0${p}\0` : `${p}\0`]
          })
          .join(''),
      )
    }
    if (args[0] === 'cat-file') {
      const text = name.includes(':') ? repo.files[at(name)[0]]?.[at(name)[1]] : blobs.get(name)
      return text === undefined ? { exitCode: 128, stdout: '' } : done(text)
    }
    return { exitCode: 129, stdout: '' }
  }
}

/** The real-git Z2: a feature added two lines to app.txt, the plan page, a word in keep.txt; the rollback took them out. */
const APP_WITH = 'a\nb\nc\nFEATURE line 1\nFEATURE line 2\n'
const APP_WITHOUT = 'a\nb\nc\n'
const featureRepo = (trunk: Record<string, string>, merged: Record<string, string>, merge: Repo['merge']): Repo => ({
  files: {
    [BEFORE]: { 'app.txt': APP_WITH, 'plan.txt': 'plan\n', 'keep.txt': 'keep 1\nkeep 2 FEATURE\nkeep 3\n' },
    [UNDO]: { 'app.txt': APP_WITHOUT, 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' },
    [TRUNK]: trunk,
    [MERGED]: merged,
  },
  merge,
  calls: [],
})

const run = (repo: Repo) => takenOut(gitOf(repo), TRUNK, BEFORE, UNDO)

describe('whether the mainline took out again all a rollback took out', () => {
  test('putting the rollback’s change on the mainline changes nothing: taken out, read from git’s merge alone', async () => {
    const repo = featureRepo({}, {}, { exitCode: 0 })
    expect(await run(repo)).toBe(true)
    expect(repo.calls).toEqual([
      ['rev-parse', '--verify', '--quiet', `${TRUNK}^{tree}`],
      ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', '--merge-base', BEFORE, TRUNK, UNDO],
    ])
  })

  test('it changes something: some of the feature is still there', async () => {
    expect(await run(featureRepo({}, {}, { exitCode: 0, tree: id('5') }))).toBe(false)
  })

  test('the whole feature taken out by hand with a fix on the line beside it: the clash is read line by line, the other files by git’s merge, and none holds the feature', async () => {
    const trunk = { 'app.txt': 'a\nb\nc (hotfix)\n', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }
    const repo = featureRepo(trunk, { 'app.txt': '<<<<<<< conflict', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { exitCode: 1, clash: ['app.txt'] })
    expect(await run(repo)).toBe(true)
    expect(repo.calls.slice(2)).toEqual([
      ['diff', '--no-renames', '--no-relative', '--no-color', '--name-status', '-z', BEFORE, UNDO, '--'],
      ['diff', '--no-renames', '--no-relative', '--no-color', '--name-only', '-z', TRUNK, MERGED, '--'],
      ['rev-parse', '--verify', '--quiet', `${TRUNK}:app.txt`],
      ['cat-file', 'blob', expect.stringMatching(/^b0+$/)],
      ['cat-file', 'blob', `${BEFORE}:app.txt`],
      ['cat-file', 'blob', `${UNDO}:app.txt`],
    ])
  })

  test('a file the rollback’s change still changes on the mainline (the plan page kept on purpose): not taken out, nothing read line by line', async () => {
    const trunk = { 'app.txt': 'a\nb\nc (hotfix)\n', 'plan.txt': 'plan\n', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }
    const repo = featureRepo(trunk, { 'app.txt': '<<<<<<< conflict', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { exitCode: 1, clash: ['app.txt'] })
    expect(await run(repo)).toBe(false)
    expect(repo.calls.some(c => c[0] === 'cat-file')).toBe(false)
  })

  test('a line of the feature kept in the file that clashes, another edited: some of it is still there', async () => {
    const trunk = { 'app.txt': 'a\nb\nc (hotfix)\nFEATURE line 1 (edited)\nFEATURE line 2\n', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }
    expect(await run(featureRepo(trunk, { 'app.txt': '<<<<<<< conflict', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { exitCode: 1, clash: ['app.txt'] }))).toBe(false)
  })

  test('a line of the feature indented again, or ending in CRLF, is still that line', async () => {
    const merged = { 'app.txt': '<<<<<<< conflict', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }
    const keep = 'keep 1\nkeep 2\nkeep 3\n'
    expect(await run(featureRepo({ 'app.txt': 'a\nb\nc (hotfix)\n    FEATURE line 2\n', 'keep.txt': keep }, merged, { exitCode: 1, clash: ['app.txt'] }))).toBe(false)
    expect(await run(featureRepo({ 'app.txt': 'a\r\nb\r\nc (hotfix)\r\nFEATURE line 1\r\n', 'keep.txt': keep }, merged, { exitCode: 1, clash: ['app.txt'] }))).toBe(false)
  })

  test('a file the feature changed that the mainline deleted since holds none of it', async () => {
    const repo = featureRepo({ 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { 'app.txt': APP_WITHOUT, 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { exitCode: 1, clash: ['app.txt'] })
    expect(await run(repo)).toBe(true)
    expect(repo.calls.some(c => c[0] === 'cat-file')).toBe(false)
  })

  test('a file the feature deleted that the rollback put back clashes only where the mainline has one there: the feature’s deleting it holds no more', async () => {
    const repo: Repo = {
      files: { [BEFORE]: { 'app.txt': APP_WITH }, [UNDO]: { 'app.txt': APP_WITHOUT, 'old.txt': 'old page\n' }, [TRUNK]: { 'app.txt': APP_WITHOUT, 'old.txt': 'old page, edited\n' }, [MERGED]: { 'app.txt': APP_WITHOUT } },
      merge: { exitCode: 1, clash: ['old.txt'] },
      calls: [],
    }
    expect(await run(repo)).toBe(true)
  })

  test('a file the feature added, kept on the mainline and changed (the rollback deleted it): any of its lines there means some of it is still there', async () => {
    const files = (now: string): Repo => ({
      files: { [BEFORE]: { 'plan.txt': 'plan page\nchoose a plan\n' }, [UNDO]: {}, [TRUNK]: { 'plan.txt': now }, [MERGED]: {} },
      merge: { exitCode: 1, clash: ['plan.txt'] },
      calls: [],
    })
    expect(await run(files('plan page\nchoose a plan, now in red\n'))).toBe(false)
    expect(await run(files('nothing of it left\n'))).toBe(true)
  })

  test('a picture changed since the rollback tells nothing: alone, crew cannot say; beside a file taken out, the feature is taken out', async () => {
    const pictures = (others: Record<string, string>, trunkOthers: Record<string, string>): Repo => ({
      files: {
        [BEFORE]: { 'logo.bin': 'PNG\0new', ...others },
        [UNDO]: { 'logo.bin': 'PNG\0old' },
        [TRUNK]: { 'logo.bin': 'PNG\0newer', ...trunkOthers },
        [MERGED]: { 'logo.bin': 'conflict', ...trunkOthers },
      },
      merge: { exitCode: 1, clash: ['logo.bin'] },
      calls: [],
    })
    expect(await run(pictures({}, {}))).toBe(false)
    expect(await run(pictures({ 'plan.txt': 'plan\n' }, {}))).toBe(true)
  })

  test('a file where the feature only added lines the file has elsewhere, or only took lines out, tells nothing', async () => {
    const only = (had: string, was: string, now: string): Repo => ({
      files: { [BEFORE]: { 'x.ts': had }, [UNDO]: { 'x.ts': was }, [TRUNK]: { 'x.ts': now }, [MERGED]: {} },
      merge: { exitCode: 1, clash: ['x.ts'] },
      calls: [],
    })
    expect(await run(only('f() {\n}\n}\n', 'f() {\n}\n', 'f() {\n  g()\n}\n'))).toBe(false)
    expect(await run(only('a\n', 'a\nb\n', 'a\nc\n'))).toBe(false)
  })

  test('a path with spaces and other words is read as git names it', async () => {
    const repo: Repo = {
      files: { [BEFORE]: { 'src/方案 頁.ts': 'base\nFEATURE\n' }, [UNDO]: { 'src/方案 頁.ts': 'base\n' }, [TRUNK]: { 'src/方案 頁.ts': 'base (fixed)\n' }, [MERGED]: {} },
      merge: { exitCode: 1, clash: ['src/方案 頁.ts'] },
      calls: [],
    }
    expect(await run(repo)).toBe(true)
    expect(repo.calls).toContainEqual(['cat-file', 'blob', `${BEFORE}:src/方案 頁.ts`])
  })

  test('a file the mainline renamed since, where the rollback’s change clashes, comes out of git’s merge under its new name, which the rollback did not change: crew cannot say', async () => {
    const trunk = { 'main.txt': 'a\nb\nc (hotfix)\nFEATURE line 1\nFEATURE line 2\n', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }
    const repo = featureRepo(trunk, { 'main.txt': '<<<<<<< conflict', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { exitCode: 1, clash: ['main.txt'] })
    expect(await run(repo)).toBe(false)
    expect(repo.calls.some(c => c[0] === 'cat-file')).toBe(false)
  })

  test('a file the mainline renamed since that the rollback’s change goes on cleanly under its new name, beside a clash: git’s merge still takes some of the feature out there', async () => {
    const repo: Repo = {
      files: {
        [BEFORE]: { 'app.txt': APP_WITH, 'lib.txt': 'l1\nFEATURE lib\nl2\n' },
        [UNDO]: { 'app.txt': APP_WITHOUT, 'lib.txt': 'l1\nl2\n' },
        [TRUNK]: { 'app.txt': 'a\nb\nc (hotfix)\n', 'lib2.txt': 'l1\nFEATURE lib\nl2\n' },
        [MERGED]: { 'app.txt': '<<<<<<< conflict', 'lib2.txt': 'l1\nl2\n' },
      },
      merge: { exitCode: 1, clash: ['app.txt'] },
      calls: [],
    }
    expect(await run(repo)).toBe(false)
    expect(repo.calls.some(c => c[0] === 'cat-file')).toBe(false)
  })

  test('a file crew cannot read tells nothing: beside one taken out, the feature is taken out; alone, crew cannot say', async () => {
    const trunk = { 'app.txt': 'a\nb\nc (hotfix)\n', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }
    const merged = { 'app.txt': '<<<<<<< conflict', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }
    const blind = (args: readonly string[]) => args[0] === 'cat-file' && args[2] === `${UNDO}:app.txt`
    expect(await run({ ...featureRepo(trunk, merged, { exitCode: 1, clash: ['app.txt'] }), fails: blind })).toBe(true)
    const alone: Repo = { ...featureRepo({ 'app.txt': 'a\nb\nc (hotfix)\n' }, {}, { exitCode: 1, clash: ['app.txt'] }), fails: blind }
    alone.files[BEFORE] = { 'app.txt': APP_WITH }
    alone.files[UNDO] = { 'app.txt': APP_WITHOUT }
    expect(await run(alone)).toBe(false)
  })

  test('where git cannot say, neither can crew: the rollback is not counted as taken out again', async () => {
    const clashing = () => featureRepo({ 'app.txt': 'a\nb\nc (hotfix)\n', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { 'app.txt': '<<<<<<< conflict', 'keep.txt': 'keep 1\nkeep 2\nkeep 3\n' }, { exitCode: 1, clash: ['app.txt'] })
    expect(await run(clashing())).toBe(true)
    for (const fails of [
      (a: readonly string[]) => a[0] === 'rev-parse' && a.at(-1) === `${TRUNK}^{tree}`,
      (a: readonly string[]) => a[0] === 'merge-tree',
      (a: readonly string[]) => a[0] === 'diff' && a.includes('--name-status'),
      (a: readonly string[]) => a[0] === 'diff' && a.includes('--name-only'),
    ])
      expect(await run({ ...clashing(), fails })).toBe(false)
    for (const cut of [(a: readonly string[]) => a[0] === 'merge-tree', (a: readonly string[]) => a[0] === 'diff'])
      expect(await run({ ...clashing(), cut })).toBe(false)
    expect(await run({ ...clashing(), merge: { exitCode: 2, clash: ['app.txt'] } })).toBe(false)
    expect(await run({ ...clashing(), merge: { exitCode: 1, clash: ['app.txt'], tree: 'not a tree' } })).toBe(false)
  })

  test('more files clashing than crew reads one by one: crew cannot say', async () => {
    const repo = (count: number): Repo => {
      const names = Array.from({ length: count }, (_, i) => `f${i}.txt`)
      const each = (text: string) => Object.fromEntries(names.map(n => [n, text]))
      return { files: { [BEFORE]: each('base\nFEATURE\n'), [UNDO]: each('base\n'), [TRUNK]: each('base (fixed)\n'), [MERGED]: {} }, merge: { exitCode: 1, clash: names }, calls: [] }
    }
    expect(await run(repo(MOST_CLASHES + 1))).toBe(false)
    expect(await run(repo(MOST_CLASHES))).toBe(true)
  })
})

describe('reading what git says', () => {
  test('the files a rollback changed, as git diff --name-status -z lists them', () => {
    expect(changesIn('M\0app.txt\0D\0sub dir/plan.txt\0A\0old.txt\0')).toEqual([
      { how: 'M', path: 'app.txt' },
      { how: 'D', path: 'sub dir/plan.txt' },
      { how: 'A', path: 'old.txt' },
    ])
    expect(changesIn('')).toEqual([])
    expect(changesIn('M\0app.txt\0D\0')).toBeUndefined()
    expect(changesIn('modified\0app.txt\0')).toBeUndefined()
    expect(changesIn('M\0\0')).toBeUndefined()
  })

  test('paths a NUL after each lists, each once', () => {
    expect([...pathsIn('a.txt\0b c.txt\0a.txt\0\0')]).toEqual(['a.txt', 'b c.txt'])
    expect(pathsIn('').size).toBe(0)
  })

  test('the lines a feature had in a file and its rollback took out, on the mainline now', () => {
    expect(linesLeft('a\nF1\nF2\n', 'a\n', 'a\nF2\n')).toBe('still')
    expect(linesLeft('a\nF1\nF2\n', 'a\n', 'a (fixed)\n')).toBe('out')
    expect(linesLeft('a\n\n  \nF1\n', 'a\n', '\n\n')).toBe('out')
    expect(linesLeft('a\n}\n', 'a\n}\n}\n', 'a\n}\n')).toBeUndefined()
    expect(linesLeft('PNG\0new', 'PNG\0old', 'PNG\0newer')).toBeUndefined()
    expect(linesLeft('a\nF1\n', '', 'x\nF1\n')).toBe('still')
  })
})
