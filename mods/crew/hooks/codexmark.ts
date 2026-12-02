import { redact } from './memory'
import { cut } from './prd'
import { syslog } from './syslog'

/**
 * Which folders under crew's work dir are crew's own worktrees, for marking
 * the ones a Codex full-stack of an earlier crew wrote (migrateCodex): a
 * folder whose `.git` file names an entry under this repo's .git/worktrees
 * that is there and names it back. The others crew leaves alone, holds
 * hardened, and says so to the brain once: a folder git pruned (no git runs
 * there), one that is no worktree of this repo's (another repo's, a copy of
 * one, a repo of its own), which crew's git never runs in and which a `git
 * worktree repair` here would take from where it belongs, and one that moved,
 * which a repair puts right and crew then marks.
 */

/**
 * The git dir a `.git` file names, read as git reads one: `gitdir: ` first,
 * only the line ends at its very end dropped (a space there is part of the
 * path), and a relative path taken from the file's own folder. None for
 * anything git would not read so or crew cannot read as git does (another
 * line, a NUL, bytes that are not text): crew takes that as no git file of
 * git's own.
 */
export const gitfileSays = (text: string, folder: string): string | undefined => {
  if (!text.startsWith('gitdir: ')) return undefined
  const said = text.slice('gitdir: '.length).replace(/[\r\n]+$/, '')
  if (said === '' || /[\r\n\0�]/.test(said)) return undefined
  return said.startsWith('/') ? said : `${folder}/${said}`
}

/**
 * One folder under crew's work dir, to crew's Codex marking: `none`, no `.git`
 * (no worktree); `ours`, crew's own worktree, named back by the repo's record
 * of it, which crew marks (markCodex checks it in full); `unsure`, one crew
 * cannot tell (its `.git` or the record's back pointer unreadable, or the
 * repo's .git unknown), which crew tries to mark as before and so holds
 * hardened when it cannot; `moved`, one whose `.git` and the repo's record of
 * it (`gitDir`) no longer find each other as the repo or the folder moved,
 * which `git worktree repair` there puts right; `gone`, one whose git dir git
 * pruned; `copy`, a copy of a worktree whose record names the folder it was
 * copied from (`back`), which is there; `elsewhere`, another repo's worktree;
 * `inside`, a `.git` naming a git dir inside this repo's own .git that is no
 * worktree's (a submodule's, say; `main`, the repo's .git itself, a second
 * checkout of the main repo's); `repo`, a `.git` that is a folder or a
 * link, or a file git would not read as its own.
 */
export type WorkFolder =
  | { kind: 'none' }
  | { kind: 'ours'; gitDir: string }
  | { kind: 'unsure' }
  | { kind: 'moved'; gitDir: string }
  | { kind: 'gone'; said: string }
  | { kind: 'copy'; gitDir: string; back: string }
  | { kind: 'elsewhere'; gitDir: string }
  | { kind: 'inside'; gitDir: string; main?: true }
  | { kind: 'repo' }

/** A folder crew leaves alone: not its own worktree as it stands, nor one it cannot tell. */
export type AsideFolder = { dir: string; of: Extract<WorkFolder, { kind: 'moved' | 'gone' | 'copy' | 'elsewhere' | 'inside' | 'repo' }> }

/** A path with every link followed, as the file system resolves it; none when it is not there. */
async function realOf($: any, path: string): Promise<string | undefined> {
  try {
    const real = ((await $.fs.stat(path, { resolve: true })) as { realPath?: unknown }).realPath
    return typeof real === 'string' ? real : undefined
  } catch {
    return undefined
  }
}

/** What a record under the repo's .git/worktrees names back, as git reads its gitdir file, and where that is now; none when crew cannot read it. */
async function backOf($: any, record: string): Promise<{ said: string; real: string | undefined } | undefined> {
  let said: string
  try {
    said = String(await $.fs.read(`${record}/gitdir`)).trim()
  } catch {
    return undefined
  }
  if (said === '') return undefined
  const path = said.startsWith('/') ? said : `${record}/${said}`
  return { said: path, real: await realOf($, path) }
}

