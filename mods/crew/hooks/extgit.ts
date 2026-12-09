/**
 * The git crew runs for a full-stack on an external engine (Codex), whose
 * sandbox cannot write the worktree's git data: what is safe to stage, the
 * merge or stash apply before its run, and the commit as its run ends. Moved
 * out of register.tsx as it was (that file is near the 1 MiB a hooks file may
 * be).
 */
import { atom, read } from 'claude-code'
import { commitMessage } from './codex'
import { gitfileSays } from './codexmark'
import { intoOf } from './feature'
import { normalizeFlow, restoreSaid, type Restored } from './flow'
import { tampered } from './gitargs'
import { mayAct } from './helmflag'
import { conflictsSaid, nestedSaid, prepNestedSaid } from './gitsaid'
import { emptyLive } from './live'
import { redact } from './memory'
import { cut } from './prd'
import { atRoot, changesIn, escape, files, gitIn, hardIn, laneRole, loadPrep, markCodex, MERGE_REFUSED, note, restoreShelf, serial, slotNote, SLOW_ADD, squeeze, unquoted, type Lane } from './register'
import { syslog } from './syslog'
import { currentWork } from './workgit'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

/**
 * A full-stack on Codex writes its worktree but not the worktree's git data,
 * which is in the main repo's .git: its own git add, commit, merge or stash
 * apply all fail (`index.lock: Operation not permitted`, seen on 0.162.1). crew
 * never widens its sandbox to that .git: whoever writes .git/hooks, .git/config
 * or a worktree's gitdir runs anything in crew's or the person's next git,
 * outside the sandbox. So the builder changes files only, and crew runs git for
 * it, for a task's work alone: the merge or stash apply the flow's work asks
 * for before its run, and the commit as its run ends (the flow's, or the
 * person's answer on the task), once it says its work is done.
 */
export type CodexCommit =
  | { state: 'committed'; sha: string; subject: string; given: boolean }
  /** Nothing changed in its worktree: nothing to commit. */
  | { state: 'nothing' }
  /** Its changes, not said to be done (no commit message starting with its task's id; `said`, the one it gave): they stay, as a Claude builder's do till it commits. */
  | { state: 'unready'; said?: string }
  /** `builder`: whether the builder can fix why (conflicts left, a nested repo, a folder .gitignore should hold); else only the person can. */
  | { state: 'failed'; why: string; builder: boolean }

/** A Codex builder's run on a task, and the worktree it works in: crew runs its git for no other run. `flow`: the flow's run, not the person's answer. */
export type CodexBuild = { task: string; dir: string; flow: boolean }

/**
 * The task a Codex builder's run works on, and its worktree: the flow's run on
 * it, or the person's answer on it (a Claude builder commits there too, by the
 * same rules). None for a run on no task: one that answers what the person
 * asked (ASK-…), whose changes are no task's work to commit.
 */
export async function codexBuild($: any, lane: Lane): Promise<CodexBuild | undefined> {
  const r = laneRole(await read($, live), lane)
  if (r.item === undefined || !/^TASK-\d+$/.test(r.item)) return undefined
  const dir = r.dir ?? (await currentWork($))?.dir
  return dir === undefined ? undefined : { task: r.item, dir, flow: (r.run ?? 'flow') === 'flow' }
}

/** A path's own stat (a link not followed), or none when nothing is there. */
export async function statOf($: any, path: string): Promise<{ kind: string; isLink: boolean } | undefined> {
  try {
    return (await $.fs.stat(path)) as { kind: string; isLink: boolean }
  } catch {
    return undefined
  }
}

/** Where a path leads, every link followed, or none when it leads nowhere. */
export async function realPathOf($: any, path: string): Promise<string | undefined> {
  try {
    return ((await $.fs.stat(path, { resolve: true })) as { realPath?: string }).realPath
  } catch {
    return undefined
  }
}

/** The main repo's .git as last read, for the repo it was read in: it stays where it is. */
let commonKnown: { root: string; dir: string } | undefined

