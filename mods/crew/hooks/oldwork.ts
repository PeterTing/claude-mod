/**
 * The worktrees an earlier PRD left: crew's own for it, QA's, and its tasks'.
 * The sweep (sweep.ts) takes away a task's once it is merged back; the PRD's
 * own and QA's it never touches, and each is a gigabyte or two. So once a day,
 * and when a PRD starts, crew looks at those of each earlier PRD the board
 * keeps (never the one under way) and removes them once that is sure to lose
 * nothing:
 *
 * - every feature of that PRD is live (livefeat.ts, the one rule the board's
 *   archive goes by too), and every commit on the PRD's branch, the shared
 *   tasks' and each live feature's is in the mainline or a live version;
 * - none of its tasks has work crew set aside unfinished;
 * - for each folder: it is crew's by its record, under `.crew/work`, no link,
 *   on git's list and not locked; a task's branch and the folder's HEAD are
 *   in the mainline or a live version; no lane, session or process works in
 *   it; nothing in it is uncommitted, and nothing ignored but packages, build
 *   output and copies of the checkout's own files.
 *
 * What is not sure stays. A folder goes first by `git worktree move` to
 * `.crew/work/.gone-<name>` (one rename: before it nothing in the folder is
 * touched, and crew's records can never name the new one), then by `git
 * worktree remove`; one cut short is finished on a later look, never by rm.
 * Branches stay: a squash merge leaves them the only name of crew's commits.
 * Why one stays is said once for that folder (or PRD) and that reason, across
 * sessions; what went, and how much space came free, once a look.
 *
 * This module loads amid register's import cycle: its top level holds only
 * constants, an atom and function declarations.
 */

import { atom, read } from 'claude-code'

import type { Tracker } from './board'
import { tasksOf } from './board'
import { removing } from './codexmark'
import { lsofNameOf } from './extrun'
import { BASE } from './feature'
import { mayAct } from './helmflag'
import { emptyLive } from './live'
import { liveFeatures, mainlineOf, onMainline } from './livefeat'
import { LSOF_ENV } from './lsof'
import { redact } from './memory'
import { baselineOf, cut, earlierPaths, prdFeatures, refsOf } from './prd'
import { atRoot, changesIn, files, gitIn, laneRole, lanesOf, loadBoard, note, relativeOf, serial, squeeze, staysIn, toast, unquoted } from './register'
import { syslog } from './syslog'
import { listed, sweptToast } from './oldworksaid'
import type { Swept } from './oldworksaid'
import { branchTip, loadWork, SHA } from './workgit'
import type { Work } from './workgit'

const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/** How often crew looks at the earlier PRDs' worktrees by itself. */
export const LOOK_EVERY_MS = 24 * 3_600_000

/** The most one removal may take: what `$.process.run` allows. */
export const REMOVE_MS = 600_000

/** How long a renamed folder is left to the look that renamed it, which may still be removing it, before another finishes it. */
export const GONE_WAIT_MS = 15 * 60_000

/**
 * The status crew reads in a worktree before it goes: untracked and ignored
 * files listed whatever `status.showUntrackedFiles` says (the command line
 * wins over the setting), and submodules looked into.
 */
export const STATUS = ['status', '--porcelain', '--untracked-files=normal', '--ignored=traditional', '--ignore-submodules=none']

/** Ignored names that are made again from the project (packages, build output, caches): they go with the worktree. */
export const REBUILT: ReadonlySet<string> = new Set([
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.nox',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.parcel-cache',
  '.cache',
  'coverage',
  '.coverage',
  'htmlcov',
  'target',
  '.gradle',
  'vendor',
  'bower_components',
  '.expo',
  'storybook-static',
  'playwright-report',
  'test-results',
  '.eslintcache',
  '.DS_Store',
])

/** A reason a folder (or a PRD's folders) stays. */
export type Why = 'not-live' | 'unmerged' | 'task-unmerged' | 'no-mainline' | 'no-features' | 'shelved' | 'head-unmerged' | 'changes' | 'ignored' | 'in-use' | 'use-unknown' | 'session-cwd' | 'git' | 'cut' | 'gone-commit' | 'unlisted'

/** Why, with what the words name: features, the mainline, a branch, a task, a commit, files, what git said, the renamed folder, the folders to remove by hand. */
export type Kept = { why: Why; ids?: readonly string[]; main?: string; branch?: string; task?: string; sha?: string; files?: readonly string[]; said?: string; gone?: string; dirs?: readonly string[] }

// The words of what a look removed are a pure module of their own, which the log tab draws from too.
export { gbSaid, sweptSaid } from './oldworksaid'
export type { Swept } from './oldworksaid'

/** A folder renamed to be removed: its own name, its PRD, when, the commit it was at, which crew had found in the mainline or a live version, and what git said when its removal failed. */
type Gone = { from: string; prd: string; since: number; head?: string; said?: string }

/** What crew keeps of its looks: when it last began one, the reasons it said (by PRD path or folder), the folders it renamed. */
type OldWork = { at?: number; told: Record<string, string>; gone: Record<string, Gone> }

const NAME = /^[a-z0-9-]+$/
const GONE_NAME = /^\.gone-[a-z0-9-]+$/
const TOLD_MAX = 300
const GONE_MAX = 100
const SAID_MAX = 300

