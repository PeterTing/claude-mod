import { redact } from './memory'
import { cut } from './prd'
import { syslog } from './syslog'

/**
 * crew's own second look at a worktree's `.git` around a run of an outside
 * engine that writes there (spec D6 point 2), whatever the engine: what the
 * engine's own rules and crew's guard should have refused can still have
 * changed it, and git follows the `.git` file, so a git dir of the run's
 * making would run what its own config says the next time git runs there,
 * outside the engine's sandbox (crew's own git, a role's on Claude after).
 *
 * Read before the run (gitKeep) and again once it ends, before any git of
 * crew's in that folder (gitBack): a `.git` file's text, a `.git` folder's
 * `config`, or nothing there. Changed, it is put back as it was (a file
 * beside it written whole, then moved in place) and the run does not count;
 * one crew cannot put back keeps crew's git out of that folder for the rest
 * of this load (gitHeld, which gitIn reads).
 */

/** A worktree's `.git` as crew read it: a file and its text, a folder and its config's text (none when it has none), or nothing there. */
export type GitKept = { kind: 'file'; text: string } | { kind: 'dir'; config?: string } | { kind: 'none' }

/** Folders crew runs no git in for the rest of this load: a run changed their `.git` and crew could not put it back. */
export const gitHeld = new Set<string>()

/** What gitIn answers for a git command in such a folder, run nowhere. */
export const GIT_HELD = 'crew 沒有執行這個 git 指令：這個工作資料夾的 .git 被外部引擎的一輪改過，crew 寫不回原來的內容'

/** Text on one line, for a message. */
const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** What a rejection says, on one line, masked: its message alone, as $.fs words it. */
const whyOf = (err: unknown, most: number): string => cut(flat(redact(err instanceof Error ? err.message : String(err))), most)

/** The error code a reason names (EACCES, ENOSPC...), which the person can read past a long path: else the reason, cut. */
const briefly = (why: string): string => /\bE[A-Z0-9]{2,}\b/.exec(why)?.[0] ?? cut(why, 60)

/** Whether a file system call rejected for nothing there (` failed: ENOENT`, as $.fs.stat says it), not for anything else. */
const missing = (err: unknown): boolean => /ENOENT/.test(String((err as { message?: unknown } | undefined)?.message ?? err))

/** Whether two reads of a `.git` say the same. */
const same = (a: GitKept, b: GitKept): boolean => (a.kind === 'file' ? b.kind === 'file' && a.text === b.text : a.kind === 'dir' ? b.kind === 'dir' && a.config === b.config : b.kind === 'none')

/** A plain file's text: none when nothing is there. A link, a folder or anything else there, or a look that fails for another reason, rejects. */
async function plainText($: any, path: string): Promise<string | undefined> {
  let st: { kind?: unknown; isLink?: unknown }
  try {
    st = await $.fs.stat(path)
  } catch (err) {
    if (missing(err)) return undefined
    throw err
  }
  if (st.isLink === true || st.kind !== 'file') throw new Error(`${path} 不是一般檔案`)
  return String(await $.fs.read(path))
}

/** A worktree's `.git` as it stands now. A link there, or anything but a plain file or folder, rejects: crew could not tell it unchanged. */
async function gitNow($: any, dir: string): Promise<GitKept> {
  const path = `${dir}/.git`
  let st: { kind?: unknown; isLink?: unknown }
  try {
    st = await $.fs.stat(path)
  } catch (err) {
    if (missing(err)) return { kind: 'none' }
    throw err
  }
  if (st.isLink !== true && st.kind === 'file') return { kind: 'file', text: String(await $.fs.read(path)) }
  if (st.isLink !== true && st.kind === 'dir') {
    const config = await plainText($, `${path}/config`)
    return config === undefined ? { kind: 'dir' } : { kind: 'dir', config }
  }
  throw new Error(`${path} 是連結或其他種類的檔案`)
}

/** A worktree's `.git` before a run that writes there; why not when crew cannot read it, and the run then does not start. */
export async function gitKeep($: any, dir: string): Promise<GitKept | { error: string }> {
  try {
    return await gitNow($, dir)
  } catch (err) {
    return { error: whyOf(err, 160) }
  }
}

/** Puts a `.git` back as crew read it before the run: none once it is so, read back; else why not. Nothing crew read there is not made again. */
async function putBack($: any, dir: string, was: GitKept): Promise<string | undefined> {
  if (was.kind === 'none') return '原本沒有 .git，crew 不刪工作資料夾裡的東西'
  if (was.kind === 'dir' && was.config === undefined) return '原本的 .git 資料夾沒有 config，crew 不刪工作資料夾裡的東西'
  const path = was.kind === 'file' ? `${dir}/.git` : `${dir}/.git/config`
  const text = was.kind === 'file' ? was.text : (was.config ?? '')
  // Beside it, so the move stays on one volume; a name of its own, so no two runs share one.
  const tmp = `${path}.crew-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.tmp`
  try {
    await $.fs.write(tmp, text)
    await $.fs.rename(tmp, path)
  } catch (err) {
    // Its own file beside the target is not left behind, whichever way it went.
    try {
      await $.process.run(['/bin/rm', '-f', '--', tmp], { timeoutMs: 10_000 })
    } catch {
      // Left beside it: a stray file, which crew's own git there is held from anyway.
    }
    return whyOf(err, 160)
  }
  const back = await gitKeep($, dir)
  return 'error' in back ? back.error : same(was, back) ? undefined : '寫回之後再讀，還是和原來的不一樣'
}

/**
 * A worktree's `.git` read again once a run that writes there ended, before
 * any git of crew's there: none when it is as `was` (the run goes on as
 * before, nothing said). Changed (or no longer readable): put back, the brain
 * told at once as crew's own trouble, and the words for why the run does not
 * count; one crew could not put back is held from crew's git (gitHeld).
 * `who`: whose run, on what, as the brain reads it ("全端 在 Antigravity 上").
 */
export async function gitBack($: any, dir: string, was: GitKept, who: string): Promise<string | undefined> {
  try {
    const now = await gitKeep($, dir)
    if (!('error' in now) && same(was, now)) return undefined
    const why = await putBack($, dir, was)
    if (why === undefined) {
      syslog($, `crew: ${who}改了工作資料夾 ${dir} 的 .git（守門沒有擋住）；crew 已經寫回原來的內容，這一輪不算數，工作改回 Claude。`, { to: 'brain', now: true })
      return '它改了工作資料夾的 .git，守門沒有擋住；crew 已經寫回原來的內容，這一輪不算數'
    }
    gitHeld.add(dir)
    const first = was.kind === 'file' ? `，原來的內容是「${cut(flat(was.text), 200)}」` : ''
    syslog($, `crew: ${who}改了工作資料夾 ${dir} 的 .git（守門沒有擋住），crew 寫不回原來的內容（${why}）${first}；這個 load 裡 crew 不在那個資料夾跑 git 指令，這一輪不算數，工作改回 Claude。請把 .git 改回原樣。`, { to: 'brain', now: true })
    return `它改了工作資料夾的 .git，守門沒有擋住；crew 寫不回原來的內容（${briefly(why)}）：.git 修好之前不要在這個資料夾跑 git 指令，這一輪不算數`
  } catch (err) {
    gitHeld.add(dir)
    syslog($, `crew: could not look at ${dir}/.git after ${who}'s run; crew runs no git there in this load: ${redact(String(err))}`, { to: 'brain', now: true })
    return '它跑完之後，crew 確認不了工作資料夾的 .git 有沒有被改：.git 確認之前不要在這個資料夾跑 git 指令，這一輪不算數'
  }
}