/**
 * What one folder under crew's work dir is (WorkFolder). `common`: the main
 * repo's .git, every link followed (commonGitDir); none when crew could not
 * read it.
 */
export async function workFolder($: any, dir: string, common: string | undefined): Promise<WorkFolder> {
  const file = `${dir}/.git`
  let stat: { kind?: unknown; isLink?: unknown }
  try {
    stat = (await $.fs.stat(file)) as { kind?: unknown; isLink?: unknown }
  } catch {
    return { kind: 'none' }
  }
  if (stat.isLink === true || stat.kind !== 'file') return { kind: 'repo' }
  let text: string
  try {
    text = String(await $.fs.read(file))
  } catch {
    return { kind: 'unsure' }
  }
  const said = gitfileSays(text, dir)
  if (said === undefined) return { kind: 'repo' }
  const self = await realOf($, file)
  let real: unknown
  try {
    real = ((await $.fs.stat(said, { resolve: true })) as { realPath?: unknown }).realPath
  } catch {
    // Not there: git pruned it, unless the repo's own record by that name names this folder, or one gone (the repo moved).
    const record = common === undefined ? undefined : `${common}/worktrees/${said.slice(said.lastIndexOf('/') + 1)}`
    const back = record === undefined ? undefined : await backOf($, record)
    if (record !== undefined && back !== undefined && (back.real === undefined || back.real === self)) return { kind: 'moved', gitDir: record }
    return { kind: 'gone', said }
  }
  if (typeof real !== 'string' || common === undefined) return { kind: 'unsure' }
  if (real === common) return { kind: 'inside', gitDir: real, main: true }
  if (real.slice(0, real.lastIndexOf('/')) !== `${common}/worktrees`) return real.startsWith(`${common}/`) ? { kind: 'inside', gitDir: real } : { kind: 'elsewhere', gitDir: real }
  // The repo's record of it names it back: else it was copied from the folder the record names, or that folder moved (or
  // the record lost its gitdir file), which a repair puts right.
  if (self === undefined) return { kind: 'unsure' }
  const back = await backOf($, real)
  if (back === undefined || back.real === undefined) return { kind: 'moved', gitDir: real }
  return back.real === self ? { kind: 'ours', gitDir: real } : { kind: 'copy', gitDir: real, back: back.said }
}

/** Whether a folder crew leaves alone could be crew's worktree again once the person puts it right: crew then looks at it again. */
export const mendable = (a: AsideFolder): boolean => a.of.kind === 'moved'

/** crew's record of its last look at its worktrees for Codex's marking: the schema file's time it went by. */
type CodexSeen = { at?: unknown }

/** The strings in what a store read gave. */
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** How often, within one load, crew looks again at a folder it said it would (a reload looks at once). */
export const RECHECK_EVERY_MS = 10 * 60_000

/** When crew last looked again at each such folder in this load. */
const looked = new Map<string, number>()

/** When crew removed each worktree it removed in this load: a look that began before it does not put it back on the list. */
const removed = new Map<string, number>()

/** For tests, where one process runs many loads: crew's memory of its looks and of its own Codex runs, as a reload starts with none. */
export const forgetLooks = (): void => {
  looked.clear()
  removed.clear()
  owned.clear()
  stuck.clear()
}

/** The ends of the looks and the removals under way, one after another: each reads crew's record and writes it whole. */
let records: Promise<unknown> = Promise.resolve()
const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
  const next = records.then(f, f)
  records = next.catch(() => undefined)
  return next
}

/** A Codex run of crew's own moving the time crew goes by: from the schema file it writes to the time it notes. */
const owned = new Set<Promise<unknown>>()

/** How long a look waits for a Codex run of crew's own to note its time before it fails (the asker's folder then stays hardened in this load). */
export const OWN_WAIT_MS = 30_000

/** Runs of crew's own a look waited the whole time for: a later look fails at once while one of them goes on, rather than wait again. */
const stuck = new Set<Promise<unknown>>()

