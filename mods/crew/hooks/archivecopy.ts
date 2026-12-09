/**
 * A copy of the board's archives outside the project: each archive crew puts
 * in .crew/archive/ and reads back is copied to
 * ~/.claude/crew-archive/<project>/, where the project is named by its folder
 * (archiveCode). The board is kept out of git, so .crew/archive/ is the only
 * place the moved fields are; this copy is there for a project folder lost or
 * cleaned. A scheduled job cannot do it (macOS keeps background jobs out of
 * the Documents folder), so crew copies them itself as it writes them, and
 * once a load the leading session copies over what the project has and the
 * copy lacks.
 *
 * Only ever added to: a file there already with the same text is left as it
 * is; one with other text is kept, and this one put beside it under a name
 * with the time. Nothing there is written over or removed. A copy that fails
 * never holds the archive up: the log tab says why, once for each reason in
 * a load.
 *
 * This module loads amid register's import cycle: its top level holds only
 * constants, Sets and function declarations.
 */

import { mayAct } from './helmflag'
import { fingerprint } from './prd'
import { redact } from './memory'
import { files, note, staysIn } from './register'
import { syslog } from './syslog'

/** Where under the home folder the copies are, one folder a project. */
export const BACKUP_DIR = '.claude/crew-archive'

/** An archive's file name, as crew makes it (archive.ts's NAME). */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}-[0-9a-f]{6}\.json$/

/** The reasons a copy failed that the log tab has said in this load: each once. */
const said = new Set<string>()

/** The repos whose archives were looked over in this load (copyAll): once a load each. */
const looked = new Set<string>()

/** The folders made private in this load: made once a load each. */
const ready = new Set<string>()

/** The copies under way, one after another: two never write one folder at once. */
let chain: Promise<unknown> = Promise.resolve()

/**
 * A project's name under ~/.claude/crew-archive/: its folder's path under the
 * home folder, or its whole path without the leading slash when it is not
 * under home, with each slash and space made an underscore, cut to 80
 * characters, and the hash of its whole path after a dash. None when nothing
 * is left of it.
 */
export function archiveCode(root: string, home: string): string | undefined {
  const h = home.replace(/\/+$/, '')
  const rel = h !== '' && root.startsWith(`${h}/`) ? root.slice(h.length + 1) : root.replace(/^\/+/, '')
  const code = rel.replace(/\/+$/, '').replace(/[/\s]/g, '_')
  if (code === '' || code === '.' || code === '..') return undefined
  // Kept short enough for a folder name, and told apart from another project whose path differs only in a slash, an
  // underscore or a space (each made the same underscore) by its whole path's hash.
  return `${[...code].slice(0, 80).join('')}-${fingerprint(root.replace(/\/+$/, ''))}`
}

/** Where this repo's copies go, or why there is no such place. */
async function placeOf($: any): Promise<{ base: string; dir: string } | { why: string }> {
  let home = ''
  try {
    home = String((await $.env.get('HOME')) ?? '').trim()
  } catch {
    home = ''
  }
  if (!home.startsWith('/')) return { why: '找不到使用者的家目錄（HOME 沒有設定）' }
  const code = archiveCode(files.root, home)
  if (code === undefined) return { why: '專案的路徑沒辦法當成資料夾名稱' }
  const base = `${home.replace(/\/+$/, '')}/${BACKUP_DIR}`
  return { base, dir: `${base}/${code}` }
}

/** A failure in a few words, with no path in it and without the wrapping of the error it came in: one reason for every file it fails on. */
function plain(text: string): string {
  return redact(text)
    .replace(/^(?:\w*Error:\s*)?(?:crew:\s*)?(?:\S+\.(?:write|read|rename|exists|list):\s*)?/, '')
    .replace(/'[^']*'|"[^"]*"/g, '')
    .replace(/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s,:]+$/, '')
    .trim()
    .slice(0, 160)
}

/** Runs a command crew needs to make the copy: none when it went, else what went wrong. */
async function run($: any, argv: string[]): Promise<string | undefined> {
  try {
    const r = await $.process.run(argv, { timeoutMs: 10_000 })
    if (r?.exitCode === 0) return undefined
    return plain(String(r?.stderr ?? '')) || `exit ${String(r?.exitCode)}`
  } catch (err) {
    return plain(String(err)) || 'failed'
  }
}

/** A file's text, or none: not there or not read. */
async function textAt($: any, path: string): Promise<string | undefined> {
  try {
    if (!(await $.fs.exists(path))) return undefined
    return String(await $.fs.read(path))
  } catch {
    return undefined
  }
}

/** The folder, and the one above it, made, readable by the person's account only: once a load. */
async function made($: any, base: string, dir: string): Promise<string | undefined> {
  if (ready.has(dir)) return undefined
  const mk = await run($, ['/bin/mkdir', '-p', '-m', '700', base, dir])
  if (mk !== undefined) return `建立備份資料夾失敗（${mk}）`
  // Made before with another mode, or by mkdir -p as a parent: crew's own folders, private.
  const ch = await run($, ['/bin/chmod', '700', base, dir])
  if (ch !== undefined) return `備份資料夾設定權限失敗（${ch}）`
  ready.add(dir)
  return undefined
}

/** The time in a file name: no colons, to the second. */
function stampOf(t: number): string {
  return new Date(t).toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-')
}

/**
 * Writes a file new under `to`, readable by the person's account only: beside
 * it first, made private, moved onto its name, and read back there. None when
 * it is in place, else what went wrong.
 */
