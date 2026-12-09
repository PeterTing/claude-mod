/**
 * The board's size on disk. The board is one file for every PRD of a repo,
 * and Claude Code's file system takes 4 MiB in one read or write: a board
 * past that can be neither read nor written, and the error says nothing of
 * size. crew measures the board as it writes it (boardText): past 3.2 MiB it
 * says so once, past 3.6 MiB it writes it with an indent of 1 (still a field
 * a line, so git merges it as before; never on one line, which any two sides'
 * changes would turn into a whole-file conflict), and a write that would
 * leave it past 3.9 MiB is refused with the size in words, the file left as
 * it was. A file already past 4 MiB is said to be too large (bigWhy), not
 * unreadable. Moving the big fields of features that went live off the
 * board is archive.ts's: a refused write here asks it for a pass.
 *
 * A refused write is a stop crew knows the cause of, and it lasts: till the
 * file changes, or a write goes through, the board's size is the board's
 * standing problem (heldWhy), and the flow stays where it is (flowHeld)
 * rather than go on from a board that lacks what crew could not write, which
 * would read as the role not having done its work.
 */

import { atom, read } from 'claude-code'

import { archiveSoon } from './archive'
import { emptyLive } from './live'
import { BoardRefused, boardHeld, files, relativeOf, tellBrain, toast, versionOf } from './register'
import { syslog } from './syslog'

/** crew's live state, the same as register.tsx's (the scan reads an atom only where it is made). */
const live = atom({ plugin: 'crew', key: 'live' } as const, emptyLive())

const MIB = 1024 * 1024

/** The most one read or write of a file takes: past it Claude Code rejects the call. */
export const FS_MAX = 4 * MIB
/** A write that would leave the board past this is refused: the next one could leave a file no read takes. */
export const BOARD_REFUSE = Math.floor(3.9 * MIB)
/** Past this at an indent of 2, the board is written with an indent of 1. */
export const BOARD_NARROW = Math.floor(3.6 * MIB)
/** Past this the brain (the person, when no brain leads) hears of the board's size, once. */
export const BOARD_WARN = Math.floor(3.2 * MIB)
/** A board told of its size and cut down under this (well under the first mark, so one that dips under a mark and back is told once) starts over: told again as it grows back. */
export const BOARD_RESET = Math.floor(0.8 * BOARD_WARN)

/** How far the board's size has come: 0, nothing to say; 1, past BOARD_WARN; 2, written narrower; 3, not written. */
export type SizeLevel = 0 | 1 | 2 | 3

/** The board as crew writes it: `bytes`, the text's own (0 when it is far under every mark and was not counted); `wide`, what an indent of 2 would have come to, when the text is narrower. */
export type BoardText = { text: string; bytes: number; level: SizeLevel; wide?: number }

const utf8 = (text: string): number => new TextEncoder().encode(text).length

/** A size in MiB as crew says it: two places, so 3.2 and 3.6 MiB read apart. */
export const mib = (bytes: number): string => (bytes / MIB).toFixed(2)

/** The board's text for the file, and how far its size has come. A board far under the marks, as nearly all are, is written as before and not counted. */
export function boardTextOf(board: unknown): BoardText {
  const wide = `${JSON.stringify(board, null, 2)}\n`
  // UTF-8 takes at most three bytes for each unit of the string: a text this short is under the first mark whatever it holds.
  if (wide.length * 3 <= BOARD_WARN) return { text: wide, bytes: 0, level: 0 }
  const bytes = utf8(wide)
  if (bytes <= BOARD_NARROW) return { text: wide, bytes, level: bytes > BOARD_WARN ? 1 : 0 }
  const text = `${JSON.stringify(board, null, 1)}\n`
  const kept = utf8(text)
  return { text, bytes: kept, level: kept > BOARD_REFUSE ? 3 : 2, wide: bytes }
}

/**
 * Why a board file of this version (versionOf's `mtime:size`) is not read: it
 * is past what one read takes, which another tool or a merge of two sides'
 * boards left it at. '' when a read takes it.
 */