/** What the brain hears once a look gave up waiting for a run of crew's own. */
const stuckSaid = (): string =>
  `crew 自己的一輪 Codex 全端在 ${OWN_WAIT_MS / 1000} 秒內沒有記下時間（多半是 crew 的 store 或檔案讀寫卡住）。在它結束之前，Codex 全端不會跑；這段時間用到 git 的工作目錄，到 crew 重新載入前都照嚴格設定用 git。它一直沒有結束，就重新載入 crew：重新載入後，crew 可能把現有的工作目錄都當成 Codex 寫過的，那些工作目錄的 git 設定會比較嚴格，其他照常。`

/**
 * A Codex run of crew's own writes the schema file and then notes its time
 * (`f`): a look waits till it has, so a run of crew's own is never taken for
 * one of an earlier crew's, which would mark every worktree there. `f` never
 * runs crew's git in a worktree (gitIn, hardIn): a look waits on it.
 */
export const ownRun = <T>(f: () => Promise<T>): Promise<T> => {
  const p = f()
  const held = p.catch(() => undefined)
  owned.add(held)
  void held.then(() => {
    owned.delete(held)
    stuck.delete(held)
  })
  return p
}

/** One look at crew's work dir: the folders' names, whether it is all of them (a Codex run since the time crew went by, `at`), which of those to look at again it takes, and when it began. */
export type Look = { names: string[]; all: boolean; at: number; due: string[]; since: number }

/** The folders under crew's work dir; none there, none. One crew cannot list fails the look, which records nothing and is tried again. */
async function listWork($: any, work: string): Promise<string[]> {
  if ((await $.fs.exists(work)) !== true) return []
  const list = (await $.fs.list(work)) as { name?: unknown }[]
  return list.flatMap(e => (typeof e?.name === 'string' && e.name !== '' ? [e.name] : []))
}

/** Whether a look still goes on to a folder: not one crew removed since it began (one made again there is another worktree). */
export const stillDue = (look: Look, dir: string): boolean => (removed.get(dir) ?? Number.NEGATIVE_INFINITY) < look.since

/**
 * What crew looks at now under its work dir: all of it once a Codex full-stack
 * ran since the time crew went by (`at`, the schema file's), else only the
 * folders it said it would look at again (one it could not mark, one that
 * moved), each at most every few minutes in a load; nothing to look at, none.
 * A worktree made since is never looked at for a run before it was made; one
 * crew removes leaves the list (`removing`), so one made again there is not
 * taken for it. The list is its own record: a look at it never writes the
 * time crew went by, which a Codex run of crew's moves on meanwhile. A record
 * crew cannot read fails the look (the asker's folder then stays hardened in
 * this load), rather than be taken for none.
 */
export async function toLook($: any, root: string, at: number, work: string): Promise<Look | undefined> {
  while (owned.size > 0) {
    const late = `a Codex run of crew's own did not note its time within ${OWN_WAIT_MS / 1000} s`
    if ([...owned].some(h => stuck.has(h))) throw new Error(late)
    const noted = await Promise.race([Promise.all([...owned]).then(() => true), Promise.resolve($.clock.sleep(OWN_WAIT_MS)).then(() => false)])
    if (!noted) {
      for (const h of owned) stuck.add(h)
      syslog($, stuckSaid(), { to: 'brain', now: true })
      throw new Error(late)
    }
  }
  const since: number = await $.clock.now()
  const seen = (await $.store.get(`codexSeen:${root}`)) as CodexSeen | undefined
  const fresh = typeof seen?.at === 'number' && seen.at >= at
  let again: string[] = []
  if (fresh) {
    again = strings(((await $.store.get(`codexRecheck:${root}`)) as { dirs?: unknown } | undefined)?.dirs).filter(d => since - (looked.get(d) ?? Number.NEGATIVE_INFINITY) >= RECHECK_EVERY_MS)
    if (again.length === 0) return undefined
  }
  const names = await listWork($, work)
  // A folder to look at again that is gone leaves the list with this look.
  return fresh ? { names: names.filter(n => again.includes(`${work}/${n}`)), all: false, at, due: again, since } : { names, all: true, at, due: [], since }
}