/** The renamed folders with what git said when one's removal failed, kept for the words if git then no longer lists it. Pure. */
const withSaid = (gone: Record<string, Gone>, key: string, said: string): Record<string, Gone> => {
  const g = gone[key]
  return g === undefined || said === '' ? gone : { ...gone, [key]: { ...g, said } }
}

/** One look under way in this load, and whether a forced one was asked meanwhile. */
const looking = { busy: false, again: false }

/** The record as stored: anything malformed read as nothing. Pure. */
export const oldWorkOf = (v: unknown): OldWork => {
  const o = (typeof v === 'object' && v !== null ? v : {}) as { at?: unknown; told?: unknown; gone?: unknown }
  const told: Record<string, string> = {}
  if (typeof o.told === 'object' && o.told !== null && !Array.isArray(o.told)) for (const [k, x] of Object.entries(o.told).slice(-TOLD_MAX)) if (typeof x === 'string') told[k] = x
  const gone: Record<string, Gone> = {}
  if (typeof o.gone === 'object' && o.gone !== null && !Array.isArray(o.gone)) {
    for (const [k, x] of Object.entries(o.gone as Record<string, Partial<Gone>>).slice(0, GONE_MAX)) {
      if (!GONE_NAME.test(k) || typeof x !== 'object' || x === null || typeof x.from !== 'string' || !NAME.test(x.from) || typeof x.prd !== 'string' || typeof x.since !== 'number') continue
      gone[k] = { from: x.from, prd: x.prd, since: x.since, ...(typeof x.head === 'string' && SHA.test(x.head) ? { head: x.head } : {}), ...(typeof x.said === 'string' && x.said !== '' ? { said: cut(x.said, SAID_MAX) } : {}) }
    }
  }
  return { ...(typeof o.at === 'number' && Number.isFinite(o.at) ? { at: o.at } : {}), told, gone }
}

/** A name git shows ignored that is made again from the project: by its last part, or its ending. Pure. */
export const rebuilt = (entry: string): boolean => {
  const last = entry.replace(/\/+$/, '').split('/').at(-1) ?? ''
  return REBUILT.has(last) || last.endsWith('.egg-info') || last.endsWith('.pyc') || last.endsWith('.tsbuildinfo')
}

/**
 * A status (STATUS) in two: the ignored names, unquoted; the rest as git
 * wrote it, for changesIn. `cut`: a folder whose removal stopped part way,
 * where git took tracked files off: those lines are left out. Pure.
 */
export const statusParts = (status: string, cut = false): { changed: string; ignored: string[] } => {
  const lines = status.split('\n').filter(l => l.trim() !== '')
  const ignored = lines.filter(l => l.startsWith('!! ')).map(l => unquoted(l.slice(3)))
  const changed = lines.filter(l => !l.startsWith('!! ') && !(cut && l.startsWith(' D ')))
  return { changed: changed.join('\n'), ignored }
}

/** The worktrees git lists (`worktree list --porcelain`), the checkout's own left out: each folder, its HEAD, its branch, and whether it is locked. Pure. */
export const worktreesOf = (porcelain: string): { dir: string; head?: string; branch?: string; locked: boolean }[] =>
  porcelain
    .split('\n\n')
    .slice(1)
    .flatMap(block => {
      const dir = /^worktree (.+)$/m.exec(block)?.[1]
      if (dir === undefined) return []
      const head = /^HEAD ([0-9a-f]+)$/m.exec(block)?.[1]
      const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]
      return [{ dir, ...(head === undefined ? {} : { head }), ...(branch === undefined ? {} : { branch }), locked: /^locked( |$)/m.test(block) }]
    })

/** A folder crew may remove for an earlier PRD: one name right under `<root>/.crew/work`, of crew's letters, and none of the PRD under way's. Pure. */
export const targetOk = (o: { root: string; dir: string; current: readonly string[] }): boolean => {
  const under = `${o.root}/.crew/work/`
  if (o.root === '' || !o.dir.startsWith(under)) return false
  return NAME.test(o.dir.slice(under.length)) && !o.current.includes(o.dir)
}

/**
 * The features of a PRD the board keeps: the PRD under way's (prdFeatures),
 * or an earlier one's, which answer its requirements or are named as its, are
 * not moved out of scope, and are not the PRD under way's. None when the board
 * keeps no record of it. Pure.
 */
export const featuresOfPrd = (board: Tracker, path: string): string[] => {
  const kept = (board as { crew_prd?: { path?: unknown; earlier?: unknown } }).crew_prd
  const current = prdFeatures(board, baselineOf(board)).map(i => i.id)
  if (path === kept?.path) return current
  const e = (Array.isArray(kept?.earlier) ? kept.earlier : []).find(x => (x as { path?: unknown } | null)?.path === path) as { ids?: unknown; features?: unknown } | undefined
  if (e === undefined) return []
  const ids = new Set(Array.isArray(e.ids) ? e.ids.filter((x): x is string => typeof x === 'string') : [])
  const named = new Set(Array.isArray(e.features) ? e.features.filter((x): x is string => typeof x === 'string') : [])
  const ours = new Set(current)
  return board.prd_items.filter(i => i.crew_dropped === undefined && !ours.has(i.id) && (named.has(i.id) || refsOf(i).some(r => ids.has(r)))).map(i => i.id)
}