export const bigWhy = (version: string): string => {
  const size = Number(version.slice(version.lastIndexOf(':') + 1))
  // Rounded up: a file just past the limit does not read as 4.00 MiB.
  return size > FS_MAX ? `檔案太大（${(Math.ceil((size / MIB) * 100) / 100).toFixed(2)} MiB，Claude Code 一次最多讀 4 MiB），不是格式錯誤：要先把它縮小，例如用 git 還原成上一個讀得了的版本（crew 讀得了之後，會把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/）` : ''
}

const NEXT = 'crew 會在功能上線後，把它的設計稿、test case 步驟和任務細節搬到 .crew/archive/；看板還是這麼大，表示還沒上線的功能和決定紀錄佔了大部分，再開一份大的 PRD 之前要先決定怎麼處理（例如先讓做好的功能上線，或把 PRD 拆小）。'

/** What crew says of a board at each level: to the role whose write is refused, and to the brain or the person once. */
export const sizeSaid = (name: string, t: BoardText): string =>
  t.level === 3
    ? `看板檔 ${name} 太大了：這次寫入後會是 ${mib(t.bytes)} MiB，Claude Code 一次最多讀寫 4 MiB 的檔，crew 到 3.9 MiB 就不再寫，免得寫進去之後連讀都讀不了。這次的修改沒有寫進去，檔案沒有動。這不是格式問題，再送一次也一樣：要先把看板檔縮小才能再寫。crew 會在下一次例行檢查（5 分鐘內）試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/；沒有可以搬的、或搬完還是太大，crew 會再說一次，那時要由使用者決定怎麼處理。`
    : t.level === 2
      ? `看板檔 ${name} 照原本的寫法（縮排 2）會是 ${mib(t.wide ?? t.bytes)} MiB，超過 3.6 MiB：crew 從這次起改用縮排 1 寫（${mib(t.bytes)} MiB），內容不變、一樣一欄一行，這一次在 git 上會是整個檔的 diff。Claude Code 一次最多讀寫 4 MiB 的檔，到 3.9 MiB crew 就不再寫入，流程會停住。${NEXT}`
      : `看板檔 ${name} 已經 ${mib(t.bytes)} MiB。Claude Code 一次最多讀寫 4 MiB 的檔：到 3.6 MiB crew 會改用縮排 1 寫（內容不變，比較省空間），到 3.9 MiB 就不再寫入，流程會停住。現在還能照常做；${NEXT}`

/**
 * What crew says while its writes of the board are refused: the board's
 * standing problem, and why the flow stays where it is. To the person, not to
 * the role whose write it was.
 */
export const unwrittenSaid = (name: string, t: BoardText): string =>
  `看板檔 ${name} 太大了，crew 寫不進去：最近一次寫入後會是 ${mib(t.bytes)} MiB，Claude Code 一次最多讀寫 4 MiB 的檔，crew 到 3.9 MiB 就不再寫。檔案沒有動，但 crew 之後要記的事（例如全端的 commit、測試和 review 的結果）都還沒有寫進看板，所以流程停著，不是角色沒有做完。要先把看板檔縮小：crew 會在下一次例行檢查（5 分鐘內）試著把已上線功能的設計稿、test case 步驟和任務細節搬到 .crew/archive/，不夠的話 crew 會再說一次，那時要由使用者決定怎麼處理。縮小後在面板的「設定」分頁按［接續］，crew 會把還沒記的補上再接著做。`

/**
 * The boards crew's last write of was refused for their size: what crew says
 * of it, the file's version then (register.tsx's versionOf), and whether the
 * flow's stop for it was said. Gone with the next write that goes through;
 * not in force once the file is another version, which the next write
 * measures anew.
 */
const refusals = new Map<string, { why: string; at: string; told: boolean }>()

/** Why crew's writes of this board are refused, while the file is the version (`at`) it was when the last one was. */
export const heldWhy = (path: string, at: string): string | undefined => {
  const r = refusals.get(path)
  return r !== undefined && r.at === at ? r.why : undefined
}

/**
 * Whether the flow stays where it is, as crew cannot write the board it
 * follows: a role's end is then not the flow's to go on from, the board
 * lacking what crew saw of the run (`synced`: false when crew's own marks
 * were just refused). Said once for each stop: to the person, and to the
 * brain when it leads, as crew's own problem with what the person is to
 * decide.
 */