/**
 * What a look comes to: the brain told of the folders crew leaves alone it
 * has not heard of; the folders to look at again (`failed`, those crew could
 * not mark; those that moved), but one crew removed since the look began; and,
 * for a look at all of them, the time crew went by, unless a Codex run of
 * crew's moved it on meanwhile. The folders it looked at are not looked at
 * again for a few minutes.
 */
export async function afterLook($: any, root: string, look: Look, work: string, aside: readonly AsideFolder[], failed: readonly string[]): Promise<void> {
  await inTurn(async () => {
    const left = (d: string): boolean => !stillDue(look, d)
    const told = await asideNews($, root, aside.filter(a => !left(a.dir)), look.all ? undefined : look.names.map(n => `${work}/${n}`))
    if (told.length > 0) syslog($, asideSaid(work, told), { to: 'brain', now: true })
    const again = [...failed, ...aside.filter(mendable).map(a => a.dir)].filter(d => !left(d))
    const key = `codexRecheck:${root}`
    if (look.all) {
      await $.store.set(key, { dirs: again })
      const seen = (await $.store.get(`codexSeen:${root}`)) as CodexSeen | undefined
      if (!(typeof seen?.at === 'number' && seen.at > look.at)) await $.store.set(`codexSeen:${root}`, { at: look.at })
    } else {
      const was = strings(((await $.store.get(key)) as { dirs?: unknown } | undefined)?.dirs)
      await $.store.set(key, { dirs: [...was.filter(d => !look.due.includes(d)), ...again] })
    }
    for (const d of [...look.due, ...again]) looked.set(d, look.since)
  })
}

/**
 * A git command crew ran to its end: a worktree it removed leaves the folders
 * it looks at again and those it told the brain of, so one made again there
 * is not taken for it.
 */
export async function removing($: any, root: string, args: readonly string[]): Promise<void> {
  if (args[0] !== 'worktree' || args[1] !== 'remove') return
  const dir = args.at(-1) ?? ''
  try {
    removed.set(dir, await $.clock.now())
    await inTurn(async () => {
      const key = `codexRecheck:${root}`
      const was = strings(((await $.store.get(key)) as { dirs?: unknown } | undefined)?.dirs)
      if (was.includes(dir)) await $.store.set(key, { dirs: was.filter(d => d !== dir) })
      const aside = `codexAside:${root}`
      const told = strings(((await $.store.get(aside)) as { told?: unknown } | undefined)?.told)
      if (told.some(t => t.endsWith(`:${dir}`))) await $.store.set(aside, { told: told.filter(t => !t.endsWith(`:${dir}`)) })
    })
  } catch {
    // Kept on the list: a look at it then marks it, which only holds crew's git there to the safer settings.
  }
}

/** A path from a `.git` file or git's record, in the brain's words: any secret in it masked, and not too long to read. */
const shown = (path: string): string => cut(redact(path), 160)

/** The repo a worktree's git dir belongs to (`<repo>/.git/worktrees/<name>`), or the git dir itself when it reads otherwise. */
const repoOf = (gitDir: string): string => /^(.+)\/\.git\/worktrees\/[^/]+$/.exec(gitDir)?.[1] ?? gitDir