/** The main repo's .git, every link followed: where git keeps the worktrees' git dirs and the submodules' own. */
export async function commonGitDir($: any): Promise<string | { error: string }> {
  if (commonKnown !== undefined && commonKnown.root === files.root) return commonKnown.dir
  const common = await gitIn($, files.root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (common.exitCode !== 0) return { error: `讀不到主 repo 的 .git：${cut(squeeze(common.stderr), 160) || `exit ${common.exitCode}`}` }
  const dir = await realPathOf($, common.stdout.trim())
  if (dir === undefined) return { error: `讀不到主 repo 的 .git：${cut(common.stdout.trim(), 160)}` }
  commonKnown = { root: files.root, dir }
  return dir
}

/**
 * A builder worktree's git dir as the main repo records it, never as the
 * worktree's own `.git` file says alone, which a run could rewrite (a git dir
 * of its making would run its own config): the `.git` file is a plain file
 * naming an entry under the main repo's .git/worktrees, and that entry's own
 * gitdir names this worktree back.
 */
export async function builderGitDir($: any, dir: string): Promise<{ gitDir: string } | { error: string }> {
  try {
    const common = await commonGitDir($)
    if (typeof common !== 'string') return common
    const file = `${dir}/.git`
    const stat = await statOf($, file)
    if (stat === undefined || stat.isLink || stat.kind !== 'file') return { error: tampered(dir) }
    const said = gitfileSays(String(await $.fs.read(file)), dir)
    if (said === undefined) return { error: tampered(dir) }
    const gitDir = await realPathOf($, said)
    if (gitDir === undefined || gitDir.slice(0, gitDir.lastIndexOf('/')) !== `${common}/worktrees`) return { error: tampered(dir) }
    const back = String(await $.fs.read(`${gitDir}/gitdir`)).trim()
    const named = await realPathOf($, back.startsWith('/') ? back : `${gitDir}/${back}`)
    if (named === undefined || named !== (await realPathOf($, file))) return { error: tampered(dir) }
    return { gitDir }
  } catch (err) {
    return { error: `crew 確認不了 ${dir} 的 git 資料在哪裡：${cut(squeeze(redact(String(err))), 160)}` }
  }
}

/** The paths in git's `-z` output. */
const zPaths = (out: string): string[] => out.split('\0').filter(p => p !== '')

/** git's word that what it printed was cut: crew does not go by a list it could not read all of. */
const TOO_MANY = 'git 列出的檔案多到 crew 讀不完：工作目錄裡可能有很大、沒有被 .gitignore 忽略的資料夾（例如 node_modules、建置產生的檔案）。把它們加進 .gitignore，crew 就能收進 git'

/** git's output, and whether it was cut. */
export type GitRan = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated?: boolean }

/**
 * The paths the index holds as submodules in a worktree (`links`), and those
 * where crew cannot trust the repo git would open (`linked`): a path that is a
 * link or goes through one (git follows it), or one holding a .git that is not
 * a git file, read as git reads it, into the main repo's .git/modules or a
 * worktree's, where git puts a submodule's. A repo a builder on Codex put there
 * would run what its own config says in crew's git, outside the sandbox. Read
 * from the index (git ls-files, which opens no submodule) and the files alone:
 * crew runs it before any git there that could look in one. `g`: git in that
 * worktree, run as crew runs it there.
 */
export async function linkedIn($: any, dir: string, g: (args: readonly string[]) => Promise<GitRan>): Promise<{ linked: string[]; links: Set<string> } | { error: string; builder: boolean }> {
  const staged = await g(['ls-files', '-s', '-z'])
  if (staged.exitCode !== 0) return { error: `git ls-files 沒有成功：${cut(squeeze(redact(staged.stderr)), 200) || `exit ${staged.exitCode}`}`, builder: false }
  if (staged.isStdoutTruncated === true) return { error: TOO_MANY, builder: true }
  const links = linksOf(staged.stdout)
  const linked: string[] = []
  let common: string | { error: string } | undefined
  for (const p of links) {
    const parts = p.split('/')
    // A link anywhere on the way is followed by git, to wherever it leads: crew trusts none.
    let via: 'link' | 'none' | 'dir' = 'dir'
    for (let i = 1; i <= parts.length && via === 'dir'; i += 1) {
      const at = await statOf($, `${dir}/${parts.slice(0, i).join('/')}`)
      via = at === undefined ? 'none' : at.isLink ? 'link' : i < parts.length && at.kind !== 'dir' ? 'none' : 'dir'
    }
    if (via === 'link') {
      linked.push(p)
      continue
    }
    // Not checked out (no folder there), git looks into nothing.
    if (via === 'none' || (await statOf($, `${dir}/${p}`))?.kind !== 'dir') continue
    const dotgit = await statOf($, `${dir}/${p}/.git`)
    if (dotgit === undefined) continue
    if (dotgit.isLink || dotgit.kind !== 'file') {
      linked.push(p)
      continue
    }
    common ??= await commonGitDir($)
    if (typeof common !== 'string') return { error: common.error, builder: false }
    const said = gitfileSays(String(await $.fs.read(`${dir}/${p}/.git`)), `${dir}/${p}`)
    const real = said === undefined ? undefined : await realPathOf($, said)
    const inWorktree = real?.startsWith(`${common}/worktrees/`) === true && real.slice(`${common}/worktrees/`.length).split('/')[1] === 'modules'
    if (real === undefined || !(real.startsWith(`${common}/modules/`) || inWorktree)) linked.push(p)
  }
  return { linked, links }
}

