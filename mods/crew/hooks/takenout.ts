/**
 * Whether a mainline took out again all a rollback took out, where putting
 * the rollback's change on it clashes: a change the mainline made beside the
 * feature's lines (a fix next to them, made as the feature was taken out by
 * hand, or after) keeps git's merge from saying it for the whole. Read file by
 * file then: a file the rollback's change goes on cleanly holds it already
 * where git's merge leaves it as the mainline has it; in a file it clashes in,
 * the lines tell whether any of what the feature had there, and the rollback
 * took out, is still there. git's merge follows a file the mainline renamed
 * since, the lists of files compared here do not: a clash under a name the
 * rollback did not change, crew cannot read. Pure but for git, which ship.ts
 * hands it (its tests, a stand-in).
 */

/** Runs git with these words in the repository: how it ended, and what it printed. */
export type GitRun = (args: readonly string[]) => Promise<{ exitCode: number; stdout: string; isStdoutTruncated?: boolean }>

/** A file a rollback changed, as `git diff --no-renames --name-status` says: `A`, it put the file back (the feature had deleted it); `D`, it deleted it (the feature had added it); `M`, it changed it; another letter, something else. */
export type Change = { how: string; path: string }

/** What a file of the mainline holds of what a rollback took out of it: none of it (`out`), some of it (`still`), or crew cannot tell (undefined). */
export type Left = 'out' | 'still' | undefined

const OID = /^[0-9a-f]{40,64}$/

/** The most files crew reads line by line for one rollback; beyond that, it cannot say. */
export const MOST_CLASHES = 50

/** The files `git diff --no-renames --name-status -z` lists (a status, a NUL, a path, a NUL each); undefined where it lists anything else. */
export function changesIn(out: string): Change[] | undefined {
  const parts = out.split('\0')
  if (parts.at(-1) === '') parts.pop()
  if (parts.length % 2 !== 0) return undefined
  const all: Change[] = []
  for (let i = 0; i < parts.length; i += 2) {
    const how = parts[i] ?? ''
    const path = parts[i + 1] ?? ''
    if (!/^[A-Z][0-9]{0,3}$/.test(how) || path === '') return undefined
    all.push({ how: how.charAt(0), path })
  }
  return all
}

/** The paths a NUL after each lists (`--name-only -z`, or the files after merge-tree's tree), each once. */
export function pathsIn(out: string): Set<string> {
  return new Set(out.split('\0').filter(p => p !== ''))
}

/** The lines of a text with something on them, each without the space around it. */
const linesOf = (text: string): string[] =>
  text
    .split('\n')
    .map(l => l.trim())
    .filter(l => l !== '')

/**
 * Whether a file of the mainline (`now`) still holds any of what a feature had
 * in it and its rollback took out: a line the file had with the feature
 * (`had`) and had nowhere once rolled back (`was`, empty for a file the
 * rollback deleted). A line the rolled-back file has elsewhere too (a closing
 * brace, say) tells nothing either way. Undefined where the feature had no
 * such line there (it only took lines out, or only added lines the file has
 * elsewhere), or where one of them is no text (a NUL in it: a picture, say).
 */
export function linesLeft(had: string, was: string, now: string): Left {
  if (had.includes('\0') || was.includes('\0') || now.includes('\0')) return undefined
  const rolled = new Set(linesOf(was))
  const own = new Set(linesOf(had).filter(l => !rolled.has(l)))
  if (own.size === 0) return undefined
  return linesOf(now).some(l => own.has(l)) ? 'still' : 'out'
}

/** What git printed, where it ended with one of `codes` and printed all of it. */
const printed = (r: { exitCode: number; stdout: string; isStdoutTruncated?: boolean }, codes: readonly number[] = [0]): string | undefined => (codes.includes(r.exitCode) && r.isStdoutTruncated !== true ? r.stdout : undefined)

/**
 * What the mainline's file holds of a feature where the rollback's change
 * clashes on it: a file the rollback put back (`A`) is on the mainline too,
 * as that is what clashes, so the feature's deleting it holds no more; a file
 * the mainline deleted holds none of it; otherwise its lines tell (linesLeft).
 */
async function clashLeft(git: GitRun, c: Change, trunk: string, before: string, undo: string): Promise<Left> {
  if (c.how === 'A') return 'out'
  if (c.how !== 'M' && c.how !== 'D') return undefined
  const at = await git(['rev-parse', '--verify', '--quiet', `${trunk}:${c.path}`])
  if (at.exitCode === 1) return 'out'
  const oid = at.stdout.trim()
  if (at.exitCode !== 0 || !OID.test(oid)) return undefined
  const now = printed(await git(['cat-file', 'blob', oid]))
  if (now === undefined) return undefined
  const had = printed(await git(['cat-file', 'blob', `${before}:${c.path}`]))
  if (had === undefined) return undefined
  const was = c.how === 'D' ? '' : printed(await git(['cat-file', 'blob', `${undo}:${c.path}`]))
  return was === undefined ? undefined : linesLeft(had, was, now)
}

/**
 * Whether the mainline `trunk` took out again all a rollback took out
 * (`undo`, its merge; `before`, the mainline before it): putting the
 * rollback's change on it changes nothing, or, where that clashes, it changes
 * nothing outside the files it clashes in, each of those is a file the
 * rollback changed by that name (git's merge follows a file the mainline
 * renamed since; crew cannot read one), none holds any of what the rollback
 * took out (a file crew cannot read tells nothing) and one at least is read so.
 * False when git cannot say.
 */
export async function takenOut(git: GitRun, trunk: string, before: string, undo: string): Promise<boolean> {
  const tree = printed(await git(['rev-parse', '--verify', '--quiet', `${trunk}^{tree}`]))?.trim()
  if (tree === undefined || !OID.test(tree)) return false
  const m = await git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', '--merge-base', before, trunk, undo])
  const said = printed(m, [0, 1])
  const [merged = '', ...rest] = said?.split('\0') ?? []
  if (said === undefined || !OID.test(merged)) return false
  if (m.exitCode === 0) return merged === tree
  const clashed = pathsIn(rest.join('\0'))
  const listed = printed(await git(['diff', '--no-renames', '--no-relative', '--no-color', '--name-status', '-z', before, undo, '--']))
  const changes = listed === undefined ? undefined : changesIn(listed)
  if (changes === undefined || changes.length === 0) return false
  const named = new Set(changes.map(c => c.path))
  if ([...clashed].some(p => !named.has(p))) return false
  const clashes = changes.filter(c => clashed.has(c.path))
  if (clashes.length > MOST_CLASHES) return false
  // Outside the files it clashes in, git's merge leaves the mainline as it is, under any name: a file the rollback's change
  // went on cleanly holds that change already. Anything else it changes still takes some of the feature out.
  const moved = printed(await git(['diff', '--no-renames', '--no-relative', '--no-color', '--name-only', '-z', trunk, merged, '--']))
  if (moved === undefined || [...pathsIn(moved)].some(p => !clashed.has(p))) return false
  let out = clashes.length < changes.length
  for (const c of clashes) {
    const left = await clashLeft(git, c, trunk, before, undo)
    if (left === 'still') return false
    if (left === 'out') out = true
  }
  return out
}