/** One folder crew leaves alone, in the brain's words: what it is, and what to do with it. */
const asideLine = ({ dir: folder, of }: AsideFolder): string => {
  const dir = cut(folder, 200)
  if (of.kind === 'moved') return `- ${dir}：它的 .git 和這個 repo 的紀錄（${shown(of.gitDir)}）對不上，像是 repo 或這個資料夾搬過位置。先確認 ${shown(of.gitDir)}/HEAD 是這個資料夾原本的分支，再在主 repo 跑 git worktree repair ${dir} 接回來；接回來之前 crew 的 git 在這裡用最嚴格的設定。`
  if (of.kind === 'gone') return `- ${dir}：.git 指的 ${shown(of.said)} 已經不在（git 清掉了），這個資料夾已經不是工作目錄。裡面可能還有沒 commit 的檔案：先和它原本的分支比對，沒有要留的再移到 .crew 以外的地方，不要直接刪。`
  if (of.kind === 'copy') return `- ${dir}：git 的紀錄（${shown(of.gitDir)}）屬於另一個資料夾 ${shown(of.back)}，這個像是複製出來的，不是 crew 的工作目錄。不要在這個 repo 跑 git worktree repair（會把紀錄從那個資料夾搶過來）；有要留的檔案先搬到那個資料夾，再把這個移到 .crew 以外的地方。`
  if (of.kind === 'elsewhere') return `- ${dir}：是另一個 repo（${shown(repoOf(of.gitDir))}）的工作目錄，不是這個 repo 的。不要動它，也不要在這個 repo 跑 git worktree repair（會把它從那個 repo 搶過來）。`
  if (of.kind === 'inside' && of.main === true) return `- ${dir}：.git 直接指到這個 repo 自己的 .git（${shown(of.gitDir)}），等於主 repo 的第二份 checkout，和主 repo 共用 index，不是 crew 的工作目錄。在裡面改東西會影響主 repo：有要留的先在主 repo 處理，再把這個資料夾移到 .crew 以外的地方；不要在這個 repo 跑 git worktree repair。`
  if (of.kind === 'inside') return `- ${dir}：.git 指到這個 repo 自己 .git 裡的 ${shown(of.gitDir)}（像是子模組的 git 資料），不是 crew 的工作目錄。crew 不碰它，也不要在這個 repo 跑 git worktree repair。`
  return `- ${dir}：.git 是資料夾、連結或 git 讀不懂的檔案，不是這個 repo 的工作目錄。crew 不碰它；看看它是怎麼來的。`
}

/** How long crew's word to the brain on the folders it leaves alone may be: a system message past 1200 characters is cut. */
export const ASIDE_MAX = 1100

/** What crew tells the brain, once, of the folders under its work dir it leaves alone: as many as fit, the rest counted with how to find them. */
export const asideSaid = (work: string, aside: readonly AsideFolder[]): string => {
  const head = `crew 不用 ${cut(work, 200)} 底下這些資料夾（crew 的 git 不在裡面跑，標記 Codex 寫過的工作目錄時也跳過，之後不會再提）：`
  const lines = [head]
  let size = head.length
  const rest = (n: number): string => `- 還有 ${n} 個沒列出來：在 ${cut(work, 200)} 底下逐一看 <資料夾>/.git 指到哪裡。`
  for (const [i, a] of aside.entries()) {
    const line = asideLine(a)
    // Room kept for the line that counts the rest, as long as it is.
    const room = i === aside.length - 1 ? 0 : 1 + rest(aside.length - i - 1).length
    if (size + 1 + line.length + room > ASIDE_MAX) {
      lines.push(rest(aside.length - i))
      break
    }
    lines.push(line)
    size += 1 + line.length
  }
  return lines.join('\n')
}

/**
 * The folders crew has not yet told the brain of, as what they are now (a
 * folder that became another kind is told again), by crew's record of those
 * told for this repo: the folders this look went through (`scanned`; all of
 * them when none is given) are recorded as they are now, the others as they
 * were.
 */
export async function asideNews($: any, root: string, aside: readonly AsideFolder[], scanned?: readonly string[]): Promise<AsideFolder[]> {
  const key = `codexAside:${root}`
  const told = strings(((await $.store.get(key)) as { told?: unknown } | undefined)?.told)
  const said = (a: AsideFolder): string => `${a.of.kind}:${a.dir}`
  const news = aside.filter(a => !told.includes(said(a)))
  const kept = [...(scanned === undefined ? [] : told.filter(t => !scanned.includes(t.slice(t.indexOf(':') + 1)))), ...aside.map(said)]
  if (kept.join('\n') !== told.join('\n')) await $.store.set(key, { told: kept })
  return news
}