/** The mainline as the words name it: `origin/main` for `refs/remotes/origin/main`. Pure. */
const mainSaid = (ref: string | undefined): string => (ref ?? '').replace(/^refs\/remotes\//, '').replace(/^refs\/heads\//, '')

/**
 * For a folder crew renamed to remove (`.gone-`), how to keep what is in it:
 * a forced removal later takes all of it, and a commit made there on no
 * branch with it. Neutral on whether it is on a branch: crew let go of it, but
 * that may not have gone through. Pure.
 */
const goneSaid = (target: { prd: string } | { dir: string }, why: Why): string => {
  if (!('dir' in target) || !/(^|\/)\.gone-[a-z0-9-]+$/.test(target.dir)) return ''
  if (why === 'changes' || why === 'ignored') return '這個資料夾是 crew 改了名、準備要刪的：要留的檔案請先搬到別的地方。要在裡面 commit 的話，先用 git switch -c <新分支名稱> 開一條分支再 commit，分支會留著。'
  if (why === 'gone-commit' || why === 'head-unmerged') return `要留下這個 commit，請在裡面用 git switch -c <新分支名稱> 開一條分支，分支會留著。確定不要了可以自己刪：在 repo 裡跑 git worktree remove ${target.dir}。`
  return ''
}

/** What crew says once of why a PRD's folders, or one folder, stay. Pure. */
export const keptSaid = (target: { prd: string } | { dir: string }, k: Kept): string => {
  const head = 'prd' in target ? `crew：先不刪之前那份 PRD（${target.prd}）留下的工作目錄：` : `crew：先不刪 ${target.dir}：`
  const main = mainSaid(k.main)
  const byHand = `確定不要了可以自己刪：在 repo 裡跑 git worktree remove <資料夾>（分支會留著），要刪的資料夾是 ${listed(k.dirs ?? [])}。`
  const why: Record<Why, string> = {
    'not-live': `還有 ${(k.ids ?? []).length} 個功能還沒進主幹 ${main}（${listed(k.ids ?? [])}）。用 squash 合併之後主幹又改過同一段程式的功能，crew 也會當成還沒進。`,
    unmerged: `分支 ${k.branch ?? ''} 上有 crew 確認不了已經進了主幹（${main}）的 commit。用 squash 合併之後主幹又改過同一段程式時，crew 也會確認不了。`,
    'task-unmerged': `任務 ${k.task ?? ''} 的分支 ${k.branch ?? ''} 上有沒有合回、也沒有進主幹 ${main} 的 commit（例如任務被移出範圍或沒有核准）。`,
    'no-mainline': 'crew 不知道這個 repo 的主幹是哪一條分支（沒有遠端，或 git 沒記下遠端的預設分支），沒辦法確認它的 commit 都進了主幹。',
    'no-features': '看板上找不到這份 PRD 的功能，crew 判斷不了它是不是都上線了。',
    shelved: `任務 ${k.task ?? ''} 還有 crew 先收起來、還沒做完的修改（在 .crew/shelved）。`,
    'head-unmerged': `它現在停在的 commit（${(k.sha ?? '').slice(0, 7)}）不在任何已經進主幹的版本裡。`,
    changes: `裡面有還沒 commit 的修改或新檔案（${listed(k.files ?? [])}）。`,
    ignored: `裡面有被 .gitignore 忽略、但不是套件或建置產物的檔案（${listed(k.files ?? [])}），可能是你自己放的。不要了就把它們刪掉，crew 每天會再看一次。`,
    'in-use': '有程式正在裡面執行（另一個對話、你開的 app 或終端機）。',
    'use-unknown': 'crew 看不出有沒有程式正在裡面執行。',
    'session-cwd': '這個對話的工作目錄就在裡面。',
    git: `git 沒有讓 crew 刪（${cut(k.said ?? '', 160)}）。`,
    cut: `crew 刪這個目錄刪到一半被打斷了，剩下的部分在 ${k.gone ?? ''}。裡面只剩 crew 刪除前確認過不用留的檔案，git 已經不認得它，crew 不會用 rm 去刪。不要了可以自己刪掉這個資料夾，crew 之後會把 git 的登記一起清掉。`,
    unlisted: `crew 刪這個目錄時沒有刪完${k.said === undefined || k.said === '' ? '' : `（git 說：${cut(k.said, 160)}）`}，剩下的部分在 ${k.gone ?? ''}。git 已經不認得這個資料夾，crew 不會用 rm 去刪。不要了可以自己刪掉這個資料夾。`,
    'gone-commit': `裡面有 crew 把它改名之後才多出來的 commit（${(k.sha ?? '').slice(0, 7)}），crew 不會刪它。`,
  }
  const hand = k.why === 'not-live' || k.why === 'unmerged' || k.why === 'task-unmerged' || k.why === 'no-mainline'
  return `${head}${why[k.why]}${hand ? byHand : ''}${goneSaid(target, k.why)}`
}

/** A path as the words and the record name it: from the repo's root. */
function relOf(dir: string): string {
  return dir.startsWith(`${files.root}/`) ? dir.slice(files.root.length + 1) : dir
}

/** Reads crew's record of its looks, changes it, and writes it back: in one turn, so two changes in this load do not cross. False when the store would not take it. */
async function saveOld($: any, change: (o: OldWork) => OldWork): Promise<boolean> {
  return serial(`oldWork:${files.root}`, async () => {
    try {
      await $.store.set(`oldWork:${files.root}`, change(oldWorkOf(await $.store.get(`oldWork:${files.root}`))))
      return true
    } catch (err) {
      syslog($, `crew: could not keep what it looked at of an earlier PRD's worktrees: ${redact(String(err))}`, { to: 'debug' })
      return false
    }
  })
}

/**
 * Whether some program works in a folder (its own working folder there, as
 * lsof says): undefined when crew cannot tell (no lsof, its answer cut, the
 * folder's name not to be had).
 */
export async function workingIn($: any, dir: string): Promise<boolean | undefined> {
  try {
    const name = await lsofNameOf($, dir)
    if (name === undefined) return undefined
    const open = (await $.process.run(['/usr/sbin/lsof', '-a', '-d', 'cwd', '-F', 'pn', '-w'], { ...atRoot(), env: LSOF_ENV, timeoutMs: 30_000 })) as { exitCode: number; stdout: string; isStdoutTruncated?: boolean }
    if (open?.exitCode !== 0 || open.isStdoutTruncated === true) return undefined
    return String(open.stdout)
      .split('\n')
      .some(line => line.startsWith('n') && (line.slice(1) === name || line.slice(1).startsWith(`${name}/`)))
  } catch {
    return undefined
  }
}

/** Whether every commit of `sha` is in the history of the commits `roots`: git's answer alone, anything else no. */
export async function coveredBy($: any, sha: string, roots: readonly string[]): Promise<boolean> {
  if (!SHA.test(sha) || roots.length === 0 || roots.some(r => !SHA.test(r))) return false
  try {
    const r = await gitIn($, files.root, ['rev-list', '-n', '1', sha, '--not', ...roots, '--'])
    return r.exitCode === 0 && r.isStdoutTruncated !== true && r.stdout.trim() === ''
  } catch {
    return false
  }
}

/** How much a folder takes, in KiB, by du on its own disk: none when du cannot say within two minutes. */
async function sizeOf($: any, dir: string): Promise<number | undefined> {
  try {
    const r = (await $.process.run(['/usr/bin/du', '-sk', '-x', dir], { ...atRoot(), timeoutMs: 120_000 })) as { exitCode: number; stdout: string }
    const kb = /^(\d+)\s/.exec(`${String(r?.stdout ?? '').trim()} `)?.[1]
    return r?.exitCode === 0 && kb !== undefined ? Number(kb) : undefined
  } catch {
    return undefined
  }
}

/**
 * An ignored file of a worktree that loses nothing with it: the same bytes as
 * the checkout's own file of that name (the prep copied an env file), a
 * megabyte at most; or a link, which takes nothing it leads to with it.
 */
async function sameAsCheckout($: any, dir: string, rel: string): Promise<boolean> {
  if (rel.endsWith('/') || rel.split('/').some(p => p === '..' || p === '.' || p === '')) return false
  try {
    const here = (await $.fs.stat(`${dir}/${rel}`)) as { kind: string; size: number; isLink: boolean }
    if (here.isLink) return true
    const there = (await $.fs.stat(`${files.root}/${rel}`)) as { kind: string; size: number; isLink: boolean }
    if (here.kind !== 'file' || there.kind !== 'file' || there.isLink || here.size !== there.size || here.size > 1_048_576) return false
    return JSON.stringify(await $.fs.read(`${dir}/${rel}`, { as: 'bytes' })) === JSON.stringify(await $.fs.read(`${files.root}/${rel}`, { as: 'bytes' }))
  } catch {
    return false
  }
}

/** What in a worktree would be lost with it (STATUS read there): changes not committed, or files ignored that are not made again. undefined when nothing; `git` when git could not say. */
async function lostIn($: any, at: string, prepDir: string, cutShort: boolean): Promise<Kept | undefined> {
  const status = await gitIn($, at, STATUS)
  if (status.exitCode !== 0 || status.isStdoutTruncated === true) return { why: 'git', said: squeeze(status.stderr || 'git status 沒有完整回答') }
  const parts = statusParts(status.stdout, cutShort)
  const changed = await changesIn($, prepDir, parts.changed)
  if (changed.length > 0) return { why: 'changes', files: changed.map(l => unquoted(l.slice(3))) }
  const kept: string[] = []
  for (const f of parts.ignored) if (!rebuilt(f) && !(await sameAsCheckout($, at, f))) kept.push(f)
  return kept.length > 0 ? { why: 'ignored', files: kept } : undefined
}

/** True when what the prep left untracked was among the changes git shows: the removal is forced, once, for those alone. */
async function prepLeft($: any, at: string, prepDir: string): Promise<boolean> {
  const status = await gitIn($, at, STATUS)
  if (status.exitCode !== 0) return false
  const { changed } = statusParts(status.stdout)
  return changed.trim() !== '' && (await changesIn($, prepDir, changed)).length === 0
}

/** A renamed folder lets go of its branch: still at the same commit, no file touched. Nothing stops on a failure. */
async function letGo($: any, g: string): Promise<void> {
  try {
    const on = await gitIn($, g, ['symbolic-ref', '-q', 'HEAD'])
    if (on.exitCode === 0 && on.stdout.trim() !== '') await gitIn($, g, ['checkout', '--detach', '--quiet'])
  } catch {
    // The removal lets it go too; a later look tries again.
  }
}

/** The folder git lists by this path: as crew names it, or under the repo's real path, which git prints. */
const listedAs = (list: ReturnType<typeof worktreesOf>, dir: string, top: string, name: string) => list.find(e => e.dir === dir || (top !== '' && e.dir === `${top}/.crew/work/${name}`))

/** One look: what crew says and keeps as it goes. */
type Look = { now: number; told: Record<string, string>; said: Set<string>; swept: Swept[] }

/** Says once why a folder or a PRD's folders stay: a reason said before for it is not said again. */
async function keep($: any, look: Look, key: string, target: { prd: string } | { dir: string }, k: Kept): Promise<void> {
  if (look.told[key] === k.why || look.said.has(key)) return
  look.said.add(key)
  look.told[key] = k.why
  const said = keptSaid(target, k)
  // Whole in the log, for the log tab: a toast shows only its first lines.
  await note($, { kind: 'oldwork', kept: key, why: k.why, text: said.replace(/^crew：/, '') })
  toast($, said, { timeoutMs: 30_000 })
  await saveOld($, o => ({ ...o, told: { ...o.told, [key]: k.why } }))
}

/** A folder renamed by this look or an earlier one, removed: true once it and its git dir are gone, else what git said (masked; maybe nothing). */
async function dropGone($: any, g: string, force: boolean): Promise<true | string> {
  const r = await gitIn($, files.root, ['-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', ...(force ? ['--force'] : []), g], undefined, REMOVE_MS)
  if (r.exitCode !== 0 || (await $.fs.exists(`${g}/.git`)) || (await $.fs.exists(g))) return r.exitCode === 0 ? '' : cut(redact(squeeze(String(r.stderr ?? ''))), SAID_MAX)
  // `-c` first, gitIn's own call does not see it as a removal.
  await removing($, files.root, ['worktree', 'remove', g])
  return true
}

/** Folders renamed to be removed whose removal stopped (a reload, git killed past its time): finished, or why not said once. */
async function finishGone($: any, look: Look, list: ReturnType<typeof worktreesOf>, top: string, real: string, main: { ref: string; sha: string } | undefined): Promise<void> {
  const kept = oldWorkOf(await $.store.get(`oldWork:${files.root}`)).gone
  for (const [key, g0] of Object.entries(kept)) {
    // One renamed lately may still be under way, in this conversation or another.
    if (look.now - g0.since < GONE_WAIT_MS) continue
    const g = `${files.root}/.crew/work/${key}`
    const from = `${files.root}/.crew/work/${g0.from}`
    const forget = () => saveOld($, o => ({ ...o, gone: Object.fromEntries(Object.entries(o.gone).filter(([k]) => k !== key)) }))
    const step = await serial('integrate', async (): Promise<'gone' | 'drop' | 'remove' | 'stay'> => {
      const on = listedAs(list, g, top, key)
      if (!(await $.fs.exists(g))) {
        if (on === undefined) return 'drop'
        // Its folder is gone (the person removed it): only git's entry is left.
        const r = await gitIn($, files.root, ['worktree', 'remove', '--force', g])
        return r.exitCode === 0 ? 'gone' : 'stay'
      }
      const stat = (await $.fs.stat(g, { resolve: true }).catch(() => undefined)) as { isLink: boolean; realPath?: string } | undefined
      if (stat === undefined || stat.isLink || stat.realPath !== `${real}/.crew/work/${key}`) return 'drop'
      if (on === undefined) {
        // crew's, still with its .git, but git took its entry off as its removal failed (a file it may not delete): no git
        // command can remove it now, and crew does not use rm. Kept, and said once, till the person deletes the folder.
        if (!(await $.fs.exists(`${g}/.git`))) return 'drop'
        await keep($, look, relOf(g), { dir: relOf(from) }, { why: 'unlisted', gone: relOf(g), ...(g0.said === undefined ? {} : { said: g0.said }) })
        return 'stay'
      }
      // git took its own entry off before it was cut: no git command can remove it now, and crew does not use rm.
      if (!(await $.fs.exists(`${g}/.git`))) {
        await keep($, look, relOf(g), { dir: relOf(from) }, { why: 'cut', gone: relOf(g) })
        return 'stay'
      }
      // Cut between the rename and letting go of the branch: let go of it first.
      await letGo($, g)
      const lost = await lostIn($, g, from, true)
      if (lost !== undefined) {
        await keep($, look, relOf(g), { dir: relOf(g) }, lost)
        return 'stay'
      }
      // The removal is forced: what the first look checked must still hold. A commit made there since (the person read why it
      // stayed and committed) is on no branch, and would go with it.
      const at = await gitIn($, g, ['rev-parse', '--verify', '--quiet', 'HEAD'])
      const head = at.exitCode === 0 ? at.stdout.trim() : ''
      if (!SHA.test(head)) {
        await keep($, look, relOf(g), { dir: relOf(g) }, { why: 'git', said: squeeze(at.stderr || 'git 說不出它現在停在哪個 commit') })
        return 'stay'
      }
      if (g0.head !== undefined && head !== g0.head) {
        await keep($, look, relOf(g), { dir: relOf(g) }, { why: 'gone-commit', sha: head })
        return 'stay'
      }
      // Renamed before crew kept the commit it was at: it goes only from one in the mainline.
      if (g0.head === undefined) {
        if (main === undefined) {
          await keep($, look, relOf(g), { dir: relOf(g) }, { why: 'no-mainline', dirs: [relOf(g)] })
          return 'stay'
        }
        if (!(await coveredBy($, head, [main.sha])) && !(await onMainline($, head, main))) {
          await keep($, look, relOf(g), { dir: relOf(g) }, { why: 'head-unmerged', sha: head })
          return 'stay'
        }
      }
      let here: string | undefined
      try {
        here = String(await $.session.cwd())
      } catch {
        here = undefined
      }
      if (here === undefined) {
        await keep($, look, relOf(g), { dir: relOf(g) }, { why: 'use-unknown' })
        return 'stay'
      }
      if (here === g || here.startsWith(`${g}/`)) {
        await keep($, look, relOf(g), { dir: relOf(g) }, { why: 'session-cwd' })
        return 'stay'
      }
      const busy = await workingIn($, g)
      if (busy !== false) {
        await keep($, look, relOf(g), { dir: relOf(g) }, { why: busy === true ? 'in-use' : 'use-unknown' })
        return 'stay'
      }
      return 'remove'
    })
    if (step === 'drop') await forget()
    if (step === 'gone') {
      await forget()
      look.swept.push({ prd: g0.prd, dir: relOf(from), task: false })
      await note($, { kind: 'oldwork', removed: relOf(from), prd: g0.prd })
    }
    if (step !== 'remove') continue
    const kb = await sizeOf($, g)
    // What is left is what crew found nothing in before the cut, and the tracked files git took off: forced, once.
    const left = await dropGone($, g, true)
    if (left !== true) {
      await saveOld($, o => ({ ...o, gone: withSaid(o.gone, key, left) }))
      continue
    }
    await forget()
    look.swept.push({ prd: g0.prd, dir: relOf(from), task: false, ...(kb === undefined ? {} : { kb }) })
    await note($, { kind: 'oldwork', removed: relOf(from), prd: g0.prd, ...(kb === undefined ? {} : { kb }) })
  }
}

/** Why an earlier PRD's folders all stay, looked at once for the PRD: none when they may each be looked at. With the commits each folder may be at. */
async function prdWhy($: any, board: Tracker, raw: string, path: string, work: Work, main: { ref: string; sha: string } | undefined): Promise<{ kept: Kept } | { roots: string[] }> {
  const feats = featuresOfPrd(board, raw)
  if (feats.length === 0) return { kept: { why: 'no-features' } }
  if (main === undefined) return { kept: { why: 'no-mainline' } }
  const { live: up } = await liveFeatures($, board, [path], new Set(feats))
  const down = feats.filter(id => !up.has(id))
  if (down.length > 0) return { kept: { why: 'not-live', ids: down, main: main.ref } }
  const roots = [main.sha, ...[...up.values()].flatMap(h => h.shas).filter(s => SHA.test(s))]
  // The PRD's branch, the shared tasks', and each feature's: a task's own branch stays its own folder's matter.
  const branches = [...new Set([work.branch, work.features?.[BASE]?.branch, ...feats.map(id => work.features?.[id]?.branch)].filter((b): b is string => b !== undefined))]
  const tips: { branch: string; sha: string }[] = []
  for (const b of branches) {
    const sha = await branchTip($, b)
    if (sha !== undefined) tips.push({ branch: b, sha })
  }
  const open: { branch: string; sha: string }[] = []
  for (const t of tips) {
    if (await coveredBy($, t.sha, roots)) continue
    if (await onMainline($, t.sha, main)) roots.push(t.sha)
    else open.push(t)
  }
  for (const t of open) if (!(await coveredBy($, t.sha, roots))) return { kept: { why: 'unmerged', branch: t.branch, main: main.ref } }
  // Work crew set aside for a task of it, not done.
  const tasks = new Set([...Object.keys(work.tasks ?? {}), ...board.prd_items.filter(i => feats.includes(i.id)).flatMap(i => tasksOf(i).map(t => t.id))])
  let aside: string[] = []
  try {
    if (await $.fs.exists(`${files.crew}/shelved`)) aside = ((await $.fs.list(`${files.crew}/shelved`)) as { name: string }[]).map(e => e.name)
  } catch {
    return { kept: { why: 'shelved', task: [...tasks][0] ?? '' } }
  }
  for (const task of tasks) {
    const held = (await $.store.get(`shelfUnheard:${files.root}:${task}`)) as { prd?: unknown } | undefined
    if (held !== undefined && held !== null && (typeof held.prd !== 'string' || relativeOf(held.prd) === path)) return { kept: { why: 'shelved', task } }
    if (aside.some(n => n.startsWith(`${task}-`))) return { kept: { why: 'shelved', task } }
  }
  return { roots }
}

/** One folder of an earlier PRD: renamed and removed when nothing in it would be lost, or why not said once. */
async function dropDir($: any, look: Look, d: { dir: string; task?: string; taskBranch?: string; branch?: string }, p: string, roots: readonly string[], main: { ref: string; sha: string }, list: ReturnType<typeof worktreesOf>, top: string, real: string): Promise<'stop' | void> {
  const name = d.dir.slice(`${files.root}/.crew/work/`.length)
  const rel = relOf(d.dir)
  const g = `${files.root}/.crew/work/.gone-${name}`
  const step = await serial('integrate', async (): Promise<'stop' | 'skip' | 'move'> => {
    const l = await read($, live)
    if (l.prdPath !== null && relativeOf(l.prdPath) === p) return 'stop'
    const stat = (await $.fs.stat(d.dir, { resolve: true }).catch(() => undefined)) as { isLink: boolean; realPath?: string } | undefined
    if (stat === undefined || stat.isLink || stat.realPath !== `${real}/.crew/work/${name}` || !(await staysIn($, d.dir))) return 'skip'
    const on = listedAs(list, d.dir, top, name)
    if (on === undefined || on.locked) {
      await keep($, look, rel, { dir: rel }, { why: 'git', said: on === undefined ? 'git 的工作目錄清單上沒有它' : '它被 git worktree lock 鎖住了' })
      return 'skip'
    }
    // On a branch that is not the one crew's record names for it: not the folder crew made there.
    if (on.branch !== undefined && on.branch !== d.branch) return 'skip'
    const mine = [...roots]
    if (d.task !== undefined && d.taskBranch !== undefined) {
      const tip = await branchTip($, d.taskBranch)
      if (tip !== undefined && !(await coveredBy($, tip, mine))) {
        if (!(await onMainline($, tip, main))) {
          await keep($, look, rel, { dir: rel }, { why: 'task-unmerged', task: d.task, branch: d.taskBranch, main: main.ref, dirs: [rel] })
          return 'skip'
        }
        mine.push(tip)
      }
    }
    if (on.head === undefined || (!(await coveredBy($, on.head, mine)) && !(await onMainline($, on.head, main)))) {
      await keep($, look, rel, { dir: rel }, { why: 'head-unmerged', sha: on.head ?? '' })
      return 'skip'
    }
    // A lane at work there: a moment, not a state; the next look decides.
    if (lanesOf(l).some(lane => {
      const r = laneRole(l, lane)
      return r.state !== 'idle' && (r.dir === d.dir || (r.dir ?? '').startsWith(`${d.dir}/`))
    }))
      return 'skip'
    let here: string | undefined
    try {
      here = String(await $.session.cwd())
    } catch {
      here = undefined
    }
    if (here === undefined) {
      await keep($, look, rel, { dir: rel }, { why: 'use-unknown' })
      return 'skip'
    }
    if (here === d.dir || here.startsWith(`${d.dir}/`)) {
      await keep($, look, rel, { dir: rel }, { why: 'session-cwd' })
      return 'skip'
    }
    const busy = await workingIn($, d.dir)
    if (busy !== false) {
      await keep($, look, rel, { dir: rel }, { why: busy === true ? 'in-use' : 'use-unknown' })
      return 'skip'
    }
    const lost = await lostIn($, d.dir, d.dir, false)
    if (lost !== undefined) {
      await keep($, look, rel, { dir: rel }, lost)
      return 'skip'
    }
    // Another look's renamed folder of the same name, not finished yet: that one first.
    if (await $.fs.exists(g)) return 'skip'
    // With the commit crew found in the mainline or a live version: one there later is the person's, and keeps it.
    if (!(await saveOld($, o => ({ ...o, gone: { ...o.gone, [`.gone-${name}`]: { from: name, prd: p, since: look.now, ...(on.head === undefined ? {} : { head: on.head }) } } })))) return 'skip'
    // Nothing in the folder is touched before the rename: refused (locked, a submodule), it is as it was, on its branch.
    const moved = await gitIn($, files.root, ['worktree', 'move', d.dir, g])
    if (moved.exitCode !== 0) {
      await saveOld($, o => ({ ...o, gone: Object.fromEntries(Object.entries(o.gone).filter(([k]) => k !== `.gone-${name}`)) }))
      // Gone already: another conversation got to it first.
      if (await $.fs.exists(d.dir)) await keep($, look, rel, { dir: rel }, { why: 'git', said: squeeze(moved.stderr || `exit ${moved.exitCode}`) })
      return 'skip'
    }
    await removing($, files.root, ['worktree', 'remove', d.dir])
    // Its branch let go, so the PRD started again makes its folder anew from it; QA's is detached already.
    await letGo($, g)
    return 'move'
  })
  if (step === 'stop') return 'stop'
  if (step !== 'move') return
  const kb = await sizeOf($, g)
  // Forced once, only for what the person's prep left untracked: crew's own status found nothing else.
  const left = await dropGone($, g, await prepLeft($, g, d.dir))
  if (left !== true) {
    // Never moved back, as it may be half gone: a look in twenty minutes finishes it.
    await saveOld($, o => ({ ...o, at: look.now - LOOK_EVERY_MS + GONE_WAIT_MS + 5 * 60_000, gone: withSaid(o.gone, `.gone-${name}`, left) }))
    return
  }
  await saveOld($, o => ({ ...o, gone: Object.fromEntries(Object.entries(o.gone).filter(([k]) => k !== `.gone-${name}`)), told: Object.fromEntries(Object.entries(o.told).filter(([k]) => k !== rel)) }))
  look.swept.push({ prd: p, dir: rel, task: d.task !== undefined, ...(kb === undefined ? {} : { kb }) })
  await note($, { kind: 'oldwork', removed: rel, prd: p, ...(kb === undefined ? {} : { kb }) })
}

/** One look at the earlier PRDs' worktrees: at most once a day unless `force` (a PRD starting). */
async function lookOld($: any, force: boolean): Promise<void> {
  // Only the session that leads crew on this repo looks (decision 4): the roles of the others are its roles too.
  if (!(await mayAct($))) return
  if (files.root === '' || files.crew === '') return
  const now: number = await $.clock.now()
  const was = oldWorkOf(await $.store.get(`oldWork:${files.root}`))
  if (!force && was.at !== undefined && now - was.at < LOOK_EVERY_MS) return
  // Kept first: a look that fails part way is not begun again at each heartbeat.
  if (!(await saveOld($, o => ({ ...o, at: now })))) return
  const l = await read($, live)
  if (l.prdPath === null) return
  const path = relativeOf(l.prdPath)
  const board = await loadBoard($)
  const kept = (board as { crew_prd?: { path?: unknown } } | null)?.crew_prd?.path
  // Which PRD is under way is not sure: nothing is looked at.
  if (board === null || typeof kept !== 'string' || relativeOf(kept) !== path) return
  const cur = await loadWork($, path)
  const current = cur === undefined ? [] : [cur.dir, cur.qa ?? `${cur.dir}-qa`, ...Object.values(cur.tasks ?? {}).map(t => t.dir)]
  const listedNow = await gitIn($, files.root, ['worktree', 'list', '--porcelain'])
  if (listedNow.exitCode !== 0 || listedNow.isStdoutTruncated === true) return
  const list = worktreesOf(listedNow.stdout)
  const shown = await gitIn($, files.root, ['rev-parse', '--show-toplevel'])
  const top = shown.exitCode === 0 ? shown.stdout.trim() : ''
  const real = ((await $.fs.stat(files.root, { resolve: true }).catch(() => undefined)) as { realPath?: string } | undefined)?.realPath ?? files.root
  const main = await mainlineOf($)
  const look: Look = { now, told: { ...was.told }, said: new Set(), swept: [] }
  await finishGone($, look, list, top, real, main)
  for (const raw of earlierPaths(board)) {
    const p = relativeOf(raw)
    if (p === path) continue
    const work = await loadWork($, p)
    if (work === undefined) continue
    const all = [...Object.entries(work.tasks ?? {}).map(([task, t]) => ({ dir: t.dir, task, taskBranch: t.branch, branch: t.branch })), ...(work.qa === undefined ? [] : [{ dir: work.qa }]), { dir: work.dir, branch: work.branch }]
    const dirs: typeof all = []
    for (const d of all) if (targetOk({ root: files.root, dir: d.dir, current }) && (await $.fs.exists(`${d.dir}/.git`))) dirs.push(d)
    // Each gone already: nothing to look at, nothing to say.
    if (dirs.length === 0) continue
    const why = await prdWhy($, board, raw, p, work, main)
    if ('kept' in why) {
      await keep($, look, p, { prd: p }, { ...why.kept, dirs: dirs.map(d => relOf(d.dir)) })
      continue
    }
    if (look.told[p] !== undefined) await saveOld($, o => ({ ...o, told: Object.fromEntries(Object.entries(o.told).filter(([k]) => k !== p)) }))
    for (const d of dirs) if ((await dropDir($, look, d, p, why.roots, main as { ref: string; sha: string }, list, top, real)) === 'stop') break
  }
  // What was said of folders no longer there is forgotten.
  const gone: string[] = []
  for (const k of Object.keys(oldWorkOf(await $.store.get(`oldWork:${files.root}`)).told)) if (k.startsWith('.crew/work/') && !(await $.fs.exists(`${files.root}/${k}`))) gone.push(k)
  if (gone.length > 0) await saveOld($, o => ({ ...o, told: Object.fromEntries(Object.entries(o.told).filter(([k]) => !gone.includes(k))) }))
  if (look.swept.length === 0) return
  // The whole account (each PRD, its folders, the space) in the log for the log tab; the toast is short and points there.
  await note($, { kind: 'oldwork', swept: look.swept })
  toast($, sweptToast(look.swept), { timeoutMs: 30_000 })
}

/**
 * Asks for a look at the earlier PRDs' worktrees, off the caller's path: the
 * heartbeat's (once a day) and a PRD's start (`force`). One asked for while
 * one is under way is that one; a forced one then runs once it ends.
 */
export function oldWorkSoon($: any, force = false): void {
  if (looking.busy) {
    if (force) looking.again = true
    return
  }
  looking.busy = true
  void (async () => {
    let forced = force
    try {
      for (;;) {
        looking.again = false
        try {
          await lookOld($, forced)
        } catch (err) {
          syslog($, `crew: could not look at an earlier PRD's worktrees: ${redact(String(err))}`, { to: 'debug' })
        }
        if (!looking.again) break
        forced = true
      }
    } finally {
      looking.busy = false
    }
  })()
}