/**
 * The git repos inside a worktree crew would stage that are not the repo's
 * own submodules, and the paths the index holds as submodules: a folder with
 * its own .git that git shows untracked (`untracked`; git add -A would take it
 * in as a submodule), and the submodule paths crew cannot trust (`linked`,
 * linkedIn), looked at first. What the person's prep left (not staged) is no
 * matter.
 */
async function nestedIn($: any, dir: string, gitDir: string | undefined, left: readonly string[]): Promise<{ untracked: string[]; linked: string[]; links: Set<string> } | { error: string; builder: boolean }> {
  const g = (args: readonly string[]) => gitIn($, dir, args, gitDir)
  const subs = await linkedIn($, dir, g)
  if ('error' in subs) return subs
  // One already: crew stages nothing, and runs no more git there to find others.
  if (subs.linked.length > 0) return { untracked: [], ...subs }
  const status = await g(['status', '-z', '--porcelain', '--untracked-files=all'])
  if (status.exitCode !== 0) return { error: `git status 沒有成功：${cut(squeeze(redact(status.stderr)), 200) || `exit ${status.exitCode}`}`, builder: false }
  if ((status as GitRan).isStdoutTruncated === true) return { error: TOO_MANY, builder: true }
  const kept = (p: string) => left.some(l => p === l.replace(/\/+$/, '') || p.startsWith(`${l.replace(/\/+$/, '')}/`))
  const untracked = zPaths(status.stdout)
    .filter(e => e.startsWith('?? ') && e.endsWith('/'))
    .map(e => e.slice(3).replace(/\/+$/, ''))
    .filter(p => !kept(p))
  return { untracked, ...subs }
}

/** The paths the index holds as submodules, from `git ls-files -s -z`. */
const linksOf = (out: string): Set<string> => new Set(zPaths(out).flatMap(e => (e.startsWith('160000 ') ? [e.slice(e.indexOf('\t') + 1)] : [])))

/**
 * What stands at each submodule path's `.git` in a worktree now, by device,
 * inode and birth time: a repo taken out and another put in its place reads
 * otherwise. '' where crew cannot tell.
 */
export async function repoIds($: any, dir: string, paths: readonly string[]): Promise<Record<string, string>> {
  const ids: Record<string, string> = {}
  for (const p of paths) {
    try {
      const r = await $.process.run(['/usr/bin/stat', '-f', '%d %i %B', '--', `${dir}/${p}/.git`], { ...atRoot(), timeoutMs: 10_000 })
      ids[p] = r.exitCode === 0 ? String(r.stdout).trim() : ''
    } catch {
      ids[p] = ''
    }
  }
  return ids
}

/**
 * Why crew stages, commits or merges nothing with these submodule paths
 * holding a repo crew cannot trust (linkedIn), and who can fix it: the person,
 * when the prep left each of them as it ended and it is still the repo the
 * prep left there (PrepRecord.linked, by repoIds; by its path alone where
 * crew could not tell either time); the builder otherwise, one the person
 * took out and someone put back included.
 */