async function putNew($: any, dir: string, to: string, text: string): Promise<string | undefined> {
  const tmp = `${dir}/.${to.slice(dir.length + 1)}.${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}.tmp`
  let moved = false
  try {
    try {
      await $.fs.write(tmp, text)
    } catch (err) {
      return `寫入備份檔失敗（${plain(String(err)) || 'failed'}）`
    }
    const ch = await run($, ['/bin/chmod', '600', tmp])
    if (ch !== undefined) return `備份檔設定權限失敗（${ch}）`
    if ((await textAt($, tmp)) !== text) return '備份檔讀回來跟寫的不一樣'
    // Looked at again just before: a file that came meanwhile under the name is never written over.
    if (await $.fs.exists(to)) return (await textAt($, to)) === text ? undefined : '備份資料夾裡同時出現了同名的檔'
    try {
      await $.fs.rename(tmp, to)
      moved = true
    } catch (err) {
      return `備份檔放不進去（${plain(String(err)) || 'failed'}）`
    }
  } finally {
    if (!moved) await run($, ['/bin/rm', '-f', '--', tmp])
  }
  return (await textAt($, to)) === text ? undefined : '備份檔讀回來跟寫的不一樣'
}

/**
 * One archive copied into `dir`: there already with this text, nothing to do;
 * with other text, kept, and this one put beside it under its name with the
 * time (unless a copy of the same text is already there). None when it is
 * there, else what went wrong.
 */
async function copyInto($: any, dir: string, name: string, text: string): Promise<string | undefined> {
  const to = `${dir}/${name}`
  if (!(await $.fs.exists(to))) return putNew($, dir, to, text)
  if ((await textAt($, to)) === text) return undefined
  const stem = name.replace(/\.json$/, '')
  let entries: { name?: unknown }[] = []
  try {
    entries = (await $.fs.list(dir)) as { name?: unknown }[]
  } catch {
    entries = []
  }
  for (const e of entries) {
    const n = typeof e?.name === 'string' ? e.name : ''
    if (n.startsWith(`${stem}.`) && n.endsWith('.json') && (await textAt($, `${dir}/${n}`)) === text) return undefined
  }
  const stamp = stampOf(await $.clock.now())
  for (let i = 1; i <= 20; i += 1) {
    const beside = `${dir}/${stem}.${stamp}${i === 1 ? '' : `-${i}`}.json`
    if (!(await $.fs.exists(beside))) return putNew($, dir, beside, text)
  }
  return '備份資料夾裡同名的檔太多'
}

/** A failed copy told on the log tab, once a reason in this load. */
async function failed($: any, where: string, why: string): Promise<void> {
  syslog($, `crew: could not copy an archive to ${where}: ${why}`, { to: 'debug' })
  if (said.has(why)) return
  said.add(why)
  await note($, { kind: 'archive', backup: why, text: `crew 沒辦法把封存檔備份到 ~/${BACKUP_DIR}/：${why}。專案裡的 .crew/archive/ 沒有受影響，crew 下次啟動時會再補。` })
}

/** The copies, made one after another. */
function queued<T>(work: () => Promise<T>): Promise<T> {
  const mine = chain.then(work)
  chain = mine.catch(() => undefined)
  return mine
}

/** Copies the archives (each its file name and text, as put in .crew/archive/ and read back) out of the project. Never throws. */
export async function backupArchives($: any, archives: readonly { name: string; text: string }[]): Promise<void> {
  if (archives.length === 0) return
  await queued(async () => {
    const at = await placeOf($)
    if ('why' in at) return failed($, `~/${BACKUP_DIR}`, at.why)
    const dirWhy = await made($, at.base, at.dir)
    if (dirWhy !== undefined) return failed($, at.dir, dirWhy)
    for (const a of archives) {
      // One file failing in a way not foreseen leaves the others to be copied, and is told as any failure is.
      let why: string | undefined
      try {
        why = await copyInto($, at.dir, a.name, a.text)
      } catch (err) {
        why = plain(String(err)) || 'failed'
      }
      if (why !== undefined) await failed($, at.dir, why)
    }
  }).catch((err: unknown) => syslog($, `crew: could not copy the archives: ${redact(String(err))}`, { to: 'debug' }))
}

/**
 * Once a load for the repo, in the session that leads: the archives in
 * .crew/archive/ that the copy outside the project lacks are copied there. A
 * session that follows leaves it to the leader; one that leads later still
 * does it.
 */
export async function copyAll($: any): Promise<void> {
  const root = files.root
  if (root === '' || files.crew === '' || looked.has(root)) return
  if (!(await mayAct($))) return
  looked.add(root)
  const folder = `${files.crew}/archive`
  let names: string[] = []
  try {
    const entries = (await $.fs.list(folder)) as { name?: unknown; kind?: unknown }[]
    names = entries.flatMap(e => (typeof e?.name === 'string' && e.kind !== 'dir' && NAME.test(e.name) ? [e.name] : []))
  } catch {
    names = []
  }
  const archives: { name: string; text: string }[] = []
  for (const name of names.sort()) {
    const path = `${folder}/${name}`
    try {
      if (!(await staysIn($, path))) continue
    } catch {
      continue
    }
    const text = await textAt($, path)
    if (text !== undefined) archives.push({ name, text })
  }
  if (files.root !== root) return
  await backupArchives($, archives)
}