export async function flowHeld($: any, synced: boolean): Promise<boolean> {
  const r = refusals.get(files.board)
  if (r === undefined || (synced && boardHeld() === undefined)) return false
  if (r.told) return true
  r.told = true
  const text = `流程停在這裡。${r.why}`
  toast($, `crew：${text}`)
  if ((await read($, live)).lead === 'brain') tellBrain(`${text}這是 crew 自己存不了看板，不是角色的問題：不用請角色重做；crew 會先把已上線功能的大欄位搬到 .crew/archive/，還不夠的話，怎麼縮小看板要使用者決定，請告訴使用者。`)
  return true
}

/** The level each board's size was last told at in this load; before the first telling of a load, crew's store has the one told before. */
const told = new Map<string, number>()

/** The refusals crew has said itself, to the brain or in a toast: whoever catches one does not say it again. */
const said = new WeakSet<object>()

/** Whether a refused write is one for the board's size, which crew told the brain or the person of itself. */
export function sizeTold(err: unknown): boolean {
  return typeof err === 'object' && err !== null && said.has(err)
}

const keyOf = (path: string): string => `boardSize:${path}`

/** The level crew's store has as told of this board, by a load before: none when it holds none, or cannot be read. */
async function keptLevel($: any, path: string): Promise<number> {
  try {
    const kept = Number(((await $.store.get(keyOf(path))) as { level?: unknown } | undefined)?.level)
    return kept === 1 || kept === 2 ? kept : 0
  } catch {
    return 0
  }
}

/**
 * Says how far the board's size has come, once for each level it reaches: to
 * the brain when it leads, in a toast otherwise. The two early levels are
 * kept in crew's store, so a reload does not say them again; a refusal is
 * said once each load, as nothing is written until someone acts on it. A
 * board cut down under BOARD_RESET starts over, in this load or one after:
 * its marks are told again as it grows back.
 */
async function sizeNews($: any, path: string, t: BoardText): Promise<void> {
  // Before the first telling of a load, crew's store has the level told before.
  const was = told.get(path) ?? (await keptLevel($, path))
  if (t.level === 0) {
    // By its bytes, counted now when they were not: only a board told of before is counted for this.
    const low = was > 0 && (t.bytes === 0 ? utf8(t.text) : t.bytes) < BOARD_RESET
    told.set(path, low ? 0 : was)
    if (low) {
      try {
        await $.store.set(keyOf(path), { level: 0 })
      } catch {
        // Not kept: the next load takes the board as told at the old level, and says only a later one.
      }
    }
    return
  }
  if (t.level <= was) {
    told.set(path, was)
    return
  }
  told.set(path, t.level)
  if (t.level < 3) {
    try {
      await $.store.set(keyOf(path), { level: t.level })
    } catch {
      // Not kept: said again after a reload, which is one time too many, not one too few.
    }
  }
  const text = sizeSaid(relativeOf(path), t)
  syslog($, `crew: the board is ${t.bytes} bytes (level ${t.level} of 3)`, { to: 'debug' })
  if ((await read($, live)).lead === 'brain') tellBrain(`${text}${t.level === 3 ? '' : '這件事要使用者決定，'}請告訴使用者。`)
  else toast($, `crew：${text}`)
}

/**
 * The text crew writes the board's file with, measured first: narrower past
 * BOARD_NARROW, and a BoardRefused that says the size when even that would
 * leave the file past BOARD_REFUSE.
 */
export async function boardText($: any, board: unknown, path: string): Promise<string> {
  const t = boardTextOf(board)
  if (t.level < 3) refusals.delete(path)
  // Nothing told of this board, in this load or one before: nothing to say, and nothing to start over.
  if (t.level === 0 && told.get(path) === 0) return t.text
  await sizeNews($, path, t)
  if (t.level < 3) return t.text
  // The file as it stands is what the refusal is about: the same file refuses the next write too, and its stop is said once.
  const at = await versionOf($, path)
  const was = refusals.get(path)
  refusals.set(path, { why: unwrittenSaid(relativeOf(path), t), at, told: was?.at === at && was.told })
  // The next heartbeat moves what went live off the board (archive.ts), and says so if that does not make it writable.
  archiveSoon()
  const refused = new BoardRefused(sizeSaid(relativeOf(path), t))
  said.add(refused)
  throw refused
}