export async function linkedSaid($: any, dir: string, linked: readonly string[]): Promise<{ error: string; builder: boolean }> {
  const kept = (await loadPrep($)).linked?.[dir]
  const prep: Record<string, string> = typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? kept : {}
  const now = await repoIds($, dir, linked.filter(p => typeof prep[p] === 'string'))
  const prepLeft = (p: string) => typeof prep[p] === 'string' && (prep[p] === '' || now[p] === '' || now[p] === prep[p])
  const builders = linked.filter(p => !prepLeft(p))
  return builders.length === 0 ? { error: prepNestedSaid(linked), builder: false } : { error: nestedSaid([], builders), builder: true }
}

/** git add failing over git's own data (its index, a lock, its objects, the disk), not over what is in the worktree: only the person can fix that. */
const GIT_OWN = /index\.lock|(?:^|[\s'"`/])\.git\/|unable to (create|write)|insufficient permission|No space left|Read-only file system|object (file|database|directory)/i

/**
 * What git shows in a worktree, staged for a commit or a set-aside: git add -A,
 * as .gitignore says, less what the person's prep left there. In a worktree a
 * Codex builder wrote (hardIn), only with no nested repo there crew cannot
 * trust (nestedIn), and with the submodules left out too: git add looks into
 * each it takes, whatever .gitmodules says. There, `leave`: a nested repo git
 * shows untracked is left out (crew moves it aside as it sets work aside),
 * not refused; and a submodule git add took in all the same (one made since
 * crew looked) is unstaged and refused. A worktree only Claude builders wrote
 * is staged as before, nested repos and all. Failing, nothing stays staged but
 * what a merge under way staged. `builder`: whether the builder can fix why.
 */
export async function stageAll($: any, dir: string, gitDir: string | undefined, how: { merging?: boolean; leave?: boolean } = {}): Promise<{ ok: true } | { error: string; builder: boolean }> {
  const g = (args: readonly string[]) => gitIn($, dir, args, gitDir)
  const slow = (err: unknown, what: string) => (/timed? ?out|killed/i.test(String(err)) ? { error: SLOW_ADD, builder: true } : { error: `${what}：${cut(squeeze(redact(String(err))), 200)}`, builder: false })
  const prep: readonly string[] = ((await loadPrep($)).left?.[dir] ?? []).map(unquoted)
  const hard = await hardIn($, dir)
  // A worktree only Claude builders wrote: no repo there is one a Codex run put, and crew stages it as it always has.
  let before: { untracked: string[]; linked: string[]; links: Set<string> } = { untracked: [], linked: [], links: new Set() }
  if (hard) {
    let found: Awaited<ReturnType<typeof nestedIn>>
    try {
      found = await nestedIn($, dir, gitDir, prep)
    } catch (err) {
      return slow(err, 'crew 查工作目錄裡的 git repo 時出錯')
    }
    if ('error' in found) return found
    if (found.linked.length > 0) return linkedSaid($, dir, found.linked)
    if (found.untracked.length > 0 && how.leave !== true) return { error: nestedSaid(found.untracked, []), builder: true }
    before = found
  }
  // In a worktree a Codex builder wrote, git add looks into no submodule: each is left out by name (a builder on Codex cannot commit in one anyway).
  const subs = hard ? [...before.links] : []
  const left = [...prep, ...(how.leave === true ? before.untracked : []), ...subs]
  // Back as it was: nothing staged, or, in a merge under way, the paths named only (a reset of all would end the merge).
  const unstage = (paths: readonly string[] = []) =>
    how.merging === true ? (paths.length === 0 ? Promise.resolve(undefined) : g(['reset', '--quiet', '--', ...paths.map(p => `:(literal)${p}`)]).catch(() => undefined)) : g(['reset', '--quiet']).catch(() => undefined)
  let added: { exitCode: number; stderr: string }
  try {
    added = await g(['add', '-A', '--', '.', ...left.map(p => `:(exclude,literal)${p}`)])
  } catch (err) {
    await unstage()
    return slow(err, 'git add 沒有成功')
  }
  if (added.exitCode !== 0) {
    await unstage()
    return { error: `git add 沒有成功：${cut(squeeze(redact(added.stderr)), 200) || `exit ${added.exitCode}`}`, builder: !GIT_OWN.test(added.stderr) }
  }
  if (!hard) return { ok: true }
  const after = await g(['ls-files', '-s', '-z'])
  if (after.exitCode !== 0 || (after as { isStdoutTruncated?: boolean }).isStdoutTruncated === true) {
    await unstage()
    return after.exitCode !== 0 ? { error: `git ls-files 沒有成功：${cut(squeeze(redact(after.stderr)), 200) || `exit ${after.exitCode}`}`, builder: false } : { error: TOO_MANY, builder: true }
  }
  const had = before.links
  const fresh = [...linksOf(after.stdout)].filter(p => !had.has(p))
  if (fresh.length > 0) {
    await unstage(fresh)
    return { error: nestedSaid(fresh, []), builder: true }
  }
  return { ok: true }
}

/** A line git writes where it left a conflict in a file, `size` characters long (7, or as the file's conflict-marker-size attribute says). */
const conflictMark = (size: number): RegExp => new RegExp(`^(<{${size}}|>{${size}})(?: |$)`, 'm')

/**
 * The files git holds in conflict, as a builder on Codex left them (crew's git
 * add takes each as resolved): `marked`, with conflict markers still in them;
 * `bare`, with none to show but untouched since git left them, as one side had
 * it (a binary file, a file a side deleted or renamed, or one the builder took
 * a side of whole), which only the builder's word tells resolved: the file's
 * name in its commit message. One it changed otherwise, or deleted, it resolved.
 */
async function conflictsIn($: any, g: (args: readonly string[]) => ReturnType<typeof gitIn>, dir: string): Promise<{ marked: string[]; bare: string[] }> {
  const u = await g(['ls-files', '-u', '-z'])
  const sides = new Map<string, Set<string>>()
  for (const e of zPaths(u.stdout)) {
    const m = /^\d+ ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(e)
    if (m === null) continue
    const [, sha = '', stage = '', path = ''] = m
    const blobs = sides.get(path) ?? new Set<string>()
    if (stage !== '1') blobs.add(sha)
    sides.set(path, blobs)
  }
  if (sides.size === 0) return { marked: [], bare: [] }
  const paths = [...sides.keys()]
  const sizes = new Map<string, number>()
  // Every file's, a few hundred names to a git run.
  for (let at = 0; at < paths.length; at += 200) {
    const attr = await g(['check-attr', '-z', 'conflict-marker-size', '--', ...paths.slice(at, at + 200)])
    const fields = attr.exitCode === 0 ? attr.stdout.split('\0') : []
    for (let i = 0; i + 2 < fields.length; i += 3) {
      const size = Number(fields[i + 2])
      if (Number.isInteger(size) && size > 0) sizes.set(fields[i] ?? '', Math.min(size, 100))
    }
  }
  const marked: string[] = []
  const plain: string[] = []
  const odd: string[] = []
  for (const p of paths) {
    const stat = await statOf($, `${dir}/${p}`)
    // Deleted: the builder took the deletion.
    if (stat === undefined) continue
    if (stat.isLink || stat.kind !== 'file') {
      odd.push(p)
      continue
    }
    let text = ''
    try {
      text = String(await $.fs.read(`${dir}/${p}`))
    } catch {
      odd.push(p)
      continue
    }
    const size = sizes.get(p)
    if (conflictMark(7).test(text) || (size !== undefined && conflictMark(size).test(text))) marked.push(p)
    else plain.push(p)
  }
  // As git hashes them for the index: a file still as one side has it is the side git left, or one the builder took whole.
  const hashed = plain.length === 0 ? undefined : await g(['hash-object', '--', ...plain])
  const shas = hashed?.exitCode === 0 ? hashed.stdout.split('\n').map(s => s.trim()).filter(s => s !== '') : []
  const bare = [...odd, ...plain.filter((p, i) => shas.length !== plain.length || (sides.get(p)?.has(shas[i] ?? '') ?? false))]
  return { marked, bare }
}

/**
 * What a Codex builder's work asks it to run in git, run by crew before its run
 * starts: the set-aside work it is told to put back (git stash apply), and,
 * for a task crew's merge sent back, crew's branch merged into the task's own
 * (git merge, not committed: the builder resolves the conflicts, and crew
 * commits the merge as the run ends). What crew did, or why it did not, is
 * said first in its work: the card tells it that no word means crew could not.
 */
export async function prepForCodex($: any, build: CodexBuild): Promise<string> {
  const { task, dir } = build
  const said: string[] = []
  // What crew notes of its git is its own record: not noting it changes nothing the builder is told.
  const noted = (event: Record<string, unknown>) => note($, event).catch((err: unknown) => syslog($, `crew: could not note crew's git for ${task}: ${redact(String(err))}`, { to: 'debug' }))
  try {
    // A worktree whose `.git` file was rewritten gets no git of crew's: its own end-of-run commit says so to the person.
    const where = await markCodex($, dir)
    if ('error' in where) return `crew 這一輪沒有替你跑任何 git：${where.error}。不要自己跑 git 寫入的指令，照常改檔案，在 report 寫出來。\n\n`
    const g = (args: readonly string[]) => gitIn($, dir, args, where.gitDir)
    // A repo crew cannot trust where a submodule goes: crew runs nothing there that could open it, and says why.
    const subs = await linkedIn($, dir, g)
    if ('error' in subs || subs.linked.length > 0) return `crew 這一輪沒有替你跑任何 git：${'error' in subs ? `${subs.error}。` : (await linkedSaid($, dir, subs.linked)).error}不要自己跑 git 寫入的指令，照常改檔案，在 report 寫出來。\n\n`
    // Set-aside work it is told to put back: crew puts it back into a worktree with nothing else changed, or says why not.
    const shelf = normalizeFlow((await read($, live)).flow).jobs?.[task]?.shelf
    if (shelf?.sent === true) {
      const back = await serial('integrate', () => restoreShelf($, { task, shelf }, false, dir)).catch((err: unknown): Restored => ({ ok: false, why: cut(squeeze(redact(String(err))), 160) }))
      await noted({ kind: 'codex_git', task, did: 'stash_apply', sha: shelf.sha, ok: back.ok })
      said.push(restoreSaid(task, shelf, back, true))
    }
    // A task crew's merge sent back, built on its own branch: crew's branch goes into it, as its builder is told to.
    const work = await currentWork($)
    const rev = work?.reviewed[task]
    if (work !== undefined && work.tasks?.[task]?.dir === dir && rev?.verdict === 'changes' && (rev.notes ?? '').startsWith(`（${MERGE_REFUSED.by}）`)) {
      // The branch it merges back into: its feature's, or crew's own the old way.
      const back = intoOf(work, task)
      const into = `把 ${back} 合進 ${task} 的分支`
      const head = (await g(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).stdout.trim()
      const merging = (await g(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).exitCode === 0
      const holds = (await g(['merge-base', '--is-ancestor', `refs/heads/${back}`, 'HEAD'])).exitCode === 0
      const status = await g(['status', '--porcelain'])
      const changed = status.exitCode === 0 ? await changesIn($, dir, status.stdout) : undefined
      if (merging) said.push(`crew 之前替你${into}的合併還沒完成（git merge 進行中，還沒 commit）。${conflictsSaid(await conflictsIn($, g, dir))}照下面的要求修好、確認測試通過；這一輪結束後 crew 替你完成合併的 commit。`)
      else if (holds) said.push(`${back} 已經合進 ${task} 的分支了，不用再合併。照下面的要求修好、確認測試通過，再照規則寫 commit 欄位。`)
      else if (head === '' || rev.sha === '' || !head.startsWith(rev.sha))
        // A commit crew made for it since: it is reviewed and merged back first, and sent back again should that conflict.
        said.push(`crew 這一輪沒有替你${into}：${task} 的分支在退回之後已經有新的 commit（${head.slice(0, 7)}），crew 會先 review 它、再試著合回；合不進去會再退回給你，那時 crew 會先替你合併。`)
      else if (changed === undefined || changed.length > 0)
        said.push(`crew 沒有替你${into}：工作目錄還有沒 commit 的修改，crew 不在上面合併。先把這些修改做完、在 commit 欄位寫以「${task}: 」開頭的訊息；crew commit 之後會再 review、再試著合回，合不進去會再退回給你，那時 crew 會先替你合併。`)
      else {
        const m = await g(['merge', '--no-ff', '--no-commit', `refs/heads/${back}`])
        const clash = m.exitCode === 0 ? { marked: [], bare: [] } : await conflictsIn($, g, dir)
        const n = clash.marked.length + clash.bare.length
        await noted({ kind: 'codex_git', task, did: 'merge', from: back, ok: m.exitCode === 0, conflicts: n })
        if (m.exitCode === 0) said.push(`crew 在這一輪開始前替你${into}了（git merge --no-commit，還沒 commit），沒有衝突。照下面的要求修好、確認測試通過；這一輪結束後 crew 替你完成合併的 commit。`)
        else if (n > 0) said.push(`crew 在這一輪開始前替你${into}了（git merge --no-commit），有衝突。${conflictsSaid(clash)}確認測試通過；這一輪結束後 crew 替你完成合併的 commit，衝突沒有處理完就不會 commit。`)
        else said.push(`crew 想替你${into}，但 git merge 沒有成功：${cut(squeeze(redact(m.stderr)), 200) || `exit ${m.exitCode}`}。不要自己跑 git merge（sandbox 會擋），在 report 寫出來。`)
      }
    }
  } catch (err) {
    // A git crew waited on past its time is killed, and may leave .git's index.lock: crew's commit after the run then says so to the person.
    const why = cut(squeeze(redact(String(err))), 200)
    await noted({ kind: 'codex_git', task, did: 'prep', ok: false, error: why })
    said.push(`crew 在這一輪開始前替你跑 git 時出錯，不確定做到哪裡（${why}）。先用 git status 看工作目錄的狀態；不要自己跑 git 寫入的指令，照常改檔案，在 report 寫出來。`)
  }
  return said.length === 0 ? '' : `${said.join('\n')}\n\n`
}

/**
 * What a Codex builder changed on its task, committed by crew as its run ends,
 * once its run says the work is done: a commit message of its own, starting
 * with its task's id (a merge crew began for it is finished with crew's own
 * message all the same). Without one, its changes stay in the worktree, as a
 * Claude builder's do till it commits, and the flow tells it so. Not over
 * conflicts left, nor with a nested repo there (linkedIn, stageAll), nor with
 * nothing staged (git commit would look into the submodules to say so). Run by
 * the git dir the main repo records, never the worktree's `.git` file, with
 * hooks off and submodules shut (gitIn): nothing the run wrote is run.
 */
export async function commitForCodex($: any, lane: Lane, build: CodexBuild, said: string | undefined): Promise<CodexCommit> {
  // A session that no longer leads crew on the repo commits nothing of a run it had under way (decision 4): its changes stay, the task the new leader's to give again.
  if (!(await mayAct($))) return { state: 'unready' }
  const { task, dir } = build
  const failed = (why: string, builder: boolean): CodexCommit => ({ state: 'failed', why, builder })
  try {
    const where = await markCodex($, dir)
    if ('error' in where) return failed(where.error, false)
    const g = (args: readonly string[]) => gitIn($, dir, args, where.gitDir)
    // A repo crew cannot trust where a submodule goes: no git that could open it runs there.
    const subs = await linkedIn($, dir, g)
    if ('error' in subs) return failed(subs.error, subs.builder)
    if (subs.linked.length > 0) {
      const why = await linkedSaid($, dir, subs.linked)
      return failed(why.error, why.builder)
    }
    const status = await g(['status', '--porcelain'])
    if (status.exitCode !== 0) return failed(`git status 沒有成功：${cut(squeeze(redact(status.stderr)), 200) || `exit ${status.exitCode}`}`, false)
    const merging = (await g(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).exitCode === 0
    if ((await changesIn($, dir, status.stdout)).length === 0 && !merging) return { state: 'nothing' }
    const message = commitMessage(said, task, '合併 crew 的分支（全端沒有給 commit 訊息，crew 代為 commit）')
    if (message === undefined || (!message.given && !merging)) {
      const text = squeeze(said ?? '')
      return { state: 'unready', ...(text === '' ? {} : { said: cut(redact(text), 120) }) }
    }
    const conflicts = await conflictsIn($, g, dir)
    const unresolved = { marked: conflicts.marked, bare: conflicts.bare.filter(p => !message.given || !namesFile(message.message, p)) }
    if (unresolved.marked.length > 0 || unresolved.bare.length > 0) return failed(conflictsSaid(unresolved).replace(/。$/, ''), true)
    const staged = await stageAll($, dir, where.gitDir, { merging })
    if ('error' in staged) return failed(staged.error, staged.builder)
    if (!merging) {
      // A new file put back staged (a stash apply) that .gitignore now ignores stays out, as .gitignore says.
      const fresh = new Set(zPaths((await g(['diff', '--cached', '--name-only', '--diff-filter=A', '-z'])).stdout))
      const ignored = fresh.size === 0 ? [] : zPaths((await g(['ls-files', '--cached', '--ignored', '--exclude-standard', '-z'])).stdout).filter(p => fresh.has(p))
      if (ignored.length > 0) await g(['rm', '--cached', '--quiet', '--', ...ignored.map(p => `:(literal)${p}`)])
      // Nothing staged (a submodule's changes only, which crew leaves out): git commit would look into the submodules to say so.
      const any = await g(['diff-index', '--cached', '--quiet', 'HEAD', '--'])
      if (any.exitCode === 0) {
        await g(['reset', '--quiet']).catch(() => undefined)
        return { state: 'nothing' }
      }
      if (any.exitCode !== 1) {
        await g(['reset', '--quiet']).catch(() => undefined)
        return failed(`git diff-index 沒有成功：${cut(squeeze(redact(any.stderr)), 200) || `exit ${any.exitCode}`}`, false)
      }
    }
    const made = await g(['commit', '--quiet', '-m', message.message])
    if (made.exitCode !== 0) {
      // Back as it was, staged nothing: the work stays where it is. A merge under way keeps what it staged.
      if (!merging) await g(['reset', '--quiet']).catch(() => undefined)
      if (/nothing to commit|no changes added to commit/.test(`${made.stdout}\n${made.stderr}`)) return { state: 'nothing' }
      return failed(`git commit 沒有成功：${cut(squeeze(redact(`${made.stderr}\n${made.stdout}`)), 240) || `exit ${made.exitCode}`}`, false)
    }
    const sha = (await g(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).stdout.trim()
    const subject = message.message.split('\n')[0] ?? ''
    await note($, { kind: 'codex_commit', role: 'fullstack', ...slotNote(lane), task, sha, given: message.given, ...(merging ? { merge: true } : {}) }).catch((err: unknown) => syslog($, `crew: could not note the commit crew made for ${task}: ${redact(String(err))}`, { to: 'debug' }))
    return { state: 'committed', sha, subject, given: message.given }
  } catch (err) {
    return failed(/timed? ?out|killed/i.test(String(err)) ? `git 超過 30 秒還沒做完：${cut(squeeze(redact(String(err))), 160)}` : `crew 跑 git 時出錯：${cut(squeeze(redact(String(err))), 200)}`, false)
  }
}

/** Whether a commit message names a file: its whole path, not a part of a longer name (a.ts is named neither by a.tsx nor by a.ts.bak, src/a.ts not by a.ts). */
const namesFile = (message: string, path: string): boolean => new RegExp(`(?<![\\w./-])${escape(path)}(?![\\w/-])(?!\\.\\w)`).test(message)

/**
 * crew's commit for a Codex builder, as its report says it, and as the flow hears it (a commit is on the branch for it to read).
 * Of a run on Cursor or Antigravity (`on`), it says the round was there: the builder that reads it next is on Claude, and not the one that ran.
 */
export const commitLine = (c: CodexCommit, said: string | undefined, on?: 'Cursor' | 'Antigravity'): string => {
  const round = on === undefined ? '全端' : `全端在 ${on} 上的這一輪`
  return c.state === 'committed'
    ? `（crew 替${round} commit 了 ${c.sha.slice(0, 7)}：${cut(c.subject, 120)}${c.given ? '' : `；${on === undefined ? '全端' : '它'}沒有給以任務編號開頭的 commit 訊息，crew 用預設訊息完成它替全端開始的合併`}）`
    : c.state === 'failed'
      ? `（crew 沒能替${round} commit：${c.why}）`
      : c.state === 'unready'
        ? `（${on === undefined ? '全端這一輪的' : round} commit 欄位${c.said === undefined ? '是空的' : '沒有以任務編號開頭'}，crew 當成還沒做完，沒有替它 commit，修改留在工作目錄）`
        : (said ?? '').trim() !== ''
          ? `（${round}給了 commit 訊息，但工作目錄沒有修改，crew 沒有 commit）`
          : ''
}
